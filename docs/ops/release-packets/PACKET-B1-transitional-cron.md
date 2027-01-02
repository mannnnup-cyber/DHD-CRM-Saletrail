# Release packet B1: transitional (lenient) cron compatibility, PRs #37 (docs) and #39

Status: PROPOSAL / EVIDENCE PACKET. Prepared 2026-12-26 from repo docs on the docs branch only. No hosted system (GitHub settings, Vercel, Supabase) was queried for this packet beyond reading PR heads and bases through the GitHub REST API. Anything not in the docs is marked "not verified".

**Every decision in this packet is NOT YET AUTHORIZED.** Nothing here is owner approval. Merge, deploy, hosted migration, `CRON_SECRET` changes and flags each need separate explicit owner authorization (OWNER-DECISIONS-2026-12.md D2). The backup waiver (D1) is not a release authorization and not a rollback guarantee.

## 1. PRs, exact heads, base branches (read from GitHub REST 2026-12-26)
| PR | Head branch | Head SHA | Base | State |
|---|---|---|---|---|
| #37 docs | docs/social-media-wacrm-roadmap-2026-12-13 | **moves with every docs push** (9c65aab when read; this packet's own commit moves it). Re-read immediately before any authorization | master | draft, open |
| #39 cron lenient | fix/automation-endpoint-auth | 62ed97b378359f22334531671ccd4687823fec36 | master | draft, open |

Master baseline: e0c4c550cc4f33248f2ccd9cf492a0356deff13c (per INTEGRATION-CANDIDATE-2026-12d.md). Both PRs are single-level (base master), not stacked.

What #39 does (RELEASE-ORDER-2026-12.md, SECURITY-RELEASE-CANDIDATE-1.md): cron Bearer compatibility, lenient mode. A valid `Authorization: Bearer <CRON_SECRET>` is accepted; with `CRON_SECRET` unset the automation run route stays open exactly as today (current behaviour kept, a console warning is logged). The `?secret=` query form is still accepted (URL/log leakage risk; dropping it is a later change). It is a compatibility step so that Vercel's scheduled call can later be made strict; it closes nothing by itself.

#37 is documentation. Caution: the docs branch also carries `docs/ops/*`, roadmap docs and, per INTEGRATION-CANDIDATE-2026-12d.md, content files under `content/dhd-social-pilot-2026-10/*`. Owner should skim the #37 file list before authorizing; "docs only, no runtime effect" is the recorded claim (REVIEW-EVIDENCE) and was not re-diffed here.

