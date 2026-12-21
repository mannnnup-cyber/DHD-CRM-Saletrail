import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';

// WP-SEC-06: behavioural matrix for sendForwardCommand, getForwardStatus, getInsights, getGSMCalls.
// Real handler + real gates run; only the Supabase SDK (in-memory) is faked.
const h = vi.hoisted(() => {
  process.env.SUPABASE_PROJECT_URL = 'http://localhost:54321';
  process.env.SUPABASE_SECRET_KEY = 'synthetic-secret-key';
  process.env.SUPABASE_ANON_KEY = 'synthetic-anon-key';
  return { tables: {} as Record<string, any[]>, writes: [] as string[], repFilters: [] as any[],
    sessions: { 'sess-owner': 'u-owner', 'sess-manager': 'u-manager', 'sess-rep': 'u-rep', 'sess-rep2': 'u-rep2', 'sess-norep': 'u-norep' } as Record<string, string> };
});
vi.mock('@supabase/supabase-js', () => {
  function builder(table: string): any {
    let op = 'select', payload: any;
    const filters: ((r: any) => boolean)[] = [];
    const run = () => {
      const rows = (h.tables[table] ??= []);
      if (op === 'insert') { h.writes.push(table); const row = { id: crypto.randomUUID(), ...payload }; rows.push(row); return { data: row, error: null }; }
      const hit = rows.filter(r => filters.every(f => f(r)));
      if (op === 'update') { if (table !== 'device_tokens') h.writes.push(table); hit.forEach(r => Object.assign(r, payload)); return { data: null, error: null }; }
      return { data: hit, error: null, count: hit.length };
    };
    const p: any = {
      select: () => p, insert: (v: any) => { op = 'insert'; payload = v; return p; }, update: (v: any) => { op = 'update'; payload = v; return p; },
      eq: (c: string, v: any) => { if (table === 'cellular_calls' && c === 'rep_phone') h.repFilters.push(v); filters.push(r => r[c] === v); return p; },
      neq: (c: string, v: any) => { filters.push(r => r[c] !== v); return p; },
      gt: () => p, gte: () => p, lt: () => p, not: () => p, in: () => p, ilike: () => p, or: () => p, order: () => p, range: () => p, limit: () => p, is: () => p,
      maybeSingle: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null }; },
      single: async () => { const r = run(); return { data: Array.isArray(r.data) ? r.data[0] ?? null : r.data, error: null }; },
      then: (ok: any, bad: any) => Promise.resolve().then(run).then(ok, bad),
    };
    return p;
  }
  return { createClient: () => ({
    auth: { getUser: async (t: string) => (h.sessions[t] ? { data: { user: { id: h.sessions[t] } }, error: null } : { data: { user: null }, error: { message: 'bad' } }) },
    from: (t: string) => builder(t) }) };
});

import whatsapp from '../api/whatsapp';
import { hashDeviceToken } from '../src/lib/device-auth';

