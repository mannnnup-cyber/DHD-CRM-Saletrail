# WP-SOCIAL-04 (reporting slice): Marketing attribution

- **Status:** Review (development verification only; not deployed, not live-accepted)
- **Branch:** `feat/marketing-attribution` (from master e0c4c55). **PR:** none.
- **Depends:** studio tables (`feat/content-studio-refresh`, unmerged), F4 contact identity, WooCommerce stored orders.

## Objective
Link social campaigns to enquiries, quotes, orders and verified net revenue, reporting only.

## Data used (all existing)
- `social_attributions` (campaign_id, contact_id, deal_id, created_at): manual CRM evidence, the only campaign link.
- `woo_orders` (contact_id, status, total_amount, currency, created_at); `quotes` (deal_id, status, created_at); `social_posts` (verified-published count per campaign).

## Rules implemented
- Unknown stays `unattributed`; no name/text/time guessing.
- First-touch (earliest evidence at or before the record) and last-touch (latest at or before) reported side by side; a touch after an order or quote is ignored.
- Net revenue = status `completed` with valid amount and currency. pending/processing/on-hold = unverified count; refunded, cancelled, failed excluded; invalid amounts counted separately.
- No cross-currency sum. Orders deduplicated by order id, once per model.
- Endpoint: `GET /api/social?action=attribution&days=N` (1..366, default 90), owner/manager only via the handler's existing server-verified `authorize()` (same contract as `authenticate()` in api/users.ts; `src/lib/api-auth.ts` is on unmerged PR #44 and not used). Caps: evidence 2000, orders 2000, quotes 1000, posts 5000, truncation flagged. Response: campaign names, counts and money only; no contact ids, email, phone, evidence text or message bodies. No provider call, no writes.

## Data-model blockers / limitations (no migration written)
1. `woo_orders` stores no UTM/campaign/source/referrer and no click or reference, so automatic tracked attribution is impossible; only manual evidence links.
2. Attribution is campaign-level; `social_attributions` has no post_id, so per-post revenue is not possible (published-post count only).
3. Partial refunds are not stored (only status `refunded`), so a partly refunded completed order is over-stated. Fix needs refund amounts persisted from the Woo webhook (additive migration, owner decision).
4. Quotes link only through deal evidence; deals link to leads, not contacts, so contact-attributed enquiries do not flow to quotes.
5. Quotes have no currency; quote amounts are omitted.
6. Social tables are absent on master; the endpoint returns `available:false` until the studio migration is applied (owner-authorised).
7. No UI.

## Verification
Development: vitest (library 11 tests, handler 7 tests), tsc, build. Six mutations (processing as net, later touch allowed, refunded as net, summed currencies, no dedupe, swapped first/last) each fail the suite. Live acceptance (real data, hosted DB, owner review of WooCommerce payment linkage) is NOT done.

## Security
Server-only secret key, role gate before any data query, bounded input and rows, sanitised errors, no migration, no RLS change, no provider write.
