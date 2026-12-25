import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// WP-RUNNOW-01: Settings "Run now" works with an owner/manager session; cron Bearer proof stays; dismissedBy is session-derived.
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

async function call(query: Record<string, string>, headers: Record<string, string> = {}, method = 'GET', body?: any) {
  const res: any = { setHeader() {}, status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn() };
  try { await (crm as any)({ method, query, body, headers }, res); } catch { /* post-gate crash on fake data */ }
  return res.status.mock.calls[0]?.[0] as number | undefined;
}
const run = { target: 'automation', action: 'run' };
const reached = () => h.from.includes('automation_rules');
beforeEach(() => { h.from.length = 0; h.inserts.length = 0; });

describe('automation run accepts a session OR cron proof', () => {
  it('owner session runs automation with no cron secret', async () => {
    expect(await call(run, { authorization: 'Bearer tok-owner' })).not.toBe(401);
    expect(reached()).toBe(true);
  });
  it('manager session runs automation', async () => {
    await call(run, { authorization: 'Bearer tok-manager' });
    expect(reached()).toBe(true);
  });
  it('rep session -> 403, automation not reached', async () => {
    expect(await call(run, { authorization: 'Bearer tok-rep' })).toBe(403);
    expect(reached()).toBe(false);
  });
  it('anonymous / forged / wrong secret -> 401, automation not reached', async () => {
    expect(await call(run)).toBe(401);
    expect(await call(run, { authorization: 'Bearer forged' })).toBe(401);
    expect(await call(run, { 'x-cron-secret': 'wrong' })).toBe(401);
    expect(reached()).toBe(false);
  });
  it('cron Bearer secret runs without any session lookup', async () => {
    await call(run, { authorization: 'Bearer synthetic-cron-secret' });
    expect(reached()).toBe(true);
    expect(h.from).not.toContain('user_profiles');
  });
  it('x-cron-secret header still works', async () => {
    await call(run, { 'x-cron-secret': 'synthetic-cron-secret' });
    expect(reached()).toBe(true);
  });
});

describe('dismissedBy comes from the session', () => {
  const dq = { target: 'opportunities', action: 'dismiss' };
  it('ignores a spoofed dismissedBy in the body and stores the session user id', async () => {
    await call(dq, { authorization: 'Bearer tok-manager' }, 'POST', { ruleKey: 'r', sourceId: 's', dismissedBy: 'victim-user' });
    expect(h.inserts).toEqual([{ table: 'dismissed_opportunities', row: { rule_key: 'r', source_id: 's', dismissed_by: 'u-manager' } }]);
  });
  it('unauthenticated dismiss -> 401, no insert', async () => {
    expect(await call(dq, {}, 'POST', { ruleKey: 'r', sourceId: 's', dismissedBy: 'x' })).toBe(401);
    expect(h.inserts).toEqual([]);
  });
});

describe('source guards', () => {
  const src = readFileSync(join(__dirname, '..', 'api/crm.ts'), 'utf8');
  it('Settings run call sends authHeaders and no secret', () => {
    const ui = readFileSync(join(__dirname, '..', 'src/pages/Settings.tsx'), 'utf8');
    expect(ui).toContain("fetch('/api/crm?target=automation&action=run', { headers: authHeaders() })");
    expect(ui).not.toMatch(/CRON_SECRET|x-cron-secret/i);
  });
  it('handler does not read dismissedBy from the body and uses verifyCron', () => {
    expect(src).not.toMatch(/dismissedBy\s*\}\s*=\s*req\.body/);
    expect(src).toContain('verifyCron(');
  });
});
