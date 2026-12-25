import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// WP-SEC-05: behavioural tests for per-device bearer tokens. The real handlers, the real device-auth and
// api-auth modules run; only the Supabase SDK (in-memory tables), formidable and the network are faked.
const h = vi.hoisted(() => {
  process.env.SUPABASE_PROJECT_URL = 'http://localhost:54321';
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';
  process.env.SUPABASE_SECRET_KEY = 'synthetic-secret-key';
  process.env.SUPABASE_ANON_KEY = 'synthetic-anon-key';
  return {
    tables: {} as Record<string, any[]>,
    touched: [] as string[],
    writes: [] as string[],
    failTokenUpdate: false,
    uploads: 0,
    fields: {} as Record<string, string[]>,
    files: {} as Record<string, any[]>,
    parsed: 0,
    sessions: { 'sess-owner': 'u-owner', 'sess-manager': 'u-manager', 'sess-rep': 'u-rep' } as Record<string, string>,
    timingSafeEqual: vi.fn(),
  };
});

vi.mock('node:crypto', async importOriginal => {
  const real = await importOriginal<typeof import('node:crypto')>();
  h.timingSafeEqual.mockImplementation(real.timingSafeEqual);
  return { ...real, default: real, timingSafeEqual: h.timingSafeEqual };
});
vi.mock('formidable', () => ({ default: () => ({ parse: (_req: any, cb: any) => { h.parsed++; cb(null, h.fields, h.files); } }) }));
vi.mock('@supabase/supabase-js', () => {
  function builder(table: string): any {
    let op = 'select', payload: any, returning = false, head = false;
    const filters: ((r: any) => boolean)[] = [];
    const orders: [string, boolean][] = [];
    let lim: number | undefined;
    // PostgREST semantics: .single()/.maybeSingle() error when more than one row comes back.
    const one = (r: any) => {
      let d = Array.isArray(r.data) ? [...r.data] : r.data;
      if (Array.isArray(d)) {
        for (const [c, asc] of [...orders].reverse()) d.sort((a: any, b: any) => ((a[c] ?? '') < (b[c] ?? '') ? -1 : (a[c] ?? '') > (b[c] ?? '') ? 1 : 0) * (asc ? 1 : -1));
        if (lim !== undefined) d = d.slice(0, lim);
        if (d.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } };
        d = d[0] ?? null;
      }
      return { data: d, error: null };
    };
    const rows = () => (h.tables[table] ??= []);
    const run = () => {
      h.touched.push(table);
      if (op === 'insert') {
        h.writes.push(table);
        const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), last_used_at: null, revoked_at: null, ...payload };
        rows().push(row);
        return { data: returning ? row : null, error: null };
      }
      const hit = rows().filter(r => filters.every(f => f(r)));
      if (op === 'update') {
        h.writes.push(table);
        if (table === 'device_tokens' && 'last_used_at' in payload && h.failTokenUpdate) throw new Error('db down');
        hit.forEach(r => Object.assign(r, payload));
        return { data: null, error: null };
      }
      if (op === 'upsert') { h.writes.push(table); return { data: null, error: null }; }
      return { data: head ? null : hit, error: null, count: hit.length };
    };
    const p: any = {
      select: (_c?: string, o?: any) => { if (op === 'insert') returning = true; if (o?.head) head = true; return p; },
      insert: (v: any) => { op = 'insert'; payload = v; return p; },
      update: (v: any) => { op = 'update'; payload = v; return p; },
      upsert: () => { op = 'upsert'; return p; },
      eq: (c: string, v: any) => { filters.push(r => r[c] === v); return p; },
      neq: () => p, ilike: () => p, gte: () => p, lte: () => p, or: () => p,
      order: (c: string, o?: any) => { orders.push([c, o?.ascending !== false]); return p; },
      limit: (n: number) => { lim = n; return p; },
      is: (c: string, v: any) => { filters.push(r => (v === null ? r[c] == null : r[c] === v)); return p; },
      maybeSingle: async () => one(run()),
      single: async () => one(run()),
      then: (ok: any, bad: any) => Promise.resolve().then(run).then(ok, bad),
    };
    return p;
  }
  return {
    createClient: () => ({
      auth: { getUser: async (t: string) => (h.sessions[t] ? { data: { user: { id: h.sessions[t] } }, error: null } : { data: { user: null }, error: { message: 'bad' } }) },
      from: (t: string) => builder(t),
      storage: { from: () => ({ upload: async (p: string) => { h.uploads++; return { data: { path: p }, error: null }; }, download: async () => ({ data: null, error: { message: 'n/a' } }) }) },
    }),
  };
});

