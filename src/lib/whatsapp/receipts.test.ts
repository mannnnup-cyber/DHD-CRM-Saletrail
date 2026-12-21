import { describe, expect, it, vi } from 'vitest';
import { applyReceipts, parseReceiptEvents, reduceStatus, type ReceiptStatus } from './receipts';

const evt = (data: any, event = 'messages.update') => ({ event, instance: 'i', data });
const base = { keyId: 'ABC', remoteJid: '1876@s.whatsapp.net', fromMe: true, status: 'DELIVERY_ACK', instanceId: 'x' };

describe('parseReceiptEvents', () => {
  it('maps provider statuses for outbound one-to-one messages', () => {
    const map: Record<string, ReceiptStatus> = { ERROR: 'failed', PENDING: 'pending', SERVER_ACK: 'sent', DELIVERY_ACK: 'delivered', READ: 'read', PLAYED: 'read' };
    for (const [raw, want] of Object.entries(map)) expect(parseReceiptEvents(evt({ ...base, status: raw }))).toEqual([{ providerMessageId: 'ABC', status: want }]);
  });
  it('accepts MESSAGES_UPDATE casing and array data', () => {
    expect(parseReceiptEvents(evt([base, { ...base, keyId: 'D2', status: 'READ' }], 'MESSAGES_UPDATE'))).toHaveLength(2);
  });
  it('returns null for other events so they stay on the existing path', () => {
    expect(parseReceiptEvents(evt(base, 'messages.upsert'))).toBeNull();
    expect(parseReceiptEvents(null)).toBeNull();
    expect(parseReceiptEvents({ data: base })).toBeNull();
  });
  it('drops inbound, group, participant, unknown-status and malformed items', () => {
    expect(parseReceiptEvents(evt([{ ...base, fromMe: false }, { ...base, remoteJid: '1@g.us' }, { ...base, participant: 'p@s.whatsapp.net' }, { ...base, status: 'WEIRD' }, { ...base, keyId: '' }, { ...base, keyId: 5 }, null]))).toEqual([]);
  });
});

describe('reduceStatus', () => {
  it('is monotonic and never downgrades', () => {
    expect(reduceStatus('read', 'delivered')).toEqual({ status: 'read', changed: false });
    expect(reduceStatus('read', 'sent')).toEqual({ status: 'read', changed: false });
    expect(reduceStatus('delivered', 'sent')).toEqual({ status: 'delivered', changed: false });
    expect(reduceStatus('sent', 'pending')).toEqual({ status: 'sent', changed: false });
  });
  it('upgrades, including skipping a step (read before delivered)', () => {
    expect(reduceStatus(null, 'sent')).toEqual({ status: 'sent', changed: true });
    expect(reduceStatus('sent', 'delivered')).toEqual({ status: 'delivered', changed: true });
    expect(reduceStatus('sent', 'read')).toEqual({ status: 'read', changed: true });
  });
  it('is idempotent on replays', () => {
    for (const s of ['pending', 'sent', 'delivered', 'read', 'failed'] as const) expect(reduceStatus(s, s).changed).toBe(false);
  });
  it('handles failed explicitly', () => {
    expect(reduceStatus(null, 'failed')).toEqual({ status: 'failed', changed: true });
    expect(reduceStatus('sent', 'failed')).toEqual({ status: 'failed', changed: true });
    expect(reduceStatus('delivered', 'failed')).toEqual({ status: 'delivered', changed: false });
    expect(reduceStatus('read', 'failed')).toEqual({ status: 'read', changed: false });
    expect(reduceStatus('failed', 'delivered')).toEqual({ status: 'delivered', changed: true });
    expect(reduceStatus('failed', 'pending')).toEqual({ status: 'failed', changed: false });
  });
  it('treats unknown stored values as no status', () => {
    expect(reduceStatus('garbage', 'sent')).toEqual({ status: 'sent', changed: true });
  });
  it('any ordering of receipts converges to the highest status', () => {
    const all: ReceiptStatus[] = ['sent', 'delivered', 'read'];
    const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
    for (const p of perms) { let cur: any = null; for (const i of p) cur = reduceStatus(cur, all[i]).status; expect(cur).toBe('read'); }
  });
});

