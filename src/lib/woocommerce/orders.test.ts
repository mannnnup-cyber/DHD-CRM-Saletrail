import { describe, it, expect } from 'vitest';
import {
  normalizeStoreUrl,
  wooDateToIso,
  cleanStatus,
  dbStatusFallback,
  mapWooOrderToRow,
  classifyWooFailure,
  DB_ORDER_STATUSES,
  mapSavedOrderRow,
  pipelineStageFor,
} from './orders';

describe('normalizeStoreUrl', () => {
  it('strips trailing slashes', () => expect(normalizeStoreUrl('https://shop.example.com/')).toBe('https://shop.example.com'));
  it('adds https when the scheme is missing', () => expect(normalizeStoreUrl('shop.example.com')).toBe('https://shop.example.com'));
  it('removes a pasted /wp-json suffix', () => expect(normalizeStoreUrl('https://shop.example.com/wp-json/wc/v3/')).toBe('https://shop.example.com'));
  it('keeps a subdirectory install', () => expect(normalizeStoreUrl('https://example.com/shop/')).toBe('https://example.com/shop'));
  it('upgrades http:// so credentials are never sent in cleartext', () => expect(normalizeStoreUrl('http://shop.example.com')).toBe('https://shop.example.com'));
  it('lower-cases the scheme', () => expect(normalizeStoreUrl('HTTPS://Shop.example.com/')).toBe('https://Shop.example.com'));
  it('returns empty for blank/undefined', () => {
    expect(normalizeStoreUrl('')).toBe('');
    expect(normalizeStoreUrl(undefined)).toBe('');
    expect(normalizeStoreUrl('   ')).toBe('');
  });
});

describe('wooDateToIso', () => {
  it('treats the zone-less GMT value as UTC', () => expect(wooDateToIso('2026-11-30T09:15:00')).toBe('2026-11-30T09:15:00.000Z'));
  it('respects an explicit offset', () => expect(wooDateToIso('2026-11-30T09:15:00-05:00')).toBe('2026-11-30T14:15:00.000Z'));
  it('falls back to the local value', () => expect(wooDateToIso(undefined, '2026-11-30T09:15:00Z')).toBe('2026-11-30T09:15:00.000Z'));
  it('returns null when nothing is usable', () => {
    expect(wooDateToIso(undefined, undefined)).toBeNull();
    expect(wooDateToIso('not a date', '')).toBeNull();
  });
});

describe('status handling', () => {
  it('lower-cases and strips the wc- prefix', () => expect(cleanStatus('WC-Completed')).toBe('completed'));
  it('defaults an empty status to pending', () => expect(cleanStatus('')).toBe('pending'));
  it('keeps statuses the DB already accepts', () => {
    for (const s of DB_ORDER_STATUSES) expect(dbStatusFallback(s)).toBe(s);
  });
  it('maps on-hold and custom statuses to pending', () => {
    expect(dbStatusFallback('on-hold')).toBe('pending');
    expect(dbStatusFallback('quote-sent')).toBe('pending');
    expect(dbStatusFallback('wc-in-production')).toBe('pending');
  });
  it('maps trash to cancelled', () => expect(dbStatusFallback('trash')).toBe('cancelled'));
});

const wcOrder = {
  id: 1234,
  number: '1234',
  status: 'on-hold',
  currency: 'JMD',
  total: '11500.00',
  total_tax: '1500.00',
  shipping_total: '500.00',
  payment_method: 'bacs',
  payment_method_title: 'Direct bank transfer — National Commercial Bank Jamaica Limited, Half Way Tree',
  customer_note: 'Please call first',
  date_created: '2026-11-29T08:00:00',
  date_created_gmt: '2026-11-29T13:00:00',
  date_modified_gmt: '2026-11-30T09:00:00',
  billing: { first_name: 'Ada', last_name: 'Lovelace', email: ' Ada@Example.COM ', phone: '+1 876 555 0100', company: 'Analytical Co', address_1: '1 King St', city: 'Kingston', state: 'KIN' },
  shipping: { first_name: 'Ada', last_name: 'L', address_1: '2 Harbour St', city: 'Kingston' },
  line_items: [
    { id: 1, name: 'Business cards', quantity: 2, subtotal: '4000.00', total: '4000.00' },
    { id: 2, name: 'Flyers', quantity: 1, subtotal: '5500.00', total: '5500.00' },
  ],
};