const P1 = '18765550100', P2 = '18765550199';
const res = () => { const r: any = { code: 200, payload: undefined, headers: {} as any, setHeader(k: string, v: string) { r.headers[k] = v; }, status(c: number) { r.code = c; return r; }, json(p: any) { r.payload = p; return r; }, end() { return r; } }; return r; };
let logs: string[] = [];
const spies: any[] = [];
function seedToken(opts: { phone?: string | null; revoked?: boolean } = {}) {
  const raw = 'dht_' + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  const id = crypto.randomUUID();
  h.tables.device_tokens.push({ id, device_phone: opts.phone === undefined ? P1 : opts.phone, token_hash: hashDeviceToken(raw), last_used_at: new Date().toISOString(), revoked_at: opts.revoked ? new Date().toISOString() : null });
  return { raw, id };
}
beforeEach(() => {
  h.tables = {
    device_tokens: [], device_commands: [
      { id: 'c1', device_phone: P1, status: 'pending', created_at: '2026-01-02' },
      { id: 'c2', device_phone: P2, status: 'pending', created_at: '2026-01-01' }],
    devices: [{ device_id: 'd1', phone_number: P1, user_id: 'u-rep', is_active: true }, { device_id: 'd2', phone_number: P2, user_id: 'u-rep2', is_active: true }],
    cellular_calls: [],
    user_profiles: [
      { id: 'u-owner', email: 'o@x.test', role: 'owner', is_active: true }, { id: 'u-manager', email: 'm@x.test', role: 'manager', is_active: true },
      { id: 'u-rep', email: 'r@x.test', role: 'sales_rep', is_active: true }, { id: 'u-rep2', email: 'r2@x.test', role: 'sales_rep', is_active: true },
      { id: 'u-norep', email: 'n@x.test', role: 'sales_rep', is_active: true }],
  };
  h.writes = []; h.repFilters = []; logs = []; delete process.env.DEVICE_TOKEN_ENFORCE;
  for (const m of ['log', 'warn', 'error', 'info', 'debug'] as const) spies.push(vi.spyOn(console, m).mockImplementation((...a: any[]) => { logs.push(a.map(String).join(' ')); }));
});
afterEach(() => { spies.splice(0).forEach(s => s.mockRestore()); });

const bearer = (s?: string) => (s === undefined ? {} : { authorization: 'Bearer ' + s });
async function send(auth?: string, body: any = { devicePhone: P1, command: 'forward_enable', targetNumber: '+1 (876) 555-0111', simSlot: 0 }, extra: any = {}) {
  const r = res(); await whatsapp({ method: 'POST', query: { action: 'sendForwardCommand' }, body, headers: { ...bearer(auth), ...extra } } as any, r); return r;
}
async function status(auth?: string, phone?: string) {
  const r = res(); await whatsapp({ method: 'GET', query: { action: 'getForwardStatus', ...(phone ? { phone } : {}) }, headers: bearer(auth) } as any, r); return r;
}
async function insights(auth?: string, phone: string = P1) {
  const r = res(); await whatsapp({ method: 'GET', query: { action: 'getInsights', phone }, headers: bearer(auth) } as any, r); return r;
}
async function gsm(auth?: string, rep?: string) {
  const r = res(); await whatsapp({ method: 'GET', query: { action: 'getGSMCalls', ...(rep ? { rep } : {}) }, headers: bearer(auth) } as any, r); return r;
}

describe('sendForwardCommand', () => {
  it('anonymous is 401 in BOTH modes and writes nothing', async () => {
    for (const m of [undefined, 'true']) { if (m) process.env.DEVICE_TOKEN_ENFORCE = m; else delete process.env.DEVICE_TOKEN_ENFORCE; const r = await send(); expect(r.code).toBe(401); expect(h.writes).toEqual([]); }
  });
  it('rep session is 403, manager and owner succeed', async () => {
    expect((await send('sess-rep')).code).toBe(403); expect(h.writes).toEqual([]);
    for (const s of ['sess-manager', 'sess-owner']) { const r = await send(s); expect(r.code).toBe(200); expect(r.payload.success).toBe(true); }
  });
  it('invalid session and garbage credentials are 401', async () => {
    for (const s of ['nope', 'dht_' + 'A'.repeat(43)]) expect((await send(s)).code).toBe(401);
    expect(h.writes).toEqual([]);
  });
  it('device token bound to the target phone works; wrong phone 403; revoked 401; unbound 403', async () => {
    expect((await send(seedToken().raw)).payload.success).toBe(true);
    expect((await send(seedToken().raw, { devicePhone: P2, command: 'verify_status' })).code).toBe(403);
    expect((await send(seedToken({ revoked: true }).raw)).code).toBe(401);
    expect((await send(seedToken({ phone: null }).raw)).code).toBe(403);
  });
  it('validates the forwarding target number (no USSD, letters or short numbers)', async () => {
    for (const t of ['*21*5551234#', 'abc', '12345', '+1876555011122223333', '123;456']) {
      h.writes = []; const r = await send('sess-owner', { devicePhone: P1, command: 'forward_enable', targetNumber: t }); expect(r.code, t).toBe(400); expect(h.writes, t).toEqual([]);
    }
    expect((await send('sess-owner', { devicePhone: P1, command: 'forward_enable', targetNumber: '876-555-0111' })).code).toBe(200);
  });
  it('records a server-verified issuer and ignores a spoofed x-user-email; logs ids without PII', async () => {
    await send('sess-manager', undefined, { 'x-user-email': 'spoof@evil.test' });
    expect(h.tables.device_commands.at(-1).created_by).toBe('m@x.test');
    const t = seedToken(); await send(t.raw, undefined, { 'x-user-email': 'spoof@evil.test' });
    expect(h.tables.device_commands.at(-1).created_by).toBe('device:' + t.id);
    expect(logs.filter(l => l.includes('[forward-command]'))).toEqual(['[forward-command] issued by user=u-manager', `[forward-command] issued by device=${t.id}`]);
    expect(logs.join('\n')).not.toMatch(/x\.test|555/);
  });
});

