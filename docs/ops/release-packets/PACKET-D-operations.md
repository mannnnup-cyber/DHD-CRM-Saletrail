# Release packet D: operations reporting and WhatsApp receipts, PRs #50, #51, #53

Status: PROPOSAL / EVIDENCE PACKET. Prepared 2026-12-26 from repo docs on the docs branch, the three PR branches read with `git show` (work packets, migration, code), and read-only GitHub REST reads of PR heads and bases. No hosted system (Vercel, Supabase, Evolution, GitHub settings) was queried. Anything not in those sources is marked "not verified".

**Every decision in this packet is NOT YET AUTHORIZED.** Nothing here is owner approval. Merge (with its deploy consequence), hosted migration, each feature flag and any env var change need separate explicit owner authorization (OWNER-DECISIONS-2026-12.md D2). The backup waiver (D1) is not a release authorization and not a rollback guarantee.

## 1. PRs, exact heads, base branches (GitHub REST, 2026-12-26)
| PR | Head branch | Head SHA | Base | State | Files changed |
|---|---|---|---|---|---|
| #50 response time (WP-OPS-01) | feat/ops-response-time | 11c27a00d3ba0e8aeb296647bbbf3a8ab306e521 | master (e0c4c550) | draft, open, mergeable_state clean | 7 |
| #51 WhatsApp receipts (WP-WA-01) | feat/wa-receipts | b64fa02a6cd842adbfb32a570e82cdfb155405e3 | master (e0c4c550) | draft, open, mergeable_state clean | 11 |
| #53 marketing attribution (WP-SOCIAL-04 reporting slice) | feat/marketing-attribution | 9a04ce85aa09e0410b005217e9362a97db87a6da | master (e0c4c550) | draft, open, mergeable_state clean | 10 |

All three are single-level (base master), not stacked. "Clean" is against master individually; merging them sequentially or alongside B2 can conflict (section 2).

What each does (from the work packets and code at the heads above):
- **#50:** read-only `GET /api/crm?target=ops&action=responseTimes` (owner/manager session). Computes first-response and response times from stored `whatsapp_messages(chat_id, direction, created_at)` and `whatsapp_chats.assigned_to_user_id`. No migration, no UI, no writes. Figures are not to be presented as the SLA KPI until live acceptance and the owner inputs in `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md`.
- **#51:** Evolution `messages.update` delivery/read receipts written to two new nullable columns on `whatsapp_messages`. Entire path is gated by `WA_RECEIPTS_ENABLED === '1'` (default off). Adds migration `20261218000000`.
- **#53:** read-only `GET /api/social?action=attribution&days=N` (owner/manager). Links social campaigns to enquiries, quotes and `completed` WooCommerce orders using manual `social_attributions` evidence. No migration in #53 itself, but it returns `available:false` until the studio migration from #38 is applied (WP doc, limitation 6).

