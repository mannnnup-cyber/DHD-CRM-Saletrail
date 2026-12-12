import type { VercelRequest, VercelResponse } from '@vercel/node';
import { settingsOwner } from '../src/lib/settings/server.js';
import { classifyWooFailure, mapSavedOrderRow, normalizeStoreUrl, pipelineStageFor } from '../src/lib/woocommerce/orders.js';
import { syncWooOrders } from '../src/lib/woocommerce/persist.js';

// Credentials come from env vars only — never from query params
const WC_API_BASE = normalizeStoreUrl(process.env.WC_STORE_URL);
const WC_CONSUMER_KEY = (process.env.WC_CONSUMER_KEY || '').trim();
const WC_CONSUMER_SECRET = (process.env.WC_CONSUMER_SECRET || '').trim();

// Identify ourselves. Node's default "node" user agent is on many host WAF
// block-lists (ModSecurity/Imunify360), which answers 403 before WooCommerce
// ever sees the request. A browser-compatible token with our name passes the
// naive rules and gives the store owner something to allowlist.
const WC_USER_AGENT = 'Mozilla/5.0 (compatible; DHD-CRM/1.0)';

// Keep a margin under the function's maxDuration (vercel.json) so a big sync
// returns a partial result instead of being killed mid-write.
const SYNC_BUDGET_MS = 45_000;

/**
 * GET {store}/wp-json/wc/v3/{path} with the configured credentials.
 * HTTP Basic is tried first. Some hosts strip the Authorization header before
 * PHP sees it, which WooCommerce reports as 401; for HTTPS stores WooCommerce
 * documents consumer_key/consumer_secret query parameters as the fallback.
 * The URL (and so the secret) is never logged.
 */
async function wcFetch(path: string, timeoutMs = 20_000): Promise<Response> {
  const url = `${WC_API_BASE}/wp-json/wc/v3/${path}`;
  const basic = Buffer.from(`${WC_CONSUMER_KEY}:${WC_CONSUMER_SECRET}`).toString('base64');
  const base = { Accept: 'application/json', 'User-Agent': WC_USER_AGENT };
  // One time budget for the whole call (including the retry), so the caller's
  // deadline holds even when the first attempt is slow.
  const until = Date.now() + timeoutMs;
  const left = () => Math.max(1_000, until - Date.now());

  // redirect:'manual' — never follow a redirect with credentials attached. A
  // www/https/WAF redirect would otherwise carry the query-string secret to
  // another origin. A 3xx is reported to the owner as a WC_STORE_URL problem.
  const first = await fetch(url, {
    headers: { ...base, Authorization: `Basic ${basic}` },
    redirect: 'manual',
    signal: AbortSignal.timeout(left()),
  });
  if (first.status !== 401 || !url.startsWith('https://')) return first;

  const sep = url.includes('?') ? '&' : '?';
  return fetch(
    `${url}${sep}consumer_key=${encodeURIComponent(WC_CONSUMER_KEY)}&consumer_secret=${encodeURIComponent(WC_CONSUMER_SECRET)}`,
    { headers: base, redirect: 'manual', signal: AbortSignal.timeout(left()) },
  );
}

