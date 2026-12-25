/**
 * woocommerce/persist — database side of the WooCommerce connector, shared by
 * the REST sync (api/woocommerce.ts) and the webhook (api/woocommerce-webhook.ts).
 *
 * Takes the Supabase client as a parameter (server-side, secret key) so it can
 * be tested with a fake and never touches the browser client.
 */

import { dbStatusFallback, mapWooOrderToRow } from './orders.js';
import { resolveContactId } from '../contacts/identity.js';

// Identity resolution is shared with WhatsApp/email/GSM (WP-F4): no filter-string
// interpolation, exact verification, and ambiguity is never auto-merged.
export { normalizePhone } from '../contacts/identity.js';

/**
 * Find the single matching contact (filling gaps) or create one. Returns null
 * when the identity is ambiguous or the lookup failed: the order is then saved
 * unlinked for human review rather than attached to a guessed customer.
 */
export function resolveContact(
  sb: any,
  opts: { name: string; email?: string; phone?: string; company?: string; source: string },
): Promise<string | null> {
  return resolveContactId(sb, opts, 'woocommerce');
}

const isCheckViolation = (e: any): boolean =>
  !!e && (e.code === '23514' || /check constraint/i.test(String(e.message ?? '')));

const clip = (s: unknown, n = 200): string => String(s ?? '').slice(0, n);

/**
 * Upsert one order. If the database rejects the status (the woo_orders CHECK
 * only allows six values, so `on-hold` and custom DHD statuses fail), retry once
 * with the nearest allowed status rather than losing the order.
 */
export async function upsertWooOrder(
  sb: any,
  row: Record<string, any>,
): Promise<{ ok: boolean; degraded: boolean; error?: string }> {
  const write = (r: Record<string, any>) =>
    sb.from('woo_orders').upsert(r, { onConflict: 'woo_order_id', ignoreDuplicates: false });

  let { error } = await write(row);
  if (!error) return { ok: true, degraded: false };

  if (isCheckViolation(error)) {
    const fallback = dbStatusFallback(row.status);
    if (fallback !== row.status) {
      ({ error } = await write({ ...row, status: fallback }));
      if (!error) return { ok: true, degraded: true };
    }
  }
  return { ok: false, degraded: false, error: clip(error?.message) };
}

/** Recompute a contact's order totals from completed woo_orders. */
export async function refreshContactStats(sb: any, contactId: string): Promise<void> {
  const { data: rows, error } = await sb
    .from('woo_orders')
    .select('total_amount')
    .eq('contact_id', contactId)
    .eq('status', 'completed');
  if (error || !rows) return;
  const totalOrders = rows.length;
  const totalRevenue = rows.reduce((s: number, r: any) => s + (Number(r.total_amount) || 0), 0);
  await sb
    .from('contacts')
    .update({
      total_orders: totalOrders,
      total_revenue: totalRevenue,
      average_order_value: totalOrders > 0 ? totalRevenue / totalOrders : 0,
      updated_at: new Date().toISOString(),
    })
    .eq('id', contactId);
}

export interface SyncResult {
  /** Orders saved to woo_orders. */
  synced: number;
  /** Orders that could not be saved (see `errors`). */
  failed: number;
  /** Saved, but with a fallback status because the DB rejected the real one. */
  degradedStatus: number;
  contactsLinked: number;
  /** Orders attempted before stopping (== orders.length unless `partial`). */
  processed: number;
  /** True when the time budget ran out before every order was handled. */
  partial: boolean;
  errors: string[];
}

/**
 * Save WooCommerce orders and link them to CRM contacts.
 * Sequential on purpose: parallel contact resolution for the same customer
 * would race and create duplicate contacts. `deadline` (epoch ms) lets the
 * caller stop cleanly before the serverless function times out.
 */
export async function syncWooOrders(
  sb: any,
  orders: any[],
  opts: { deadline?: number } = {},
): Promise<SyncResult> {
  const result: SyncResult = {
    synced: 0,
    failed: 0,
    degradedStatus: 0,
    contactsLinked: 0,
    processed: 0,
    partial: false,
    errors: [],
  };
  const touchedContacts = new Set<string>();
  const addError = (msg: string) => {
    if (result.errors.length < 20) result.errors.push(msg);
  };

  for (const o of orders) {
    if (opts.deadline && Date.now() > opts.deadline) {
      result.partial = true;
      break;
    }
    result.processed++;
    try {
      if (o?.id === undefined || o?.id === null) {
        result.failed++;
        addError('Order without an id was skipped');
        continue;
      }
      const mapped = mapWooOrderToRow(o);
      // An order already linked to a customer is NEVER re-pointed by a re-sync or a
      // webhook replay (the billing email/phone may since belong to someone else).
      // If the lookup fails we do not guess either: the order is saved without a link
      // change and the existing association is preserved by the upsert.
      const prior = await sb.from('woo_orders').select('contact_id').eq('woo_order_id', String(mapped.woo_order_id));
      const linkedBefore: string | undefined = prior?.error ? undefined : (prior?.data || []).find((r: any) => r?.contact_id)?.contact_id;
      const contactId: string | null = linkedBefore
        ? linkedBefore
        : prior?.error || !(mapped.customer_email || mapped.customer_phone)
          ? null
          : await resolveContact(sb, {
              name: mapped.customer_name || 'WooCommerce Customer',
              email: mapped.customer_email || undefined,
              phone: mapped.customer_phone || undefined,
              company: o.billing?.company || undefined,
              source: 'WOOCOMMERCE',
            });

      // Only send contact_id for a NEW link, so a re-sync never unlinks or reassigns an order.
      const row: Record<string, any> = { ...mapped, synced_at: new Date().toISOString() };
      if (contactId && !linkedBefore) row.contact_id = contactId;

      const saved = await upsertWooOrder(sb, row);
      if (!saved.ok) {
        result.failed++;
        addError(`Order ${o.id}: ${saved.error || 'save failed'}`);
        continue;
      }
      result.synced++;
      if (saved.degraded) result.degradedStatus++;
      if (contactId) {
        result.contactsLinked++;
        touchedContacts.add(contactId);
      }
    } catch (err: any) {
      result.failed++;
      addError(`Order ${o?.id}: ${clip(err?.message)}`);
    }
  }

  // One stats refresh per contact instead of one per order.
  for (const id of touchedContacts) {
    try {
      await refreshContactStats(sb, id);
    } catch (err: any) {
      addError(`Contact ${id}: stats refresh failed (${clip(err?.message, 100)})`);
    }
  }
  return result;
}
