/**
 * woocommerce/orders — pure helpers shared by api/woocommerce.ts and
 * api/woocommerce-webhook.ts. No I/O, no Node-only imports, so they are
 * unit-testable without a database or network.
 *
 * Why this exists: both handlers previously mapped WooCommerce orders
 * independently (and differently), wrote to two different tables, and the
 * sync silently dropped any order whose status violated the woo_orders CHECK
 * constraint. One mapper keeps the REST sync and the webhook consistent.
 */

/** Statuses accepted by the woo_orders.status CHECK constraint (schema.sql). */
export const DB_ORDER_STATUSES = [
  'pending',
  'processing',
  'completed',
  'cancelled',
  'refunded',
  'failed',
] as const;

export type DbOrderStatus = (typeof DB_ORDER_STATUSES)[number];

/** Row shape written to woo_orders (contact_id / synced_at are added by the caller). */
export interface WooOrderRow {
  woo_order_id: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string;
  billing_address: string;
  shipping_address: string;
  subtotal: number;
  tax_amount: number;
  shipping_amount: number;
  total_amount: number;
  currency: string;
  status: string;
  payment_method: string;
  order_notes: string;
  line_items: unknown[];
  created_at: string;
  updated_at: string;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : 0;
};

const str = (v: unknown): string => (v === null || v === undefined ? '' : String(v).trim());

/**
 * Normalise WC_STORE_URL: add https:// when the scheme is missing, drop any
 * trailing slash and a pasted /wp-json/... suffix. Returns '' for empty input.
 * A trailing slash used to produce `https://store.com//wp-json/...`, which some
 * hosts answer with a redirect that drops the Authorization header.
 */
export function normalizeStoreUrl(raw: unknown): string {
  let s = str(raw);
  if (!s) return '';
  // Always https (lower-cased scheme): consumer key/secret must never be sent
  // in cleartext, and every real store redirects http → https anyway.
  s = /^https?:\/\//i.test(s) ? s.replace(/^https?:\/\//i, 'https://') : `https://${s}`;
  return s.replace(/\/wp-json.*$/i, '').replace(/\/+$/, '');
}

/**
 * WooCommerce reports dates twice: local site time and *_gmt (no zone suffix).
 * Prefer GMT, treat it as UTC, and return an ISO string — or null if unusable.
 */
export function wooDateToIso(gmt?: unknown, local?: unknown): string | null {
  const g = str(gmt);
  if (g) {
    const iso = /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(g) ? g : `${g}Z`;
    const t = Date.parse(iso);
    if (!Number.isNaN(t)) return new Date(t).toISOString();
  }
  const l = str(local);
  if (l) {
    const t = Date.parse(l);
    if (!Number.isNaN(t)) return new Date(t).toISOString();
  }
  return null;
}

/** REST returns statuses without the `wc-` prefix, but custom/legacy rows may carry it. */
export function cleanStatus(status: unknown): string {
  return str(status).toLowerCase().replace(/^wc-/, '') || 'pending';
}

/**
 * Nearest status the woo_orders CHECK constraint accepts. Used ONLY as a retry
 * when the real status (e.g. `on-hold` or a custom DHD status) is rejected, so
 * the order is still saved instead of silently dropped.
 */
export function dbStatusFallback(status: unknown): DbOrderStatus {
  const s = cleanStatus(status);
  if ((DB_ORDER_STATUSES as readonly string[]).includes(s)) return s as DbOrderStatus;
  if (s === 'trash') return 'cancelled';
  // on-hold, checkout-draft and any custom status: still open work, treat as pending
  return 'pending';
}

const joinAddress = (a: any): string =>
  [a?.address_1, a?.address_2, a?.city, a?.state, a?.postcode].map(str).filter(Boolean).join(', ');

/** Customer display name: billing name → billing company → shipping name. */
export function customerNameFor(o: any): string {
  const billing = `${str(o?.billing?.first_name)} ${str(o?.billing?.last_name)}`.trim();
  if (billing) return billing;
  if (str(o?.billing?.company)) return str(o.billing.company);
  return `${str(o?.shipping?.first_name)} ${str(o?.shipping?.last_name)}`.trim();
}

/**
 * Map a WooCommerce REST/webhook order to a woo_orders row.
 *
 * Fixes vs the old inline mapping:
 *  - subtotal: the REST order has no top-level `subtotal`; sum the line items.
 *  - created_at/updated_at come from WooCommerce (previously every order looked
 *    "created" at sync time, which broke ordering and the stale-order automation).
 *  - payment_method is VARCHAR(50): truncated so long gateway titles don't fail the insert.
 */
