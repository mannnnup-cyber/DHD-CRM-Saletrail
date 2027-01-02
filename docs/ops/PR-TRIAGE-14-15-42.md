# PR triage: #14, #15, #42 (closure or archival assessment)

Status: RECOMMENDATIONS ONLY. Prepared 2026-12-30. No PR or branch was closed, edited or deleted. Method: `git fetch` of `refs/pull/N/head` into the local clone, `git log`, `git diff --stat`, `git cherry` (patch-id comparison), `git merge-base --is-ancestor`, `git merge-tree` and text searches in the trees of master `e0c4c55`, #38 `47aec2d`, #40 `08acb3b`, #43 `34fe890` and `integration/2026-12d` `10d17fe`. GitHub REST read of PR state. No hosted system was touched. Items not checked are marked "not verified". Any closure or branch archival is an owner decision (nothing here is an authorization).

Summary:
| PR | Head | Recommendation | Unique unreleased work? |
|---|---|---|---|
| #14 WooCommerce resumable sync | 8930681 (base master) | **Archive branch (tag it), then close the PR as superseded in part**; keep the design for a possible future resumable-sync work packet | Yes, the resumable/version-fenced sync design and its migration are not on master and not in #37-#56 |
| #15 social pilot content | 3cf7177 (base feat/brightbean-content-studio) | **Close**, optionally archive the old base branch | No: the six-post pack is byte-identical in #40 (and 10d17fe); the BB-01..07 base commits were ported into #38. Only two BB-08 blocker docs exist nowhere else |
| #42 strict cron | e4a2cd1 (base #39 branch) | **Close as superseded by #56** (do it before #39 merges, per R4) | No |

## #14 fix/woocommerce-sync @ 8930681 (open draft, base master)
Facts: one commit, "Repair WooCommerce authentication and resumable canonical sync", made at base `b6f8dbc` (October). Master has since moved to `e0c4c55`; master gained #30, #34 and #36 (WooCommerce connector, webhook auth, stored orders). 18 files, +573/-473. `git merge-tree` against current master reports content conflicts in `.env.example`, `api/contacts.ts`, `api/woocommerce.ts`, `api/woocommerce-webhook.ts`, `docs/context/*` and others: it cannot be merged as is. The PR body says it must not be merged until gates are resolved.