import whatsapp from '../api/whatsapp';
import recordings from '../api/recordings';
import { deviceAuthMode, hashDeviceToken } from '../src/lib/device-auth';

const PHONE = '18765550100', OTHER = '18765550199';
function res() {
  const r: any = { code: 200, payload: undefined, headers: {} as any, setHeader(k: string, v: string) { r.headers[k] = v; }, status(c: number) { r.code = c; return r; }, json(p: any) { r.payload = p; return r; }, end() { return r; } };
  return r;
}
const logs: string[] = [];
const spies: any[] = [];
function seedToken(opts: { phone?: string | null; revoked?: boolean; raw?: string; lastUsed?: string | null } = {}) {
  const raw = opts.raw ?? 'dht_' + Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
  h.tables.device_tokens.push({ id: crypto.randomUUID(), label: 'Phone', device_phone: opts.phone ?? null, token_hash: hashDeviceToken(raw), token_prefix: raw.slice(0, 8), created_by: 'u-owner', created_at: new Date().toISOString(), last_used_at: opts.lastUsed ?? null, revoked_at: opts.revoked ? new Date().toISOString() : null });
  return raw;
}
beforeEach(() => {
  h.tables = {
    device_tokens: [], device_commands: [
      { id: 'cmd-own', device_phone: PHONE, status: 'pending', created_at: '2026-01-01' },
      { id: 'cmd-other', device_phone: OTHER, status: 'pending', created_at: '2026-01-02' },
    ],
    user_profiles: [
      { id: 'u-owner', email: 'o@x.test', role: 'owner', is_active: true },
      { id: 'u-manager', email: 'm@x.test', role: 'manager', is_active: true },
      { id: 'u-rep', email: 'r@x.test', role: 'sales_rep', is_active: true },
    ],
  };
  h.touched = []; h.writes = []; h.failTokenUpdate = false; h.uploads = 0; h.parsed = 0; logs.length = 0;
  h.fields = { phone_number: ['18761112222'], timestamp_ms: ['1700000000000'], device_phone: [PHONE], filename: ['a.m4a'], duration_ms: ['5000'] };
  h.timingSafeEqual.mockClear();
  delete process.env.DEVICE_TOKEN_ENFORCE;
  for (const m of ['log', 'warn', 'error', 'info', 'debug'] as const) spies.push(vi.spyOn(console, m).mockImplementation((...a: any[]) => { logs.push(a.map(String).join(' ')); }));
});
afterEach(() => { spies.splice(0).forEach(s => s.mockRestore()); });

const tmpFiles: string[] = [];
function uploadFile() {
  const f = path.join(os.tmpdir(), `dht-test-${crypto.randomUUID()}.m4a`);
  fs.writeFileSync(f, 'audio'); tmpFiles.push(f);
  h.files = { file: [{ filepath: f, originalFilename: 'a.m4a' }] };
  return f;
}
afterEach(() => { for (const f of tmpFiles.splice(0)) try { fs.unlinkSync(f); } catch { /* gone */ } });

