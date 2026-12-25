import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// WP-SEC-01: every action of api/contacts.ts, api/crm.ts and api/tasks.ts is table-driven through the REAL
// authenticateRequest (src/lib/api-auth.ts). Only the Supabase SDK is faked; the fake records every table/rpc
// touch so "zero DB access before the gate" is asserted, not assumed.
const h = vi.hoisted(() => {
  process.env.SUPABASE_PROJECT_URL = 'http://localhost:54321';
  process.env.SUPABASE_SECRET_KEY = 'synthetic-secret-key';
  process.env.SUPABASE_ANON_KEY = 'synthetic-anon-key';
  process.env.CRON_SECRET = 'synthetic-cron-secret';
  return {
    from: [] as string[],
    rpc: [] as string[],
    users: {
      'tok-owner': 'u-owner', 'tok-manager': 'u-manager', 'tok-rep': 'u-rep', 'tok-salesrep': 'u-salesrep',
      'tok-inactive': 'u-inactive', 'tok-ghost': 'u-ghost',
    } as Record<string, string>,
    profiles: {
      'u-owner': { id: 'u-owner', email: 'o@x.test', role: 'owner', is_active: true },
      'u-manager': { id: 'u-manager', email: 'm@x.test', role: 'manager', is_active: true },
      'u-rep': { id: 'u-rep', email: 'r@x.test', role: 'rep', is_active: true },
      'u-salesrep': { id: 'u-salesrep', email: 's@x.test', role: 'sales_rep', is_active: true },
      'u-inactive': { id: 'u-inactive', email: 'i@x.test', role: 'owner', is_active: false },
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
        if (prop === 'maybeSingle') return async () => {
          if (table !== 'user_profiles') return { data: null, error: null };
          const pr = h.profiles[eqs.id];
          return { data: pr && (eqs.is_active === undefined || pr.is_active === eqs.is_active) ? pr : null, error: null };
        };
        return () => p;
      },
    });
    return p;
  };
  return {
    createClient: () => ({
      auth: { getUser: async (token: string) => h.users[token] ? { data: { user: { id: h.users[token] } }, error: null } : { data: { user: null }, error: { message: 'bad token' } } },
      from: (table: string) => { h.from.push(table); return chain(table); },
      rpc: () => { h.rpc.push('rpc'); return chain('rpc'); },
    }),
  };
});

import contacts from '../api/contacts';
import crm from '../api/crm';
import tasks from '../api/tasks';

type Kind = 'any' | 'manager' | 'cron' | 'open';
interface Entry { id: string; api: 'contacts' | 'crm' | 'tasks'; query: Record<string, string>; method: string; kind: Kind; body?: any; headers?: Record<string, string> }
const E = (id: string, api: Entry['api'], query: Record<string, string>, method: string, kind: Kind, extra: Partial<Entry> = {}): Entry => ({ id, api, query, method, kind, ...extra });
const U = '11111111-1111-4111-8111-111111111111';

