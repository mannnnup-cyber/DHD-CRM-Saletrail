import { describe, it, expect } from 'vitest';
import { syncWooOrders, upsertWooOrder, normalizePhone } from './persist';

/**
 * Minimal in-memory stand-in for the Supabase client: just the chained calls
 * persist.ts makes. `statusAllowed` mimics the woo_orders CHECK constraint.
 */
function fakeSupabase(opts: { statusAllowed?: string[]; failOrderIds?: string[] } = {}) {
  const orders = new Map<string, any>();
  const contacts: any[] = [];
  const log = { upserts: 0, contactUpdates: [] as any[] };

  const client: any = {
    from(table: string) {
      if (table === 'woo_orders') {
        return {
          upsert(row: any) {
            log.upserts++;
            if (opts.failOrderIds?.includes(row.woo_order_id)) return Promise.resolve({ error: { message: 'boom', code: 'XX000' } });
            if (opts.statusAllowed && !opts.statusAllowed.includes(row.status)) {
              return Promise.resolve({ error: { message: 'new row violates check constraint "woo_orders_status_check"', code: '23514' } });
            }
            orders.set(row.woo_order_id, { ...(orders.get(row.woo_order_id) || {}), ...row });
            return Promise.resolve({ error: null });
          },
          select() {
            const filters: Record<string, any> = {};
            const q: any = {
              eq(k: string, v: any) { filters[k] = v; return q; },
              then(resolve: any) {
                const rows = [...orders.values()].filter(o => Object.entries(filters).every(([k, v]) => o[k] === v));
                resolve({ data: rows, error: null });
              },
            };
            return q;
          },
        };
      }
      if (table === 'contacts') {
        return {
          select() {
            const q: any = { or() { return q; }, limit() { return q; }, maybeSingle: () => Promise.resolve({ data: null }) };
            return q;
          },
          insert(row: any) {
            const created = { id: `c${contacts.length + 1}`, ...row };
            contacts.push(created);
            return { select: () => ({ single: () => Promise.resolve({ data: { id: created.id }, error: null }) }) };
          },
          update(patch: any) {
            return { eq: (_k: string, id: string) => { log.contactUpdates.push({ id, patch }); return Promise.resolve({ error: null }); } };
          },
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  };
  return { client, orders, contacts, log };
}

const order = (id: number, status = 'completed', extra: any = {}) => ({
  id,
  status,
  total: '1000.00',
  currency: 'JMD',
  date_created_gmt: '2026-11-01T10:00:00',
  billing: { first_name: 'Ada', last_name: 'L', email: `ada${id}@example.com`, phone: '8765550100' },
  line_items: [],
  ...extra,
});

describe('normalizePhone', () => {
  it('keeps the last 10 digits', () => expect(normalizePhone('+1 (876) 555-0100')).toBe('8765550100'));
  it('handles empty input', () => expect(normalizePhone('')).toBe(''));
});

describe('syncWooOrders', () => {
  it('saves orders and links contacts', async () => {
    const { client, orders, contacts } = fakeSupabase();
    const out = await syncWooOrders(client, [order(1), order(2)]);
    expect(out.synced).toBe(2);
    expect(out.failed).toBe(0);
    expect(out.contactsLinked).toBe(2);
    expect(orders.size).toBe(2);
    expect(contacts.length).toBe(2);
    expect(orders.get('1').contact_id).toBe('c1');
  });

  it('REGRESSION: on-hold/custom statuses used to be dropped silently — now saved with a fallback status', async () => {
    const allowed = ['pending', 'processing', 'completed', 'cancelled', 'refunded', 'failed'];
    const { client, orders } = fakeSupabase({ statusAllowed: allowed });
    const out = await syncWooOrders(client, [order(1, 'on-hold'), order(2, 'quote-sent'), order(3, 'completed')]);
    expect(out.synced).toBe(3);
    expect(out.failed).toBe(0);
    expect(out.degradedStatus).toBe(2);
    expect(orders.get('1').status).toBe('pending');
    expect(orders.get('2').status).toBe('pending');
    expect(orders.get('3').status).toBe('completed');
  });

  it('stores the real status when the DB accepts it (after the CHECK is relaxed)', async () => {
    const { client, orders } = fakeSupabase();
    const out = await syncWooOrders(client, [order(1, 'on-hold')]);
    expect(out.degradedStatus).toBe(0);
    expect(orders.get('1').status).toBe('on-hold');
  });

  it('REGRESSION: a failed upsert is reported instead of counted as synced', async () => {
    const { client } = fakeSupabase({ failOrderIds: ['2'] });
    const out = await syncWooOrders(client, [order(1), order(2), order(3)]);
    expect(out.synced).toBe(2);
    expect(out.failed).toBe(1);
    expect(out.errors.length).toBe(1);
    expect(out.errors[0]).toMatch(/Order 2/);
  });

  it('does not unlink an order that has no email or phone on a re-sync', async () => {
    const { client, orders } = fakeSupabase();
    await syncWooOrders(client, [order(1)]);
    const first = orders.get('1').contact_id;
    await syncWooOrders(client, [{ id: 1, status: 'completed', total: '1000.00', billing: {}, line_items: [] }]);
    expect(orders.get('1').contact_id).toBe(first);
  });

  it('recomputes contact stats once per contact, from completed orders only', async () => {
    const { client, log } = fakeSupabase();
    await syncWooOrders(client, [order(1, 'completed'), order(2, 'pending')]);
    // two contacts (different emails), one stats update each
    expect(log.contactUpdates.length).toBe(2);
    const patch = log.contactUpdates.find(u => u.patch.total_orders !== undefined);
    expect(patch).toBeTruthy();
  });

  it('stops cleanly at the time budget and says so', async () => {
    const { client, orders } = fakeSupabase();
    const out = await syncWooOrders(client, [order(1), order(2), order(3)], { deadline: Date.now() - 1 });
    expect(out.partial).toBe(true);
    expect(out.processed).toBe(0);
    expect(orders.size).toBe(0);
  });

  it('skips an order with no id without throwing', async () => {
    const { client } = fakeSupabase();
    const out = await syncWooOrders(client, [{ status: 'completed' }, order(5)]);
    expect(out.synced).toBe(1);
    expect(out.failed).toBe(1);
  });
});

describe('upsertWooOrder', () => {
  it('does not retry when the failure is not a CHECK violation', async () => {
    const { client, log } = fakeSupabase({ failOrderIds: ['7'] });
    const r = await upsertWooOrder(client, { woo_order_id: '7', status: 'on-hold' });
    expect(r.ok).toBe(false);
    expect(log.upserts).toBe(1);
  });
});
