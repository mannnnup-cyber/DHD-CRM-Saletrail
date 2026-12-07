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
});