export const matrix: Entry[] = [
  // contacts
  E('contacts list', 'contacts', {}, 'GET', 'any'),
  E('contacts get by id', 'contacts', { id: U }, 'GET', 'any'),
  E('contacts resolve', 'contacts', { action: 'resolve' }, 'POST', 'any', { body: { email: 'a@b.test' } }),
  E('contacts update', 'contacts', { action: 'update', id: U }, 'POST', 'any', { body: { notes: 'x' } }),
  E('contacts migrate', 'contacts', { action: 'migrate' }, 'POST', 'manager'),
  E('contacts findDuplicates', 'contacts', { action: 'findDuplicates' }, 'POST', 'any', { body: {} }),
  E('contacts checkBeforeEnrich', 'contacts', { action: 'checkBeforeEnrich' }, 'GET', 'any'),
  E('contacts mergeContacts', 'contacts', { action: 'mergeContacts' }, 'POST', 'manager', { body: {} }),
  E('contacts getDetectionStatus', 'contacts', { action: 'getDetectionStatus' }, 'GET', 'any'),
  E('contacts enrichContacts', 'contacts', { action: 'enrichContacts' }, 'POST', 'manager', { body: {} }),
  E('contacts previewEnrichment', 'contacts', { action: 'previewEnrichment' }, 'POST', 'manager', { body: {} }),
  E('contacts enrichLead', 'contacts', { action: 'enrichLead' }, 'POST', 'manager', { body: { companyUrl: 'http://127.0.0.1/' } }),
  E('contacts searchOrders', 'contacts', { action: 'searchOrders', email: 'a@b.test' }, 'GET', 'any'),
  E('contacts linkOrder', 'contacts', { action: 'linkOrder', id: U }, 'POST', 'any', { body: { orderId: 'o1' } }),
  E('contacts addNote', 'contacts', { action: 'addNote', id: U }, 'POST', 'any', { body: { content: 'n' } }),
  E('contacts search', 'contacts', { action: 'search', search: 'ann' }, 'GET', 'any'),
  E('contacts unknown action', 'contacts', { action: 'doesNotExist' }, 'GET', 'any'),
  E('contacts editIdentity (self-gated)', 'contacts', { action: 'editIdentity', id: U }, 'POST', 'manager', { body: { name: 'N' }, headers: { 'content-type': 'application/json' } }),
  // crm
  E('crm dashboard', 'crm', {}, 'GET', 'any'),
  E('crm opportunities', 'crm', { target: 'opportunities' }, 'GET', 'any'),
  E('crm opportunities dismiss', 'crm', { target: 'opportunities', action: 'dismiss' }, 'POST', 'any', { body: { ruleKey: 'r', sourceId: 's' } }),
  E('crm team stats', 'crm', { target: 'team', action: 'stats' }, 'GET', 'any'),
  E('crm automation getStatus', 'crm', { target: 'automation', action: 'getStatus' }, 'GET', 'any'),
  E('crm automation toggleRule', 'crm', { target: 'automation', action: 'toggleRule' }, 'POST', 'manager', { body: { ruleId: 'r', isActive: true } }),
  E('crm automation run (cron)', 'crm', { target: 'automation', action: 'run' }, 'GET', 'cron'),
  E('crm organizations linkContact', 'crm', { target: 'organizations', action: 'linkContact' }, 'POST', 'any', { body: {} }),
  E('crm organizations getOrganizations', 'crm', { target: 'organizations', action: 'getOrganizations' }, 'GET', 'any'),
  E('crm organizations getMembers', 'crm', { target: 'organizations', action: 'getMembers' }, 'GET', 'any'),
  E('crm organizations unlinkContact', 'crm', { target: 'organizations', action: 'unlinkContact' }, 'POST', 'any', { body: {} }),
  E('crm unknown target', 'crm', { target: 'doesNotExist' }, 'GET', 'any'),
  E('crm unknown automation action', 'crm', { target: 'automation', action: 'doesNotExist' }, 'GET', 'any'),
  // OPEN P0 (owner decision pending, companion may call without a token): pinned so a change is deliberate
  E('crm analyze analyzeCall (OPEN P0)', 'crm', { target: 'analyze', action: 'analyzeCall' }, 'POST', 'open', { body: {} }),
  E('crm analyze batchAnalyze (OPEN P0)', 'crm', { target: 'analyze', action: 'batchAnalyze' }, 'POST', 'open', { body: {} }),
  E('crm analyze getMetrics (OPEN P0)', 'crm', { target: 'analyze', action: 'getMetrics' }, 'POST', 'open', { body: {} }),
  // tasks
  E('tasks GET', 'tasks', {}, 'GET', 'any'),
  E('tasks POST', 'tasks', {}, 'POST', 'any', { body: { title: 't' } }),
  E('tasks PATCH', 'tasks', {}, 'PATCH', 'any', { body: { id: 't1', completed: true } }),
  E('tasks DELETE (unsupported method)', 'tasks', {}, 'DELETE', 'any'),
];