describe('getForwardStatus', () => {
  it('session: owner/manager see all, rep sees only own phone, inactive profile refused', async () => {
    expect(Object.keys((await status('sess-owner')).payload.forwardStatus).sort()).toEqual([P1, P2]);
    expect(Object.keys((await status('sess-manager')).payload.forwardStatus).sort()).toEqual([P1, P2]);
    expect(Object.keys((await status('sess-rep')).payload.forwardStatus)).toEqual([P1]);
    expect(Object.keys((await status('sess-norep')).payload.forwardStatus)).toEqual([]);
    h.tables.user_profiles[2].is_active = false; expect((await status('sess-rep')).code).toBe(403);
  });
  it('device token: own phone only, filtered response; wrong phone 403; revoked/invalid 401; no phone 403', async () => {
    const ok = await status(seedToken().raw, P1); expect(ok.code).toBe(200); expect(Object.keys(ok.payload.forwardStatus)).toEqual([P1]);
    expect((await status(seedToken().raw, P2)).code).toBe(403);
    expect((await status(seedToken().raw)).code).toBe(403);
    expect((await status(seedToken({ revoked: true }).raw, P1)).code).toBe(401);
    expect((await status('dht_' + 'B'.repeat(43), P1)).code).toBe(401);
  });
  it('anonymous: 401 without a phone; with a phone allowed+counted only while enforcement is off, filtered to that phone', async () => {
    expect((await status()).code).toBe(401);
    const ok = await status(undefined, P1); expect(ok.code).toBe(200); expect(Object.keys(ok.payload.forwardStatus)).toEqual([P1]);
    expect(logs).toContain('[device-auth] unauthenticated device call action=getForwardStatus');
    process.env.DEVICE_TOKEN_ENFORCE = 'true'; expect((await status(undefined, P1)).code).toBe(401);
  });
});

describe('getInsights', () => {
  it('rep own phone ok, other phone 403, manager/owner any', async () => {
    expect((await insights('sess-rep', P1)).code).toBe(200);
    expect((await insights('sess-rep', P2)).code).toBe(403);
    expect((await insights('sess-manager', P2)).code).toBe(200); expect((await insights('sess-owner', P2)).code).toBe(200);
  });
  it('device token matching phone ok; wrong phone 403; revoked and invalid 401', async () => {
    expect((await insights(seedToken().raw, P1)).code).toBe(200);
    expect((await insights(seedToken().raw, P2)).code).toBe(403);
    expect((await insights(seedToken({ revoked: true }).raw, P1)).code).toBe(401);
    expect((await insights('dht_' + 'C'.repeat(43), P1)).code).toBe(401);
  });
  it('anonymous: allowed+counted while enforcement is off, 401 when on', async () => {
    expect((await insights(undefined)).code).toBe(200);
    expect(logs).toContain('[device-auth] unauthenticated device call action=getInsights');
    process.env.DEVICE_TOKEN_ENFORCE = 'true'; expect((await insights(undefined)).code).toBe(401);
  });
});

