# WP-OPS-06: Configurable campaign attribution windows

## Metadata

- **Work Packet ID:** `WP-OPS-06`
- **Title:** Attribution lookback window for orders and quotes (owner-configured, no default)
- **Status:** `Planned` (draft written 2026-12-31; not approved, nothing started)
- **Priority:** `P3` (never ahead of security releases)
- **Owner:** Principal Architect (scope); follops-lead (orchestration)
- **Assigned Agent(s):** one implementation agent (follops-backend), independent follops-qa, follops-security (required if the window is stored and owner-writable)
- **Branch (proposed):** `feat/ops-06-attribution-windows`. One WP = one branch = one implementation agent.
- **Dependencies:** PR #53 `feat/marketing-attribution` @9a04ce8 must land first, or this branch is based on it. Data exists only after the #38 studio migration (`20261018000100`) is applied by the owner; the code works without it (returns `available:false`). Owner answer to Q8 in `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md`. Serialise with WP-OPS-05 (both edit `src/lib/attribution/index.ts` and `report.ts`).

## Objective and problem

#53 credits an order or quote to a campaign for any earlier touch, however old: a touch two years before an order still claims it. Attribution needs a lookback window chosen by the owner from DHD's sales cycle. **This packet proposes no window length and no default; when none is configured the report keeps today's behaviour and says "no attribution window configured".** Records outside a configured window become "unattributed (outside window)" and stay visible as a separate count.

## Current behaviour (evidence)

