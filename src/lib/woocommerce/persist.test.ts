import { describe, it, expect, vi } from 'vitest';
import { syncWooOrders, upsertWooOrder, normalizePhone, resolveContact } from './persist';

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
            // Real filtering, like PostgREST: ilike honours % and _ (and \ escapes),
            // eq is exact. No .or(): the code under test must not build filter strings.
            const preds: ((c: any) => boolean)[] = [];
            let max = Infinity;
            const q: any = {
              ilike(col: string, pattern: string) {
                let re = '';
                for (let i = 0; i < pattern.length; i++) {
                  const ch = pattern[i];
                  if (ch === '\\' && i + 1 < pattern.length) re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                  else if (ch === '%' || ch === '*') re += '.*'; // PostgREST maps * to % and it cannot be escaped
                  else if (ch === '_') re += '.';
                  else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                }
                const rx = new RegExp(`^${re}$`, 'i');
                preds.push(c => rx.test(String(c[col] ?? '')));
                return q;
              },
              eq(col: string, v: any) { preds.push(c => c[col] === v); return q; },
              in(col: string, vals: any[]) { preds.push(c => vals.includes(c[col])); return q; },
              limit(n: number) { max = n; return q; },
              then(resolve: any) { resolve({ data: contacts.filter(c => preds.every(p => p(c))).slice(0, max), error: null }); },
            };
            return q;
          },
          insert(row: any) {
            const created = { id: `c${contacts.length + 1}`, ...row };
            contacts.push(created);
            return { select: () => ({ single: () => Promise.resolve({ data: { id: created.id }, error: null }) }) };
          },
          update(patch: any) {
            return { eq: (_k: string, id: string) => { log.contactUpdates.push({ id, patch }); const c = contacts.find(x => x.id === id); if (c) Object.assign(c, patch); return Promise.resolve({ error: null }); } };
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
  billing: { first_name: 'Ada', last_name: 'L', email: `ada${id}@example.com`, phone: `87655501${String(id).padStart(2, '0')}` },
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

describe('resolveContact (security: no filter injection, exact matching)', () => {
  const seed = (contacts: any[], rows: any[]) => rows.forEach(r => contacts.push(r));
  const src = { source: 'WOOCOMMERCE' };

  it('reuses the contact with the same email, ignoring case, and fills gaps', async () => {
    const { client, contacts, log } = fakeSupabase();
    seed(contacts, [{ id: 'k1', email: 'Ada@Example.com', phone: null, phone_normalized: null, company: null, sources: ['WHATSAPP'] }]);
    const id = await resolveContact(client, { name: 'Ada', email: 'ada@example.com', phone: '8765550100', ...src });
    expect(id).toBe('k1');
    expect(contacts.length).toBe(1);
    expect(log.contactUpdates[0].patch.sources).toEqual(['WHATSAPP', 'WOOCOMMERCE']);
    expect(log.contactUpdates[0].patch.phone_normalized).toBe('8765550100');
  });

  it('falls back to the phone number when the email is unknown', async () => {
    const { client, contacts } = fakeSupabase();
    seed(contacts, [{ id: 'k1', email: 'other@x.com', phone: '876 555 0100', phone_normalized: '8765550100', sources: ['WOOCOMMERCE'] }]);
    expect(await resolveContact(client, { name: 'A', email: 'new@x.com', phone: '876-555-0100', ...src })).toBe('k1');
  });

  it('REGRESSION: a crafted email cannot widen the filter and capture an unrelated contact', async () => {
    const { client, contacts } = fakeSupabase();
    seed(contacts, [{ id: 'victim', email: 'victim@corp.com', phone_normalized: '8760000000', sources: ['CRM'] }]);
    const id = await resolveContact(client, { name: 'Mallory', email: 'a@b.com,id.not.is.null', ...src });
    expect(id === 'victim').toBe(false);
    expect(contacts.length).toBe(2); // a new contact was created instead
  });

  it('REGRESSION: "_" and "%" are literal — john_smith@x.com must not merge with johnXsmith@x.com', async () => {
    const { client, contacts } = fakeSupabase();
    seed(contacts, [{ id: 'k1', email: 'johnXsmith@x.com', sources: [] }]);
    const id = await resolveContact(client, { name: 'John', email: 'john_smith@x.com', ...src });
    expect(id === 'k1').toBe(false);
    const id2 = await resolveContact(client, { name: 'Pct', email: '%@x.com', ...src });
    expect(id2 === 'k1').toBe(false);
  });

  it('REGRESSION: "*" (a PostgREST wildcard that cannot be escaped) is rejected by exact verification', async () => {
    const { client, contacts } = fakeSupabase();
    // Simulate a backend that WOULD return the broad match: the code must still verify exactly.
    seed(contacts, [{ id: 'k1', email: 'someone@x.com', sources: [] }]);
    const id = await resolveContact(client, { name: 'Star', email: '*@x.com', ...src });
    expect(id === 'k1').toBe(false);
  });

  it('creates a contact when there is no match', async () => {
    const { client, contacts } = fakeSupabase();
    const id = await resolveContact(client, { name: 'New', email: 'n@x.com', phone: '8765550101', ...src });
    expect(id).toBe('c1');
    expect(contacts[0].status).toBe('NEW');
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

const seedContacts = (c: any[], rows: any[]) => rows.forEach(r => c.push(r));

describe('syncWooOrders: identity ambiguity and existing customer association (WP-F4)', () => {
  const k = (id: string, extra: any = {}) => ({ id, email: null, phone_normalized: null, sources: [], ...extra });
  // Guards: an order being linked to "the first" of two contacts that share the billing phone.
  it('saves the order UNLINKED when the billing phone is shared by two contacts, and creates/changes no contact', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client, orders, contacts, log } = fakeSupabase();
    seedContacts(contacts, [k('a', { phone: '8765550105', phone_normalized: '8765550105' }), k('b', { phone: '876-555-0105', phone_normalized: '8765550105' })]);
    const out = await syncWooOrders(client, [order(5, 'completed', { billing: { first_name: 'X', email: 'nobody@x.com', phone: '8765550105' } })]);
    expect(out.synced).toBe(1);
    expect(out.contactsLinked).toBe(0);
    expect(orders.get('5')).not.toHaveProperty('contact_id');
    expect(contacts.length).toBe(2);
    expect(log.contactUpdates).toEqual([]);
  });
  // Guards: email owner vs phone owner conflict resolved by silently preferring one.
  it('saves the order UNLINKED when the billing email and phone belong to different contacts', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client, orders, contacts } = fakeSupabase();
    seedContacts(contacts, [k('a', { email: 'a@x.com' }), k('b', { phone: '8765550106', phone_normalized: '8765550106' })]);
    await syncWooOrders(client, [order(6, 'completed', { billing: { first_name: 'X', email: 'a@x.com', phone: '8765550106' } })]);
    expect(orders.get('6')).not.toHaveProperty('contact_id');
    expect(contacts.length).toBe(2);
  });
  // Guards: re-sync / webhook replay re-pointing an already-linked order to a different customer.
  it('NEVER reassigns an order already linked to a customer, even if its billing email now matches someone else', async () => {
    const { client, orders, contacts } = fakeSupabase();
    seedContacts(contacts, [k('original', { email: 'old@x.com' }), k('other', { email: 'ada6@example.com' })]);
    orders.set('7', { woo_order_id: '7', contact_id: 'original', status: 'completed' });
    const out = await syncWooOrders(client, [order(7)]); // billing email ada7@example.com
    expect(out.synced).toBe(1);
    expect(orders.get('7').contact_id).toBe('original');
    const other = await syncWooOrders(client, [order(6)]);
    expect(other.synced).toBe(1);
    expect(orders.get('7').contact_id).toBe('original');
  });
  it('links a not-yet-linked order to the single matching contact', async () => {
    const { client, orders, contacts } = fakeSupabase();
    seedContacts(contacts, [k('a', { email: 'ada8@example.com' })]);
    const out = await syncWooOrders(client, [order(8)]);
    expect(out.contactsLinked).toBe(1);
    expect(orders.get('8').contact_id).toBe('a');
  });
});
