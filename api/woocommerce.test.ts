import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ owner: vi.fn(), sync: vi.fn(), fetch: vi.fn() }));
vi.mock('../src/lib/settings/server.js', () => ({ settingsOwner: mocks.owner }));
vi.mock('../src/lib/woocommerce/persist.js', () => ({ syncWooOrders: mocks.sync }));
import handler from './woocommerce';
async function call(action: string, method = 'GET') {
  const res: any = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn() };
  await handler({ method, query: { action }, headers: {} } as any, res);
  return res;
}
describe('WooCommerce browser authorization boundary', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.stubGlobal('fetch', mocks.fetch); });
  it.each(['configured', 'test', 'orders', 'customers', 'products', 'syncOrders'])('denies %s before any downstream operation', async action => {
    mocks.owner.mockImplementation(async (_req, res) => { res.status(401).json({ error: 'Unauthorized' }); return null; });
    const res = await call(action, action === 'syncOrders' ? 'POST' : 'GET');
    expect(res.status).toHaveBeenCalledWith(401);
    expect(mocks.fetch).not.toHaveBeenCalled(); expect(mocks.sync).not.toHaveBeenCalled();
  });
  it.each(['owner', 'manager'])('permits configured reads through the canonical %s gate', async role => {
    mocks.owner.mockResolvedValue({ id: 'synthetic', role, admin: {} });
    const res = await call('configured');
    expect(mocks.owner).toHaveBeenCalledTimes(1); expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
    expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  });
  it.each(['inactive', 'sales_rep', 'invalid-token'])('preserves %s denial from fresh authorization', async () => {
    mocks.owner.mockImplementation(async (_req, res) => { res.status(403).json({ error: 'Denied' }); return null; });
    expect((await call('configured')).status).toHaveBeenCalledWith(403);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
  it('rejects GET writes and POST reads without persistence', async () => {
    expect((await call('syncOrders')).status).toHaveBeenCalledWith(405);
    expect((await call('orders', 'POST')).status).toHaveBeenCalledWith(405);
    expect(mocks.sync).not.toHaveBeenCalled(); expect(mocks.fetch).not.toHaveBeenCalled();
  });
  describe('savedOrders (read from the CRM database)', () => {
    const makeAdmin = (result: any) => {
      const q: any = {};
      for (const m of ['select', 'order']) q[m] = vi.fn(() => q);
      q.range = vi.fn(async () => result);
      return { from: vi.fn(() => q), q };
    };
    const callWith = async (admin: any, query: Record<string, string> = {}) => {
      mocks.owner.mockResolvedValue({ id: 'synthetic', role: 'owner', admin });
      const res: any = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn() };
      await handler({ method: 'GET', query: { action: 'savedOrders', ...query }, headers: {} } as any, res);
      return res;
    };
    it('requires the owner/manager gate and never calls the store', async () => {
      mocks.owner.mockImplementation(async (_req, res) => { res.status(403).json({}); return null; });
      const res = await call('savedOrders');
      expect(res.status).toHaveBeenCalledWith(403); expect(mocks.fetch).not.toHaveBeenCalled();
    });
    it('returns mapped, paginated orders without needing store credentials', async () => {
      const admin = makeAdmin({ data: [{ woo_order_id: '1', status: 'completed', total_amount: '10', line_items: [] }], count: 120, error: null });
      const res = await callWith(admin, { page: '2', per_page: '50' });
      expect(admin.from).toHaveBeenCalledWith('woo_orders');
      expect(admin.q.range).toHaveBeenCalledWith(50, 99);
      const body = res.json.mock.calls[0][0];
      expect(body).toMatchObject({ success: true, source: 'crm', total: 120, pages: 3 });
      expect(body.orders[0]).toMatchObject({ id: 'wc_1', pipelineStage: 'Delivered', total: 10 });
      expect(mocks.fetch).not.toHaveBeenCalled();
    });
    it('clamps page and per_page to safe bounds', async () => {
      const admin = makeAdmin({ data: [], count: 0, error: null });
      await callWith(admin, { page: '-5', per_page: '9999' });
      expect(admin.q.range).toHaveBeenCalledWith(0, 99);
    });
    it('hides database error details', async () => {
      const admin = makeAdmin({ data: null, count: null, error: { code: 'XX000', message: 'secret internal detail' } });
      const res = await callWith(admin);
      expect(res.status).toHaveBeenCalledWith(500);
      expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('secret internal detail');
    });
  });
});