## 2. Dependencies and merge order
- **Hard code dependencies:** none (all base master).
- **#53 data dependency:** the `social_*` tables come from #38's migration `20261018000100` (NEEDS-OWNER-DECISION, not idempotent per MIGRATION-SAFETY-MATRIX). Without it #53 is inert (`available:false`). Landing #53 does not require that migration; getting useful output does.
- **#50 and B2 (#44 API gating):** #50 adds a dispatch branch in `api/crm.ts`. On the integration branch the combination needed a test change: `tests/api-auth-gating.test.ts` got a matrix entry for `crm ops responseTimes` (manager) (INTEGRATION-CANDIDATE-2026-12d.md, manual merge decision 3). If #44 lands first, #50 needs that entry (and vice versa). Whether this produces a textual or test failure on the real PR branches is not verified (only the integration branch was merged). #50's own handler already does a server-verified owner/manager check and does not rely on #44.
- **#51 and Evolution webhook authentication:** #51's endpoint is the existing unauthenticated WhatsApp webhook. WP-WA-01 states a forged event with a known message id could mark a message delivered/read (cannot downgrade). Webhook signature verification is an open item and a precondition for enabling the flag in production (checkpoint, owner item 6).
- **Shared docs files:** all three touch `docs/context/CHANGELOG.md` and `FILE_MAP.md` (#50, #51, #53) and #51/#53 also `TASK_BOARD.md`. Integration resolved these as unions. Expect to repeat that after the first PR merges (not verified on real branches).
- **Recommended order (not an action taken):** release plan puts #50 and #53 "any time" (RELEASE-ORDER-2026-12.md item 7) and #51 optional with flags off. Suggested: after B1/B2, then #50, #53, then #51. #51's migration and flag are separate later authorizations, so merging #51 code with the flag off and no migration is the low-risk step.

## 3. Tests and review evidence (with sources)
| PR | Security | QA | Source |
|---|---|---|---|
| #50 @11c27a0 | PASS (delta @8ec3e8c and cap fix 11c27a0 re-reviewed) | PASS | REVIEW-EVIDENCE-2026-12.md (earlier head 5d894a2: security PASS @5af6064); checkpoint 2026-12-21 23:40 "#50 11c27a0 security+QA PASS"; SECURITY-RELEASE-CANDIDATE-1.md row #50 "S/Q PASS @11c27a0" |
| #51 @b64fa02 | PASS (delta) | PASS | REVIEW-EVIDENCE (PASS @b964696); checkpoint 2026-12-21 (security delta PASS for b64fa02; QA delta PASS #51 b64fa02); SECURITY-RELEASE-CANDIDATE-1.md row #51 "S/Q delta PASS @b64fa02" |
| #53 @9a04ce8 | PASS | PASS | REVIEW-EVIDENCE-2026-12.md; SECURITY-RELEASE-CANDIDATE-1.md |

- Per-PR test counts from the work packets: #50 `tests/ops-response-time.test.ts` 22 tests (the packet records full suite 681 at that time); #53 library 11 + handler 7 tests, six mutations caught; #51 `src/lib/whatsapp/receipts.test.ts`, `tests/wa-receipts-handler.test.ts`, seven mutation checks each failed the suite. Counts as written in the WP docs; not re-run for this packet.
- Combined candidate `integration/2026-12d` (includes #50 11c27a0, #51 b64fa02, #53 9a04ce8): tsc clean, vitest 1590 passed and 110 skipped, build ok, 12 api files, real-PG 110/110 (INTEGRATION-CANDIDATE-2026-12d.md; reports/A5-qa.md). Not specific to D.
- Mocked browser smoke on 12d: functional PASS; none of D has UI, so it adds nothing for D.
- #50 limitations disclosed in the WP: no assignment timestamps stored (assignment delay unknown), messages store no sender, auto-replies indistinguishable from staff replies, no holidays, fixed UTC offset only.
- #51 limitations disclosed: Evolution 2.3.7 payload never observed (built on source-verified 2.4.0 shape); early receipts dropped; group receipts not aggregated; `messages` read action still returns `status: 'unknown'` and UI not wired; open decision whether `provider_message_id` is unique (duplicates are skipped, counted as `ambiguous`).
- #53 limitations disclosed: no UTM/source on `woo_orders`, campaign-level only, partial refunds not stored (partly refunded `completed` order over-stated), quotes have no currency, no UI.
- **Not verified by anyone:** live Supabase/RLS, hosted migration application, Evolution 2.3.7 payload shape, Vercel runtime behaviour (REVIEW-EVIDENCE "Things no reviewer could verify"). Live operational acceptance of #50 and #53 is NOT done.
- Open non-blocking findings touching D: #50 WP doc test count 19 vs 22 (fixed in 8ec3e8c); #51 `limit(1)` on non-unique id (fixed in b64fa02 by skip-on-ambiguous). No open LOW finding is recorded against #53.

## 4. Migrations and safety verdict
| Migration | PR | Verdict | Source |
|---|---|---|---|
| none | #50 | not applicable | WP-OPS-01 |
| none | #53 | not applicable (but depends on the #38 studio migration for data) | WP-SOCIAL-04 |
| `20261218000000_whatsapp_delivery_status.sql` | #51 | **ADDITIVE-SAFE, idempotent** | MIGRATION-SAFETY-MATRIX-2026-12.md item 5 |

#51 migration facts (file read at b64fa02, matrix item 5): single `ALTER TABLE public.whatsapp_messages ADD COLUMN IF NOT EXISTS delivery_status text CHECK (NULL or pending/sent/delivered/read/failed)` and `delivery_status_at timestamptz`. No default, nullable, no UPDATE, no DROP/TRUNCATE, no BEGIN/COMMIT (single statement is atomic). Re-running is a no-op. Matrix notes: expect no table rewrite on PostgreSQL 11+ (hosted version unknown), but ALTER takes a brief ACCESS EXCLUSIVE lock, so apply off-peak. Compliant with OWNER-DECISIONS D1 (additive, idempotent, preserves data).
- **Hosted application is owner-gated:** NOT YET AUTHORIZED. Nobody has applied it. Do not apply until the hosted migration history reconciliation (MIGRATION-HISTORY-RECONCILIATION-20261021.md) is done. The matrix recommends explicit apply order, never CLI auto-order.
- Do not merge-then-enable: the flag must stay off until the column exists. Selecting a non-existent column would break reads, which is why the `messages` read action is deliberately not wired to it.
- Prerequisite: `whatsapp_messages` exists on hosted (expected; not verified).

## 5. Environment variable names and flags (names only, no values)
- `WA_RECEIPTS_ENABLED`: the only flag in D. Code checks `process.env.WA_RECEIPTS_ENABLED === '1'` (read in `api/whatsapp.ts` at b64fa02). Unset or any other value means off, default off. Also requires `req.method === 'POST'`, no `action` query and a Supabase client. `.env.example` and `vercel.json` enable no flag (A5-qa.md via B1 packet). Enabling needs: migration applied, webhook authentication decision, controlled Evolution 2.3.7 test message (checkpoint item 6). Enabling is NOT YET AUTHORIZED and is a separate step from merge.
- Server credentials used by the #50 handler (names read in `response-report.ts`): `SUPABASE_PROJECT_URL` / `SUPABASE_URL` / `VITE_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `VITE_SUPABASE_ANON_KEY`, `SUPABASE_SECRET_KEY` (falls back to `SUPABASE_SERVICE_ROLE_KEY`). Presence in Production is to be confirmed by the owner. If missing, the handler returns 503 and does nothing else.
- #53 uses the social handler's existing server auth; no new variable identified (not separately verified beyond the WP statement "server-only secret key").
- No new flag for #50 or #53; they are read-only, owner/manager-only routes that are live as soon as deployed.

## 6. Does merging trigger a Vercel production deployment?
Known from repo and evidence: `vercel.json` sets no production branch and no ignored build step; its only `git.deploymentEnabled` entry disables one unrelated branch. Recorded working position (HOSTED-BASELINE-PLAN-2026-12.md section 4; checkpoint; B1/B2 packets): master is the production branch; a merge to master may auto-trigger a production deployment; PR branches get Preview deployments only.
- **Treat merging any of #50, #51, #53 into master as a production deployment. Yes.**
- Effect once deployed: #50 and #53 add two owner/manager GET endpoints (read-only). #51 adds an early branch in the WhatsApp webhook that does nothing while the flag is unset.
- Owner/Vercel project settings to confirm (not visible in repo): production branch is master; Git auto-deploy on; any dashboard Ignored Build Step; Production vs Preview env scopes; current production deployment ID (the rollback target).

## 7. Rollback limits
- Application rollback (primary): Vercel promote / instant rollback to the production deployment recorded before the merge; or git revert of the PR. Env var changes apply only to new deployments, so redeploy after changing `WA_RECEIPTS_ENABLED`.
- **An application rollback is not a database restore.** Reverting or rolling back #51 does not remove the two columns.
- #51 column removal: `ALTER TABLE ... DROP COLUMN` deletes the column and any receipt data written after the flag was enabled; that data cannot be restored. Existing message data is unaffected (matrix item 5). This drop is itself a destructive operation, not authorized under D1 without separate owner authorization. Turning the flag off (unset, redeploy) is the safe reversal and leaves the column in place.
- #50 and #53 write nothing, so there is no data to roll back.
- Supabase Free plan, no verified backup, no point-in-time recovery (checkpoint audit). D1 waiver is not a rollback guarantee.

## 8. Owner actions (all NOT YET AUTHORIZED)
1. Decide order relative to B1/B2 and whether D ships at all before the response-time inputs are answered. Merging #50 earlier is harmless but its figures must not be reported as KPI.
2. Answer the inputs in `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md` (hours, holidays, timezone, first meaningful response definition, SLA scope, refund storage, attribution windows). Also decide refund storage for #53 (checkpoint open decision).
3. Re-read each PR head SHA immediately before authorizing (heads above were read 2026-12-26).
4. Record the production deployment ID and env var names (rollback preparation); confirm Vercel settings in section 6; confirm `SUPABASE_SECRET_KEY` in Production.
5. For #51 only, later and separately: reconcile migration history read-only; authorize applying `20261218000000` off-peak; decide the webhook authentication approach; run one controlled Evolution 2.3.7 test message with read-only log observation; decide whether `provider_message_id` should get a unique index after a read-only duplicate check; only then authorize `WA_RECEIPTS_ENABLED=1`.
6. For #53 usefulness: decide on the #38 studio migration (its own packet E1) and whether manual `social_attributions` evidence will be entered by staff.
7. After deploy, live acceptance of #50: a manager session calls the endpoint, and the owner spot-checks 5-10 real chats against the WhatsApp phone (WP-OPS-01).

## 9. Open findings accepted or carried
- #51: unauthenticated webhook allows forged receipt events (cannot downgrade); acceptable only while the flag stays off.
- #50: responder identity unknown, auto-replies counted as responses, fixed offset, no holidays (all disclosed).
- #53: over-stated net revenue for partial refunds; no tracked-source attribution.
- Acceptance of any of the above is NOT YET AUTHORIZED.

## 10. Recommendation (recommendation only)
- **#50: GO, conditional.** Merging is read-only and reviewed PASS/PASS at 11c27a0; it triggers a production deploy and has no migration or flag. Conditions: section 8 items 1, 3, 4. Do not report its figures as KPI before live acceptance and owner inputs.
- **#53: GO, conditional.** Same profile, read-only, PASS/PASS at 9a04ce8. Inert until the #38 migration; its revenue numbers carry the partial-refund caveat.
- **#51 code merge with flag off and migration not applied: GO, conditional** (same deploy consequence; no behaviour change while `WA_RECEIPTS_ENABLED` is unset). **Migration application: NO-GO until** history reconciliation is done and the owner authorizes it. **Enabling the flag: NO-GO until** migration applied, webhook authentication decided and a controlled 2.3.7 test is observed.
- NO-GO for all three if the owner cannot identify the rollback deployment.

## 11. Exact owner-authorization wording needed
Each line is a template. None is given. Status of every line: NOT YET AUTHORIZED.
- **Merge + deploy, #50:** "I authorize merging PR #50 (head 11c27a00d3ba0e8aeb296647bbbf3a8ab306e521) into master. I understand this will probably trigger an automatic Vercel production deployment and that an application rollback is not a database restore."
- **Merge + deploy, #53:** same wording with PR #53 and head 9a04ce85aa09e0410b005217e9362a97db87a6da.
- **Merge + deploy, #51 (flag stays off, migration not applied):** same wording with PR #51 and head b64fa02a6cd842adbfb32a570e82cdfb155405e3, plus "I understand no migration is applied and `WA_RECEIPTS_ENABLED` stays unset by this authorization."
- **Hosted migration (#51 only):** "I authorize applying `20261218000000_whatsapp_delivery_status.sql` to the hosted Supabase project, once, off-peak, after the migration-history reconciliation is complete. I understand it is additive and idempotent, and that dropping the columns later would permanently delete receipt data."
- **Flag:** "I authorize setting `WA_RECEIPTS_ENABLED` to `1` in Vercel Production and one redeploy, after the migration is applied and the webhook authentication decision is recorded." No flag is authorized by this packet.
- **Not authorized by any line above:** any other flag, credential change, live send, or social/ad action.
