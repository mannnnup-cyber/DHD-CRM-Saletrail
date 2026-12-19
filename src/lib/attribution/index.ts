/**
 * attribution — pure, read-only marketing attribution (WP-SOCIAL-04 / chunk 8).
 *
 * Links social campaigns to enquiries, quotes, orders and VERIFIED NET revenue
 * using only evidence that already exists:
 *  - social_attributions rows (manual CRM evidence: campaign + contact and/or deal)
 *  - woo_orders (contact_id, status, total, currency, created_at)
 *  - quotes (deal_id, status, created_at)
 *
 * Rules (docs/DHD-Social-Media-Master-Plan.md section 8):
 *  - Unknown stays 'unattributed'. Nothing is guessed from names, text or timing alone.
 *  - A touch only counts for an order/quote created at or after the touch.
 *  - Net revenue counts ONLY status 'completed'. pending/processing/on-hold are
 *    'unverified'; refunded, cancelled, failed are excluded. Never counted as net.
 *  - Currencies are never summed together.
 *  - First-touch and last-touch are always reported side by side; each order is
 *    counted once per model (deduplicated by order id).
 *  - Output carries counts, ids of campaigns and money only: no contact data.
 *
 * No database or network access here; the caller supplies rows.
 */

export const UNATTRIBUTED = 'unattributed';

export interface AttributionCampaign { id: string; name: string }
export interface AttributionEvidence { campaign_id: string; contact_id: string | null; deal_id: string | null; created_at: string }
export interface AttributionOrder { id: string; contact_id: string | null; status: string; total_amount: number | string | null; currency: string | null; created_at: string }
export interface AttributionQuote { id: string; deal_id: string | null; status: string | null; created_at: string }

export interface AttributionInput {
  campaigns: AttributionCampaign[];
  evidence: AttributionEvidence[];
  orders: AttributionOrder[];
  quotes: AttributionQuote[];
  /** Verified-published post count by campaign id (optional). */
  publishedPosts?: Record<string, number>;
}

export type Money = Record<string, number>;
export type Model = 'first_touch' | 'last_touch';

export interface OrderBuckets {
  verifiedNet: Money;
  verifiedCount: number;
  unverifiedCount: number; // pending, processing, on-hold, unknown status
  refundedCount: number;
  cancelledCount: number; // cancelled + failed
  invalidCount: number; // non-finite or negative amounts
}

export interface CampaignReport {
  campaignId: string;
  name: string;
  publishedPosts: number | null;
  enquiries: Record<Model, { contacts: number; deals: number }>;
  quotes: Record<Model, { count: number; bySt: Record<string, number> }>;
  orders: Record<Model, OrderBuckets>;
}

export interface AttributionReport {
  campaigns: CampaignReport[];
  unattributed: { enquiries: { contacts: number; deals: number } | null; quotes: number; orders: OrderBuckets };
  totals: { orders: number; quotes: number };
  limitations: string[];
}

export const emptyBuckets = (): OrderBuckets => ({ verifiedNet: {}, verifiedCount: 0, unverifiedCount: 0, refundedCount: 0, cancelledCount: 0, invalidCount: 0 });

const ts = (s: string): number => { const t = Date.parse(s); return Number.isFinite(t) ? t : NaN; };

/** Pick the campaign a record belongs to under a model, or null (unattributed). */
export function pickTouch(touches: Array<{ campaign_id: string; at: number }> | undefined, model: Model, before: number): string | null {
  if (!touches || Number.isNaN(before)) return null;
  let best: { campaign_id: string; at: number } | null = null;
  for (const t of touches) {
    if (!Number.isFinite(t.at) || t.at > before) continue; // a later touch cannot have caused an earlier record
    if (!best) { best = t; continue; }
    if (model === 'first_touch' ? t.at < best.at : t.at > best.at) best = t;
    // exact ties: keep the lexicographically smallest campaign id so results are deterministic
    else if (t.at === best.at && t.campaign_id < best.campaign_id) best = t;
  }
  return best ? best.campaign_id : null;
}

/** Add an order to buckets. Only status 'completed' with a valid amount is verified net revenue. */
export function bucketOrder(b: OrderBuckets, o: AttributionOrder): void {
  const status = String(o.status || '').toLowerCase().replace(/^wc-/, '');
  if (status === 'refunded') { b.refundedCount++; return; }
  if (status === 'cancelled' || status === 'failed') { b.cancelledCount++; return; }
  if (status !== 'completed') { b.unverifiedCount++; return; }
  const amount = Number(o.total_amount);
  if (o.total_amount === null || o.total_amount === '' || !Number.isFinite(amount) || amount < 0) { b.invalidCount++; return; }
  const cur = (o.currency || '').trim().toUpperCase();
  if (!cur) { b.invalidCount++; return; } // unknown currency cannot be reported as money
  b.verifiedCount++;
  b.verifiedNet[cur] = Math.round(((b.verifiedNet[cur] || 0) + amount) * 100) / 100;
}