describe('mapWooOrderToRow', () => {
  const row = mapWooOrderToRow(wcOrder);

  it('uses the Woo order id as a string key', () => expect(row.woo_order_id).toBe('1234'));
  it('sums line-item subtotals (REST orders have no top-level subtotal)', () => expect(row.subtotal).toBe(9500));
  it('maps tax, shipping and total', () => {
    expect(row.tax_amount).toBe(1500);
    expect(row.shipping_amount).toBe(500);
    expect(row.total_amount).toBe(11500);
  });
  it('normalises the email', () => expect(row.customer_email).toBe('ada@example.com'));
  it('builds names and addresses', () => {
    expect(row.customer_name).toBe('Ada Lovelace');
    expect(row.billing_address).toBe('1 King St, Kingston, KIN');
    expect(row.shipping_address).toBe('2 Harbour St, Kingston');
  });
  it('keeps the real status (the persist layer decides about fallbacks)', () => expect(row.status).toBe('on-hold'));
  it('truncates payment_method to the VARCHAR(50) column', () => expect(row.payment_method.length).toBeLessThanOrEqual(50));
  it('takes created/updated from WooCommerce, not the sync time', () => {
    expect(row.created_at).toBe('2026-11-29T13:00:00.000Z');
    expect(row.updated_at).toBe('2026-11-30T09:00:00.000Z');
  });
  it('keeps the raw line items for the contact timeline', () => expect(row.line_items.length).toBe(2));
  it('survives a nearly empty order', () => {
    const r = mapWooOrderToRow({ id: 9 }, new Date('2026-01-01T00:00:00Z'));
    expect(r.woo_order_id).toBe('9');
    expect(r.customer_name).toBe('');
    expect(r.total_amount).toBe(0);
    expect(r.currency).toBe('JMD');
    expect(r.status).toBe('pending');
    expect(r.created_at).toBe('2026-01-01T00:00:00.000Z');
    expect(r.updated_at).toBe('2026-01-01T00:00:00.000Z');
  });
  it('falls back to the company name when there is no personal name', () => {
    expect(mapWooOrderToRow({ id: 2, billing: { company: 'Acme' } }).customer_name).toBe('Acme');
  });
});

describe('classifyWooFailure', () => {
  it('401 from WooCommerce → regenerate the key', () => {
    const f = classifyWooFailure({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'woocommerce_rest_authentication_error', message: 'Consumer key is invalid.' }),
    });
    expect(f.wcCode).toBe('woocommerce_rest_authentication_error');
    expect(f.hint).toMatch(/create a new Read key/);
  });
  it('403 with a WooCommerce JSON body → permission problem, not a firewall', () => {
    const f = classifyWooFailure({
      status: 403,
      contentType: 'application/json; charset=UTF-8',
      body: JSON.stringify({ code: 'woocommerce_rest_cannot_view', message: 'Sorry, you cannot list resources.' }),
    });
    expect(f.hint).toMatch(/Read \(or Read\/Write\)/);
    expect(f.error).toMatch(/rejected the API credentials/);
  });
  it('403 with an HTML body → blocked by a firewall; key regeneration will not help', () => {
    const f = classifyWooFailure({ status: 403, contentType: 'text/html', body: '<html><h1>Forbidden</h1></html>' });
    expect(f.error).toMatch(/blocked before it reached WooCommerce/);
    expect(f.hint).toMatch(/will not fix this/);
    expect(f.wcCode).toBeUndefined();
  });
  it('403 block page identified as Cloudflare from the cf-ray header', () => {
    const f = classifyWooFailure({ status: 403, contentType: 'text/html', body: '<html><title>Just a moment...</title></html>', server: 'cloudflare', cfRay: '8a1b2c3d4e5f-MIA' });
    expect(f.blockedBy).toBe('Cloudflare');
    expect(f.error).toMatch(/by Cloudflare/);
    expect(f.hint).toMatch(/Security → Events/);
    expect(f.hint).toMatch(/Do not allowlist by IP/);
  });
  it('403 block page identified as Wordfence from its body', () => {
    const f = classifyWooFailure({ status: 403, contentType: 'text/html', body: '<h1>Your access to this site has been limited</h1><p>Generated by Wordfence at Mon</p>' });
    expect(f.blockedBy).toBe('Wordfence');
    expect(f.hint).toMatch(/Allowlisted URLs/);
  });
  it('403 identified as Imunify360 / Sucuri / ModSecurity', () => {
    expect(classifyWooFailure({ status: 403, contentType: 'text/html', body: '<p>blocked by Imunify360 bot-protection</p>' }).blockedBy).toMatch(/Imunify360/);
    expect(classifyWooFailure({ status: 403, contentType: 'text/html', body: '<p>Sucuri Website Firewall - Access Denied</p>' }).blockedBy).toMatch(/Sucuri/);
    expect(classifyWooFailure({ status: 403, contentType: 'text/html', body: 'Not Acceptable! Mod_Security' }).blockedBy).toMatch(/ModSecurity/);
  });
  it('unrecognised 403 page: says so and shows only the page title, never the body', () => {
    const f = classifyWooFailure({ status: 403, contentType: 'text/html', body: '<html><head><title>403 Forbidden</title></head><body>secret-internal-detail 10.0.0.5</body></html>' });
    expect(f.blockedBy).toBeUndefined();
    expect(f.hint).toMatch(/could not be identified/);
    expect(f.hint).toMatch(/403 Forbidden/);
    expect(/secret-internal-detail|10\.0\.0\.5/.test(f.error + f.hint)).toBe(false);
  });
  it('a 403 with a WooCommerce JSON body is never mistaken for a firewall block', () => {
    const f = classifyWooFailure({ status: 403, contentType: 'application/json', body: '{"code":"woocommerce_rest_cannot_view","message":"no"}', cfRay: 'abc' });
    expect(f.blockedBy).toBeUndefined();
    expect(f.error).toMatch(/rejected the API credentials/);
  });
  it('404 → points at URL / permalinks', () => {
    expect(classifyWooFailure({ status: 404, contentType: 'application/json', body: '{"code":"rest_no_route","message":"No route"}' }).hint).toMatch(/Permalinks/);
  });
  it('3xx → tells the owner to fix WC_STORE_URL; credentials are never sent on', () => {
    const f = classifyWooFailure({ status: 301, contentType: 'text/html', body: '' });
    expect(f.error).toMatch(/redirected/);
    expect(f.hint).toMatch(/WC_STORE_URL/);
  });
  it('5xx → store-side error', () => expect(classifyWooFailure({ status: 502, body: '' }).error).toMatch(/server error \(502\)/));
  it('strips HTML from messages and never echoes the raw body', () => {
    const f = classifyWooFailure({
      status: 401,
      contentType: 'application/json',
      body: JSON.stringify({ code: 'x', message: '<b>Bad</b> key' }),
    });
    expect(f.error).toMatch(/Bad key/);
    expect(f.error.includes('<b>')).toBe(false);
  });
});

