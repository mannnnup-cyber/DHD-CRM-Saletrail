# WP-OPS-05: Partial-refund storage and accurate net revenue

## Metadata

- **Work Packet ID:** `WP-OPS-05`
- **Title:** Store WooCommerce refunds per order and compute net revenue from them
- **Status:** `Planned` (draft written 2026-12-31; not approved, nothing started)
- **Priority:** `P3` (never ahead of security releases)
- **Owner:** Principal Architect (scope); follops-lead (orchestration)
- **Assigned Agent(s):** one implementation agent (follops-integrations), independent follops-qa, follops-security (required: webhook-fed write path, new table, money figures)
- **Branch (proposed):** `feat/ops-05-refunds-net-revenue`. One WP = one branch = one implementation agent.
- **Dependencies:** PR #53 `feat/marketing-attribution` @9a04ce8 must land first, or this branch is based on it (it changes `bucketOrder` there). Owner decision on refund storage (Q7 in `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md`; open decision "refund storage for attribution" in `docs/ops/FOLLOPS-CHECKPOINT.md`). Master already contains the WooCommerce stored-orders code (PR #36). The #38 studio migration is needed only for the attribution data, not for this storage.

## Objective and problem

The attribution report (#53) sums `woo_orders.total_amount` for orders with status `completed`. WooCommerce partial refunds do not change an order's status (the order stays `completed`), and FollOps stores no refund amount, so a partly refunded order is counted at its full value: net revenue is over-stated. The same gross figure feeds `refreshContactStats` (contact `total_revenue`). This packet stores refunds per order (amount and date, idempotently, from the WooCommerce webhook and sync) and defines net = total minus refunds, with unknown refund state reported as unknown, never as zero.

## Current behaviour (evidence)

- `supabase/schema-update.sql` lines 37 to 58 (`woo_orders`): `woo_order_id` unique, `contact_id`, customer fields, `subtotal`, `tax_amount`, `shipping_amount`, `total_amount DECIMAL(15,2)`, `currency VARCHAR(10) DEFAULT 'JMD'`, `status` CHECK in (`pending`, `processing`, `completed`, `cancelled`, `refunded`, `failed`), `payment_method`, `order_notes`, `line_items JSONB`, `created_at`, `updated_at`, `synced_at`. No refund column or table. Hosted shape not verified (no hosted query).
- `src/lib/woocommerce/orders.ts` `mapWooOrderToRow`: maps `total` to `total_amount`, `total_tax`, `shipping_total`, currency default `'JMD'` when absent (note: a missing currency becomes JMD on write, while #53 reports an empty currency as invalid; a row written by this mapper always has a currency). It never reads a `refunds` field; the raw order is not stored. `created_at` and `updated_at` come from the WooCommerce GMT dates. `date_completed` and `date_paid` are not stored.
- `src/lib/woocommerce/persist.ts`: `upsertWooOrder` upserts on `woo_order_id`; `dbStatusFallback` maps `on-hold` and custom statuses to `pending` when the CHECK rejects them. `refreshContactStats` sums `total_amount` of `completed` orders into `contacts.total_revenue`, with no refund deduction.
- `api/woocommerce-webhook.ts`: signature-verified (HMAC of the raw bytes, `verifyWooSignature`; `WC_WEBHOOK_SECRET`). Handles topics `order.created` and `order.updated` through `syncWooOrders`; any other `order.*` topic returns 200 with `skipped: true` (line about 135). No refund topic is handled. Whether WooCommerce sends `order.updated` when only a refund is added, and which webhook topics the DHD store has actually configured: **not verified** (needs the WooCommerce webhook list and a test refund in a non-production order).
- `api/woocommerce.ts` sync action (`orders?page=...&status=any`) feeds the same `syncWooOrders`.
- WooCommerce REST order objects carry a `refunds` array (id, reason, total as a negative decimal string) and refunds are also available at `GET /orders/<id>/refunds` with a creation date. This comes from the WooCommerce REST documentation, **not verified in this repo or against DHD's store version**; a captured real payload (with customer data removed) must be the implementation agent's first step and becomes a test fixture.
- #53 `src/lib/attribution/index.ts` `bucketOrder`: only `completed` with a valid amount and non-empty currency is net; `refunded` excluded; limitation 3 in its WP states partial refunds are over-stated.
- Shipping and tax: `total_amount` is WooCommerce's order total (it includes shipping and tax). Whether "revenue" should include them: Q7, not decided.

## Scope

In scope:
- [ ] Persist each refund (order reference, refund id, amount, refund date) idempotently from the webhook and from the sync.
- [ ] Track whether an order's refund state is known (captured) or unknown.
- [ ] Net revenue function: `net = total_amount - sum(refunds)` for orders with captured refund state; orders with unknown state reported as `refundStateUnknown`.
- [ ] Change #53 `bucketOrder` and its loader to use it; expose refunded amount and refund counts in the attribution output.
- [ ] A read-only reconciliation report (counts only) of orders whose stored refund state is unknown, so the owner can run the existing sync to fill them.
- [ ] Decision-dependent: apply net to `refreshContactStats`.

Out of scope:
- [ ] Any hosted data backfill by SQL or any UPDATE of existing orders (history fills only through the existing sync, when the owner authorizes running it).
- [ ] Storing refund reason text or customer free text (can contain personal data; not needed).
- [ ] Creating, approving or changing refunds in WooCommerce (read-only ingestion).
- [ ] Currency conversion (currencies stay separate).
- [ ] Accounting-grade reporting, taxes, fees, payment-gateway reconciliation.
- [ ] A UI.

## Design

1. **Table `woo_order_refunds` (new).** `woo_order_id varchar(100) NOT NULL REFERENCES woo_orders(woo_order_id) ON DELETE CASCADE`, `woo_refund_id varchar(100) NOT NULL`, `amount numeric(15,2) NOT NULL CHECK (amount > 0)` (stored positive; the negative sign in WooCommerce payloads is normalised in code), `refunded_at timestamptz NULL` (null when the payload lacks a date: unknown, not invented), `created_at timestamptz NOT NULL DEFAULT now()`, `PRIMARY KEY (woo_order_id, woo_refund_id)`. The composite key makes replays and retries idempotent (`upsert ... ON CONFLICT DO UPDATE` of amount and date only). No reason text. `woo_orders.woo_order_id` is `UNIQUE`, so it is a valid foreign-key target (schema-update.sql line 39).
2. **Column on `woo_orders`:** `refunds_captured_at timestamptz NULL` (additive). NULL means refund state unknown for that order (every existing row); a timestamp means the order's refund list was read from a payload that contained the `refunds` field at that time. An order captured with an empty list has known zero refunds. No default, no backfill.
3. **Write path.** `mapWooOrderToRow` stays unchanged for the order columns; a new pure function `extractRefunds(order)` returns `{ captured: boolean, refunds: { id, amount, refundedAt|null }[] }`, with `captured = Array.isArray(order.refunds)`. After a successful order upsert, `syncWooOrders` replaces the order's refund set using upserts for present refunds and, for refunds that disappeared from a captured list (deleted in WooCommerce), removal of those rows (deletion scoped to that order and only those ids; this is data reconciliation of the table this WP owns, not a destructive schema change, and is covered by tests). Writes to the new objects must never fail the order save: on a missing table or column (42P01, 42703, PGRST205) the order is still saved and a count/code-only log line is written; the webhook keeps its current 200/500 contract for the order itself.
4. **Net computation.** Pure `netRevenue(order, refunds)`: unknown refund state gives `{ state: 'unknown' }`; captured gives `net = total - sum`, rounded to cents; `sum > total` or any negative result gives `invalid` (counted separately, not clamped silently); status `refunded` continues to be excluded as today (a fully refunded order also normally has refunds summing to the total; the two signals must not double-subtract: status `refunded` wins and the order is excluded). Statuses `cancelled` and `failed` stay excluded. Money math in integer cents to avoid float drift.
5. **Period semantics (owner decision).** Default to the order's `created_at` period for net revenue (same as #53's window), which is what the stored data supports; a refund in a later period is shown as `refundsAfterWindow` information only. Recognising revenue by completion or payment date, or booking refunds in the period they occurred, needs `date_completed` / `date_paid` (not stored today) and is a different, larger change; it is listed as an owner decision, not built here.
6. **Attribution output.** `OrderBuckets.verifiedNet` becomes net of refunds for captured orders; new fields `refundedTotal` (by currency), `refundStateUnknownCount`, `partiallyRefundedCount`. Orders with unknown refund state are **not** added to verified net; they are counted under `refundStateUnknownCount` with their gross held separately as `unverifiedGross` (decision: conservative; the owner may instead prefer "gross with warning"). This is a deliberate behaviour change from #53 and requires the owner's explicit choice.
7. **Loader.** `loadAttributionReport` additionally reads `woo_order_refunds` (`woo_order_id, amount, refunded_at`) and `woo_orders.refunds_captured_at` for the window orders, in bounded pages, with a truncation flag, and degrades to the #53 behaviour plus a note when the new objects do not exist.
8. **Reconciliation endpoint (optional, small).** `GET /api/woocommerce?action=refundCoverage` (owner/manager), counts only: orders total, captured, unknown, for the window.

## Data and migration impact

- One migration: `CREATE TABLE IF NOT EXISTS public.woo_order_refunds (...)`, `ALTER TABLE public.woo_orders ADD COLUMN IF NOT EXISTS refunds_captured_at timestamptz`, RLS enabled on the new table, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`, `GRANT ... TO service_role` (convention of `20261021172932_whatsapp_inbox_read_state.sql`; note that `schema-update.sql` gives `woo_orders` an "Allow all access" policy in the repo definition, hosted state unknown and not changed here). Additive, idempotent (re-run is a no-op), no UPDATE, no DROP, no TRUNCATE, no default, no table rewrite.
- Ordered: timestamp later than every migration in the integration stack (latest known `20261218000000`), allocated at branch time; independent of the OPS-02, 03, 04 tables. `woo_orders` must exist on hosted before the migration (it is created by `schema-update.sql`, not by a tracked migration; existence on hosted is **not verified**, and the migration must fail clearly rather than create it if absent). Applies only after migration-history reconciliation and owner authorization.
- History: existing orders keep `refunds_captured_at = NULL` until the owner authorizes one run of the existing WooCommerce sync (`POST`/sync action) after deploy; that run only reads WooCommerce and upserts. Until then, reports label them unknown. No SQL backfill.
- Rollback: revert code; table and column stay inert. Dropping them deletes stored refund data and is destructive: separate owner authorization (D1).

## Testing requirements

Unit:
- [ ] `extractRefunds`: field absent (captured false), empty array (captured true, none), single and several refunds, negative-string amounts, positive amounts, malformed amount, missing date, duplicate refund ids in one payload.
- [ ] `netRevenue`: unknown, zero refunds, partial, full refund by amounts, refund sum greater than total (invalid), status `refunded` no double subtraction, cents arithmetic (for example 0.1 + 0.2 cases), multiple currencies never mixed.
- [ ] `syncWooOrders`: refunds written after order upsert; replay is idempotent; a removed refund is deleted for that order only; refund write failure or missing table never fails the order; existing `src/lib/woocommerce/persist.test.ts` cases unchanged.
- [ ] Webhook: signature handling unchanged (existing `api/woocommerce-webhook.test.ts` green); payload with `refunds` stores them; a payload without the field leaves `refunds_captured_at` NULL and deletes nothing.
- [ ] #53 library and handler tests updated: completed partial refund reduces net; unknown state excluded from net and counted; `refunded` status unchanged; dedupe and first/last touch unchanged.

Real-PG: migration twice; CHECK rejects non-positive amounts; composite key rejects duplicates and the upsert path updates them; cascade removal when an order is deleted; FK blocks a refund for an unknown order; privilege check for `anon`/`authenticated`; a SQL aggregate of net for a fixture equals the TypeScript result (parity).

Mutation proofs (suite must fail, each recorded): (1) ignore refunds; (2) treat unknown refund state as zero refunds; (3) subtract refunds from a `refunded` order as well; (4) sum refunds across orders; (5) float arithmetic instead of cents; (6) clamp negative net to zero silently; (7) delete refunds when the payload has no `refunds` field; (8) let a refund write error fail the order save; (9) sum different currencies; (10) drop the composite key (replay doubles the refund).

Also tsc, full vitest, build, real-PG with counts.

## Security and privacy review

Required: follops-security.
- The refund data enters through the existing signed WooCommerce webhook (HMAC over raw bytes). Confirm no new unauthenticated path; the sync is an authenticated action. Payload size limits stay.
- Input is attacker-influenced if the signature secret leaks: validate amounts (finite, bounded, two decimals), ids (length cap), never interpolate into filters; use the query builder only.
- No refund reasons or customer text stored; no contact data in the new table; report output stays counts and money by currency.
- Money integrity: an over-refund or negative net must surface as `invalid`, not as a silent figure.
- Migration review for RLS and grants. Not verified: hosted privileges on `woo_orders` (repo schema carries a permissive policy).

## Dependencies and sequencing

#53 landed or stacked; owner decisions below; the sync run for history is a separate authorized operation; `refreshContactStats` change only if the owner agrees, as its own commit inside this WP or a follow-up. Independent of OPS-02, 03, 04, and 06 (06 edits the same attribution files: serialise OPS-05 then OPS-06 or the reverse, never in parallel on `src/lib/attribution/index.ts`).

## Estimate

**L**: money correctness, webhook and sync write path, new table, changes to the attribution library and loader, parity tests, and a payload-capture step. About 3 to 4 implementation days plus QA and security review.

## Owner decisions needed

- Q7: store refund amount and date per order (proposed here) or status only; revenue recognition date (order creation, completion, payment); currencies sold in; whether shipping and tax are part of "revenue".
- How orders with unknown refund state appear in net revenue (excluded and counted, as proposed, or gross with warning).
- Whether contact `total_revenue` and `average_order_value` become net.
- Approval to apply the migration on hosted; approval to run the WooCommerce sync once to capture history; confirmation of which WooCommerce webhook topics are configured (or approval to add one; that change is in WooCommerce, not in this repo).

## Acceptance criteria

1. A `completed` order with a recorded partial refund contributes `total - refunds` to verified net in its currency.
2. A refund replay or a duplicate delivery never changes the result (idempotent).
3. Orders with unknown refund state are never counted as net and are visible as a count.
4. Order saving is unaffected by refund-write failures or a missing table; webhook status codes unchanged.
5. The migration is additive and idempotent, proven twice-applied on real PG; no existing row is modified.
6. Money uses cents arithmetic, over-refunds are reported as invalid, no cross-currency sum.
7. All checks pass, every mutation fails the suite, QA and security PASS recorded.

## Rollback

Revert the PR (attribution returns to #53 figures, with its over-statement caveat); new objects remain inert.

## Release constraint

Reporting accuracy only. It must not delay, block or be bundled with any security release (including webhook authentication work); the security branch wins any conflict. No merge, migration, deploy, sync run or hosted change is authorized by this document.

## Repository Baseline (to be recorded by Lead during mandatory preflight)

To be filled at assignment per `docs/work-packets/TEMPLATE.md`. Planning read: master `e0c4c55`, #53 head `9a04ce8`.

## Definition of Done

- [ ] Acceptance criteria met; counts and mutation proofs recorded
- [ ] Independent QA PASS; security PASS
- [ ] `docs/context/` updated (FILE_MAP, CHANGELOG, TASK_BOARD, ARCHITECTURE); migration matrix row added
- [ ] #53 WP doc limitation 3 updated; inputs doc Q7 updated with the owner's recorded answer

## Implementation Report

(To be filled by the implementation agent.)

## QA Review

(To be filled by an independent QA agent.)

## Security Review

(To be filled by the security agent.)