const dedupeById = <T extends { id: string }>(rows: T[]): T[] => { const seen = new Set<string>(); return rows.filter(r => !seen.has(r.id) && !!seen.add(r.id)); };

export function buildAttributionReport(input: AttributionInput): AttributionReport {
  const campaigns = dedupeById(input.campaigns.map(c => ({ ...c, id: c.id })));
  const known = new Set(campaigns.map(c => c.id));

  const byContact = new Map<string, Array<{ campaign_id: string; at: number }>>();
  const byDeal = new Map<string, Array<{ campaign_id: string; at: number }>>();
  for (const e of input.evidence) {
    if (!known.has(e.campaign_id)) continue; // evidence for an unknown campaign proves nothing here
    const at = ts(e.created_at);
    if (!Number.isFinite(at)) continue;
    if (e.contact_id) (byContact.get(e.contact_id) ?? byContact.set(e.contact_id, []).get(e.contact_id)!).push({ campaign_id: e.campaign_id, at });
    if (e.deal_id) (byDeal.get(e.deal_id) ?? byDeal.set(e.deal_id, []).get(e.deal_id)!).push({ campaign_id: e.campaign_id, at });
  }

  const models: Model[] = ['first_touch', 'last_touch'];
  const reports = new Map<string, CampaignReport>();
  for (const c of campaigns) {
    reports.set(c.id, {
      campaignId: c.id, name: c.name,
      publishedPosts: input.publishedPosts && c.id in input.publishedPosts ? input.publishedPosts[c.id] : null,
      enquiries: { first_touch: { contacts: 0, deals: 0 }, last_touch: { contacts: 0, deals: 0 } },
      quotes: { first_touch: { count: 0, bySt: {} }, last_touch: { count: 0, bySt: {} } },
      orders: { first_touch: emptyBuckets(), last_touch: emptyBuckets() },
    });
  }

  // Enquiries: each distinct contact / deal counted once per model (no time cutoff).
  for (const m of models) {
    for (const [, touches] of byContact) { const id = pickTouch(touches, m, Infinity); if (id) reports.get(id)!.enquiries[m].contacts++; }
    for (const [, touches] of byDeal) { const id = pickTouch(touches, m, Infinity); if (id) reports.get(id)!.enquiries[m].deals++; }
  }

  const unattributed = { quotes: 0, orders: emptyBuckets() };
  const orders = dedupeById(input.orders);
  const quotes = dedupeById(input.quotes);

  for (const q of quotes) {
    const at = ts(q.created_at);
    const st = String(q.status || 'unknown').toLowerCase();
    let anyAttributed = false;
    for (const m of models) {
      const id = q.deal_id ? pickTouch(byDeal.get(q.deal_id), m, at) : null;
      if (id) { anyAttributed = true; const r = reports.get(id)!.quotes[m]; r.count++; r.bySt[st] = (r.bySt[st] || 0) + 1; }
    }
    if (!anyAttributed) unattributed.quotes++;
  }

  for (const o of orders) {
    const at = ts(o.created_at);
    let anyAttributed = false;
    for (const m of models) {
      const id = o.contact_id ? pickTouch(byContact.get(o.contact_id), m, at) : null;
      if (id) { anyAttributed = true; bucketOrder(reports.get(id)!.orders[m], o); }
    }
    if (!anyAttributed) bucketOrder(unattributed.orders, o);
  }

  return {
    campaigns: [...reports.values()],
    unattributed: { enquiries: null, quotes: unattributed.quotes, orders: unattributed.orders },
    totals: { orders: orders.length, quotes: quotes.length },
    limitations: [
      'Attribution is campaign-level from manual CRM evidence; there is no post-level, UTM or click link in the stored order data.',
      'Orders link through contact_id only; quotes link through deal_id only.',
      'Net revenue = completed orders only. Partial refunds are not recorded in woo_orders, so a completed order that was partly refunded is over-stated until refunds are stored.',
      'Currencies are reported separately and never summed. Quote amounts are omitted (quotes carry no currency).',
      'Engagement is not evidence of causation; touches after an order are ignored.',
    ],
  };
}
