import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Readable } from 'node:stream';
import { createHmac } from 'node:crypto';

const mocks = vi.hoisted(() => ({ sync: vi.fn(), client: vi.fn(() => ({})) }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mocks.client }));
vi.mock('../src/lib/woocommerce/persist.js', () => ({ syncWooOrders: mocks.sync }));
const secret = 'synthetic-test-secret';
async function invoke(body: string | Buffer, headers: Record<string, any> = {}, configured = true, parsed?: unknown) {
  vi.resetModules();
  vi.stubEnv('WC_WEBHOOK_SECRET', configured ? secret : '');
  vi.stubEnv('SUPABASE_PROJECT_URL', 'https://synthetic.supabase.co');
  vi.stubEnv('SUPABASE_SECRET_KEY', 'synthetic');
  const { default: handler } = await import('./woocommerce-webhook');
  const req = Object.assign(Readable.from([Buffer.from(body)]), { method: 'POST', headers, body: parsed });
  const res: any = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
  await handler(req as any, res);
  return { status: res.status.mock.calls.at(-1)?.[0], body: res.json.mock.calls.at(-1)?.[0] };
}
const form = { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8' };
describe('WooCommerce setup ping and raw HMAC boundary', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.sync.mockResolvedValue({ failed: 0, degradedStatus: 0 }); });
  it('acknowledges the standard unsigned setup ping without persistence', async () => {
    expect(await invoke('webhook_id=42', form)).toEqual({ status: 200, body: { ok: true, ping: true } });
    expect(mocks.sync).not.toHaveBeenCalled();
  });
  it.each(['webhook_id=0', 'webhook_id=-1', 'webhook_id=1&webhook_id=2', 'webhook_id=1&id=9', 'webhook_id=1&', 'webhook_id=123456789012345678901', '{"webhook_id":1}', 'webhook_id=%31'])('rejects unsigned non-pings: %s', async body => {
    expect((await invoke(body, form)).status).toBe(401); expect(mocks.sync).not.toHaveBeenCalled();
  });
  it.each(['', 'invalid', ['invalid']])('never bypasses a supplied invalid signature', async signature => {
    expect((await invoke('webhook_id=1', { ...form, 'x-wc-webhook-signature': signature })).status).toBe(401);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
  it('rejects order headers and wrong content type on unsigned ping bodies', async () => {
    expect((await invoke('{"id":12}', { 'content-type': 'application/json', 'x-wc-webhook-topic': 'order.created' })).status).toBe(401);
    expect((await invoke('webhook_id=1', { ...form, 'x-wc-webhook-topic': 'order.created' })).status).toBe(401);
    expect((await invoke('webhook_id=1', { 'content-type': 'application/json' })).status).toBe(401);
  });
  it('accepts a valid signed setup ping without persistence', async () => {
    const raw = 'webhook_id=42';
    const signature = createHmac('sha256', secret).update(raw).digest('base64');
    expect((await invoke(raw, { ...form, 'x-wc-webhook-signature': signature })).status).toBe(200);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
  it('preserves configuration and body limits', async () => {
    expect((await invoke('webhook_id=1', form, false)).status).toBe(503);
    expect((await invoke('webhook_id=1', { ...form, 'content-length': '1000001' })).status).toBe(413);
    expect((await invoke('x'.repeat(1000001), form)).status).toBe(413);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
  it('rejects malformed UTF-8 before signature verification or writes', async () => {
    expect((await invoke(Buffer.from([0xff]), form)).status).toBe(400);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
  it('accepts signed Unicode raw JSON and rejects reserialized/body-only substitutes', async () => {
    const raw = '{ "id": 12, "customer_note": "Café / ☕" }';
    const sign = (s: string) => createHmac('sha256', secret).update(s).digest('base64');
    expect((await invoke(raw, { 'x-wc-webhook-topic': 'order.created', 'x-wc-webhook-signature': sign(raw) })).status).toBe(200);
    expect(mocks.sync).toHaveBeenCalledTimes(1);
    mocks.sync.mockClear();
    expect((await invoke(raw, { 'x-wc-webhook-signature': sign(JSON.stringify(JSON.parse(raw))) })).status).toBe(401);
    expect((await invoke('', { 'x-wc-webhook-signature': sign(JSON.stringify({ id: 12 })) }, true, { id: 12 })).status).toBe(401);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});