export function mapWooOrderToRow(o: any, now: Date = new Date()): WooOrderRow {
  const items: any[] = Array.isArray(o?.line_items) ? o.line_items : [];
  const subtotalFromItems = items.reduce((sum, i) => sum + num(i?.subtotal), 0);
  const created = wooDateToIso(o?.date_created_gmt, o?.date_created) ?? now.toISOString();
  const modified = wooDateToIso(o?.date_modified_gmt, o?.date_modified) ?? created;

  return {
    woo_order_id: String(o?.id),
    customer_name: customerNameFor(o).slice(0, 255),
    customer_email: str(o?.billing?.email).toLowerCase().slice(0, 255),
    customer_phone: str(o?.billing?.phone).slice(0, 50),
    billing_address: joinAddress(o?.billing),
    shipping_address: joinAddress(o?.shipping),
    subtotal: subtotalFromItems,
    tax_amount: num(o?.total_tax),
    shipping_amount: num(o?.shipping_total),
    total_amount: num(o?.total),
    currency: (str(o?.currency) || 'JMD').slice(0, 10),
    status: cleanStatus(o?.status),
    payment_method: (str(o?.payment_method_title) || str(o?.payment_method)).slice(0, 50),
    order_notes: str(o?.customer_note),
    line_items: items,
    created_at: created,
    updated_at: modified,
  };
}

export interface WooFailure {
  /** Short, user-facing message (safe to show in the UI). */
  error: string;
  /** What to do about it. */
  hint: string;
  /** WooCommerce error code when the body was JSON, e.g. woocommerce_rest_authentication_error. */
  wcCode?: string;
}

const stripTags = (s: string): string => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Turn a failed WooCommerce REST response into something actionable.
 * A 403 can mean three very different things; the response body tells them apart:
 *   - JSON from WooCommerce  → the key is wrong or lacks permission
 *   - HTML / non-JSON        → a firewall or security plugin blocked the request
 *     before WooCommerce ever saw it (key regeneration will NOT help)
 * Never includes credentials or the raw body.
 */
export function classifyWooFailure(input: {
  status: number;
  contentType?: string;
  body?: string;
}): WooFailure {
  const { status } = input;
  const body = input.body ?? '';
  const looksJson = /json/i.test(input.contentType ?? '') || /^\s*[{[]/.test(body);

  let wcCode: string | undefined;
  let wcMessage = '';
  if (looksJson) {
    try {
      const parsed = JSON.parse(body);
      if (parsed && typeof parsed === 'object') {
        wcCode = typeof parsed.code === 'string' ? parsed.code : undefined;
        wcMessage = stripTags(str(parsed.message)).slice(0, 200);
      }
    } catch {
      /* fall through to the non-JSON branches */
    }
  }
  const fromWooCommerce = !!wcCode;
  const detail = wcMessage ? ` — ${wcMessage}` : '';

  if (status === 401 || (status === 403 && fromWooCommerce)) {
    const noPermission = status === 403 || /cannot_(view|list|edit)/.test(wcCode ?? '');
    return {
      error: `WooCommerce rejected the API credentials (${status})${detail}`,
      hint: noPermission
        ? 'The key authenticated but is not allowed to read this data. In WooCommerce → Settings → Advanced → REST API, make sure the key is owned by an admin/shop-manager user with Read (or Read/Write) permission.'
        : 'The store does not accept this consumer key/secret. In WooCommerce → Settings → Advanced → REST API, create a new Read key, then update WC_CONSUMER_KEY and WC_CONSUMER_SECRET in Vercel and redeploy.',
      wcCode,
    };
  }

  if (status === 403) {
    return {
      error: 'The request was blocked before it reached WooCommerce (403)',
      hint: 'A firewall or security layer (Cloudflare, ModSecurity/Imunify360, Wordfence, host WAF) is refusing server-to-server calls to /wp-json/wc/. Allow that path (or Vercel traffic) in the store’s security settings; regenerating the key will not fix this.',
    };
  }

  if (status >= 300 && status < 400) {
    return {
      error: `The store redirected the API request (${status})`,
      hint: 'Redirects are not followed, so credentials are never sent to another address. Set WC_STORE_URL to the exact final address of the site (check www vs non-www and https), then redeploy.',
    };
  }

  if (status === 404) {
    return {
      error: `WooCommerce REST API not found (404)${detail}`,
      hint: 'Check WC_STORE_URL points at the WordPress site root, WooCommerce is active, and Settings → Permalinks is not set to "Plain".',
      wcCode,
    };
  }

  if (status === 429) {
    return { error: 'WooCommerce rate-limited the request (429)', hint: 'Wait a minute and sync again.' };
  }

  if (status >= 500) {
    return {
      error: `The store returned a server error (${status})${detail}`,
      hint: 'This is on the WordPress/hosting side. Check the store’s PHP error log or try again shortly.',
      wcCode,
    };
  }

  return {
    error: `WooCommerce API error (${status})${detail}`,
    hint: 'Unexpected response from the store.',
    wcCode,
  };
}
