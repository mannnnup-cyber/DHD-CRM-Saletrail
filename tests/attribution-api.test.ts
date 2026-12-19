import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ getUser: vi.fn(), createClient: vi.fn(), profile: {} as any, tables: {} as Record<string, any>, calls: [] as any[] }));
vi.mock('@supabase/supabase-js', () => ({ createClient: m.createClient }));
const actor = '11111111-1111-4111-8111-111111111111';
let handler: typeof import('../api/social').default, fetchMock: ReturnType<typeof vi.fn>;
async function request(extra: any = {}, method = 'GET', headers: any = { authorization: 'Bearer t' }) {
  const res: any = { code: 200, payload: null, headers: {}, setHeader(k: string, v: any) { this.headers[k] = v; }, status(c: number) { this.code = c; return this; }, json(p: any) { this.payload = p; return this; } };
  await handler({ query: { action: 'attribution', ...extra }, method, headers } as any, res); return res;
}
beforeEach(async () => {
  vi.resetModules(); vi.resetAllMocks(); m.calls = [];
  vi.stubEnv('SUPABASE_PROJECT_URL', 'https://s.supabase.co'); vi.stubEnv('SUPABASE_ANON_KEY', 'anon'); vi.stubEnv('SUPABASE_SECRET_KEY', 'secret');
  m.profile = { id: actor, role: 'manager', is_active: true }; m.getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  m.tables = {
    social_campaigns: { data: [{ id: 'c1', name: 'Spring' }] },
    social_attributions: { data: [{ campaign_id: 'c1', contact_id: 'p1', deal_id: null, created_at: '2026-01-01T00:00:00Z', evidence: 'PRIVATE-EVIDENCE' }] },
    woo_orders: { data: [{ woo_order_id: '9', contact_id: 'p1', status: 'completed', total_amount: '50.00', currency: 'JMD', created_at: '2026-03-01T00:00:00Z', customer_email: 'x@y.z', customer_phone: '876' }] },
    quotes: { data: [] }, social_posts: { data: [{ campaign_id: 'c1', state: 'published' }] },
  };
  m.createClient.mockImplementation((_u, key) => key === 'anon' ? { auth: { getUser: m.getUser } } : { from(table: string) {
    m.calls.push(table); const chain: any = { select: (cols: string) => { chain.cols = cols; return chain; }, eq: () => chain, gte: () => chain, order: () => chain, limit: (n: number) => { chain.n = n; return chain; },
      maybeSingle: async () => ({ data: table === 'user_profiles' ? m.profile : null, error: null }),
      then: (ok: any) => ok({ data: (m.tables[table]?.data ?? []).slice(0, chain.n), error: m.tables[table]?.error ?? null }) };
    return chain; } });
  fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); handler = (await import('../api/social')).default;
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
describe('attribution report via social handler', () => {
  it('denies anonymous, bad session and non-owner/manager before any data access', async () => {
    expect((await request({}, 'GET', {})).code).toBe(401); expect(m.calls).toEqual([]);
    for (const role of ['rep', 'sales_rep', 'unknown']) { m.profile.role = role; expect((await request()).code).toBe(403); }
    expect(m.calls.every(t => t === 'user_profiles')).toBe(true);
  });
  it('is GET only and never calls the provider', async () => { expect((await request({}, 'POST')).code).toBe(405); await request(); expect(fetchMock).not.toHaveBeenCalled(); });
  it('returns report with verified net and no PII or evidence text', async () => {
    const r = await request(); expect(r.code).toBe(200);
    expect(r.payload.report.campaigns[0].orders.first_touch.verifiedNet).toEqual({ JMD: 50 });
    expect(r.payload.report.campaigns[0].publishedPosts).toBe(1);
    expect(JSON.stringify(r.payload)).not.toMatch(/PRIVATE-EVIDENCE|x@y\.z|876|p1/);
  });
  it('validates days and caps window', async () => {
    for (const d of ['0', '367', 'abc', '-1', '1e3']) expect((await request({ days: d })).code).toBe(400);
    expect((await request({ days: '366' })).payload.windowDays).toBe(366); expect((await request()).payload.windowDays).toBe(90);
  });
  it('caps rows and flags truncation', async () => {
    m.tables.woo_orders.data = Array.from({ length: 2005 }, (_, i) => ({ woo_order_id: String(i), contact_id: null, status: 'completed', total_amount: 1, currency: 'JMD', created_at: '2026-03-01T00:00:00Z' }));
    const r = await request(); expect(r.payload.truncated.orders).toBe(true); expect(r.payload.report.totals.orders).toBe(2000);
  });
  it('reports unavailable (not an error) when social tables are absent', async () => {
    m.tables.social_campaigns = { data: null, error: { code: '42P01', message: 'relation does not exist' } };
    const r = await request(); expect(r.code).toBe(200); expect(r.payload).toMatchObject({ available: false, report: null });
  });
  it('sanitises database failures', async () => {
    m.tables.woo_orders = { data: null, error: { message: 'secret detail' } };
    const r = await request(); expect(r.code).toBe(503); expect(JSON.stringify(r.payload)).not.toContain('secret detail');
  });
});