function fakeDb(rows: any[], opts: { raceOnce?: boolean; selectError?: boolean } = {}) {
  let raced = false;
  const calls: any[] = [];
  const from = () => {
    const f: any = { op: 'select', filters: [] as any[], patch: null };
    f.select = (...a: any[]) => { if (f.op === 'select') f.cols = a; return f; };
    f.update = (patch: any) => { f.op = 'update'; f.patch = patch; return f; };
    f.eq = (k: string, v: any) => { f.filters.push(['eq', k, v]); return f; };
    f.is = (k: string, v: any) => { f.filters.push(['is', k, v]); return f; };
    f.limit = () => f;
    f.then = (resolve: any) => {
      if (f.op === 'update' && opts.raceOnce && !raced) { raced = true; for (const r of rows) r.delivery_status = 'read'; }
      const match = rows.filter(r => f.filters.every(([t, k, v]: any) => (t === 'is' ? (r[k] ?? null) === v : r[k] === v)));
      calls.push({ op: f.op, filters: f.filters, patch: f.patch });
      if (f.op === 'select') return resolve(opts.selectError ? { data: null, error: { message: 'x' } } : { data: match.map(r => ({ ...r })), error: null });
      for (const r of match) Object.assign(r, f.patch);
      return resolve({ data: match.map(r => ({ id: r.id })), error: null });
    };
    return f;
  };
  return { sb: { from }, calls };
}
const row = (over: any = {}) => ({ id: 'u1', provider: 'evolution', direction: 'outbound', provider_message_id: 'ABC', delivery_status: null, ...over });

describe('applyReceipts', () => {
  it('matches by provider message id and updates', async () => {
    const rows = [row(), row({ id: 'u2', provider_message_id: 'OTHER' })];
    const { sb } = fakeDb(rows);
    expect(await applyReceipts(sb, [{ providerMessageId: 'ABC', status: 'delivered' }])).toEqual({ applied: 1, unmatched: 0, failed: 0, ambiguous: 0 });
    expect(rows[0].delivery_status).toBe('delivered'); expect(rows[1].delivery_status).toBeNull();
  });
  it('is idempotent and never downgrades stored rows', async () => {
    const rows = [row({ delivery_status: 'read' })];
    const { sb, calls } = fakeDb(rows);
    const r = await applyReceipts(sb, [{ providerMessageId: 'ABC', status: 'delivered' }, { providerMessageId: 'ABC', status: 'read' }]);
    expect(r.applied).toBe(0); expect(rows[0].delivery_status).toBe('read'); expect(calls.some(c => c.op === 'update')).toBe(false);
  });
  it('reports unmatched ids and ignores inbound/other-provider rows', async () => {
    const { sb } = fakeDb([row({ direction: 'inbound' }), row({ id: 'u3', provider: 'greenapi' })]);
    expect(await applyReceipts(sb, [{ providerMessageId: 'ABC', status: 'read' }])).toEqual({ applied: 0, unmatched: 1, failed: 0, ambiguous: 0 });
  });
  it('compare-and-set: a concurrent higher status is not overwritten', async () => {
    const rows = [row({ delivery_status: 'sent' })];
    const { sb } = fakeDb(rows, { raceOnce: true });
    const r = await applyReceipts(sb, [{ providerMessageId: 'ABC', status: 'delivered' }]);
    expect(rows[0].delivery_status).toBe('read'); expect(r.applied).toBe(0);
  });
  it('does not throw on database errors (e.g. migration not applied)', async () => {
    const { sb } = fakeDb([row()], { selectError: true });
    expect(await applyReceipts(sb, [{ providerMessageId: 'ABC', status: 'read' }])).toEqual({ applied: 0, unmatched: 0, failed: 1, ambiguous: 0 });
  });
  it('skips the update when provider_message_id matches more than one row', async () => {
    const rows = [row({ id: 'u1' }), row({ id: 'u2' })];
    const { sb, calls } = fakeDb(rows);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const r = await applyReceipts(sb, [{ providerMessageId: 'ABC', status: 'read' }]);
    expect(r).toEqual({ applied: 0, unmatched: 0, failed: 0, ambiguous: 1 });
    expect(rows.every(x => x.delivery_status === null)).toBe(true);
    expect(calls.some(c => c.op === 'update')).toBe(false);
    warn.mockRestore();
  });
  it('logs count/code-only lines with no ids, phones or payload', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await applyReceipts(fakeDb([row({ id: 'SECRET-UUID', provider_message_id: 'MSGID123' }), row({ id: 'x2', provider_message_id: 'MSGID123' })]).sb, [{ providerMessageId: 'MSGID123', status: 'read' }]);
    await applyReceipts(fakeDb([row()], { selectError: true }).sb, [{ providerMessageId: 'MSGID123', status: 'read' }]);
    const out = warn.mock.calls.map(c => c.join(' ')).join('\n');
    expect(out).toContain('[wa-receipts]');
    expect(out).not.toMatch(/MSGID123|SECRET-UUID|1876|s\.whatsapp/);
    warn.mockRestore();
  });
});