- `src/lib/attribution/index.ts` (#53) `pickTouch(touches, model, before)`: skips touches with `at > before`; otherwise no maximum age. `first_touch` chooses the earliest touch at or before the record, `last_touch` the latest; exact ties choose the smallest campaign id.
- Orders and quotes call `pickTouch(..., ts(o.created_at))`; enquiries (distinct contacts and deals with evidence) call it with `Infinity`, so they have no time cutoff and no record time to measure a window against.
- `src/lib/attribution/report.ts` (#53): `days` query parameter (1 to 366, default 90) limits which orders and quotes are read by `created_at >= since`. The evidence read (`social_attributions`) has **no date filter**: newest 2000 rows (`ROW_CAPS.evidence`), with a `truncated.evidence` flag. So touches older than the newest 2000 are missing from the computation, and the truncation flag is the only warning.
- Evidence is manual only (`social_attributions`: `campaign_id, contact_id, deal_id, created_at`). `woo_orders` has no UTM, source or referrer (WP-SOCIAL-04 limitation 1), so a window applies to manual touches only.
- `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md` Q8: no window exists; which model is the headline, what counts as a touch, and whether an order after the window stays unattributed are undecided. First-touch and last-touch are both reported side by side today.
- No settings mechanism for attribution exists in #53. Whether `app_settings` (read through `getSetting()`) is suitable for a numeric owner setting is not verified here; a dedicated table is the design below.

## Scope

In scope:
- [ ] A lookback window (whole days, optional) applied to orders and quotes.
- [ ] Per-request override parameter and an owner-stored value, with clear precedence.
- [ ] New output: counts of records unattributed because every touch was outside the window, per model, separate from "no touch at all".
- [ ] Evidence read bounded by `since - window` instead of "newest 2000 rows", with the truncation flag kept.
- [ ] Output states the window used and its source.

Out of scope:
- [ ] Choosing the window, the headline model, or what counts as a touch (owner).
- [ ] Automatic touches (UTM, coupon, click tracking): no data exists (`woo_orders` has none).
- [ ] Different windows per campaign, channel or product (single window per record type at most, see design).
- [ ] Changing enquiry counting (no record time to window against; left as is and stated).
- [ ] Multi-touch or weighted models.
- [ ] A settings UI.

## Design

1. **Semantics.** A touch `t` is eligible for record `r` under window `W` days iff `t.at <= r.at` and `r.at - t.at <= W * 86 400 000 ms` (elapsed time, inclusive boundary; the unit is elapsed 24-hour days, not calendar days, so it is timezone-independent; if the owner wants calendar days in the business timezone that couples to WP-OPS-03 and is a stated decision). `first_touch` is the earliest **eligible** touch; `last_touch` the latest eligible touch. (Alternative: earliest overall touch, rejected if outside the window. The two differ when an old touch is followed by a recent one; the chosen rule must be confirmed by the owner, default in code is the first form because a stale touch should not block a fresh one. This is a semantics choice, not a value choice, and is recorded as an owner decision.)
2. **No window configured:** `W = null` means unlimited and the output is byte-for-byte #53 behaviour plus a note. The code contains no default number.
3. **Configuration.** Table `ops_attribution_settings`, append-only versions: `id uuid pk default gen_random_uuid()`, `window_days integer NULL CHECK (window_days IS NULL OR window_days BETWEEN 1 AND 366)` (NULL means unlimited, stored explicitly so "owner chose unlimited" is distinguishable from "never set"), `applies_to text[]` optional later, `effective_from timestamptz NOT NULL default now()`, `created_by uuid NULL REFERENCES public.user_profiles(id) ON DELETE SET NULL`, `approved_by_note text NOT NULL`, `created_at timestamptz NOT NULL default now()`. The newest row is active. No seed row. RLS enabled, `REVOKE ALL ... FROM PUBLIC, anon, authenticated`, `GRANT ... TO service_role`.
4. **Request parameter.** `windowDays` (1 to 366, integer, strict parse like `parseDays`) overrides the stored value for one request and is labelled `source: query`. Precedence: query, stored, none. Absence of both gives unlimited with `source: none`.
5. **Endpoints.** Inside the existing `api/social.ts` dispatch (no new `api/*.ts` file; the project is held to 12 entry points): `GET action=attributionSettings` (owner/manager) and `POST action=setAttributionSettings` (owner only), strict body validation, sanitised errors. The attribution read keeps its existing owner/manager `authorize()`.
6. **Evidence loading.** When `W` is set, read evidence with `created_at >= since - W days` (ordered oldest first within that span, cap as today with `truncated.evidence`), so no eligible touch is missed for the oldest order in the window. When `W` is unlimited keep the #53 read and its caveat, and add a note that touches beyond the newest 2000 rows are invisible. If truncation hits, the report must say that attribution may be understated.
7. **Output additions.** `window: { days|null, source: 'query'|'stored'|'none', semantics: 'eligible-touch' }`, per model `orders.outsideWindow` and `quotes.outsideWindow` counts in the unattributed bucket split, and the order money of outside-window orders shown by currency under a separate `outsideWindowGross` so the owner can see what the window removes. Unattributed (no touch) and outside-window stay separate categories; nothing is guessed.
8. **Enquiries** remain counted once per contact or deal with no window; the limitation list states it.

## Data and migration impact

- One migration: `CREATE TABLE IF NOT EXISTS public.ops_attribution_settings (...)`, RLS, `REVOKE`/`GRANT`. Additive, idempotent, no seed, no DML, no existing table touched. Ordered after every migration in the integration stack (latest known `20261218000000`), timestamp allocated at branch time. Independent of the #38 studio migration (no foreign key to social tables), so it can be applied before or after it.
- Hosted application owner-gated, NOT authorized here; the code feature-detects a missing table (42P01 / PGRST205, as `missingTable` in `report.ts`) and falls back to query-parameter-only with a note.
- Rollback: revert code; the table stays inert. Dropping it deletes the owner's window history: separate destructive authorization.
- No change to `social_attributions`, `woo_orders` or `quotes`.

## Testing requirements

Unit (extend `src/lib/attribution/index.test.ts` and `tests/attribution-api.test.ts`):
- [ ] Boundary: touch exactly `W` days before the record is eligible; one millisecond more is not; touch at the same instant as the record is eligible; touch after the record is never eligible (existing rule kept).
- [ ] Unlimited (`null`) reproduces every existing #53 test result unchanged.
- [ ] First-touch picks the earliest eligible touch (an older out-of-window touch is skipped); last-touch picks the latest eligible; exact ties still resolve to the smallest campaign id.
- [ ] Out-of-window records are counted as `outsideWindow`, distinct from no-touch unattributed, and appear in exactly one bucket per model; order dedupe and currency separation unchanged.
- [ ] Quotes use the deal touches with the same window; enquiries ignore the window.
- [ ] Parameter parsing: `windowDays` non-integer, zero, 367, array, empty string, whitespace all rejected or treated as documented; precedence query over stored over none.
- [ ] Loader: evidence query bounded by `since - W`; truncation flagged; missing settings table falls back; handler auth unchanged (anonymous 401, rep 403, non-GET 405); owner-only settings write; response contains no contact ids, emails or evidence text.

Real-PG: migration twice; CHECK rejects 0 and 367; NULL allowed and distinguishable from no row; newest-version selection query returns the latest; only `service_role` has privileges.

Mutation proofs (suite must fail, each recorded): (1) make the boundary exclusive; (2) ignore the window for quotes; (3) pick the earliest overall touch then reject (semantics swap); (4) let a touch after the record count; (5) treat "no window" as a hidden built-in number; (6) merge outside-window into no-touch unattributed; (7) apply the window to enquiries; (8) read evidence without the `since - W` bound; (9) allow a manager to write settings; (10) sum currencies in `outsideWindowGross`.

Also tsc, full vitest, build, real-PG with counts.

## Security and privacy review

Required: follops-security (owner-writable setting that changes reported revenue attribution).
- Owner-only write verified server-side; versioned, attributable, append-only.
- Strict integer parsing and bounds; no string interpolation into filters; date arithmetic server-side from validated numbers.
- Output remains campaign names, counts and money only (PII minimisation rule from #53 kept).
- Evidence read still selects only `campaign_id, contact_id, deal_id, created_at` and never returns ids.
- Migration review (RLS, grants). Not verified: hosted default privileges on new tables.

## Dependencies and sequencing

#53 landed or stacked; OPS-05 and OPS-06 serialised on the attribution files (either order; the second rebases); the owner's Q8 answer is needed to enter a value but not to build and merge the feature with no window; independent of OPS-02, 03, 04. Live usefulness also depends on the #38 studio migration and on staff actually entering `social_attributions` evidence.

## Estimate

**M**: the library change is small, but the settings table, endpoints, loader bound and boundary and mutation tests make it medium. About 2 implementation days plus QA and security review.

## Owner decisions needed

- Q8: the window length in days (no value is proposed here; it depends on DHD's sales cycle), possibly different for quotes and orders.
- Which model is the headline (first-touch or last-touch); currently both are shown.
- What counts as a touch (staff-entered evidence link, coupon, UTM, "I saw your post") and whether an order after the window stays unattributed.
- Semantics: earliest eligible touch versus earliest touch rejected if outside the window; elapsed days versus business-timezone calendar days.
- Whether "outside window" revenue should be shown to managers or the owner only.
- Approval to apply the migration on hosted (separate) and to enter the first value (separate, after the owner writes it down).

## Acceptance criteria

1. With no stored or requested window the output equals #53 output on existing fixtures and states that no window is configured; no default number exists anywhere in code, migrations or tests as a business value (test windows are labelled fixtures).
2. With a window, only eligible touches attribute orders and quotes; boundary and tie rules match the tests.
3. Out-of-window records are reported separately from no-touch records.
4. The evidence read covers the needed span or flags truncation; the report says when attribution may be understated.
5. Only the owner can change the stored window; every change is versioned and attributable.
6. All checks pass, every mutation fails the suite, QA and security PASS recorded.

## Rollback

Revert the PR (behaviour returns to unlimited lookback); the settings table stays inert.

## Release constraint

Reporting accuracy only. It must not delay, block or be bundled with any security release; the security branch wins any conflict. No merge, migration, deploy or window value is authorized by this document.

## Repository Baseline (to be recorded by Lead during mandatory preflight)

To be filled at assignment per `docs/work-packets/TEMPLATE.md`. Planning read: master `e0c4c55`, #53 head `9a04ce8`.

## Definition of Done

- [ ] Acceptance criteria met; counts and mutation proofs recorded
- [ ] Independent QA PASS; security PASS
- [ ] `docs/context/` updated; migration matrix row added; WP-SOCIAL-04 doc and inputs doc Q8 updated with the owner's recorded answer

## Implementation Report

(To be filled by the implementation agent.)

## QA Review

(To be filled by an independent QA agent.)

## Security Review

(To be filled by the security agent.)
