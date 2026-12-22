import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ ops: [] as any[] }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ from: (t: string) => {
  const f: any = {}; for (const k of ['select', 'update', 'eq', 'is', 'limit', 'or', 'order', 'in', 'maybeSingle', 'single', 'insert', 'upsert']) f[k] = (...a: any[]) => { m.ops.push([t, k, a]); return f; };
  f.then = (r: any) => r({ data: [], error: null }); return f; } }) }));
async function post(body: any) {
  vi.resetModules(); m.ops = [];
  const handler = (await import('../api/whatsapp')).default;
  const res: any = { code: 200, payload: null, setHeader() {}, status(c: number) { this.code = c; return this; }, json(p: any) { this.payload = p; return this; }, end() { return this; } };
  await handler({ method: 'POST', query: {}, headers: {}, body } as any, res); return res;
}
const update = { event: 'messages.update', data: { keyId: 'ABC', remoteJid: '1@s.whatsapp.net', fromMe: true, status: 'READ' } };
beforeEach(() => { vi.unstubAllEnvs(); vi.stubEnv('SUPABASE_PROJECT_URL', 'https://example.supabase.co'); vi.stubEnv('SUPABASE_SECRET_KEY', 'k'); });
describe('whatsapp webhook receipt wiring', () => {
  it('is inert unless WA_RECEIPTS_ENABLED=1 (existing behaviour: ignored)', async () => {
    const res = await post(update);
    expect(res.code).toBe(200); expect(m.ops.some(o => o[1] === 'update')).toBe(false);
  });
  it('queries by provider message id when enabled and always answers 200', async () => {
    vi.stubEnv('WA_RECEIPTS_ENABLED', '1');
    const res = await post(update);
    expect(res.code).toBe(200); expect(res.payload).toEqual({ success: true });
    expect(m.ops.some(o => o[0] === 'whatsapp_messages' && o[1] === 'eq' && o[2][0] === 'provider_message_id' && o[2][1] === 'ABC')).toBe(true);
  });
  it('leaves messages.upsert on the existing path when enabled', async () => {
    vi.stubEnv('WA_RECEIPTS_ENABLED', '1');
    const res = await post({ event: 'messages.upsert', data: { key: { remoteJid: '1@s.whatsapp.net', id: 'Z', fromMe: false }, message: { conversation: 'hi' } } });
    expect(res.code).toBe(200); expect(m.ops.some(o => o[1] === 'select' && o[0] === 'whatsapp_messages')).toBe(true);
    expect(m.ops.some(o => o[1] === 'eq' && o[2][0] === 'delivery_status')).toBe(false);
  });
});
