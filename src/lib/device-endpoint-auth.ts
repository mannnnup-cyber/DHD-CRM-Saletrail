import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticateRequest, MANAGER_ROLES, type ApiCaller } from './api-auth.js';
import { deviceAuthMode, digitsOnly, serverClient, verifyDeviceToken } from './device-auth.js';

// WP-SEC-06: gate for the four formerly anonymous companion/web actions in api/whatsapp.ts. Called once at the
// top of the handler (the case bodies are pinned to the baseline by tests/settings-scope.test.ts), so any
// per-caller narrowing is done by normalising req.query / req.headers or by wrapping res.json here.
// Nothing here logs a token, hash, phone number, email or IP address.
export const DEVICE_ENDPOINT_ACTIONS = ['sendForwardCommand', 'getForwardStatus', 'getInsights', 'getGSMCalls'] as const;
const TARGET_RE = /^\+?\d{7,15}$/;
const DEVICE_PREFIX = 'dht_';

const one = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);
const fail = (res: VercelResponse, code: number, error: string) => { res.status(code).json({ success: false, error }); return false; };

/** Phones of the devices registered to this user, as stored. */
async function repPhones(userId: string): Promise<string[] | null> {
  const db = serverClient();
  if (!db) return null;
  const { data, error } = await db.from('devices').select('phone_number, user_id, is_active').eq('user_id', userId);
  if (error) return null;
  return (data || []).filter((d: any) => d.is_active !== false && d.phone_number).map((d: any) => String(d.phone_number));
}

/** Restrict a getForwardStatus response (map keyed by device phone) to the allowed phones. */
function filterForwardStatus(res: VercelResponse, allowed: string[]) {
  const json = res.json.bind(res);
  (res as any).json = (payload: any) => {
    if (payload && payload.forwardStatus && typeof payload.forwardStatus === 'object') {
      const kept: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(payload.forwardStatus)) if (allowed.includes(digitsOnly(k))) kept[k] = v;
      return json({ ...payload, forwardStatus: kept });
    }
    return json(payload);
  };
}

const isDeviceCredential = (req: VercelRequest) => {
  const h = req.headers?.authorization;
  return typeof h === 'string' && h.startsWith('Bearer ' + DEVICE_PREFIX);
};

/** Returns false after writing the response. */
export async function gateDeviceEndpoint(req: VercelRequest, res: VercelResponse, action: string): Promise<boolean> {
  res.setHeader('Cache-Control', 'private, no-store');
  const hasAuth = req.headers?.authorization !== undefined && req.headers?.authorization !== '';
  if (!paramsAreWellFormed(req, action)) return fail(res, 400, 'Invalid request parameters');
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};

  // getGSMCalls: session only, explicitly: no anonymous or device-token path exists for it, enforcement on or off.
  if (action === 'getGSMCalls') {
    const caller = await authenticateRequest(req, res);
    if (!caller) return false;
    if (MANAGER_ROLES.includes(caller.role)) return true;
    const phones = await repPhones(caller.userId);
    if (phones === null) return fail(res, 503, 'Authentication is temporarily unavailable');
    if (phones.length === 0) return fail(res, 403, 'No device is assigned to this account');
    // Rep filter is forced to one of the rep's own stored phones (the case matches rep_phone with eq()).
    const asked = digitsOnly(one(req.query.rep));
    req.query.rep = phones.find(p => digitsOnly(p) === asked) ?? phones[0];
    return true;
  }

  // Device-token path (valid or invalid token is decided here; session JWTs fall through).
  if (isDeviceCredential(req)) {
    const v = await verifyDeviceToken(req);
    if (!v.ok) {
      if ((v as { reason: string }).reason === 'unavailable') return fail(res, 503, 'Authentication is temporarily unavailable');
      console.warn(`[device-auth] rejected device credential action=${action}`);
      return fail(res, 401, 'Invalid device credential');
    }
    const claimed = action === 'sendForwardCommand' ? body.devicePhone : one(req.query.phone);
    if (!v.devicePhone || digitsOnly(claimed) !== v.devicePhone) return fail(res, 403, 'Device credential is not valid for this device');
    if (action === 'sendForwardCommand') {
      if (!validForward(body, res)) return false;
      req.headers['x-user-email'] = `device:${v.deviceId}`;
      console.info(`[forward-command] issued by device=${v.deviceId}`);
    }
    if (action === 'getForwardStatus') filterForwardStatus(res, [v.devicePhone]);
    return true;
  }

  // Session path.
  if (hasAuth) {
    const caller: ApiCaller | null = await authenticateRequest(req, res, action === 'sendForwardCommand' ? MANAGER_ROLES : undefined);
    if (!caller) return false;
    if (action === 'sendForwardCommand') {
      if (!validForward(body, res)) return false;
      req.headers['x-user-email'] = caller.email; // server-verified; replaces the spoofable client header
      console.info(`[forward-command] issued by user=${caller.userId}`);
      return true;
    }
    if (MANAGER_ROLES.includes(caller.role)) return true;
    const stored = await repPhones(caller.userId);
    if (stored === null) return fail(res, 503, 'Authentication is temporarily unavailable');
    const phones = stored.map(digitsOnly);
    if (action === 'getInsights') {
      if (!phones.includes(digitsOnly(one(req.query.phone)))) return fail(res, 403, 'Not permitted for this phone');
      return true;
    }
    filterForwardStatus(res, phones);
    return true;
  }

  // No credential. sendForwardCommand is never anonymous. The two read actions are tolerated only while
  // DEVICE_TOKEN_ENFORCE is off, only when the call names a phone (companion-originated), and are counted.
  if (action === 'sendForwardCommand') return fail(res, 401, 'Authentication required');
  const phone = digitsOnly(one(req.query.phone));
  if (deviceAuthMode() === 'enforce' || !phone) return fail(res, 401, 'Authentication required');
  console.warn(`[device-auth] unauthenticated device call action=${action}`);
  if (action === 'getForwardStatus') filterForwardStatus(res, [phone]);
  return true;
}

const isScalar = (v: unknown) => typeof v === 'string' || typeof v === 'number';

/** Shape check: every query value of the gated actions is a single string; sendForwardCommand needs a scalar-field body. */
function paramsAreWellFormed(req: VercelRequest, action: string): boolean {
  for (const v of Object.values(req.query || {})) if (typeof v !== 'string') return false;
  if (action !== 'sendForwardCommand') return true;
  const b = req.body;
  if (!b || typeof b !== 'object' || Array.isArray(b)) return false;
  for (const k of ['devicePhone', 'command', 'targetNumber', 'simSlot']) {
    const v = (b as Record<string, unknown>)[k];
    if (v !== undefined && v !== null && !isScalar(v)) return false;
  }
  return true;
}

function validForward(body: Record<string, unknown>, res: VercelResponse): boolean {
  const hasTarget = body.targetNumber !== undefined && body.targetNumber !== null && body.targetNumber !== '';
  // Validate whenever the command enables forwarding, and whenever any command carries a target.
  if (body.command === 'forward_enable' || hasTarget) {
    const t = String(body.targetNumber ?? '').replace(/[\s().-]/g, '');
    if (!TARGET_RE.test(t)) return fail(res, 400, 'Invalid target number format');
  }
  return true;
}
