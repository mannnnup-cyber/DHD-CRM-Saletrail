import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// WP-SEC-07: strict cron proof combined with the WP-RUNNOW-01 session gate for automation run.
const h = vi.hoisted(() => {
  process.env.SUPABASE_PROJECT_URL = 'http://localhost:54321';
  process.env.SUPABASE_SECRET_KEY = 'synthetic-secret-key';
  process.env.SUPABASE_ANON_KEY = 'synthetic-anon-key';
  process.env.CRON_SECRET = 'synthetic-cron-secret';
  return {
    from: [] as string[],
    inserts: [] as { table: string; row: any }[],
    users: { 'tok-owner': 'u-owner', 'tok-manager': 'u-manager', 'tok-rep': 'u-rep' } as Record<string, string>,
    profiles: {
      'u-owner': { id: 'u-owner', email: 'o@x.test', role: 'owner', is_active: true },
      'u-manager': { id: 'u-manager', email: 'm@x.test', role: 'manager', is_active: true },
      'u-rep': { id: 'u-rep', email: 'r@x.test', role: 'rep', is_active: true },
    } as Record<string, any>,
  };
});
vi.mock('@supabase/supabase-js', () => {
  const chain = (table: string): any => {
    const eqs: Record<string, any> = {};
    const p: any = new Proxy(function () {}, {
      get(_t, prop) {
        if (prop === 'then') return (ok: any, bad: any) => Promise.resolve({ data: [], error: null, count: 0 }).then(ok, bad);
        if (prop === 'eq') return (c: string, v: any) => { eqs[c] = v; return p; };
        if (prop === 'insert') return (row: any) => { h.inserts.push({ table, row }); return p; };
        if (prop === 'maybeSingle') return async () => (table === 'user_profiles' ? { data: h.profiles[eqs.id] ?? null, error: null } : { data: null, error: null });
        return () => p;
      },
    });
    return p;
  };
  return {
    createClient: () => ({
      auth: { getUser: async (t: string) => (h.users[t] ? { data: { user: { id: h.users[t] } }, error: null } : { data: { user: null }, error: { message: 'bad' } }) },
      from: (t: string) => { h.from.push(t); return chain(t); },
      rpc: () => chain('rpc'),
    }),
  };
});
import crm from '../api/crm';

const SECRET = 'synthetic-cron-secret';
async function call(query: Record<string, string>, headers: Record<string, string> = {}) {
  const res: any = { setHeader() {}, status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn() };
  try { await (crm as any)({ method: 'GET', query, body: undefined, headers }, res); } catch { /* post-gate crash on fake data */ }
  return res.status.mock.calls[0]?.[0] as number | undefined;
}
const run = { target: 'automation', action: 'run' };
const reached = () => h.from.includes('automation_rules');
const owner = { authorization: 'Bearer tok-owner' };
beforeEach(() => { h.from.length = 0; process.env.CRON_SECRET = SECRET; });

describe('strict cron proof, secret UNSET', () => {
  beforeEach(() => { delete process.env.CRON_SECRET; });
  it('no session -> 401, automation not reached (no lenient open path)', async () => {
    expect(await call(run)).toBe(401);
    expect(await call(run, { authorization: 'Bearer anything' })).toBe(401);
    expect(await call(run, { 'x-cron-secret': 'anything' })).toBe(401);
    expect(await call({ ...run, secret: 'anything' })).toBe(401);
    expect(await call({ ...run, secret: '' })).toBe(401);
    expect(await call(run, { authorization: 'Bearer ' })).toBe(401);
    expect(reached()).toBe(false);
  });
  it('owner and manager sessions still run (Run now keeps working)', async () => {
    expect(await call(run, owner)).not.toBe(401);
    expect(reached()).toBe(true);
    h.from.length = 0;
    await call(run, { authorization: 'Bearer tok-manager' });
    expect(reached()).toBe(true);
  });
  it('rep session -> 403', async () => {
    expect(await call(run, { authorization: 'Bearer tok-rep' })).toBe(403);
    expect(reached()).toBe(false);
  });
});

describe('strict cron proof, secret set', () => {
  it('valid proof (Bearer, x-cron-secret, ?secret=) runs without a session lookup', async () => {
    for (const [q, hd] of [[run, { authorization: `Bearer ${SECRET}` }], [run, { 'x-cron-secret': SECRET }], [{ ...run, secret: SECRET }, {}]] as const) {
      h.from.length = 0;
      await call({ ...q }, { ...hd });
      expect(reached()).toBe(true);
      expect(h.from).not.toContain('user_profiles');
    }
  });
  it('wrong or missing proof falls through to the session gate', async () => {
    expect(await call(run, { authorization: 'Bearer wrong' })).toBe(401);
    expect(await call(run, { 'x-cron-secret': 'wrong' })).toBe(401);
    expect(await call(run)).toBe(401);
    expect(reached()).toBe(false);
    expect(await call(run, { ...owner, 'x-cron-secret': 'wrong' })).not.toBe(401);
    expect(reached()).toBe(true);
  });
  it('proof never unlocks any other action (no session -> 401, nothing queried)', async () => {
    const others = [
      { target: 'automation', action: 'getStatus' }, { target: 'automation', action: 'toggleRule' },
      { target: 'opportunities', action: 'dismiss' }, { target: 'opportunities' }, {}, { target: 'contacts' },
    ];
    for (const q of others) {
      for (const hd of [{ authorization: `Bearer ${SECRET}` }, { 'x-cron-secret': SECRET }]) {
        expect(await call(q, hd)).toBe(401);
      }
      expect(await call({ ...q, secret: SECRET })).toBe(401);
    }
    expect(h.from).toEqual([]);
  });
});

describe('source guards', () => {
  const src = readFileSync(join(__dirname, '..', 'api/crm.ts'), 'utf8');
  it('cron proof is strict, never lenient, and the session path remains', () => {
    expect(src).toMatch(/verifyCron\(\{[^}]*mode: 'strict'/s);
    expect(src).not.toMatch(/mode: 'lenient'/);
    expect(src).toContain('authenticateRequest(req, res, managerOnly');
  });
});

// QA/security B3: a VALID proof with action=run on a NON-automation target must not bypass the session gate.
describe('proof scope: target must be automation', () => {
  it('valid proof + action=run on other targets and no session => 401', async () => {
    // analyze is gated separately by #46 (still open on this #49 base), so it is not listed here.
    for (const target of ['team', 'ops', 'leads', 'contacts']) {
      expect(await call({ target, action: 'run' }, { authorization: `Bearer ${SECRET}` }), target).toBe(401);
      expect(await call({ target, action: 'run', secret: SECRET }), target).toBe(401);
    }
  });
});
