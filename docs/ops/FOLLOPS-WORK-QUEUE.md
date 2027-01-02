# FollOps work queue (resumable)

Purpose: survive usage-limit cutoffs and context resets. On "Continue": read this file, take the first `TODO`/`RESUME` item, do only that item, update status, push, repeat. Production authorization boundaries are unchanged (no merge to master, deploy, hosted migration, credential/config change, feature flag, live send/publish, real forwarding test, external AI data, ad spend).

## Rules for every item
1. One item = one branch/worktree/agent, sized to finish in well under one limit window (target < 30 min).
2. Agents: `wip:` commit AND push after each meaningful change (never leave work only uncommitted); write the final report to `docs/ops/reports/<item-id>.md` on the docs branch (not only in chat); chat hand-back is a 5-line pointer to that file.
3. Reviews are separate items, one reviewer per PR head, exact SHA recorded; review reports also go to `docs/ops/reports/`.
4. After each item: update status below + FOLLOPS-CHECKPOINT.md, push docs branch.
5. If a limit hit mid-item: mark `RESUME <agent id>`; on next Continue resume that agent first.
6. Keep own throwaway DB clusters under /var/tmp; stop only what was started.

## Queue (status: DONE / RESUME / TODO / OWNER)
| ID | Item | Status |
|---|---|---|
| A2-impl | Repeatable migrations #38/#40/#48 (+ stack merges) | DONE (47aec2d, 08acb3b, d5455a7; #43 34fe890, #49 d3edf8f, #55 cd21b95) |
| A2-sec | Security review of migrations | DONE (PASS; MEDIUM fixed d5455a7) |
| A2-sec-delta | Security re-check of d5455a7 delta only | DONE: PASS (A2-sec-delta.md, 428bf14); LOW: marker-string function check, differently named trigger/rule adopted |
| A2-qa | QA review of migrations at exact heads | DONE: PASS x3 (report docs/ops/reports/A2-qa.md, feffe99). LOW: #48 clean-install catalog differs from baseline (token_hash UNIQUE constraint became same-named unique index; no ON CONFLICT ON CONSTRAINT use) - disclose in release packet; 4 surviving mutants on #48 verifier (phone/label check, prosecdef, prosrc) - optional hardening; 20261021172932 not re-runnable (untouched) |
| A3 | Reconciliation doc reviewed: all SELECT, decision tree stops on mismatch | DONE (doc); hosted run = OWNER (or owner-authorized read-only agent) |
| A4 | Baseline plan docs/ops/HOSTED-BASELINE-PLAN-2026-12.md | DONE (plan); execution = OWNER |
| A5a | integration/2026-12d created, head 6c6671a (see INTEGRATION-CANDIDATE-2026-12d.md); #42 excluded | DONE |
| A5b | tsc/full suite/build/12 api/scans on 12d | DONE (npm ci not re-run; node_modules shared) |
| A5c | real-PG suites on 12d 110/110 | DONE; ordered chain evidence = A2-qa report |
| A5d | Mocked browser smoke on 12d 10d17fe | DONE: functional PASS (BROWSER-SMOKE-integration-2026-12d.md 26711bb); mocked, not live acceptance |
| A5-review | Independent security+QA review of 12d manual merges | DONE: security PASS (A5-sec.md 2c532dd), QA PASS with MEDIUM test gap (A5-qa.md ba61439) FIXED in 10d17fe (new test; both mutants now caught). Advisory: lenient cron when CRON_SECRET unset is dev-only transitional |
| B3-prep | Strict cron rebuilt on #49: draft PR #56 branch fix/cron-strict-after-runnow head ca48f18 (supersedes #42; report reports/B3-prep.md) | DONE (impl); review B3-rev TODO |
| B3-rev | Security+QA review of #56 | DONE: security PASS (B3-sec.md), QA PASS (B3-qa.md); MEDIUM test gap + duplicate FILE_MAP line fixed in c265d26 (1241 tests). #56 head now c265d26. Note: #56 base lacks #46; when #56 joins integration/2026-12d the hand-merged gate needs only mode 'strict' (+ matching test updates) |
| B1 | Release packet: #37/#39 transitional cron | DONE (release-packets/PACKET-B1-transitional-cron.md) |
| B2 | Release packet: #41,#44,#45,#46,#47,#48,#49,#55 (security core) | DONE (release-packets/PACKET-B2-security-core.md) |
| B3 | Release packet: #56 strict cron (replaces #42) (blocked until CRON_SECRET verified + scheduled run verified + #49 compatible) | OWNER |
| B2-rev | Fresh independent security+QA review of B2 stack at merged-up heads #49 d3edf8f and #55 cd21b95 (merge-ups were docs/migration merges; not separately reviewed) | security DONE: PASS (reports/B2-sec.md 272cee3; LOW: crm analyze anonymous at #55 tip because #46 is not an ancestor of #55 - merge #46 before/with #47; state in packet; integration 12d already combines); QA DONE: code green, packet accuracy FAIL then corrected (reports/B2-qa.md; mandatory merge order #46 before/with #47, #45 merged separately, test counts) |
| C1 | Companion build requirements, phone acceptance checklist, device inventory template | DONE (docs/ops/COMPANION-ROLLOUT-2026-12.md); real-device tests and builds remain OWNER, never compiled |
| D1 | Response-time inputs list for owner (hours, holidays, timezone, out-of-hours, first meaningful response); packet #50/#51/#53 | DONE (release-packets/PACKET-D-operations.md; RESPONSE-TIME-OWNER-INPUTS.md) |
| E1 | Social packet #38/#40/#43; reconcile vs DHD-Social-Media-Master-Plan | DONE (release-packets/PACKET-E-social.md) |
| F1 | Automation/AI packet #52/#54; AI provider recommendation; retention from replay window | DONE (release-packets/PACKET-F-automation-ai.md; AI-PROVIDER-RECOMMENDATION.md incl. section 8 retention; recommendation only, NOT APPROVED) |
| G1 | Acceptance matrix + staff SOPs | DONE (docs/ops/ACCEPTANCE-MATRIX-2026-12.md; docs/ops/STAFF-SOPS-DRAFT-2026-12.md; SOPs are DRAFT, NOT APPROVED, NOT IN FORCE; nothing live-verified) |
| E-43-sec | Fresh security review of #43 @34fe890 | DONE: PASS (reports/E-43-sec.md); LOW: provider.permission owner/manager mapping not separately traced |
| M1 | docs/ops/FOLLOPS-MASTER-RELEASE-PLAN.md + release ledger | DONE (docs/ops/FOLLOPS-MASTER-RELEASE-PLAN.md, 9 sections, written by agent cut off before hand-back; committed by orchestrator; not independently re-read) |
| M2 | Sync TASK_BOARD / ROADMAP / CHANGELOG / FILE_MAP (pointer entries only; owner decision register is in FOLLOPS-MASTER-RELEASE-PLAN.md s4.2) | DONE (docs/context/TASK_BOARD.md, DEVELOPMENT_ROADMAP.md, CHANGELOG.md, FILE_MAP.md; their older status sections remain stale, stated in master plan s7) |
| X1 | Standalone packet for #56 strict cron (PACKET-B3); note #56 delta ca48f18..c265d26 is tests+docs only, reviewed PASS at ca48f18 (B3-sec/B3-qa) | TODO |
| X2 | Fix stale statements: acceptance matrix and checkpoint FINAL STATE still call migrations 20261018000100/20261213000100/20261217000100 non-idempotent (superseded by A2); PACKET-E vs 12d: state clearly that 12d includes #43 34fe890 | TODO |
| X3 | Refresh stale TASK_BOARD/ROADMAP status sections (WP-SOCIAL-01/02, OPS-01, WA-01, AUTO-01, AI-01 still "Planned") | TODO |
| Y1 | Independent review follow-up 2026-12-30 s1: finish X1-X3, standalone #56 packet (PACKET-B3), reconcile checkpoint/acceptance matrix/task board/roadmap/migration safety matrix, mark obsolete statements superseded, assess #14/#15/#42 for closure/archival (unique unreleased work?) | DONE: X1-X3, PACKET-B3 (d7fed79), PR triage docs/ops/PR-TRIAGE-14-15-42.md (3ba1c0f): #14 tag branch then close (unique unreleased Woo sync work), #15 close, #42 close as superseded; OWNER decides closures |
| Y2 | s2: record previously approved owner policies (OWNER-DECISIONS) as approved per owner instruction 2026-12-30; not production authorization; do not re-ask | DONE (dd8b730): policies recorded as approved per owner instruction 2026-12-30; not production authorization |
| Y3 | s3: integration/2026-12e with #55 AND #56, exclude #42, verify real Git ancestry, independent tests (cron auth, Run Now, device endpoints, API authz, social), tsc/full/real-PG/browser, review all substantive changes | BUILT+VERIFIED LOCALLY (push blocked by GitHub 403): integration/2026-12e local head 1530497 (12d + #56, #42 excluded); tsc clean, 1598 pass/110 skipped, build ok, 12 api, real-PG 110/110, 6-7 gate mutants killed; docs 71810a5/65c235a local. REMAINING: independent security+QA review of 12e, browser smoke, push after access restored |
| Y4 | s4: Android build of both patched companion apps in isolated env (no publish); keystore investigation without exposing contents; owner-controlled rotation + install procedure; #55 compatibility test | DONE LOCALLY (doc d6d2b2c/12f30eb, push blocked): builds BLOCKED (proxy refuses gradle/maven/google hosts; no SDK); keystore dhdcrm-release.jks PKCS12, passwords in plaintext in companion RELEASE.md (ROTATE); rotation procedure + #55 test matrix documented; not verified: installed APK cert |
| Y5 | s5: work packets for reporting improvements (human vs automated replies, business hours/holiday config, exclude acknowledgements, partial refunds, net revenue, attribution windows); no invented business rules | DONE LOCALLY: WP-OPS-02,03 pushed (6235fb6); WP-OPS-04,05,06 local commits 19d5b16/d08b76c/c405ecf, push blocked |
| Y6 | s6: final GO/NO-GO packet B1 (#37, #39); B2/B3 sequencing; do not couple strict cron to functional releases | DONE (8997aed): PACKET-B1-FINAL-GO-NO-GO.md; technical GO conditional; merge order recommendation #39 before #37 (CHANGELOG conflict); merge of #39 = automatic Production deploy (Deployments API evidence) |
| Y7 | s7: one consolidated report (completed+evidence, blockers, exact owner actions, recommended first release, impossible work) | TODO (last) |
| Z0 | 2027-01-02 consolidated prompt s2: GitHub access restored; pushed 10 stranded docs commits (docs branch 72bb39f) and integration/2026-12e (1530497); remote SHAs verified equal to local reviewed versions | DONE |
| Z1 | s5: browser smoke (mocked) on integration/2026-12e 1530497 + compatibility/flags/secrets checks | DONE (mocked smoke PASS, 3826693; not live acceptance) |
| Z2 | s6 investigation: companion update system facts (checkVersion/publishVersion in CRM, companion app, CI workflow, versions, device version reporting) -> docs/ops/COMPANION-UPDATE-SYSTEM-2026-12.md (U1, U3, U4, U6, U7 findings + U2 design) | DONE (doc pushed; investigation only, design not implemented) |
| Z3 | U5: development-only GitHub Actions workflows for both companion repos on dev branches (no secrets/publish) | DONE (both repos build debug APK in CI; ci/android-dev-build companion 80d023d, calllogsync 42e24d1; companion dev branch needs security-crypto bump to compile; calllogsync needs missing resources) |
| Z4 | U2 implementation: secure release publication (CRM side + CI side) with tests; mandatory security+QA review | IN PROGRESS (branch feat/release-publish-auth from integration/2026-12e) |
| Z5 | U1 versioning, U3 update experience, U4 key remediation plan, U6 call-log-sync decision, U7 rollout coordination | TODO (after Z2) |
| Z6 | s14-19: refresh B1/B2/B3 packets, hosted DB prep docs (stale wording, supabase-citron-envelope identity to confirm), PR housekeeping, consolidated report s22 | TODO (last) |
| X4 | Owner-gated now (nothing for me): see FOLLOPS-MASTER-RELEASE-PLAN.md s4 owner action list; R15 social policy not recorded as approved in OWNER-DECISIONS (ask owner to confirm) | OWNER |

## Owner-gated (never mine)
CRON_SECRET set and verified; any merge/deploy/hosted migration/flag/credential change; confirm dev-default policies; install patched companion apps on every phone; approve migration order; run read-only reconciliation queries; AI provider/data policy; business hours/holidays.

Note (Z1): `check_original_db.mjs` on master (since commit 60a3b27) contains a Supabase JWT-shaped string (reported as anon-role). Anon keys are designed to be public, but verify the role claim and remove the file from the tree in a reviewed cleanup PR; value deliberately not reproduced here. Owner decision: whether to rotate the anon key.