describe('saved orders (woo_orders rows) for the page', () => {
  const row = {
    woo_order_id: '47340', customer_name: 'Ada Lovelace', customer_email: 'ada@example.com', customer_phone: '+18765550100',
    billing_address: '1 King St, Kingston', total_amount: '11500.00', currency: 'JMD', status: 'on-hold', payment_method: 'Direct bank transfer',
    order_notes: 'Call first', created_at: '2026-12-07T21:53:56+00:00', updated_at: '2026-12-07T21:54:00+00:00',
    line_items: [{ name: 'Business cards', quantity: 2, total: '4000.00' }, { name: 'Flyers', quantity: 1, price: '5500', total: '5500' }],
  };
  it('maps a row to the live-order shape', () => {
    const o = mapSavedOrderRow(row);
    expect(o).toMatchObject({ id: 'wc_47340', orderId: 47340, orderNumber: '47340', status: 'on-hold', pipelineStage: 'Consultation', total: 11500, currency: 'JMD', company: '', address: '1 King St, Kingston', notes: 'Call first', dateCreated: '2026-12-07T21:53:56+00:00' });
    expect(typeof o.orderNumber).toBe('string');
  });
  it('derives a unit price from the line total when the item has none', () => {
    const [a, b] = mapSavedOrderRow(row).lineItems;
    expect(a).toEqual({ name: 'Business cards', quantity: 2, price: 2000, total: 4000 });
    expect(b.price).toBe(5500);
  });
  it('survives null/odd values', () => {
    const o = mapSavedOrderRow({ woo_order_id: null, line_items: 'bad', total_amount: null, status: null });
    expect(o.id).toBe('wc_'); expect(o.lineItems).toEqual([]); expect(o.total).toBe(0); expect(o.status).toBe('pending'); expect(o.currency).toBe('JMD');
  });
  it('pipeline stages match the live feed', () => {
    expect(pipelineStageFor('wc-completed')).toBe('Delivered');
    expect(pipelineStageFor('refunded')).toBe('Lost');
    expect(pipelineStageFor('quote-sent')).toBe('New Lead');
  });
});