## 2. Dependency and merge order
1. #37 and #39 are independent of each other (both base master). Recommended order from the release plan: #37, then #39 (SECURITY-RELEASE-CANDIDATE-1 S0, S1).
2. Cron trap, stacked PR: **#42 (strict cron, e4a2cd1) is stacked on #39's branch.** When #39 merges and its branch is deleted, GitHub may retarget #42 to master where it looks mergeable at once. #42 is **superseded by #56** (strict cron c265d26, separate packet B3) and must not be merged: strict mode with `CRON_SECRET` unset/wrong makes the 09:00 UTC scheduled run return 401. Recommendation (not an action taken): close or keep #42 as draft before merging #39. Whether GitHub auto-retargets depends on repository settings: owner/GitHub settings to confirm.
3. Interaction with B2: #49 (in B2) replaces #39's in-handler lenient check with a gate (cron proof OR owner/manager session). INTEGRATION-CANDIDATE-2026-12d.md manual merge decision 2 records that #39's in-handler check was removed when #49 and #39 were combined, and that this combined gate was independently reviewed (A5-sec PASS, A5-qa PASS). Merging #39 to master first and #49 later on its own stack branch: whether that produces a textual conflict in `api/crm.ts` on the real PR branches is **not verified** (only the integration branch was merged). Expect to re-check `api/crm.ts` when B2's #49 reaches master.
4. Strict cron (#56, packet B3) comes only after `CRON_SECRET` is set in Production and one scheduled run is verified.

## 3. Tests run and results (with source)
- #39: independent security PASS and QA PASS at 62ed97b (REVIEW-EVIDENCE-2026-12.md, table row #39; SECURITY-RELEASE-CANDIDATE-1 section 1). Per-PR vitest counts for #39 alone: **not verified** (not recorded in the docs on this branch).
- Combined candidate `integration/2026-12d` head 10d17feabe0005e4211aad2d3447459e1d7c1048 (includes #39 62ed97b with the in-handler check superseded, plus #37): tsc clean; vitest 1590 passed, 110 skipped (real-PG suites skipped in the normal run); build ok; exactly 12 non-test `api/*.ts`; secret scan of non-doc diff clean. Source: INTEGRATION-CANDIDATE-2026-12d.md (update 2026-12-26) and reports/A5-qa.md (1589 at 6c6671a; reproduced).
- Real PostgreSQL 16 on a throwaway cluster, 110/110, at 6c6671a (only a test file changed since). B1 has no migration, so these are not B1-specific.
- Independent review of the combined crm gate: reports/A5-sec.md PASS; reports/A5-qa.md PASS with a MEDIUM test gap (fixed in 10d17fe) and a MEDIUM carried-over note: lenient mode with `CRON_SECRET` unset leaves `automation&action=run` callable without credentials (documented transitional behaviour; must not be relied on as protection).
- Mocked browser smoke on 10d17fe: functional PASS (BROWSER-SMOKE-integration-2026-12d.md); mocked API, not live acceptance.
- Not covered anywhere: Vercel runtime behaviour, hosted Supabase, a real scheduled run. B1 itself (#37 + #39 alone on master) was **not** run as its own integration; not verified.

## 4. Migrations
None in #37 or #39. Safety verdict: not applicable. No hosted database action is needed for B1. (Context: the unreconciled history issue below does not affect B1, because B1 applies no migration.)

For the record: hosted history lists the inbox read-state migration as `20261021203508` while master carries `20261021172932_whatsapp_inbox_read_state.sql`. This is unreconciled and blocks applying ANY hosted migration until the owner reconciles it read-only (MIGRATION-HISTORY-RECONCILIATION-20261021.md; owner runs SELECT-only queries, never rerun blindly).

## 5. Environment variable names (names only, no values)
- `CRON_SECRET`: unset today (production configuration unverified per checkpoint). Setting it is a separate owner action (section 9). With it set, Vercel's scheduled call carries the Bearer automatically (B3-qa.md note). Setting it in Preview scope only does nothing; cron runs on Production.
- `SUPABASE_SECRET_KEY`: new code uses it; presence in Production to be confirmed by owner (SECURITY-RELEASE-CANDIDATE-1 checklist item 4).

## 6. Feature flags and defaults
B1 introduces no feature flag. Repo-wide flags all default OFF (unset): `DEVICE_TOKEN_ENFORCE`, `WA_RECEIPTS_ENABLED`, `AUTOMATION_CLAIMS_ENABLED`, `FOLLOPS_AI_DRAFTS_ENABLED`, `SOCIAL_PUBLISHING_WRITES_ENABLED`, `SOCIAL_AI_ENABLED`, `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION`, `WHATSAPP_LABEL_WRITES_ENABLED` (A5-qa.md; `.env.example` and `vercel.json` enable none). Any flag change is a separate NOT YET AUTHORIZED decision.

## 7. Does merging trigger an automatic Vercel production deployment?
Known from repo/evidence:
- `vercel.json` has no production-branch setting and no ignored-build-step; its only `git.deploymentEnabled` entry disables one unrelated branch (`feat/f1-whatsapp-media-inbox`). `vercel.json` also holds the cron `0 9 * * *` on `/api/crm?target=automation&action=run`.
- Working assumption recorded in HOSTED-BASELINE-PLAN-2026-12.md section 4 and the checkpoint: a merge to master "may auto-trigger" a Vercel production deployment; master is the production branch; PR branches only get Preview deployments.
- Therefore: **merging #39 into master should be treated as triggering a production deployment. A merge of #37 (docs only) may also trigger one** (a production build runs for any push to the production branch unless an ignored-build-step exists; none is in `vercel.json`).

Owner/Vercel project settings to confirm: production branch name; whether Git auto-deploy is enabled; any Ignored Build Step set in the dashboard (not visible in the repo); whether docs-only pushes are skipped; Preview vs Production env var scopes; the current production deployment ID (the rollback target).

## 8. Rollback limits
- Application rollback (primary): Vercel promote/instant rollback to the previous production deployment recorded before the merge (SECURITY-RELEASE-CANDIDATE-1 section 7). Env var changes (for example `CRON_SECRET`) apply only to NEW deployments, so after changing env, redeploy.
- Git revert of #39 restores the pre-#39 handler. #39 has no data effect, so there is nothing to restore in the database.
- **An application rollback is not a database restore.** B1 changes no data, but this limit applies to the release as a whole.
- Supabase is on the Free plan; no recoverable backup has been verified (checkpoint audit). The baseline/restricted-copy plan is HOSTED-BASELINE-PLAN-2026-12.md (owner runs read-only SQL and takes data-only exports off-repo; nothing has been executed).
- Setting `CRON_SECRET` is reversible (unset and redeploy), but while #39 (lenient) is live a wrong secret only affects Bearer callers; the scheduled run itself fails only under strict mode (B3), not B1.

## 9. Owner actions (all NOT YET AUTHORIZED)
1. Decide whether B1 ships before, with, or after B2 (release plan puts it first).
2. Re-read #37 head SHA and file list immediately before authorizing its merge.
3. Decide what happens to #42 (superseded by #56) before #39 merges.
4. Record the current production deployment ID and env var NAMES (rollback preparation).
5. Confirm the Vercel settings listed in section 7.
6. Later, separately: generate `CRON_SECRET`, add to Vercel Production only (value never in chat/git), redeploy, verify one scheduled 09:00 UTC (04:00 Jamaica) run returns 200. This gates B3, not B1.
7. Reconcile the 20261021 migration history read-only before any hosted migration (not needed for B1).

## 10. Open LOW / MEDIUM findings accepted or carried
- Carried MEDIUM (A5-qa): lenient mode with `CRON_SECRET` unset leaves the automation run route open; accepted as transitional only if the owner so decides; not a fix.
- `?secret=` query form still accepted (leakage risk); to be dropped after cutover.
- None of the open LOW findings in REVIEW-EVIDENCE-2026-12.md attach to #39.
- Acceptance of any of the above is NOT YET AUTHORIZED.

## 11. Recommendation (recommendation only)
**GO, conditional**, for merging #39 and #37 after the owner has done section 9 items 1 to 5: low risk (no migration, no flag, no behaviour change while `CRON_SECRET` is unset, reviewed PASS/PASS), but the deploy it triggers must be authorized together with the merge. It provides no protection until `CRON_SECRET` is set and B3 ships, so it should not be presented as a security fix. NO-GO if the owner cannot identify the rollback deployment or has not decided what to do with #42.

## 12. Exact owner-authorization wording needed
Each line is a template. None is given. Status of every line: NOT YET AUTHORIZED.
- **Merge + deploy (one authorization):** "I authorize merging PR #39 (head 62ed97b378359f22334531671ccd4687823fec36) and PR #37 (head `<SHA read at authorization time>`) into master. I understand this will probably trigger an automatic Vercel production deployment and that an application rollback is not a database restore."
- **#42 handling:** "I authorize closing PR #42 as superseded by #56 before #39 merges." (or "keep it draft")
- **Hosted migration:** not applicable to B1 (no migration). Nothing to authorize.
- **`CRON_SECRET` (separate, later, gates B3):** "I authorize setting `CRON_SECRET` in Vercel Production and one redeploy; I will not paste the value."
- **Flags:** "No feature flag is authorized by this packet." Any flag needs its own sentence naming the flag and value.