const handlers = { contacts, crm, tasks };
async function run(e: Entry, token?: string, extraHeaders: Record<string, string> = {}) {
  const res: any = { headers: {} as Record<string, any>, setHeader(k: string, v: any) { this.headers[k] = v; }, status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn() };
  const headers: Record<string, string> = { ...(e.headers || {}), ...extraHeaders };
  if (token) headers.authorization = `Bearer ${token}`;
  try { await (handlers[e.api] as any)({ method: e.method, query: { ...e.query }, body: e.body, headers } as any, res); } catch { /* post-gate handler crash on fake data still means the gate was passed */ }
  return { res, status: res.status.mock.calls[0]?.[0] as number | undefined };
}
const rejected = (s?: number) => s === 401 || s === 403 || s === 503;
const noUserTables = () => h.from.every(t => t === 'user_profiles') && h.rpc.length === 0;

beforeEach(() => { h.from.length = 0; h.rpc.length = 0; });

const gated = matrix.filter(e => e.kind === 'any' || e.kind === 'manager');

describe('anonymous and invalid callers (guard: session gate runs first, before any DB access)', () => {
  it.each(gated)('$id: no token -> 401 and zero DB access', async e => {
    const { status } = await run(e);
    expect(status).toBe(401);
    expect(h.from).toEqual([]); expect(h.rpc).toEqual([]);
  });
  it.each(gated)('$id: malformed/non-bearer header -> 401 and zero DB access', async e => {
    const { status } = await run(e, undefined, { authorization: 'Basic abc' });
    expect(status).toBe(401); expect(h.from).toEqual([]);
  });
  it.each(gated)('$id: invalid token -> 401 and zero DB access', async e => {
    const { status } = await run(e, 'tok-forged');
    expect(status).toBe(401);
    expect(h.from).toEqual([]); expect(h.rpc).toEqual([]);
  });
  it.each(gated)('$id: inactive profile -> 403, only the profile lookup touched', async e => {
    const { status } = await run(e, 'tok-inactive');
    expect(status).toBe(403); expect(noUserTables()).toBe(true);
  });
  it.each(gated)('$id: valid user without a profile -> 403, only the profile lookup touched', async e => {
    const { status } = await run(e, 'tok-ghost');
    expect(status).toBe(403); expect(noUserTables()).toBe(true);
  });
});

describe('role matrix (guard: owner/manager-only actions reject reps; allowed roles reach existing behaviour)', () => {
  it.each(matrix.filter(e => e.kind === 'manager'))('$id: rep and sales_rep -> 403 before any data access', async e => {
    for (const t of ['tok-rep', 'tok-salesrep']) {
      h.from.length = 0;
      const { status } = await run(e, t);
      expect(status).toBe(403); expect(noUserTables()).toBe(true);
    }
  });
  it.each(matrix.filter(e => e.kind === 'manager'))('$id: owner and manager pass the gate', async e => {
    for (const t of ['tok-owner', 'tok-manager']) { const { status } = await run(e, t); expect(rejected(status)).toBe(false); }
  });
  it.each(matrix.filter(e => e.kind === 'any'))('$id: any active user (owner, manager, rep, sales_rep) passes the gate', async e => {
    for (const t of ['tok-owner', 'tok-manager', 'tok-rep', 'tok-salesrep']) { const { status } = await run(e, t); expect(rejected(status), `${t} -> ${status}`).toBe(false); }
  });
  it('allowed-role requests actually reach the data layer (non-vacuous)', async () => {
    await run(matrix.find(e => e.id === 'tasks GET')!, 'tok-rep');
    expect(h.from).toContain('tasks');
    h.from.length = 0;
    await run(matrix.find(e => e.id === 'contacts list')!, 'tok-rep');
    expect(h.from).toContain('contacts');
  });
});