What #14 contained and where it stands:
| #14 content | On master / in #37-#56? |
|---|---|
| Authenticated owner/manager gate on the Woo route | Superseded: master has its own gate (`settingsOwner` in `api/woocommerce.ts`, docs/WOOCOMMERCE-WEBHOOK-AUTH-REPAIR.md) |
| Fail-closed raw-HMAC webhook, strict setup ping | Superseded: master `api/woocommerce-webhook.ts` and `src/lib/webhook-security.ts` implement raw HMAC and setup ping handling (#34) |
| Stored-orders UI when the live feed is blocked | Superseded: master `savedOrders` action and `WooCommerce.tsx` (#36) |
| Contacts bypass closure for `searchOrders` / `linkOrder` (Woo gate, bounded exact email/phone, UUID checks) | Partly: filter-injection and wildcard hardening of `searchOrders` exists in `10d17fe` (the combined candidate); session gating of `api/contacts.ts` is #44. The Woo-specific manager/owner gate and UUID/exists check on `linkOrder` as written in #14 were not compared line by line: not verified |
| **Resumable canonical sync**: `woo_sync_state` table with lease and checkpoint, `woo_claim_sync`, `woo_finish_sync` | **Not present.** Text search for `woo_sync_state`, `woo_claim_sync`, `lease_token` finds nothing on master or in `10d17fe` |
| **Version-fenced upsert** `woo_save_order` (never overwrite a newer snapshot; `provider_modified_at`, `snapshot_observed_at`) | **Not present** (same search) |
| New `woo_orders` columns (`refund_amount`, `order_number`, `company`, date fields) and migration `supabase/woocommerce-sync-repair.sql` | **Not present.** Relevant to the open refund-storage decision (R22) |
| Daily Woo cron entry in `vercel.json` (`/api/woocommerce?action=cron`) | Not present on master (master has only the automation cron) |
| 244 tests, independent QA/security approval at 8930681 (as stated in the PR body; not re-verified here) | Tests exist only on the #14 branch |

Assessment: the connector, auth and webhook repairs were re-done on master and #14 is stale for them. The sync-fencing design, migration and refund column are unique, unreleased and may be worth reusing, but the migration is not repeatable by the current policy (D4 P13: it uses `create or replace` and `drop constraint if exists` then re-adds a constraint, and has not been through the A2 repeatable-migration review). It would need rebasing, a new review and its own packet.

Recommendation: **keep the work, drop the PR.** Tag the branch (for example an `archive/` tag naming the SHA 8930681) so the commit stays reachable, then close PR #14 with a note pointing to this file. Do not delete the branch until the tag exists. Nothing in #14 blocks any B/D/E/F release. Pairs with TASK_BOARD row "Close PR #14" and release plan R28.

## #15 content/dhd-social-pilot-2026-10 @ 3cf7177 (open draft, base feat/brightbean-content-studio)
Facts: the PR's own commit is `3cf7177` ("content: add DHD six-post social pilot and Content Studio import handoff"), 17 files (+805): `content/dhd-social-pilot-2026-10/*` (README, REVIEW.md/html, QA, SOURCES-AND-LIMITS, brand-profile, voice, creative-prompts, posting-instructions, IMPLEMENTATION-PROMPT, `content-pack.json`, six `assets/*.jpg`). Its history also shows BB-01 to BB-06 commits, which belong to the base branch `feat/brightbean-content-studio` (current tip `808be25`; PR base SHA recorded as `c38d741`).

Evidence:
- **Content pack identical:** `git diff --stat 3cf7177 08acb3b -- content/dhd-social-pilot-2026-10` is empty (no difference). The same 17 files are in #40 (08acb3b), #43 (34fe890) and `integration/2026-12d` (10d17fe, which also reports empty diff against #15). They are not on the #37 docs branch (0 files) and not in #38 (0 files).
- **Studio code superseded:** the base branch's BB-01..BB-07 commits were ported onto current master as #38 (`ca61d94` "port Content Studio BB-01..07 onto current master", then 960c060, 73439c3, 47aec2d). `git cherry 47aec2d c38d741` shows BB-01..BB-05 as patch-equivalent to commits in #38; BB-06 (`c38d741`) is not patch-identical (the port rewrote it as `b8bff61`), consistent with a rebase onto a newer master rather than missing work. Line-by-line equivalence of BB-06/BB-07 was not verified.
- **Only unique items:** two docs-only commits on the old base branch, `afc1242` and `808be25`, creating `docs/BB-08-HOSTED-MIGRATION-VALIDATION.md` (October 2026 record that hosted migration validation was blocked for lack of a backup connection). That file is not in #38, #37 or 10d17fe. It is historical, and its blocker is superseded by D1 (backup exception) and the HOSTED-BASELINE-PLAN.

Recommendation: **close PR #15** (nothing unique in its own commit; the pack ships with #40). Before deleting the old branch `feat/brightbean-content-studio`, archive it (tag) or copy `BB-08-HOSTED-MIGRATION-VALIDATION.md` into `docs/` if the owner wants that history. Do not delete `content/dhd-social-pilot-2026-10` until #40 has landed on master, because that branch is the only standalone ref of the pack besides the stacked PR branches.

## #42 fix/automation-endpoint-auth-strict @ e4a2cd1 (open draft, base #39 branch fix/automation-endpoint-auth 62ed97b)
Facts: commits above #39 `62ed97b`: only `e4a2cd1` ("fail closed on the automation run when CRON_SECRET is missing (strict)"). Diff vs `62ed97b`: `api/crm.ts` (9 lines: `mode` `'lenient'` to `'strict'`, comment, warn line removed), `docs/context/CHANGELOG.md`, `tests/crm-automation-auth.test.ts`. 3 files.
Evidence of supersession: #56 (c265d26) makes the same `'lenient'` to `'strict'` change on top of #49's cron-or-session gate, adds a 7-plus-1 test file, WP-SEC-07 and owner-gate docs, and was reviewed PASS/PASS at ca48f18 (B3-qa.md compares it with #42 and finds nothing material lost). #42 conflicts with #49's gate in `api/crm.ts` and is excluded from `integration/2026-12d`. Its old test edits belong to the pre-#49 gate.
Risk if left open: it is stacked on #39 and may look mergeable after #39 merges; merging it with `CRON_SECRET` unset would stop the scheduled automation run (the cron trap, PACKET-B3 s5).
Recommendation: **close #42 as superseded by #56**, ideally before #39 merges (release plan R4, PACKET-B1). Archive is optional; the diff is reproduced by #56. The branch can be deleted after closing; the SHA stays reachable through the PR ref.

## Owner actions (none done)
1. Decide closure of #14 (after tagging 8930681), #15 and #42. Each closure is an owner action; recommendations here do not authorize it.
2. Optionally keep BB-08 history (tag or copy the doc).