type Call = { name: string; run: (auth?: string) => Promise<any>; touchesAfterGate: string[] };
const hdr = (a?: string) => (a === undefined ? {} : { authorization: a });
const device: Call[] = [
  { name: 'addGSMCall', touchesAfterGate: ['devices'], run: async a => { const r = res(); await whatsapp({ method: 'POST', query: { action: 'addGSMCall' }, body: { calls: [], phone: PHONE }, headers: hdr(a) } as any, r); return r; } },
  { name: 'addWhatsAppCall', touchesAfterGate: ['devices', 'cellular_calls', 'contacts'], run: async a => { const r = res(); await whatsapp({ method: 'POST', query: { action: 'addWhatsAppCall' }, body: { callerName: 'x', callType: 'WHATSAPP_INCOMING', durationSeconds: 5, timestamp: 1700000000000, devicePhone: PHONE }, headers: hdr(a) } as any, r); return r; } },
  { name: 'getDeviceCommands', touchesAfterGate: ['device_commands'], run: async a => { const r = res(); await whatsapp({ method: 'GET', query: { action: 'getDeviceCommands', phone: PHONE }, body: undefined, headers: hdr(a) } as any, r); return r; } },
  { name: 'ackCommand', touchesAfterGate: ['device_commands'], run: async a => { const r = res(); await whatsapp({ method: 'POST', query: { action: 'ackCommand' }, body: { commandId: 'cmd-own', status: 'done' }, headers: hdr(a) } as any, r); return r; } },
  { name: 'uploadRecording', touchesAfterGate: ['app_settings'], run: async a => { uploadFile(); const r = res(); await recordings({ method: 'POST', query: { action: 'uploadRecording' }, headers: hdr(a) } as any, r); return r; } },
];
const gated = (r: any) => r.code === 401 || r.code === 403 || r.code === 503;
const nonTokenTouches = () => h.touched.filter(t => t !== 'device_tokens');

describe.each(device)('device action $name', c => {
  it('valid token proceeds in both modes (guard: a good credential is never refused)', async () => {
    for (const mode of [undefined, 'true']) {
      if (mode) process.env.DEVICE_TOKEN_ENFORCE = mode; else delete process.env.DEVICE_TOKEN_ENFORCE;
      h.touched = [];
      const r = await c.run('Bearer ' + seedToken());
      expect(gated(r), `${c.name} mode=${mode} code=${r.code}`).toBe(false);
      expect(nonTokenTouches().length).toBeGreaterThan(0);
    }
  });
  it.each([
    ['unknown', () => 'Bearer dht_' + 'A'.repeat(43)],
    ['revoked', () => 'Bearer ' + seedToken({ revoked: true })],
    ['no dht_ prefix', () => 'Bearer ' + 'B'.repeat(43)],
    ['wrong scheme', () => 'Basic ' + 'dXNlcjpwdw=='],
    ['a user session JWT', () => 'Bearer sess-owner'],
  ])('%s credential is 401 in BOTH modes and touches nothing else (guard: presented-but-bad is never accepted)', async (_n, make) => {
    for (const mode of [undefined, 'true']) {
      if (mode) process.env.DEVICE_TOKEN_ENFORCE = mode; else delete process.env.DEVICE_TOKEN_ENFORCE;
      h.touched = []; h.parsed = 0; h.uploads = 0;
      const r = await c.run(make());
      expect(r.code).toBe(401);
      expect(nonTokenTouches()).toEqual([]);
      expect(h.parsed).toBe(0);
      expect(h.writes).toEqual([]);
    }
  });
  it('missing token: allowed and counted while enforce is off, 401 and untouched when on (guard: enforce flag and log counter)', async () => {
    const off = await c.run(undefined);
    expect(gated(off)).toBe(false);
    expect(logs.filter(l => l === `[device-auth] unauthenticated device call action=${c.name}`)).toHaveLength(1);
    h.touched = []; h.parsed = 0;
    process.env.DEVICE_TOKEN_ENFORCE = 'true';
    const on = await c.run(undefined);
    expect(on.code).toBe(401);
    expect(nonTokenTouches()).toEqual([]);
    expect(h.parsed).toBe(0);
  });
  it('enforcement is strictly the string "true"', async () => {
    for (const v of ['TRUE', '1', 'yes', ' true', 'true ', '']) { process.env.DEVICE_TOKEN_ENFORCE = v; expect(deviceAuthMode(), v).toBe('log'); expect(gated(await c.run(undefined)), v).toBe(false); }
    process.env.DEVICE_TOKEN_ENFORCE = 'true'; expect(deviceAuthMode()).toBe('enforce');
  });
});