describe('cron entry point is unchanged (guard: only automation run keeps CRON_SECRET proof, not a session)', () => {
  const cron = matrix.find(e => e.kind === 'cron')!;
  it('wrong or missing secret with no session -> 401; a non-manager session -> 403 (WP-RUNNOW-01: owner/manager sessions are accepted)', async () => {
    expect((await run(cron)).status).toBe(401);
    expect((await run(cron, 'tok-rep')).status).toBe(403);
    expect((await run(cron, undefined, { 'x-cron-secret': 'wrong' })).status).toBe(401);
    expect(h.from.every(t => t === 'user_profiles')).toBe(true);
  });
  it('correct secret reaches the automation runner without any session lookup', async () => {
    const { status } = await run(cron, undefined, { 'x-cron-secret': 'synthetic-cron-secret' });
    expect(rejected(status)).toBe(false);
    expect(h.from).not.toContain('user_profiles');
  });
  it('array-valued target/action cannot masquerade as the cron route', async () => {
    const e = E('x', 'crm', { target: ['automation', 'x'] as any, action: ['run'] as any }, 'GET', 'any');
    expect((await run(e)).status).toBe(401);
  });
});

describe('documented OPEN P0 analyze actions (guard: change must be deliberate, see WP-SEC-01 owner questions)', () => {
  it.each(matrix.filter(e => e.kind === 'open'))('$id: still reachable without a session until the companion token design lands', async e => {
    const { status } = await run(e);
    expect(rejected(status)).toBe(false);
  });
});

describe('matrix completeness (guard: a new handler branch must be added to the auth matrix)', () => {
  const src = (f: string) => readFileSync(join(__dirname, '..', f), 'utf8');
  const strings = (text: string, re: RegExp) => new Set([...text.matchAll(re)].map(m => m[1]));
  it('every action/target string in contacts.ts and crm.ts has a matrix entry', () => {
    const covered = (api: string, key: 'action' | 'target') => new Set(matrix.filter(e => e.api === api).map(e => e.query[key]).filter(Boolean));
    for (const [api, file] of [['contacts', 'api/contacts.ts'], ['crm', 'api/crm.ts']] as const) {
      const text = src(file);
      for (const a of strings(text, /\baction === '(\w+)'/g)) expect(covered(api, 'action'), `${api} action ${a}`).toContain(a);
      for (const t of strings(text, /\btarget === '(\w+)'/g)) expect(covered(api, 'target'), `${api} target ${t}`).toContain(t);
    }
  });
  it('every HTTP method handled by tasks.ts has a matrix entry', () => {
    for (const m of strings(src('api/tasks.ts'), /req\.method === '([A-Z]+)'/g)) if (m !== 'OPTIONS') expect(matrix.some(e => e.api === 'tasks' && e.method === m), m).toBe(true);
  });
  it('the gate call precedes every data access in each handler', () => {
    for (const f of ['api/contacts.ts', 'api/crm.ts', 'api/tasks.ts']) {
      const body = src(f).slice(src(f).indexOf('export default async function handler'));
      const gate = body.indexOf('authenticateRequest(');
      expect(gate).toBeGreaterThan(0);
      expect(body.slice(0, gate)).not.toMatch(/supabase!?\.(from|rpc)\(/);
    }
  });
});

describe('CORS (guard: no wildcard origin, Authorization allowed, preflight touches nothing)', () => {
  it.each(['contacts', 'crm', 'tasks'] as const)('%s OPTIONS', async api => {
    const { res, status } = await run(E('o', api, {}, 'OPTIONS', 'any'));
    expect(status).toBe(200);
    expect(res.headers['Access-Control-Allow-Origin']).toBeUndefined();
    expect(String(res.headers['Access-Control-Allow-Headers'])).toContain('Authorization');
    expect(h.from).toEqual([]);
  });
});