describe('getGSMCalls', () => {
  it('anonymous is 401 in both modes; device token (even valid) is 401; bad session 401', async () => {
    for (const m of [undefined, 'true']) { if (m) process.env.DEVICE_TOKEN_ENFORCE = m; else delete process.env.DEVICE_TOKEN_ENFORCE; expect((await gsm()).code).toBe(401); }
    expect((await gsm(seedToken().raw)).code).toBe(401);
    expect((await gsm('nope')).code).toBe(401);
  });
  it('rep is forced to own rep_phone (even when asking for another or all); no device -> 403', async () => {
    for (const rep of [undefined, 'all', P2]) { h.repFilters = []; const r = await gsm('sess-rep', rep); expect(r.code).toBe(200); expect(new Set(h.repFilters)).toEqual(new Set([P1])); }
    expect((await gsm('sess-norep')).code).toBe(403);
  });
  it('manager and owner are unrestricted and may filter by any rep', async () => {
    for (const s of ['sess-manager', 'sess-owner']) { h.repFilters = []; expect((await gsm(s)).code).toBe(200); expect(h.repFilters).toEqual([]); }
    h.repFilters = []; await gsm('sess-manager', P2); expect(new Set(h.repFilters)).toEqual(new Set([P2]));
  });
});

describe('wiring and mutation guards', () => {
  const src = (f: string) => fs.readFileSync(f, 'utf8');
  it('the handler gates all four actions before the switch and adds no api file', () => {
    const w = src('api/whatsapp.ts');
    const at = w.indexOf('gateDeviceEndpoint(req, res, configurationAction)');
    expect(at).toBeGreaterThan(0);
    expect(at).toBeLessThan(w.indexOf('switch ('));
    expect(fs.readdirSync('api').filter(f => f.endsWith('.ts')).length).toBe(16); // unchanged from the PR #49 base (no new api file)
  });
  it('SPA sends authHeaders() on the four calls', () => {
    const c = src('src/pages/CallLogs.tsx'), s = src('src/pages/Settings.tsx');
    expect(c).toContain('fetch(`/api/whatsapp?${params}`, { headers: authHeaders() })');
    expect(s.split("action=getForwardStatus', { headers: authHeaders() }").length - 1).toBe(2);
    expect(s.split("action=sendForwardCommand', {\n        method: 'POST',\n        headers: { 'Content-Type': 'application/json', ...authHeaders() }").length - 1).toBe(2);
  });
  // Source-level mutation guards: weakening any gate line fails this suite.
  const g = src('src/lib/device-endpoint-auth.ts');
  it.each([
    ['sendForwardCommand anonymous rejected', "if (action === 'sendForwardCommand') return fail(res, 401, 'Authentication required');"],
    ['sendForwardCommand needs manager roles', "action === 'sendForwardCommand' ? MANAGER_ROLES : undefined"],
    ['token must be bound and match phone', 'if (!v.devicePhone || digitsOnly(claimed) !== v.devicePhone)'],
    ['bad token is 401', "return fail(res, 401, 'Invalid device credential')"],
    ['enforce rejects anonymous reads', "deviceAuthMode() === 'enforce' || !phone"],
    ['getGSMCalls is session only', 'const caller = await authenticateRequest(req, res);'],
    ['rep filter forced', 'req.query.rep = phones.find'],
    ['target format', 'const TARGET_RE = /^\\+?\\d{7,15}$/;'],
    ['issuer overwritten', "req.headers['x-user-email'] = caller.email"],
  ])('mutation guard: %s', (_n, text) => { expect(g).toContain(text); });
});