describe('device_phone binding', () => {
  it('bound token works for its own phone in any formatting and is 403 for another phone', async () => {
    const tok = 'Bearer ' + seedToken({ phone: PHONE });
    // own phone passes for the call types that carry it
    for (const c of device.filter(d => d.name !== 'uploadRecording')) expect(gated(await c.run(tok)), c.name).toBe(false);
    const fmt = res();
    await whatsapp({ method: 'GET', query: { action: 'getDeviceCommands', phone: '+1 (876) 555-0100' }, headers: { authorization: tok } } as any, fmt);
    expect(fmt.code).toBe(200);
    // another phone is refused
    const calls: [string, any][] = [
      ['addGSMCall', { method: 'POST', query: { action: 'addGSMCall' }, body: { calls: [], phone: OTHER } }],
      ['addWhatsAppCall', { method: 'POST', query: { action: 'addWhatsAppCall' }, body: { callerName: 'x', devicePhone: OTHER } }],
      ['getDeviceCommands', { method: 'GET', query: { action: 'getDeviceCommands', phone: OTHER } }],
      ['ackCommand', { method: 'POST', query: { action: 'ackCommand' }, body: { commandId: 'cmd-other', status: 'done' } }],
    ];
    for (const [name, req] of calls) {
      h.writes = [];
      const r = res(); await whatsapp({ ...req, headers: { authorization: tok } } as any, r);
      expect(r.code, name).toBe(403);
      expect(h.writes, name).toEqual([]);
    }
    expect(h.tables.device_commands.find(c => c.id === 'cmd-other').status).toBe('pending');
  });
  it('bound token that omits the phone is refused rather than trusted', async () => {
    const r = res();
    await whatsapp({ method: 'POST', query: { action: 'addGSMCall' }, body: { calls: [] }, headers: { authorization: 'Bearer ' + seedToken({ phone: PHONE }) } } as any, r);
    expect(r.code).toBe(403);
  });
  it('bound ackCommand updates only its own command', async () => {
    const r = res();
    await whatsapp({ method: 'POST', query: { action: 'ackCommand' }, body: { commandId: 'cmd-own', status: 'done' }, headers: { authorization: 'Bearer ' + seedToken({ phone: PHONE }) } } as any, r);
    expect(r.code).toBe(200);
    expect(h.tables.device_commands.find(c => c.id === 'cmd-own').status).toBe('done');
  });
  it('unbound token may act for any phone', async () => {
    const r = res();
    await whatsapp({ method: 'GET', query: { action: 'getDeviceCommands', phone: OTHER }, headers: { authorization: 'Bearer ' + seedToken() } } as any, r);
    expect(r.code).toBe(200);
  });
  it('upload with a mismatched device_phone is 403, stores nothing and deletes the temp file', async () => {
    h.fields.device_phone = [OTHER];
    const f = uploadFile();
    const r = res();
    await recordings({ method: 'POST', query: { action: 'uploadRecording' }, headers: { authorization: 'Bearer ' + seedToken({ phone: PHONE }) } } as any, r);
    expect(r.code).toBe(403);
    expect(h.uploads).toBe(0);
    expect(h.writes.filter(t => t !== 'device_tokens')).toEqual([]);
    expect(fs.existsSync(f)).toBe(false);
  });
  it('upload with the matching device_phone stores the recording', async () => {
    uploadFile();
    const r = res();
    await recordings({ method: 'POST', query: { action: 'uploadRecording' }, headers: { authorization: 'Bearer ' + seedToken({ phone: PHONE }) } } as any, r);
    expect(r.code).toBe(200);
    expect(h.uploads).toBe(1);
  });
});