/** Respond with an actionable explanation of a failed WooCommerce call. */
async function upstreamFailure(res: VercelResponse, r: Response, what: string) {
  const body = await r.text().catch(() => '');
  const info = classifyWooFailure({
    status: r.status,
    contentType: r.headers.get('content-type') || '',
    body,
    server: r.headers.get('server') || '',
    cfRay: r.headers.get('cf-ray') || '',
  });
  // Status, WooCommerce error code and identified blocker only — no body, URL or credentials.
  console.error(`[woocommerce] ${what} failed: HTTP ${r.status}${info.wcCode ? ` (${info.wcCode})` : ''}${info.blockedBy ? ` [${info.blockedBy}]` : ''}`);
  return res.status(502).json({
    success: false,
    error: info.error,
    hint: info.hint,
    upstreamStatus: r.status,
    wcCode: info.wcCode,
    blockedBy: info.blockedBy,
  });
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'OPTIONS') return res.status(204).end();
  const methods: Record<string, string> = { configured: 'GET', test: 'GET', orders: 'GET', savedOrders: 'GET', customers: 'GET', products: 'GET', syncOrders: 'POST' };
  const action = req.query.action;
  if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(methods, action)) return res.status(400).json({ success: false, error: 'Unknown WooCommerce action.' });
  if (req.method !== methods[action]) return res.status(405).json({ success: false, error: `${methods[action]} required.` });
  const actor = await settingsOwner(req, res);
  if (!actor) return;
  const supabase = actor.admin;

  // Return config status so frontend knows if env vars are set
  if (req.query.action === 'configured') {
    return res.json({
      success: true,
      configured: !!(WC_API_BASE && WC_CONSUMER_KEY && WC_CONSUMER_SECRET),
      storeUrl: WC_API_BASE || null
    });
  }

  // Orders already saved in the CRM (from webhooks / sync). Works even when the
  // store's REST API is unreachable, so the page is never empty because of that.
  if (action === 'savedOrders') {
    const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
    const perPage = Math.min(100, Math.max(1, Math.floor(Number(req.query.per_page)) || 50));
    const from = (page - 1) * perPage;
    const { data, count, error } = await supabase
      .from('woo_orders')
      .select('woo_order_id,customer_name,customer_email,customer_phone,billing_address,total_amount,currency,status,payment_method,order_notes,line_items,created_at,updated_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, from + perPage - 1);
    if (error) {
      console.error('[woocommerce] savedOrders failed:', error.code || 'error');
      return res.status(500).json({ success: false, error: 'Could not load saved orders.' });
    }
    const total = count ?? (data || []).length;
    return res.json({ success: true, source: 'crm', total, pages: Math.max(1, Math.ceil(total / perPage)), orders: (data || []).map(mapSavedOrderRow) });
  }

  if (!WC_API_BASE || !WC_CONSUMER_KEY || !WC_CONSUMER_SECRET) {
    return res.status(400).json({
      success: false,
      error: 'WooCommerce credentials not configured. Add WC_STORE_URL, WC_CONSUMER_KEY, WC_CONSUMER_SECRET to Vercel environment variables.'
    });
  }

  try {
    switch (action) {

      case 'test': {
        // Test the same permission the sync needs (reading orders), so a green
        // result means Sync will work. Store details are best-effort extras.
        const probe = await wcFetch('orders?per_page=1');
        if (!probe.ok) return upstreamFailure(res, probe, 'test');

        let data: any = {};
        try {
          const sys = await wcFetch('system_status');
          if (sys.ok) data = await sys.json();
        } catch { /* system_status needs extra capability on some keys; not required */ }

        const cur = data.settings?.currency;
        return res.json({
          success: true,
          store: {
            name: data.settings?.general?.blogname || 'Dirty Hand Designs',
            url: WC_API_BASE,
            version: data.environment?.version || 'Unknown',
            currency: (typeof cur === 'string' ? cur : cur?.value) || 'JMD'
          }
        });
      }

      case 'orders': {
        const page = Number(req.query.page) || 1;
        const perPage = Number(req.query.per_page) || 50;
        const status = String(req.query.status || 'any');
        const after  = req.query.after  ? `&after=${encodeURIComponent(String(req.query.after))}`   : '';
        const before = req.query.before ? `&before=${encodeURIComponent(String(req.query.before))}` : '';
        const r = await wcFetch(
          `orders?page=${page}&per_page=${perPage}&status=${encodeURIComponent(status)}&orderby=date&order=desc${after}${before}`
        );
        if (!r.ok) return upstreamFailure(res, r, 'orders');

        const orders = await r.json();
        const totalOrders = parseInt(r.headers.get('X-WP-Total') || '0', 10);
        const totalPages = parseInt(r.headers.get('X-WP-TotalPages') || '1', 10);

        const mapped = orders.map((o: any) => ({
          id: `wc_${o.id}`,
          orderId: o.id,
          // Always a string: the UI calls string methods on it (search box)
          orderNumber: String(o.number ?? o.id),
          status: o.status,
          pipelineStage: pipelineStageFor(o.status),
          customerName: `${o.billing?.first_name || ''} ${o.billing?.last_name || ''}`.trim(),
          customerEmail: o.billing?.email || '',
          customerPhone: o.billing?.phone || '',
          company: o.billing?.company || '',
          address: `${o.billing?.address_1 || ''} ${o.billing?.city || ''}, ${o.billing?.state || ''}`.trim(),
          total: parseFloat(o.total || '0'),
          currency: o.currency || 'JMD',
          lineItems: (o.line_items || []).map((item: any) => ({
            name: item.name, quantity: item.quantity,
            price: parseFloat(item.price || '0'), total: parseFloat(item.total || '0')
          })),
          dateCreated: o.date_created,
          dateModified: o.date_modified,
          paymentMethod: o.payment_method_title || '',
          notes: o.customer_note || ''
        }));

        return res.json({ success: true, total: totalOrders, pages: totalPages, orders: mapped });
      }

      case 'customers': {
        const page = Number(req.query.page) || 1;
        const perPage = Number(req.query.per_page) || 50;
        const r = await wcFetch(`customers?page=${page}&per_page=${perPage}&orderby=registered_date&order=desc`);
        if (!r.ok) return upstreamFailure(res, r, 'customers');

        const customers = await r.json();
        const totalCustomers = parseInt(r.headers.get('X-WP-Total') || '0', 10);
        const totalCustomerPages = parseInt(r.headers.get('X-WP-TotalPages') || '1', 10);

        const mapped = customers.map((c: any) => ({
          id: `wc_customer_${c.id}`,
          wcId: c.id,
          name: `${c.first_name || ''} ${c.last_name || ''}`.trim() || c.username || 'Unknown',
          email: c.email || '',
          phone: c.billing?.phone || '',
          company: c.billing?.company || '',
          address: `${c.billing?.address_1 || ''} ${c.billing?.city || ''}`.trim(),
          totalSpent: parseFloat(c.total_spent || '0'),
          ordersCount: c.orders_count || 0,
          dateRegistered: c.date_created,
          avatarUrl: c.avatar_url || ''
        }));

        return res.json({ success: true, total: totalCustomers, pages: totalCustomerPages, customers: mapped });
      }

      case 'products': {
        const r = await wcFetch('products?per_page=50&status=publish');
        if (!r.ok) return upstreamFailure(res, r, 'products');
        const products = await r.json();
        return res.json({
          success: true,
          products: products.map((p: any) => ({
            id: p.id, name: p.name,
            price: parseFloat(p.price || '0'),
            category: p.categories?.[0]?.name || 'General',
            status: p.status
          }))
        });
      }

      case 'syncOrders': {
        // Pull recent orders from WooCommerce, link/create CRM contacts, upsert to woo_orders.
        // Params: per_page (default 50, max 100), page (start page, default 1),
        //         max_pages (default 1, max 10) to backfill several pages in one call.
        if (!supabase) {
          return res.status(503).json({ success: false, error: 'Supabase not configured' });
        }

        const perPage = Math.min(Math.max(Number(req.query.per_page) || 50, 1), 100);
        const startPage = Math.max(Number(req.query.page) || 1, 1);
        const maxPages = Math.min(Math.max(Number(req.query.max_pages) || 1, 1), 10);
        const deadline = Date.now() + SYNC_BUDGET_MS;

        const totals = { synced: 0, failed: 0, degradedStatus: 0, contactsLinked: 0, fetched: 0 };
        const errors: string[] = [];
        let partial = false;
        let nextPage: number | null = null;
        let totalPages = startPage;

        for (let page = startPage; page < startPage + maxPages && page <= totalPages; page++) {
          // Never START a fetch the budget can't cover (it would outlive
          // maxDuration and turn a partial result into a hard 504), and cap its
          // timeout to what is left.
          const remaining = deadline - Date.now();
          if (remaining < 3_000) { partial = true; nextPage = page; break; }
          const r = await wcFetch(
            `orders?page=${page}&per_page=${perPage}&status=any&orderby=date&order=desc`,
            Math.min(20_000, remaining),
          );
          if (!r.ok) {
            // Report what we already saved rather than hiding it behind the failure
            if (totals.synced > 0) { errors.push(`WooCommerce stopped responding at page ${page} (HTTP ${r.status})`); partial = true; nextPage = page; break; }
            return upstreamFailure(res, r, 'syncOrders');
          }

          const rawOrders = await r.json();
          if (!Array.isArray(rawOrders)) {
            return res.status(502).json({ success: false, error: 'WooCommerce returned an unexpected response (expected a list of orders)' });
          }
          totalPages = parseInt(r.headers.get('X-WP-TotalPages') || '1', 10) || 1;

          const out = await syncWooOrders(supabase, rawOrders, { deadline });
          totals.synced += out.synced;
          totals.failed += out.failed;
          totals.degradedStatus += out.degradedStatus;
          totals.contactsLinked += out.contactsLinked;
          totals.fetched += rawOrders.length;
          errors.push(...out.errors);

          if (out.partial) { partial = true; nextPage = page; break; }
          if (Date.now() > deadline) { partial = page < totalPages; nextPage = partial ? page + 1 : null; break; }
        }
        if (!partial && startPage + maxPages <= totalPages) nextPage = startPage + maxPages;

        // Success unless nothing at all could be saved
        const ok = totals.failed === 0 || totals.synced > 0;
        return res.status(ok ? 200 : 500).json({
          success: ok,
          ...(ok ? {} : { error: 'No orders could be saved to the CRM database', hint: errors[0] }),
          synced: totals.synced,
          failed: totals.failed,
          degradedStatus: totals.degradedStatus,
          contactsLinked: totals.contactsLinked,
          total: totals.fetched,
          partial,
          nextPage,
          errors: errors.slice(0, 20),
        });
      }

      default:
        return res.status(400).json({ success: false, error: `Unknown action: ${action}` });
    }
  } catch (err: any) {
    // fetch() throws (not returns) on DNS failure, TLS errors and timeouts
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    console.error('WooCommerce API error:', timedOut ? 'request timed out' : err?.code || err?.name || 'error');
    return res.status(timedOut ? 504 : 500).json({
      success: false,
      // Generic on purpose: library error
      // messages can embed the request URL (which may carry credentials).
      error: timedOut ? 'The store did not respond in time' : 'Internal server error',
      hint: timedOut ? 'The store may be slow or unreachable from Vercel. Try again shortly.' : undefined,
    });
  }
}
