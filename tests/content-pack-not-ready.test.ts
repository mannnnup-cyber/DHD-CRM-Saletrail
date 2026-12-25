import { beforeEach, afterEach, it, expect, vi } from 'vitest';

// WP-SOCIAL-02: the import actions with the same absent-table hosted state.
// The provider write gate is deliberately ON here so it cannot mask the storage failure.
// Hosted state today: none of the 13 publishing tables or 6 functions exist.
// Every publishing table read and every RPC fails the way PostgREST reports a
// missing relation or function. The Studio must say storage is not ready and
// must not write anything, call the provider with a mutation, or leak details.
const m = vi.hoisted(() => ({ getUser: vi.fn(), rpc: vi.fn(), directWrite: vi.fn(), tables: [] as string[] }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: (_url: string, key: string) => key === 'anon'
    ? { auth: { getUser: m.getUser } }
    : {
        rpc: m.rpc,
        from(table: string) {
          m.tables.push(table);
          const missing = { code: 'PGRST205', message: `Could not find the table 'public.${table}' in the schema cache` };
          const chain: any = {
            select: () => chain, eq: () => chain, order: () => chain, limit: () => chain, range: () => chain,
            insert: (...a: any[]) => { m.directWrite('insert', table, a); return chain; },
            update: (...a: any[]) => { m.directWrite('update', table, a); return chain; },
            upsert: (...a: any[]) => { m.directWrite('upsert', table, a); return chain; },
            delete: (...a: any[]) => { m.directWrite('delete', table, a); return chain; },
            maybeSingle: async () => table === 'user_profiles'
              ? { data: { id: actor, role: 'owner', is_active: true }, error: null }
              : { data: null, error: missing },
            then: (resolve: any) => resolve(table === 'user_profiles'
              ? { data: [], error: null, count: 0 }
              : { data: null, error: missing, count: null }),
          };
          return chain;
        },
      },
}));

const actor = '11111111-1111-4111-8111-111111111111';
const account = '33333333-3333-4333-8333-333333333333';
const workspace = '0b8f55a0-f110-4504-8e16-c9b6c79c5726';
let handler: any;
let upstream: any;

async function call(action: string, body?: any, query: any = {}, method = body ? 'POST' : 'GET') {
  const res: any = {
    code: 200, headers: {},
    setHeader(k: string, v: any) { this.headers[k] = v; },
    status(c: number) { this.code = c; return this; },
    json(payload: any) { this.payload = payload; return this; },
  };
  await handler({
    method,
    query: { module: 'publishing', action, ...query },
    headers: { authorization: 'Bearer synthetic', ...(body ? { 'content-type': 'application/json' } : {}) },
    body,
  }, res);
  return res;
}

beforeEach(async () => {
  vi.resetModules(); vi.resetAllMocks(); m.tables.length = 0;
  for (const [k, v] of Object.entries({
    SUPABASE_PROJECT_URL: 'https://synthetic.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SECRET_KEY: 'modern',
    BRIGHTBEAN_API_KEY: 'synthetic', SOCIAL_PUBLISHING_WRITES_ENABLED: 'true', SOCIAL_AI_ENABLED: 'false',
  })) vi.stubEnv(k, v);
  m.getUser.mockResolvedValue({ data: { user: { id: actor } } });
  m.rpc.mockResolvedValue({ data: null, error: { code: '42883', message: 'function public.social_command does not exist' } });
  const scope = { workspace_id: workspace, permissions: ['create_posts', 'upload_media', 'publish_directly'], allowlisted_accounts: [{ id: account }] };
  upstream = vi.fn(async (url: string) => new Response(JSON.stringify(
    url.endsWith('/me/') ? scope
      : url.endsWith('/accounts/') ? { accounts: [{ id: account, platform: 'instagram', char_limit: 2200, connection_status: 'connected', requires_media: true }] }
      : {}), { status: 200 }));
  vi.stubGlobal('fetch', upstream);
  handler = (await import('../api/social')).default;
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const notReady = /storage is unavailable|migration/i;
const mutating = () => upstream.mock.calls.filter((c: any) => (c[1]?.method ?? 'GET') !== 'GET');
const manifest = { schema_version: 'dhd-content-pack/1', pack_id: 'p', pack_version: 1, status: 'draft_only', automatic_publication_allowed: false, posts: [] };
for (const action of ['import_preview', 'import_commit']) {
  it(`${action} returns an actionable 503 with no writes when the migration is not installed`, async () => {
    const r = await call(action, { manifest, files: [], accountMap: {}, requestId: '55555555-5555-4555-8555-555555555555' });
    expect(r.code).toBe(503);
    expect(r.payload.error).toMatch(notReady);
    expect(JSON.stringify(r.payload)).not.toMatch(/PGRST|42883|social_import|schema cache/);
    expect(m.rpc).not.toHaveBeenCalled();
    expect(m.directWrite).not.toHaveBeenCalled();
    expect(mutating()).toEqual([]);
  });
}
it('import_status is a 503 read failure, never a write', async () => {
  const r = await call('import_status');
  expect(r.code).toBe(503);
  expect(r.payload.error).toMatch(notReady);
  expect(m.rpc).not.toHaveBeenCalled();
  expect(m.directWrite).not.toHaveBeenCalled();
  expect(mutating()).toEqual([]);
});
