import { createClient } from '@supabase/supabase-js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticateRequest } from './api-auth.js';
import { MAX_ACTIVE_TOKENS, digitsOnly, newDeviceToken } from './device-auth.js';

// WP-SEC-05: owner-only management of device tokens, routed from api/whatsapp.ts (no new api/*.ts file).
// The raw token is returned exactly once by create. List never returns hashes. Nothing here logs a token.
export const DEVICE_TOKEN_ADMIN_ACTIONS = ['deviceTokenCreate', 'deviceTokenList', 'deviceTokenRevoke'] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = 'id, label, device_phone, token_prefix, created_at, last_used_at, revoked_at';
// Explicit projection (defence in depth): the hash can never reach a response even if the select list changes.
const publicRow = (r: any) => ({ id: r.id, label: r.label, device_phone: r.device_phone ?? null, token_prefix: r.token_prefix, created_at: r.created_at, last_used_at: r.last_used_at ?? null, revoked_at: r.revoked_at ?? null });

export async function handleDeviceTokenAdmin(req: VercelRequest, res: VercelResponse, action: string) {
  const method = action === 'deviceTokenList' ? 'GET' : 'POST';
  if (req.method !== method) return res.status(405).json({ success: false, error: 'Method not supported.' });
  const owner = await authenticateRequest(req, res, ['owner']);
  if (!owner) return;
  const url = process.env.SUPABASE_PROJECT_URL || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(503).json({ success: false, error: 'Device tokens are temporarily unavailable' });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
  const unavailable = () => res.status(500).json({ success: false, error: 'Operation is temporarily unavailable.' });
  try {
    if (action === 'deviceTokenList') {
      const { data, error } = await db.from('device_tokens').select(COLUMNS).order('created_at', { ascending: false }).limit(500);
      if (error) return unavailable();
      return res.json({ success: true, tokens: (data || []).map(publicRow) });
    }
    if (action === 'deviceTokenRevoke') {
      const id = body.id;
      if (typeof id !== 'string' || !UUID.test(id)) return res.status(400).json({ success: false, error: 'A valid token id is required.' });
      const { data, error } = await db.from('device_tokens').select('id, revoked_at').eq('id', id).maybeSingle();
      if (error) return unavailable();
      if (!data) return res.status(404).json({ success: false, error: 'Token not found.' });
      if (!data.revoked_at) {
        const { error: updateError } = await db.from('device_tokens').update({ revoked_at: new Date().toISOString() }).eq('id', id).is('revoked_at', null);
        if (updateError) return unavailable();
      }
      return res.json({ success: true, id, revoked: true });
    }
    // deviceTokenCreate
    const label = typeof body.label === 'string' ? body.label.trim() : '';
    if (!label || label.length > 80) return res.status(400).json({ success: false, error: 'A label of 1 to 80 characters is required.' });
    let devicePhone: string | null = null;
    if (body.devicePhone !== undefined && body.devicePhone !== null && body.devicePhone !== '') {
      devicePhone = digitsOnly(body.devicePhone);
      if (typeof body.devicePhone !== 'string' || !/^[0-9]{7,15}$/.test(devicePhone)) return res.status(400).json({ success: false, error: 'Device phone must be 7 to 15 digits.' });
    }
    const { count, error: countError } = await db.from('device_tokens').select('id', { count: 'exact', head: true }).is('revoked_at', null);
    if (countError) return unavailable();
    if ((count ?? 0) >= MAX_ACTIVE_TOKENS) return res.status(409).json({ success: false, error: 'Too many active device tokens. Revoke unused tokens first.' });
    const { token, hash, prefix } = newDeviceToken();
    const { data, error } = await db.from('device_tokens')
      .insert({ label, device_phone: devicePhone, token_hash: hash, token_prefix: prefix, created_by: owner.userId })
      .select(COLUMNS).single();
    if (error || !data) return unavailable();
    return res.json({ success: true, token, tokenInfo: publicRow(data), notice: 'Store this token now. It is shown only once and cannot be retrieved later.' });
  } catch {
    return unavailable();
  }
}