describe('token bookkeeping and secrecy', () => {
  it('records last_used_at, throttles repeat writes, and never fails the request when the write fails', async () => {
    const raw = seedToken();
    await device[2].run('Bearer ' + raw);
    expect(h.tables.device_tokens[0].last_used_at).toBeTruthy();
    h.writes = [];
    await device[2].run('Bearer ' + raw);
    expect(h.writes.filter(t => t === 'device_tokens')).toEqual([]); // throttled
    h.tables.device_tokens[0].last_used_at = new Date(Date.now() - 3600_000).toISOString();
    h.failTokenUpdate = true;
    const r = await device[2].run('Bearer ' + raw);
    expect(r.code).toBe(200);
  });
  it('compares hashes with crypto.timingSafeEqual, only for well-formed credentials', async () => {
    await device[2].run('Bearer ' + seedToken());
    expect(h.timingSafeEqual).toHaveBeenCalledTimes(1);
    expect(h.timingSafeEqual.mock.calls[0][0]).toHaveLength(32 * 2);
    h.timingSafeEqual.mockClear();
    await device[2].run('Bearer nonsense');
    expect(h.timingSafeEqual).not.toHaveBeenCalled();
  });
  it('never logs tokens, hashes or phone numbers across the whole matrix', async () => {
    const raw = seedToken({ phone: PHONE }); const revoked = seedToken({ revoked: true });
    for (const c of device) { await c.run('Bearer ' + raw); await c.run('Bearer ' + revoked); await c.run('Bearer dht_' + 'Z'.repeat(43)); await c.run(undefined); }
    process.env.DEVICE_TOKEN_ENFORCE = 'true';
    for (const c of device) await c.run(undefined);
    const all = logs.join('\n');
    expect(logs.some(l => l.startsWith('[device-auth]'))).toBe(true);
    for (const secret of [raw, revoked, 'Z'.repeat(43), hashDeviceToken(raw), hashDeviceToken(revoked), PHONE, OTHER]) expect(all).not.toContain(secret);
    expect(all).not.toMatch(/[0-9a-f]{64}/);
  });
  it('getForwardStatus and sendForwardCommand are NOT part of the WP-SEC-05 device set (WP-SEC-06 gates them separately, never anonymously)', async () => {
    process.env.DEVICE_TOKEN_ENFORCE = 'true';
    const r = res();
    await whatsapp({ method: 'GET', query: { action: 'getForwardStatus' }, headers: {} } as any, r);
    expect(r.code).toBe(401);
    expect(logs.some(l => l.includes('rejected unauthenticated device call'))).toBe(false);
  });
});

