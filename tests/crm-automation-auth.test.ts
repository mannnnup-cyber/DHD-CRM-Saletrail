import { beforeEach, afterEach, it, expect, vi } from 'vitest';

// The daily automation run (`/api/crm?target=automation&action=run`) must accept
// Vercel's `Authorization: Bearer <CRON_SECRET>` and reject everything else once a
// secret is configured. Before this fix only `x-cron-secret` / `?secret=` worked, so
// setting CRON_SECRET in Vercel would have made the scheduled call fail with 401.
const m = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: (...a: any[]) => {
      m.from(...a);
      const chain: any = {
        select: () => chain, eq: () => chain, in: () => chain, lt: () => chain, gte: () => chain,
        order: () => chain, limit: () => chain, maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve: any) => resolve({ data: [], error: null }),
      };
      return chain;
    },
  }),
}));

const SECRET = 'synthetic-cron-secret-0123456789';
let handler: any;

async function run(headers: Record<string, string> = {}, query: Record<string, string> = {}) {
  const res: any = {
    code: 200, headers: {},
    setHeader(k: string, v: any) { this.headers[k] = v; return this; },
    status(c: number) { this.code = c; return this; },
    json(p: any) { this.payload = p; return this; },
    end() { return this; },
  };
  await handler({ method: 'GET', query: { target: 'automation', action: 'run', ...query }, headers, body: undefined }, res);
  return res;
}

async function load(secret?: string) {
  vi.resetModules();
  vi.stubEnv('SUPABASE_PROJECT_URL', 'https://synthetic.supabase.co');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic');
  if (secret === undefined) vi.stubEnv('CRON_SECRET', ''); else vi.stubEnv('CRON_SECRET', secret);
  handler = (await import('../api/crm')).default;
}

beforeEach(() => { m.from.mockClear(); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

it("accepts Vercel's Authorization Bearer header when CRON_SECRET is set", async () => {
  await load(SECRET);
  const r = await run({ authorization: `Bearer ${SECRET}` });
  expect(r.code).toBe(200);
  expect(r.payload).toMatchObject({ success: true });
});

it('still accepts the legacy header and query secret for manual owner triggers', async () => {
  await load(SECRET);
  expect((await run({ 'x-cron-secret': SECRET })).code).toBe(200);
  expect((await run({}, { secret: SECRET })).code).toBe(200);
});

it('rejects a missing, wrong, or wrong-length proof before touching the database', async () => {
  await load(SECRET);
  for (const headers of [{}, { authorization: 'Bearer wrong' }, { authorization: `Bearer ${SECRET}x` }, { authorization: SECRET }, { 'x-cron-secret': 'x' }]) {
    const r = await run(headers as any);
    expect([401, 503]).toContain(r.code);
    // Integration: no cron proof now falls through to the session gate (#44/#49) -> 401 Authentication required
    expect(r.payload).toHaveProperty('error');
  }
  expect(m.from).not.toHaveBeenCalled();
});

it('does not accept an empty secret, an empty Bearer token, or an empty query value as proof', async () => {
  await load(SECRET);
  expect((await run({ authorization: 'Bearer ' })).code).toBe(401);
  expect((await run({ 'x-cron-secret': '' })).code).toBe(401);
  expect((await run({}, { secret: '' })).code).toBe(401);
});

it('strict mode: with no CRON_SECRET the run is rejected before any database access', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  await load(undefined);
  for (const headers of [{}, { authorization: 'Bearer anything' }, { 'x-cron-secret': 'anything' }]) {
    const r = await run(headers);
    expect([401, 503]).toContain(r.code); // fail closed: session gate (401, or 503 when auth is not configured in the test env)
  }
  expect([401, 503]).toContain((await run({}, { secret: 'anything' })).code);
  expect(m.from).not.toHaveBeenCalled();
  warn.mockRestore();
});

it('other automation actions are unaffected by cron proof (their auth is a separate Stage 2 item)', async () => {
  await load(SECRET);
  const res: any = { code: 200, headers: {}, setHeader() { return this; }, status(c: number) { this.code = c; return this; }, json(p: any) { this.payload = p; return this; }, end() { return this; } };
  await handler({ method: 'GET', query: { target: 'automation', action: 'nope' }, headers: {} }, res);
  expect(res.code).toBe(401); // integration: every non-cron automation action needs a session (#44)
});
