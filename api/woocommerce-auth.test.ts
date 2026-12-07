import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ role: 'owner', active: true, invalid: false, getUser: vi.fn(), tables: [] as string[] }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser: m.getUser }, from: (table: string) => {
  m.tables.push(table); const q: any = {}; q.select = q.eq = () => q;
  q.maybeSingle = async () => ({ data: { id: 'actor', email: 'actor@example.test', role: m.role, is_active: m.active }, error: null }); return q;
} }) }));
import handler from './woocommerce';
beforeEach(() => {
  m.role = 'owner'; m.active = true; m.invalid = false; m.tables = [];
  m.getUser.mockReset().mockImplementation(async () => ({ data: { user: m.invalid ? null : { id: 'actor', email: 'actor@example.test' } }, error: null }));
  for (const [key, value] of Object.entries({ SUPABASE_PROJECT_URL: 'https://synthetic.invalid', SUPABASE_ANON_KEY: 'synthetic-anon', SUPABASE_SECRET_KEY: 'synthetic-modern' })) vi.stubEnv(key, value);
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Network forbidden'); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });
async function call(token = true) {
  const res: any = { code: 200, setHeader: vi.fn(), status(n: number) { this.code = n; return this; }, json: vi.fn().mockReturnThis() };
  await handler({ method: 'GET', query: { action: 'configured' }, headers: token ? { authorization: 'Bearer synthetic-session' } : {} } as any, res);
  return res;
}
it('anonymous and invalid sessions fail before private access', async () => {
  expect((await call(false)).code).toBe(401); expect(m.getUser).not.toHaveBeenCalled();
  m.invalid = true; expect((await call()).code).toBe(401); expect(m.tables).toEqual([]); expect(fetch).not.toHaveBeenCalled();
});
it('fresh canonical profiles enforce inactive and rep denial', async () => {
  m.active = false; expect((await call()).code).toBe(403);
  m.active = true; m.role = 'sales_rep'; expect((await call()).code).toBe(403);
  m.role = 'rep'; expect((await call()).code).toBe(403);
  expect(m.tables.every(t => ['user_profiles', 'users'].includes(t))).toBe(true); expect(fetch).not.toHaveBeenCalled();
});
it.each(['owner', 'manager'])('fresh %s identity permits read and never returns credentials', async role => {
  m.role = role; const res = await call(); expect(res.code).toBe(200);
  expect(m.getUser).toHaveBeenCalledWith('synthetic-session'); expect(m.tables).toEqual(['user_profiles']);
  expect(JSON.stringify(res.json.mock.calls)).not.toContain('synthetic-modern');
});
it('revocation between consecutive requests is immediately enforced', async () => {
  expect((await call()).code).toBe(200); m.active = false; expect((await call()).code).toBe(403);
  expect(m.getUser).toHaveBeenCalledTimes(2);
});
