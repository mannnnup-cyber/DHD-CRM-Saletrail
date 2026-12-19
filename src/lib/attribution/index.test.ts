import { describe, expect, it } from 'vitest';
import { buildAttributionReport, bucketOrder, emptyBuckets, pickTouch, type AttributionInput } from './index';

const C1 = 'c1', C2 = 'c2';
const base = (): AttributionInput => ({
  campaigns: [{ id: C1, name: 'Spring' }, { id: C2, name: 'Summer' }],
  evidence: [
    { campaign_id: C1, contact_id: 'p1', deal_id: 'd1', created_at: '2026-01-01T00:00:00Z' },
    { campaign_id: C2, contact_id: 'p1', deal_id: null, created_at: '2026-02-01T00:00:00Z' },
  ],
  orders: [], quotes: [],
});
const order = (o: Partial<any>) => ({ id: 'o1', contact_id: 'p1', status: 'completed', total_amount: 100, currency: 'JMD', created_at: '2026-03-01T00:00:00Z', ...o });

describe('attribution', () => {
  it('reports first-touch and last-touch separately', () => {
    const r = buildAttributionReport({ ...base(), orders: [order({})] });
    expect(r.campaigns[0].orders.first_touch.verifiedNet).toEqual({ JMD: 100 });
    expect(r.campaigns[1].orders.last_touch.verifiedNet).toEqual({ JMD: 100 });
    expect(r.campaigns[0].orders.last_touch.verifiedCount).toBe(0);
    expect(r.unattributed.orders.verifiedCount).toBe(0);
  });
  it('keeps unknown contact / no contact as unattributed, never guessed', () => {
    const r = buildAttributionReport({ ...base(), orders: [order({ id: 'a', contact_id: null }), order({ id: 'b', contact_id: 'zzz' })] });
    expect(r.unattributed.orders.verifiedNet).toEqual({ JMD: 200 });
    expect(r.campaigns.every(c => c.orders.first_touch.verifiedCount === 0)).toBe(true);
  });
  it('ignores touches that happen after the order', () => {
    const r = buildAttributionReport({ ...base(), orders: [order({ created_at: '2026-01-15T00:00:00Z' })] });
    expect(r.campaigns[0].orders.last_touch.verifiedCount).toBe(1); // C2 touch is later, so excluded
    expect(r.campaigns[1].orders.last_touch.verifiedCount).toBe(0);
    const early = buildAttributionReport({ ...base(), orders: [order({ created_at: '2025-12-01T00:00:00Z' })] });
    expect(early.unattributed.orders.verifiedCount).toBe(1);
  });
  it('never counts unverified, refunded, cancelled or failed as net', () => {
    const statuses = ['pending', 'processing', 'on-hold', 'refunded', 'cancelled', 'failed'];
    const r = buildAttributionReport({ ...base(), orders: statuses.map((s, i) => order({ id: 'x' + i, status: s })) });
    const b = r.campaigns[0].orders.first_touch;
    expect(b.verifiedNet).toEqual({});
    expect(b.unverifiedCount).toBe(3); expect(b.refundedCount).toBe(1); expect(b.cancelledCount).toBe(2);
  });
  it('does not sum currencies and rounds cents', () => {
    const b = emptyBuckets();
    bucketOrder(b, order({ total_amount: '10.10', currency: 'jmd' })); bucketOrder(b, order({ total_amount: 0.2, currency: 'JMD' })); bucketOrder(b, order({ total_amount: 5, currency: 'USD' }));
    expect(b.verifiedNet).toEqual({ JMD: 10.3, USD: 5 });
  });
  it('rejects invalid amounts and unknown currency as invalid, not revenue', () => {
    const b = emptyBuckets();
    for (const v of [null, '', 'abc', -5]) bucketOrder(b, order({ total_amount: v }));
    bucketOrder(b, order({ currency: '' }));
    expect(b.invalidCount).toBe(5); expect(b.verifiedCount).toBe(0);
  });
  it('deduplicates repeated orders and quotes by id', () => {
    const r = buildAttributionReport({ ...base(), orders: [order({}), order({})], quotes: [{ id: 'q', deal_id: 'd1', status: 'sent', created_at: '2026-02-01T00:00:00Z' }, { id: 'q', deal_id: 'd1', status: 'sent', created_at: '2026-02-01T00:00:00Z' }] });
    expect(r.campaigns[0].orders.first_touch.verifiedCount).toBe(1);
    expect(r.campaigns[0].quotes.first_touch.count).toBe(1);
    expect(r.totals).toEqual({ orders: 1, quotes: 1 });
  });
  it('links quotes only via deal evidence', () => {
    const r = buildAttributionReport({ ...base(), quotes: [{ id: 'q1', deal_id: 'd1', status: 'sent', created_at: '2026-02-01T00:00:00Z' }, { id: 'q2', deal_id: 'dX', status: 'draft', created_at: '2026-02-01T00:00:00Z' }, { id: 'q3', deal_id: null, status: null, created_at: '2026-02-01T00:00:00Z' }] });
    expect(r.campaigns[0].quotes.first_touch).toEqual({ count: 1, bySt: { sent: 1 } });
    expect(r.unattributed.quotes).toBe(2);
  });
  it('counts enquiries once per contact per model and ignores unknown campaigns', () => {
    const inp = base(); inp.evidence.push({ campaign_id: 'ghost', contact_id: 'p9', deal_id: null, created_at: '2026-01-01T00:00:00Z' });
    const r = buildAttributionReport(inp);
    expect(r.campaigns[0].enquiries.first_touch).toEqual({ contacts: 1, deals: 1 });
    expect(r.campaigns[1].enquiries.last_touch).toEqual({ contacts: 1, deals: 0 });
    expect(r.campaigns.reduce((s, c) => s + c.enquiries.first_touch.contacts, 0)).toBe(1);
  });
  it('is deterministic on tied touches and tolerates bad dates', () => {
    const t = [{ campaign_id: 'b', at: 5 }, { campaign_id: 'a', at: 5 }];
    expect(pickTouch(t, 'first_touch', 10)).toBe('a'); expect(pickTouch(t, 'last_touch', 10)).toBe('a');
    expect(pickTouch(t, 'first_touch', NaN)).toBeNull();
    const r = buildAttributionReport({ ...base(), orders: [order({ created_at: 'garbage' })] });
    expect(r.unattributed.orders.verifiedCount).toBe(1);
  });
  it('output contains no contact identifiers', () => {
    const s = JSON.stringify(buildAttributionReport({ ...base(), orders: [order({})] }));
    expect(s).not.toMatch(/p1|d1|@/);
  });
});
