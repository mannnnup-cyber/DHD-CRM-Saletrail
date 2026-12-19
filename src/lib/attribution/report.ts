/**
 * attribution/report — read-only data loader for the attribution report.
 * Takes a server-side Supabase client (secret key); selects ONLY the
 * non-PII columns the pure library needs and never returns raw rows.
 */
import { buildAttributionReport, type AttributionReport } from './index.js';

export const MAX_DAYS = 366;
export const DEFAULT_DAYS = 90;
export const ROW_CAPS = { evidence: 2000, orders: 2000, quotes: 1000, campaigns: 200, posts: 5000 } as const;

export function parseDays(raw: unknown): number {
  if (raw === undefined || raw === '') return DEFAULT_DAYS;
  if (typeof raw !== 'string' || !/^\d{1,3}$/.test(raw)) throw new RangeError('days must be a whole number between 1 and 366.');
  const n = Number(raw);
  if (n < 1 || n > MAX_DAYS) throw new RangeError('days must be a whole number between 1 and 366.');
  return n;
}

const missingTable = (e: any): boolean => !!e && (e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache/i.test(String(e.message ?? '')));

export interface AttributionResponse {
  success: true;
  available: boolean;
  unavailableReason?: string;
  windowDays: number;
  since: string;
  truncated: { evidence: boolean; orders: boolean; quotes: boolean; posts: boolean };
  report: AttributionReport | null;
}

export async function loadAttributionReport(sb: any, days: number, now: Date = new Date()): Promise<AttributionResponse> {
  const since = new Date(now.getTime() - days * 86400000).toISOString();
  const base = { success: true as const, windowDays: days, since, truncated: { evidence: false, orders: false, quotes: false, posts: false } };

  const camp = await sb.from('social_campaigns').select('id,name').order('created_at', { ascending: false }).limit(ROW_CAPS.campaigns);
  if (camp.error) {
    if (missingTable(camp.error)) return { ...base, available: false, unavailableReason: 'Social campaign tables are not present in this database.', report: null };
    throw new Error('campaigns query failed');
  }
  const ev = await sb.from('social_attributions').select('campaign_id,contact_id,deal_id,created_at').order('created_at', { ascending: false }).limit(ROW_CAPS.evidence + 1);
  if (ev.error) { if (missingTable(ev.error)) return { ...base, available: false, unavailableReason: 'Attribution evidence table is not present in this database.', report: null }; throw new Error('evidence query failed'); }
  const ord = await sb.from('woo_orders').select('woo_order_id,contact_id,status,total_amount,currency,created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(ROW_CAPS.orders + 1);
  if (ord.error) throw new Error('orders query failed');
  const quo = await sb.from('quotes').select('id,deal_id,status,created_at').gte('created_at', since).order('created_at', { ascending: false }).limit(ROW_CAPS.quotes + 1);
  if (quo.error) throw new Error('quotes query failed');
  const posts = await sb.from('social_posts').select('campaign_id,state').eq('state', 'published').limit(ROW_CAPS.posts + 1);

  const cut = <T,>(rows: T[] | null | undefined, cap: number): [T[], boolean] => { const r = rows || []; return [r.slice(0, cap), r.length > cap]; };
  const [evidence, evT] = cut<any>(ev.data, ROW_CAPS.evidence);
  const [orders, orT] = cut<any>(ord.data, ROW_CAPS.orders);
  const [quotes, quT] = cut<any>(quo.data, ROW_CAPS.quotes);
  const [postRows, poT] = cut<any>(posts.error ? [] : posts.data, ROW_CAPS.posts);

  const publishedPosts: Record<string, number> = {};
  if (!posts.error) for (const p of postRows) if (p.campaign_id) publishedPosts[p.campaign_id] = (publishedPosts[p.campaign_id] || 0) + 1;

  const report = buildAttributionReport({
    campaigns: (camp.data || []).map((c: any) => ({ id: String(c.id), name: String(c.name ?? '').slice(0, 120) })),
    evidence: evidence.map((e: any) => ({ campaign_id: e.campaign_id, contact_id: e.contact_id ?? null, deal_id: e.deal_id ?? null, created_at: e.created_at })),
    orders: orders.map((o: any) => ({ id: String(o.woo_order_id), contact_id: o.contact_id ?? null, status: o.status, total_amount: o.total_amount, currency: o.currency, created_at: o.created_at })),
    quotes: quotes.map((q: any) => ({ id: String(q.id), deal_id: q.deal_id ?? null, status: q.status, created_at: q.created_at })),
    publishedPosts: posts.error ? undefined : publishedPosts,
  });
  return { ...base, available: true, truncated: { evidence: evT, orders: orT, quotes: quT, posts: poT }, report };
}
