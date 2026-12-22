# FollOps checkpoint (read this first when resuming)

Updated: 2026-12-21 08:50 Bogota. Rules: work in small steps, update this file after each step, push work in progress, never leave uncommitted changes. Everything below is DRAFT and unmerged; nothing is deployed, migrated or enabled.

## OWNER DECISION 2026-12-21: full backup requirement temporarily waived (testing phase). Preserve settings, integrations, customer records, associations. NO destructive migrations. Recorded in docs/ops/OWNER-DECISIONS-2026-12.md (docs branch head 1aeb94d). Does not authorize any merge/deploy/migration/flag.

## Owner-authorization boundary (hard stops, never done by development agents)
Merge | deploy | apply hosted migrations | change credentials or hosted settings | enable any feature flag | send customer messages or publish social posts | real customer content to external providers | ad spend.

## State of the work
- Repo mannnnup-cyber/DHD-CRM-Saletrail, master baseline e0c4c55. Draft PRs #37 to #54 (see docs/ops/REVIEW-EVIDENCE-2026-12.md for exact heads and review evidence). Docs branch (PR #37) head 085c8d6 plus the docs commit that adds docs/ops/*.
- Integration trial: branch integration/2026-12b at ba886f0 = master + #37..#54. tsc clean, 1538 tests pass (39 real-PG skipped in normal run; PG suites passed separately: importer 13/13, automation 26/26), build ok, 12 api files, browser smoke with mocked API passed (docs/ops/BROWSER-SMOKE-integration-2026-12b.md).
- Companion apps (separate repos): branch feat/device-token-auth pushed as DEVELOPMENT branches only (never merged to master): dhd-crm-companion 5325e53, dhd-crm-calllogsync 0c9afde. Secret scan of both diffs clean. NOT compiled or tested (no Android SDK). master of both repos unchanged (companion e9ae1c2, calllogsync cc2b643).
- Planned, not started: WP-SEC-06 (docs/work-packets/planning/WP-SEC-06-REMAINING-ANONYMOUS-DEVICE-ENDPOINTS.md): sendForwardCommand, getForwardStatus, getGSMCalls, getInsights are still anonymous. Companion app calls three of them with no credential.

## Audit findings from the independent read-only release readiness audit (owner-side facts)
- Supabase project (ref held by owner) is active on the Free plan; no recoverable backup has been verified.
- Hosted WhatsApp inbox read-state migration is recorded as 20261021203508 while GitHub has 20261021172932. DO NOT rerun it blindly; reconcile the hosted migration history first.
- CRON_SECRET production configuration is unverified.
- Cron schedule is 09:00 UTC = 04:00 Jamaica time (earlier notes said 09:00 local; it is not).

## Outstanding blockers (all owner-gated)
1. Verified backup / upgrade plan for the Supabase project before any migration.
2. Reconcile hosted vs GitHub migration history (above) before applying anything.
3. Set CRON_SECRET in Vercel production, redeploy, verify a scheduled run, only then consider #42 (strict cron). Until then Run now and the cron route stay open when the secret is unset (lenient mode).
4. Decisions: F4 phone-policy residuals; Studio pre-apply items (user-deletion FKs); automation subject_id retention or hashing; AI drafts model provider and data policy; refund storage for attribution; who may issue forwarding commands.
5. Patched companion apps must be built, tested on a phone and installed before DEVICE_TOKEN_ENFORCE=true; WP-SEC-06 must ship with or before enforcement.
6. Webhook signature verification (WhatsApp and WooCommerce) and a controlled Evolution 2.3.7 test message before WA_RECEIPTS_ENABLED=1.
7. Each merge, deploy, migration and live publish separately authorised.

## Feature flags (all default OFF; do not enable without owner authorisation)
DEVICE_TOKEN_ENFORCE, WA_RECEIPTS_ENABLED, AUTOMATION_CLAIMS_ENABLED, FOLLOPS_AI_DRAFTS_ENABLED, SOCIAL_PUBLISHING_WRITES_ENABLED, SOCIAL_AI_ENABLED, WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION. Release order and migration apply order: docs/RELEASE-ORDER-2026-12.md.