describe('api/recordings non-device actions need a user session', () => {
  const call = async (action: string, body: any, token?: string, method = 'POST') => { const r = res(); await recordings({ method, query: { action }, body, headers: token ? { authorization: 'Bearer ' + token } : {} } as any, r); return r; };
  it.each(['listRecordings', 'getTranscript', 'processTranscriptions', 'transcribe'])('%s is 401 without a session and a device token does not substitute', async action => {
    const body = { user_id: 'u-rep', org_id: 'o', call_id: 'c' };
    expect((await call(action, body)).code).toBe(401);
    expect((await call(action, body, seedToken())).code).toBe(401);
    expect(h.touched.filter(t => t !== 'device_tokens' && t !== 'user_profiles')).toEqual([]);
  });
  it.each(['processTranscriptions', 'transcribe'])('%s (OpenAI spend) is manager/owner only', async action => {
    h.tables.transcription_jobs = [];
    h.touched = [];
    expect((await call(action, {}, 'sess-rep')).code).toBe(403);
    expect(h.touched).not.toContain('transcription_jobs');
    expect((await call(action, {}, 'sess-manager')).code).toBe(200);
    expect((await call(action, {}, 'sess-owner')).code).toBe(200);
  });
  it('listRecordings: any session may list its own, only managers may list others', async () => {
    expect((await call('listRecordings', { user_id: 'u-rep', org_id: 'o' }, 'sess-rep')).code).toBe(200);
    expect((await call('listRecordings', { user_id: 'u-manager', org_id: 'o' }, 'sess-rep')).code).toBe(403);
    expect((await call('listRecordings', { user_id: 'u-rep', org_id: 'o' }, 'sess-manager')).code).toBe(200);
  });
  it('getTranscript: non-managers read only transcripts of their own recordings (404 otherwise), managers any', async () => {
    h.tables.audio_recordings = [{ recording_id: 'r1', call_id: 'c-own', user_id: 'u-rep' }, { recording_id: 'r2', call_id: 'c-other', user_id: 'u-manager' }];
    h.tables.call_transcripts = [{ call_id: 'c-own', text: 'mine' }, { call_id: 'c-other', text: 'theirs' }];
    const own = await call('getTranscript', { call_id: 'c-own' }, 'sess-rep');
    expect(own.code).toBe(200); expect(own.payload.transcript.text).toBe('mine');
    const other = await call('getTranscript', { call_id: 'c-other' }, 'sess-rep');
    expect(other.code).toBe(404); expect(JSON.stringify(other.payload)).not.toContain('theirs');
    expect((await call('getTranscript', { call_id: 'c-missing' }, 'sess-rep')).code).toBe(404);
    expect((await call('getTranscript', { call_id: 'c-other' }, 'sess-manager')).payload.transcript.text).toBe('theirs');
    expect((await call('getTranscript', { call_id: 'c-other' }, 'sess-owner')).code).toBe(200);
  });
  it('getTranscript: duplicate call_id rows return the latest without error and ownership still holds', async () => {
    h.tables.audio_recordings = [{ recording_id: 'r1', call_id: 'c-dup', user_id: 'u-rep' }, { recording_id: 'r2', call_id: 'c-dup-other', user_id: 'u-manager' }];
    h.tables.call_transcripts = [
      { id: 'a', call_id: 'c-dup', text: 'old', generated_at: '2026-01-01T00:00:00Z' },
      { id: 'b', call_id: 'c-dup', text: 'new', generated_at: '2026-02-01T00:00:00Z' },
      { id: 'c', call_id: 'c-dup-other', text: 'secret-1', generated_at: '2026-01-01T00:00:00Z' },
      { id: 'd', call_id: 'c-dup-other', text: 'secret-2', generated_at: '2026-01-02T00:00:00Z' },
    ];
    const own = await call('getTranscript', { call_id: 'c-dup' }, 'sess-rep');
    expect(own.code).toBe(200); expect(own.payload.transcript.text).toBe('new');
    const other = await call('getTranscript', { call_id: 'c-dup-other' }, 'sess-rep');
    expect(other.code).toBe(404); expect(JSON.stringify(other.payload)).not.toContain('secret');
    const mgr = await call('getTranscript', { call_id: 'c-dup-other' }, 'sess-manager');
    expect(mgr.code).toBe(200); expect(mgr.payload.transcript.text).toBe('secret-2');
  });
});

