import { createClient } from '@supabase/supabase-js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

// WP-SEC-05: per-device bearer tokens for the Android companion app.
// Only the SHA-256 of the token is stored (device_tokens.token_hash). The raw token exists only in the
// create response. Nothing in this module logs a token, hash, phone number or IP address.
//
// Rollout contract (default OFF): a request WITHOUT a credential is allowed and counted in the logs
// until DEVICE_TOKEN_ENFORCE is exactly 'true'. A request WITH a credential that is invalid, revoked,
// malformed or phone-mismatched is rejected ALWAYS, enforce on or off.

export const DEVICE_ACTIONS = ['addGSMCall', 'addWhatsAppCall', 'getDeviceCommands', 'ackCommand'] as const;
const TOKEN_PREFIX = 'dht_';
const MAX_HEADER = 512;
const LAST_USED_THROTTLE_MS = 60_000;
export const MAX_ACTIVE_TOKENS = 200;

export type DeviceAuthResult =
  | { ok: true; deviceId: string; devicePhone: string | null }
  | { ok: false; reason: 'missing' | 'invalid' | 'unavailable' };

export const deviceAuthMode = (): 'enforce' | 'log' => (process.env.DEVICE_TOKEN_ENFORCE === 'true' ? 'enforce' : 'log');
export const hashDeviceToken = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');
export const digitsOnly = (value: unknown): string => String(value ?? '').replace(/\D/g, '');

export function newDeviceToken(): { token: string; hash: string; prefix: string } {
  const token = TOKEN_PREFIX + randomBytes(32).toString('base64url');
  return { token, hash: hashDeviceToken(token), prefix: token.slice(0, 8) };
}

export function serverClient() {
  const url = process.env.SUPABASE_PROJECT_URL || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
}

export async function verifyDeviceToken(req: VercelRequest): Promise<DeviceAuthResult> {
  const header = req.headers?.authorization;
  if (header === undefined || header === '') return { ok: false, reason: 'missing' };
  if (typeof header !== 'string' || header.length > MAX_HEADER || !header.startsWith('Bearer ')) return { ok: false, reason: 'invalid' };
  const token = header.slice(7).trim();
  if (!token.startsWith(TOKEN_PREFIX) || token.length < 20 || token.length > 128) return { ok: false, reason: 'invalid' };
  const db = serverClient();
  if (!db) return { ok: false, reason: 'unavailable' };
  try {
    const hash = hashDeviceToken(token);
    const { data, error } = await db.from('device_tokens')
      .select('id, token_hash, device_phone, last_used_at, revoked_at').eq('token_hash', hash).maybeSingle();
    if (error) return { ok: false, reason: 'unavailable' };
    if (!data || typeof data.token_hash !== 'string' || data.token_hash.length !== hash.length) return { ok: false, reason: 'invalid' };
    if (!timingSafeEqual(Buffer.from(hash), Buffer.from(data.token_hash))) return { ok: false, reason: 'invalid' };
    if (data.revoked_at) return { ok: false, reason: 'invalid' };
    const last = data.last_used_at ? Date.parse(data.last_used_at) : 0;
    if (!last || Date.now() - last > LAST_USED_THROTTLE_MS) {
      // Best effort only: a failed bookkeeping write must never fail the device's request.
      try { await db.from('device_tokens').update({ last_used_at: new Date().toISOString() }).eq('id', data.id); } catch { /* ignore */ }
    }
    return { ok: true, deviceId: data.id, devicePhone: data.device_phone ? digitsOnly(data.device_phone) : null };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

export interface DeviceContext { authenticated: boolean; deviceId: string | null; devicePhone: string | null }

/**
 * Authenticates a device-facing request. Writes the 401/503 response and returns null when rejected.
 * Unauthenticated calls are allowed (and counted in the logs) only while enforcement is off.
 */
export async function authenticateDevice(req: VercelRequest, res: VercelResponse, action: string): Promise<DeviceContext | null> {
  res.setHeader('Cache-Control', 'private, no-store');
  const result = await verifyDeviceToken(req);
  if (result.ok) return { authenticated: true, deviceId: result.deviceId, devicePhone: result.devicePhone };
  const reason = (result as { reason: string }).reason;
  if (reason === 'unavailable') { res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' }); return null; }
  if (reason === 'invalid') {
    console.warn(`[device-auth] rejected device credential action=${action}`);
    res.status(401).json({ success: false, error: 'Invalid device credential' });
    return null;
  }
  if (deviceAuthMode() === 'enforce') {
    console.warn(`[device-auth] rejected unauthenticated device call action=${action}`);
    res.status(401).json({ success: false, error: 'Device credential required' });
    return null;
  }
  console.warn(`[device-auth] unauthenticated device call action=${action}`);
  return { authenticated: false, deviceId: null, devicePhone: null };
}

/** A phone-bound token may only act for its own phone. Unbound and unauthenticated contexts pass. */
export function deviceBindingAllows(ctx: DeviceContext, claimedPhone: unknown): boolean {
  if (!ctx.authenticated || !ctx.devicePhone) return true;
  return digitsOnly(claimedPhone) === ctx.devicePhone;
}
export function denyBinding(res: VercelResponse) {
  return res.status(403).json({ success: false, error: 'Device credential is not valid for this device' });
}

const bodyOf = (req: VercelRequest): Record<string, unknown> => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {});

/**
 * Gate for the device-facing api/whatsapp.ts actions. Called once at the top of the handler (not inside
 * the case blocks, which tests/settings-scope.test.ts pins to the baseline). Returns false after writing
 * the response.
 */
export async function gateWhatsAppDeviceAction(req: VercelRequest, res: VercelResponse, action: string): Promise<boolean> {
  const ctx = await authenticateDevice(req, res, action);
  if (!ctx) return false;
  if (!ctx.authenticated || !ctx.devicePhone) return true;
  const body = bodyOf(req);
  let claimed: unknown;
  if (action === 'addGSMCall') claimed = body.phone;
  else if (action === 'addWhatsAppCall') claimed = body.devicePhone;
  else if (action === 'getDeviceCommands') claimed = req.query?.phone;
  else if (action === 'ackCommand') {
    const id = body.commandId;
    if (typeof id !== 'string' || !id || id.length > 64) return true; // handler returns its own 400
    const db = serverClient();
    if (!db) { res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' }); return false; }
    const { data, error } = await db.from('device_commands').select('device_phone').eq('id', id).maybeSingle();
    if (error) { res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' }); return false; }
    if (!data) return true; // nothing to update
    claimed = data.device_phone;
  }
  if (!deviceBindingAllows(ctx, claimed)) { denyBinding(res); return false; }
  return true;
}