## Open non-blocking findings (see REVIEW-EVIDENCE doc)
#45 missing 2001::/23 regression test and undocumented no-content-type rejection; #48 call_transcripts `.single()` on call_id; #50 WP doc test count; #52 outbox cancel guard does not compare other columns; #54 handle redaction after punctuation; #51 `limit(1)` on non-unique provider_message_id. Fixing any of them changes a reviewed head, so re-review the delta.

## Review gaps still open
QA has not independently re-reviewed the post-fix deltas of #48, #52, #54; security has not re-reviewed the #50 delta. Details in the evidence doc.

## Recovery instructions (if the session or sandbox is lost)
1. Everything is on GitHub. Code: draft PRs #37-#54 in mannnnup-cyber/DHD-CRM-Saletrail; integration trial branch integration/2026-12b. Companion apps: branch feat/device-token-auth in mannnnup-cyber/dhd-crm-companion and dhd-crm-calllogsync.
2. Docs (runbook, evidence matrix, smoke note, release order, WP-SEC-06): branch docs/social-media-wacrm-roadmap-2026-12-13 under docs/ and docs/ops/.
3. Local worktrees were /home/claude/wt-* (disposable). Recreate with `git worktree add` from the PR branch; fetch commit 544ac0ed669dd7a5e1a9eea99cbcf49f6d329916 if tests/settings-scope.test.ts fails on a shallow clone; node_modules symlinks are excluded from git.
4. Verify any head with: npx tsc --noEmit; npx vitest run; npm run build; git diff --check; ls api/*.ts | grep -v test | wc -l (must be 12).
5. Real-PG suites need FOLLOPS_TEST_PG_URL pointing at a throwaway local PostgreSQL 16 cluster; never point them at hosted Supabase.
6. Commit trailers: Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com> and Claude-Session line; no secrets in commits; use SUPABASE_SECRET_KEY not the legacy service-role key in new code.

## Optional next development work (not owner-gated)
Fix the open non-blocking findings with delta re-review; implement WP-SEC-06 once the owner answers its decisions; independent QA delta reviews for #48/#52/#54; rebuild integration branch if any PR head changes.

## Step log (recent)
- 2026-12-20 10:30 chunks 1-10 built; integration/2026-12b ba886f0 pushed.
- 2026-12-21 00:20 #37 branch release doc refreshed (085c8d6).
- 2026-12-21 08:50 audit follow-up: companion branches pushed (dev only), docs/ops added, delta reviews and QA for #45 done, browser smoke passed, WP-SEC-06 documented, evidence reconciled, checkpoint rewritten.
- 2026-12-21 01:20 owner's 8-step instruction received. Step 1 DONE (OWNER-DECISIONS doc pushed, 1aeb94d). Step 3 fix agents were launched but ALL were cut off immediately by the 5-hour limit (resets 5:10am Bogota); verify with git log that NO fix commits landed before resuming. Resumable agent ids: #45 a9f2e1cad97e7367f, #48 a73fa35294b4f0491, #50 a49b85ca1e196baea, #51 ac632817ddd13d117, #52 a1807492f5c4c63d2, #54 a7807dafe25422b40 (or start fresh).
## REMAINING PLAN (owner's steps 2-8), in order
 A. Fix six findings: #45 add 2001::/23 regression test + document no-content-type rejection (wt-ssrf); #48 getTranscript robust to duplicate call_id (wt-device); #50 WP doc test count 19->22 (wt-ops01); #51 provider_message_id duplicate-safe update + count-only error logging (wt-wa01); #52 outbox cancel guard compares all other columns, additive only (wt-auto01); #54 handle redaction boundary after punctuation (wt-ai01). Push each (no force).
 B. Independent reviews: QA delta #48 (c7644b0..), #52 (819bc01..), #54 (6f7f850..); security delta #50 (5af6064..); plus independent review of every fix above (security+QA as appropriate), at exact heads.
 C. WP-SEC-06 on new branch feat/device-endpoints from #49 head ad277dc (worktree wt-sec06): gate sendForwardCommand (owner/manager session or authorized device token bound to phone), getForwardStatus, getGSMCalls, getInsights per docs/work-packets/planning/WP-SEC-06-*.md; patch companion branches feat/device-token-auth (companion 5325e53, calllogsync 0c9afde) to send token on getForwardStatus/getInsights/sendForwardCommand; SPA Settings/CallLogs send authHeaders; security+QA review; draft PR stacked on #49.
 D. New integration branch integration/2026-12c with all current heads (+WP-SEC-06), rerun tsc/vitest/build/real-PG suites/mocked browser smoke (smoke script in scratchpad smoke/ and docs/ops note).
 E. Docs on docs branch (docs/ops/): MIGRATION-SAFETY-MATRIX-2026-12.md (every migration: tables, settings dependencies, destructive ops (expect none), prerequisites, rollback limits under the backup waiver); MIGRATION-HISTORY-RECONCILIATION-20261021.md (READ-ONLY strategy 20261021203508 hosted vs 20261021172932 GitHub: queries for owner to run, decision tree, never rerun blindly); SECURITY-RELEASE-CANDIDATE-1.md (exact commit hashes of every PR and integration head, verification steps after deploy, rollback instructions incl. flags off, revert order, limits of rollback without backup). Update checkpoint. Stop at release authorization boundary.
- 2026-12-21 08:10 step A DONE: six fixes pushed: #45 667327b, #48 bd8cce9, #50 8ec3e8c (docs), #51 b64fa02, #52 e38f2c2 (PG 28/28), #54 5b0594f. NEXT: step B independent reviews of these exact heads (+QA deltas for #48/#52/#54, security delta #50), and step C WP-SEC-06 in parallel.
- 2026-12-21 08:35 usage limit hit again (resets 12:40pm Bogota). Step B partly done: SECURITY delta review PASS for all six fix heads (#45 667327b, #48 bd8cce9, #50 8ec3e8c, #51 b64fa02, #52 e38f2c2, #54 5b0594f) with no must-fix. Should-fix to do: (a) #50 whatsapp_chats read has no cap (response-report.ts) add a cap + truncated flag; (b) #52 migration uses plain CREATE TABLE/FUNCTION: make idempotent (IF NOT EXISTS / OR REPLACE / DROP TRIGGER IF EXISTS only on the new trigger it created; no destructive statements on existing data), and note outbox DELETE unguarded (documented acceptable while no sender). Re-review those two deltas after fixing.
  QA delta review (agent a6aa11a34f564cae7: #48/#52/#54 + quick #51/#45) was cut off with no report: resume it or re-run. WP-SEC-06 implementer (agent abf98b8cdd61e0c25) was cut off at start: check /home/claude/wt-sec06 (may not exist yet) and resume with the original brief (new branch feat/device-endpoints from origin/fix/run-now-session-auth = #49 head ad277dc).
  Then still pending: companion patches for WP-SEC-06, security+QA review of WP-SEC-06, integration/2026-12c + tests + mocked browser smoke, migration safety matrix, reconciliation strategy, security RC doc (steps D, E).
- 2026-12-21 08:40 wt-sec06 had partial uncommitted edits (api/whatsapp.ts, src/lib/device-auth.ts, src/pages/CallLogs.tsx); committed as 'wip: WP-SEC-06 partial (incomplete, unreviewed)' and pushed to feat/device-endpoints. Resume agent abf98b8cdd61e0c25 to finish: tests, docs, SPA headers, full checks.
- 2026-12-21 19:05 usage limit again (resets 9:10pm Bogota). RESULTS: QA delta reviews PASS for #48 bd8cce9, #52 e38f2c2, #54 5b0594f, #51 b64fa02, #45 667327b (minor test gaps: #48 id tiebreaker, #54 town tripwire clause). WP-SEC-06 server+SPA implemented on feat/device-endpoints head 17d6c3a (pushed, NO PR yet, UNREVIEWED; 1258 tests; build not re-run after last commits; its 9 'mutation guards' only check gate source text and need real behavioural mutation tests from the reviewer). Companion MUST send Authorization: Bearer <device token> on sendForwardCommand (App.vue, mandatory), getForwardStatus (useForwarding.ts, also add phone param; currently 401), getInsights (App.vue); token must be bound to the phone.
  INCOMPLETE: #50/#52 should-fix agent (a488286b5ee5d90d0) was cut off. #50: UNCOMMITTED partial edits in /home/claude/wt-ops01 (response-report.ts chats cap, tests, WP doc; saved copy /home/claude/wip-pr50-cap.patch): finish, run tests, commit/push. #52 (migration idempotence, apply-twice PG test) NOT started: wt-auto01 clean at e38f2c2.
  REMAINING ORDER: (1) finish #50 cap + #52 idempotent migration (resume a488286b5ee5d90d0), re-review; (2) companion patches for WP-SEC-06 on feat/device-token-auth branches (companion 5325e53, calllogsync 0c9afde; calllogsync only calls addGSMCall so probably unchanged); (3) open draft PR for feat/device-endpoints stacked on #49, security+QA review with real mutation tests; (4) integration/2026-12c, tests, mocked browser smoke; (5) docs/ops: MIGRATION-SAFETY-MATRIX, MIGRATION-HISTORY-RECONCILIATION-20261021, SECURITY-RELEASE-CANDIDATE-1; update this checkpoint and stop.
- 2026-12-21 21:50 DONE: #50 cap fix 11c27a0; #52 idempotent migration d9ba944 (PG 29/29, apply-3x test); WP-SEC-06 draft PR #55 (feat/device-endpoints 17d6c3a, base #49; tsc/build/1258 tests verified by me); companion patch extended: companion 1ad274c, calllogsync bfb2436 (docs note only), pushed to dev branch feat/device-token-auth (not compiled). NEXT: independent security+QA review of #55 (real behavioural mutations) and delta reviews of #50 11c27a0 and #52 d9ba944; then integration/2026-12c + tests + browser smoke; then docs/ops matrix, reconciliation, RC.
- 2026-12-21 23:40 usage limit (resets 2:20am Bogota). REVIEWS: #50 11c27a0 security+QA PASS; #52 d9ba944 security+QA PASS (idempotent migration OK; QA saw a FLAKY pre-existing PG mutation proof 'removing the claim row lock is detected', fails ~3/8 runs: needs deterministic fix); #55 (WP-SEC-06, 17d6c3a): QA PASS, security FAIL on should-fixes, no blocking vuln (10 behavioural mutations were caught).
  TO FIX ON #55 (agent abf98b8cdd61e0c25, worktree wt-sec06, branch feat/device-endpoints; message was NOT delivered, resend): (1) validForward (device-endpoint-auth.ts ~111) skips target validation when devicePhone is non-scalar: array devicePhone + target '12+345*67#89' got 200 and stored '12+3456789': validate targetNumber whenever command==='forward_enable', reject non-scalar devicePhone/phone params with 400; (2) repeated/array query params make anonymous getInsights 500: reject with 400; (3) add explicit test+gate for anonymous getGSMCalls&phone=X -> 401 in both enforcement modes (currently only safe via the !phone fall-through); (4) premium-rate/international forwarding targets = OWNER DECISION, document (do not invent a denylist); (5) WP nits: stale companion wording, '12 held' wording (12 non-test api files); (6) label the 9 source-text 'mutation guard' tests as static guards, not mutation evidence. Then re-review #55 delta.
  TO FIX ON #52 (agent a488286b5ee5d90d0, worktree wt-auto01): make the flaky PG mutation proof deterministic (measure flake rate at e38f2c2 vs d9ba944 first), 10 green full PG runs. Message NOT delivered, resend.
  AFTER: integration/2026-12c (all heads incl #55; companion branches unchanged), tests + mocked browser smoke, then docs/ops MIGRATION-SAFETY-MATRIX, MIGRATION-HISTORY-RECONCILIATION-20261021, SECURITY-RELEASE-CANDIDATE-1, final checkpoint; stop at release authorization boundary.
  NOTE 23:45: wt-sec06 has 2 UNCOMMITTED partial edits from the cut-off #55 fix agent (copy /home/claude/wip-pr55-fixes.patch); review them before continuing, do not assume they are correct.
