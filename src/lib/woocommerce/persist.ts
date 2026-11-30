/**
 * woocommerce/persist — database side of the WooCommerce connector, shared by
 * the REST sync (api/woocommerce.ts) and the webhook (api/woocommerce-webhook.ts).
 *
 * Takes the Supabase client as a parameter (server-side, secret key) so it can
 * be tested with a fake and never touches the browser client.
 */

import { dbStatusFallback, mapWooOrderToRow } from './orders.js';

export function normalizePhone(raw: string): string {
  const digits = (raw || '').replace(/[^\d]/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

const CONTACT_COLUMNS = 'id, email, phone, phone_normalized, company, sources';

/** Escape LIKE metacharacters so an email is matched literally by ilike. */
const escapeLike = (s: string): string => s.replace(/[\\%_]/g, c => `\\${c}`);

/**
 * Find the existing contact for an email and/or phone.
 *
 * SECURITY: the previous version interpolated the (checkout-controlled) email
 * into a PostgREST `.or('email.ilike.<email>,...')` string. Commas/parentheses
 * could change the filter's meaning, and `%`, `_` and `*` are ilike wildcards
 * (`john_smith@x.com` matched `johnXsmith@x.com`), so an order could be linked
 * to — and overwrite the stats of — an unrelated customer. Now: values go
 * through the query builder (encoded, never parsed as filter grammar), and every
 * candidate is verified for an EXACT match in code, which also covers `*`
 * (PostgREST turns it into `%` and it cannot be escaped).
 */
async function findExistingContact(sb: any, emailLower: string, phoneNorm: string): Promise<any | null> {
  if (emailLower) {
    const { data } = await sb
      .from('contacts')
      .select(CONTACT_COLUMNS)
      .ilike('email', escapeLike(emailLower))
      .limit(5);
    const hit = (data || []).find((c: any) => String(c?.email || '').toLowerCase().trim() === emailLower);
    if (hit) return hit;
  }
  if (phoneNorm) {
    const { data } = await sb
      .from('contacts')
      .select(CONTACT_COLUMNS)
      .eq('phone_normalized', phoneNorm)
      .limit(5);
    const hit = (data || []).find((c: any) => c?.phone_normalized === phoneNorm);
    if (hit) return hit;
  }
  return null;
}

/** Find a contact by email/phone (filling gaps on the match) or create one. */
export async function resolveContact(
  sb: any,
  opts: { name: string; email?: string; phone?: string; company?: string; source: string },
): Promise<string | null> {
  const emailLower = (opts.email || '').toLowerCase().trim();
  const phoneNorm = normalizePhone(opts.phone || '');
  if (emailLower || phoneNorm) {
    const existing = await findExistingContact(sb, emailLower, phoneNorm);
    if (existing) {
      const updates: Record<string, any> = {};
      if (emailLower && !existing.email) updates.email = emailLower;
      if (phoneNorm && !existing.phone_normalized) {
        updates.phone_normalized = phoneNorm;
        if (opts.phone) updates.phone = opts.phone;
      }
      if (opts.company && !existing.company) updates.company = opts.company;
      const existingSources: string[] = existing.sources || [];
      if (opts.source && !existingSources.includes(opts.source)) updates.sources = [...existingSources, opts.source];
      if (Object.keys(updates).length > 0) await sb.from('contacts').update(updates).eq('id', existing.id);
      return existing.id;
    }
  }
  const { data, error } = await sb
    .from('contacts')
    .insert({
      name: opts.name || 'Unknown',
      email: emailLower || null,
      phone: opts.phone || null,
      phone_normalized: phoneNorm || null,
      company: opts.company || null,
      source: opts.source,
      sources: [opts.source],
      status: 'NEW',
    })
    .select('id')
    .single();
  if (error) {
    console.error('[woocommerce] resolveContact error:', error.message);
    return null;
  }
  return data.id;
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
      const contactId =
        mapped.customer_email || mapped.customer_phone
          ? await resolveContact(sb, {
              name: mapped.customer_name || 'WooCommerce Customer',
              email: mapped.customer_email || undefined,
              phone: mapped.customer_phone || undefined,
              company: o.billing?.company || undefined,
              source: 'WOOCOMMERCE',
            })
          : null;

      // Only send contact_id when we have one, so a re-sync never unlinks an order.
      const row: Record<string, any> = { ...mapped, synced_at: new Date().toISOString() };
      if (contactId) row.contact_id = contactId;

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