describe('owner-only token management', () => {
  const admin = async (action: string, token: string | undefined, body?: any, method = 'POST') => { const r = res(); await whatsapp({ method, query: { action }, body, headers: token ? { authorization: 'Bearer ' + token } : {} } as any, r); return r; };
  it('create/list/revoke reject anonymous, rep and manager callers without touching device_tokens', async () => {
    for (const [action, method, body] of [['deviceTokenCreate', 'POST', { label: 'x' }], ['deviceTokenList', 'GET', undefined], ['deviceTokenRevoke', 'POST', { id: crypto.randomUUID() }]] as const) {
      expect((await admin(action, undefined, body, method)).code, action).toBe(401);
      expect((await admin(action, 'sess-rep', body, method)).code, action).toBe(403);
      expect((await admin(action, 'sess-manager', body, method)).code, action).toBe(403);
    }
    expect(h.touched).not.toContain('device_tokens');
  });
  it('create returns the raw token once; only its SHA-256 is stored; list never exposes hash or token', async () => {
    const created = await admin('deviceTokenCreate', 'sess-owner', { label: '  Sales 1 ', devicePhone: '+1 876-555-0100' });
    expect(created.code).toBe(200);
    const raw = created.payload.token as string;
    expect(raw).toMatch(/^dht_[A-Za-z0-9_-]{43}$/);
    expect(created.payload.tokenInfo.token_prefix).toBe(raw.slice(0, 8));
    expect(JSON.stringify(created.payload.tokenInfo)).not.toContain('token_hash');
    const stored = h.tables.device_tokens[0];
    expect(stored.token_hash).toBe(createHash('sha256').update(raw).digest('hex'));
    expect(stored.label).toBe('Sales 1');
    expect(stored.device_phone).toBe(PHONE);
    expect(stored.created_by).toBe('u-owner');
    expect(JSON.stringify(h.tables)).not.toContain(raw);
    const list = await admin('deviceTokenList', 'sess-owner', undefined, 'GET');
    expect(list.code).toBe(200);
    const text = JSON.stringify(list.payload);
    expect(text).not.toContain(raw); expect(text).not.toContain(stored.token_hash); expect(text).not.toContain('token_hash');
    expect(list.payload.tokens[0]).toMatchObject({ label: 'Sales 1', token_prefix: raw.slice(0, 8), revoked_at: null });
    expect(logs.join('\n')).not.toContain(raw);
    expect(created.headers['Cache-Control']).toBe('private, no-store');
  });
  it('two creations produce different tokens', async () => {
    const a = await admin('deviceTokenCreate', 'sess-owner', { label: 'a', devicePhone: '18765550101' }), b = await admin('deviceTokenCreate', 'sess-owner', { label: 'b', devicePhone: '18765550102' });
    expect(a.payload.token).not.toBe(b.payload.token);
  });
  it('revocation takes effect on the very next device request', async () => {
    const created = await admin('deviceTokenCreate', 'sess-owner', { label: 'x', devicePhone: PHONE });
    const tok = 'Bearer ' + created.payload.token;
    expect((await device[2].run(tok)).code).toBe(200);
    expect((await admin('deviceTokenRevoke', 'sess-owner', { id: created.payload.tokenInfo.id })).code).toBe(200);
    process.env.DEVICE_TOKEN_ENFORCE = 'true';
    expect((await device[2].run(tok)).code).toBe(401);
    delete process.env.DEVICE_TOKEN_ENFORCE;
    expect((await device[2].run(tok)).code).toBe(401);
    const again = await admin('deviceTokenRevoke', 'sess-owner', { id: created.payload.tokenInfo.id });
    expect(again.code).toBe(200);
    expect((await admin('deviceTokenRevoke', 'sess-owner', { id: crypto.randomUUID() })).code).toBe(404);
  });
  it('validates input and wrong methods', async () => {
    expect((await admin('deviceTokenCreate', 'sess-owner', { label: '' })).code).toBe(400);
    expect((await admin('deviceTokenCreate', 'sess-owner', { label: 'x'.repeat(81) })).code).toBe(400);
    expect((await admin('deviceTokenCreate', 'sess-owner', { label: 'x', devicePhone: '12ab' })).code).toBe(400);
    for (const missing of [undefined, null, '', '   ', 18765550100, '123456']) expect((await admin('deviceTokenCreate', 'sess-owner', { label: 'x', devicePhone: missing })).code, String(missing)).toBe(400);
    expect((await admin('deviceTokenRevoke', 'sess-owner', { id: 'not-a-uuid' })).code).toBe(400);
    expect((await admin('deviceTokenList', 'sess-owner', undefined, 'POST')).code).toBe(405);
    expect((await admin('deviceTokenCreate', 'sess-owner', { label: 'x' }, 'GET')).code).toBe(405);
    expect(h.tables.device_tokens).toHaveLength(0);
  });
  it('refuses to create beyond the active token cap, but revoked tokens do not count', async () => {
    for (let i = 0; i < 200; i++) seedToken();
    expect((await admin('deviceTokenCreate', 'sess-owner', { label: 'x', devicePhone: PHONE })).code).toBe(409);
    h.tables.device_tokens[0].revoked_at = new Date().toISOString();
    expect((await admin('deviceTokenCreate', 'sess-owner', { label: 'x', devicePhone: PHONE })).code).toBe(200);
  });
});
