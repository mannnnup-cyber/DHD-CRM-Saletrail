# Release packet B2: security core stack, PRs #41, #44, #45, #46, #47, #48, #49, #55

Status: PROPOSAL / EVIDENCE PACKET. Prepared 2026-12-26 from repo docs on the docs branch plus read-only GitHub REST reads of PR heads and bases. No hosted system (Vercel, Supabase, Evolution) was touched. Anything not in the docs is marked "not verified".

**Every decision in this packet is NOT YET AUTHORIZED.** Nothing here is owner approval. Merge (with its deploy consequence), hosted migration, `CRON_SECRET`, and each feature flag need separate explicit owner authorization (OWNER-DECISIONS-2026-12.md D2). The backup waiver (D1) is not a release authorization and not a rollback guarantee.

Separate packets, NOT part of B2: social stack #38/#40/#43 (migrations 20261018000100, 20261213000100); strict cron #56 (c265d26, base = #49 branch); B1 (#37/#39). **#42 is superseded by #56.** #50-#54 are other packets.

## 1. PRs, exact heads, base branches (GitHub REST 2026-12-26; all draft, open)
| Order | PR | Head branch | Head SHA | Base branch |
|---|---|---|---|---|
| 1 | #41 F4 contact reconciliation, identity resolver | feat/f4-contact-reconciliation | 41487b4173adf46a4718aa14f235a95b4e365bca | master |
| 2 | #44 WP-SEC-01 API session gating (contacts/crm/tasks) | fix/api-auth-gating | e5d7b91fda6549a6d2cba03f5cd2c218e499191a | feat/f4-contact-reconciliation (#41) |
| 3 | #45 scraper SSRF guard | fix/scrape-ssrf-guard | 667327b9d2560091f8c992c383e92aff1bdcc941 | fix/api-auth-gating (#44) |
| 4 | #46 analyze gate | fix/analyze-auth | cac83edf984bf03e440a9e13a5e577c2dc0c86fd | fix/api-auth-gating (#44) |
| 5 | #47 WhatsApp media proxy SSRF | fix/media-proxy-ssrf | a7c7db64e3da50174e904ea4c87af39dbf021764 | fix/scrape-ssrf-guard (#45) |
| 6 | #48 device tokens (migration 20261217000100) | feat/device-token | d5455a78d487adb3e79d6df5d1d41a2d20f25315 | fix/media-proxy-ssrf (#47) |
| 7 | #49 run-now session auth | fix/run-now-session-auth | d3edf8f598a542c020ec98f5dcb894fac6081c71 | feat/device-token (#48) |
| 8 | #55 WP-SEC-06 device endpoints | feat/device-endpoints | cd21b95646ec315847cee6adaf125b2d520a7798 | fix/run-now-session-auth (#49) |

Heads re-verified against `refs/pull/N/head` on 2026-12-26. Heads in SECURITY-RELEASE-CANDIDATE-1.md for #45 (earlier), #48 (bd8cce9), #49 (ad277dc) and #55 (203bf47) are OLDER than these; this table wins (A2 made migrations repeatable and merged up the stack).

What the stack does: #44 puts contacts/crm/tasks behind an owner/manager-or-rep session (anonymous callers get 401/403, wildcard CORS removed, SPA sends tokens); #45/#47 SSRF guards; #46 makes `crm?target=analyze` manager-only except `getMetrics`; #48 adds the per-device token mechanism (log-only while `DEVICE_TOKEN_ENFORCE` is unset); #49 lets the automation run accept cron proof OR owner/manager session (keeps Settings "Run now" working); #55 gates the four previously anonymous companion endpoints. Status quo today: those endpoints are anonymously reachable in production (WP-SEC-01 finding in RELEASE-ORDER-2026-12.md).

## 2. Dependency and merge order (stacked PRs)
- Stack shape (corrected after B2 QA): #41 > #44 > (#45, #46). The chain #47 > #48 > #49 > #55 is based on 49912c0 plus the #44 work, NOT on the #45 tip 667327b, and **#46 cac83ed is not an ancestor of #47, #48, #49 or #55**.
- **MANDATORY MERGE ORDER:** #46 must merge **before or together with** #47 (and therefore before #55). If #55 lands without #46, `crm?target=analyze` stays anonymous (`isOpenAnalyze`, "OPEN P0" in api/crm.ts). Also merge #45 (667327b) explicitly; it is not carried by #47 or above. Do not authorize "#44 to #49" as a block without #46 and #45 in it.
- When #46 and #49 are both on the base, their changes to `api/crm.ts` overlap and need a manual merge (see INTEGRATION-CANDIDATE-2026-12d.md, decision 1); until then the combined gate exists only on integration/2026-12d.
- Merge strictly bottom-up: 41, 44, 45, 46, 47, 48, 49, 55 (RELEASE-ORDER-2026-12.md "Dependencies and stacking"). Never merge a dependent before its base; never revert a base while a dependent is merged.
- **Retarget implications:** each PR's base is the previous PR's branch, not master. Merging #44 into `feat/f4-contact-reconciliation` does not reach master. For code to reach master the stack must be landed bottom-up with each retargeted to master as its base merges (GitHub does this only if the base branch is deleted on merge: owner/GitHub settings to confirm; otherwise retarget by hand and re-check each diff after retarget). After each retarget re-run tsc, vitest and build on the resulting head. Alternative (owner decision, not evidence-backed here): land the whole stack into #41's branch and merge that single branch to master once, which yields one production deployment instead of up to eight.
- #44 depends on #41, so #41 cannot be skipped; #41 carries its own owner decisions (section 9).
- #49 and #55 are in this packet but #55 is the breaking step for old companion builds (section 6).
- Interactions with other packets: B1 #39 (lenient cron) changes the same cron path that #49 gates; see PACKET-B1 section 2 item 3. #56 (strict cron) is stacked on #49's branch (base `fix/run-now-session-auth`): when #49 merges, #56 may retarget to master and look immediately mergeable. **Keep #56 draft** until `CRON_SECRET` is verified (cron trap, RELEASE-ORDER-2026-12.md; B3-qa.md).
- #55 touches `api/whatsapp.ts` handlers; `tests/settings-scope.test.ts` compares against a baseline commit and must be re-checked against #41's reviewed rules (RELEASE-ORDER-2026-12.md).

## 3. Tests run and results (with source)
Review evidence (REVIEW-EVIDENCE-2026-12.md, SECURITY-RELEASE-CANDIDATE-1.md, checkpoint log, reports/A2-*.md): independent security / QA reviewers, never the implementer.
| PR | Head | Security | QA |
|---|---|---|---|
| #41 | 41487b4 | PASS @2e0e1c8; delta to 41487b4 is one docs file (verified) | PASS @2e0e1c8 |
| #44 | e5d7b91 | PASS | PASS |
| #45 | 667327b | PASS (delta PASS) | PASS (delta, 2026-12-21/22) |
| #46 | cac83ed | PASS | PASS |
| #47 | a7c7db6 | PASS @ae4843a; delta is one docs file (verified) | PASS @ae4843a, with **disclosed regression R1** (the R1 description is not in the docs on this branch: not verified, read it in #47's own docs before authorizing) |
| #48 | d5455a7 | PASS @c7644b0, delta PASS; MEDIUM (migration adopting a foreign RLS policy / overwriting a foreign guard) FIXED in d5455a7; re-check PASS (reports/A2-sec-delta.md @428bf14) | PASS (reports/A2-qa.md @feffe99) with LOW findings |
| #49 | d3edf8f | PASS @ad277dc; d3edf8f merges the repeatable-migration #48 head | PASS @ad277dc; vitest 1233 passed (+25 skipped) and tsc clean at d3edf8f (B2-qa) |
| #55 | cd21b95 | PASS @203bf47 | PASS @203bf47 (13 behavioural mutants killed); at cd21b95 vitest 1277 passed (+25 skipped), tsc clean, build ok (B2-qa) |

Counts at the heads in this table (corrected by B2 QA: passes exclude the 25 skipped real-PG tests): #46 1065; #48 1223; #49 1233; #55 1277 passed, all green (plus 25 skipped real-PG tests each at #48/#49/#55). #48 real-PostgreSQL 16 suite `device-tokens-migration.pg.test.ts` 25/25 at d5455a7 (A2-sec-delta.md and A2-qa.md). Earlier: #55 1276 tests, build ok, 12 api files at 203bf47 (checkpoint 2026-12-22). Per-head vitest counts for #41, #44, #45, #46, #47 alone: **not verified** (not recorded in the docs on this branch).
- Reviews at the merged-up heads (#49 d3edf8f, #55 cd21b95) are tests + A2 QA of the merge; a fresh independent security review specifically at d3edf8f and cd21b95 is not recorded: not verified.
- Combined candidate `integration/2026-12d` head 10d17fe contains this stack (#55 cd21b95 carrying #41, #44, #47-#49 but NOT #45 667327b or #46 cac83ed, which are merged separately) plus #46 cac83ed, #45, #39: tsc clean; vitest 1590 passed, 110 skipped; build ok; 12 non-test `api/*.ts`; real-PG 110/110 at 6c6671a; security PASS and QA PASS on the manual combined crm gate (reports/A5-sec.md, A5-qa.md); mocked browser smoke PASS on 10d17fe (BROWSER-SMOKE-integration-2026-12d.md). In that candidate #39's in-handler cron check is superseded by the #49 gate. **B2 alone on master (without #39) was not run as its own integration: not verified.**
- Earlier integration `integration/2026-12c` cf27532: 1591 passed, 42 skipped; real-PG 42/42; mocked browser smoke PASS (BROWSER-SMOKE-integration-2026-12c.md; checks that new WP-SEC-06 calls send Authorization).
- Never verified by anyone: live Supabase/RLS, Vercel runtime (including `bodyParser:false` JSON handling in `api/recordings.ts`), Evolution payloads, Android builds (no SDK), live phone forwarding acceptance.
- Post-deploy verification table (curl checks, expected 401/403/200, log lines to watch): SECURITY-RELEASE-CANDIDATE-1.md section 5; run with synthetic data only.

## 4. Migrations included and safety verdict
Included: exactly one, `supabase/migrations/20261217000100_device_tokens.sql` (#48). #41, #44-#47, #49, #55 add none.

Verdict (MIGRATION-SAFETY-MATRIX-2026-12.md row 4 as updated by A2 reports): **additive, non-destructive, repeatable at d5455a7. Hosted application is owner-gated and NOT YET AUTHORIZED.**
- Creates table `device_tokens` (SHA-256 hash and 8-character prefix only, never the token), function `device_tokens_guard`, trigger `device_tokens_guard` (BEFORE UPDATE, own table); RLS on, no policies, service_role SELECT/INSERT/UPDATE only (no DELETE). FK `created_by` to `user_profiles` ON DELETE SET NULL (never blocks user removal). No UPDATE/DELETE/DROP/TRUNCATE of existing data; only `DROP TRIGGER IF EXISTS` on its own trigger.
- The matrix text (written at integration/2026-12c) calls this migration "NOT idempotent"; that is superseded by A2: three-times apply on a populated PG16 database left data and schema hashes unchanged (A2-qa.md item 2); the migration refuses to adopt a hostile pre-existing table (policies, foreign guard function, same-named trigger bound elsewhere), rejecting with zero change (A2-sec-delta.md).
- Prerequisite: `user_profiles` exists on hosted (expected, unverified). Independent of migrations for #38/#40/#51/#52/#54 (matrix: items 4-7 do not depend on 1 or 3).
- Merging code does not require the migration. Behaviour of the code before the table exists: **not verified** (matrix row 4). Tokens can only be issued after it is applied; with `DEVICE_TOKEN_ENFORCE` unset the code runs log-only.
- **Apply individually, in verified dependency order, never by CLI auto-order**: this migration alone, by explicit statement, after the owner's read-only baseline (HOSTED-BASELINE-PLAN-2026-12.md section 1) and after/with the history reconciliation below. After applying, re-run baseline queries B2-B4: only `device_tokens` and its function/trigger may be new.
- **Blocker: unreconciled migration history.** Hosted history records the inbox read-state migration as `20261021203508`; the repo (master) has `20261021172932_whatsapp_inbox_read_state.sql`. Until the owner reconciles this with the read-only queries in MIGRATION-HISTORY-RECONCILIATION-20261021.md and reports the result, **no hosted migration may be applied**, including `20261217000100`. Never run `db push` blindly (the 20261021 file is not repeatable and would fail or misbehave).
- Open LOW (QA): clean-install catalog difference, `token_hash` UNIQUE constraint became a same-named unique index (same uniqueness; no `ON CONFLICT ON CONSTRAINT` use; docs of #48 do not state it). Four mutants on the verifier survive (device_phone format check, label length check, guard `prosecdef`, guard `prosrc LIKE`): optional hardening.
- Emergency-only reverse (OWNER-APPROVED ONLY): `drop trigger device_tokens_guard on public.device_tokens; drop function public.device_tokens_guard(); drop table public.device_tokens;` (SECURITY-RELEASE-CANDIDATE-1.md section 7). Loses issued tokens; devices need re-issue; if enforcement were on, companion gets 401 until then.

## 5. Environment variable names (names only)
- `CRON_SECRET` (unset; production state unverified): #49 accepts cron proof OR session; with the lenient gate (B1/integration) unset means open; with #56 (B3) unset means 401. Owner sets only per B3.
- `SUPABASE_SECRET_KEY`: used by new code; confirm present in Production (legacy `SUPABASE_SERVICE_ROLE_KEY` fallback remains: owner decision).
- `DEVICE_TOKEN_ENFORCE`: see section 6.
- `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION` (#47): unset = false; only set if Evolution is on a private address (owner decision 8, RC1).
- Also read by the app but not changed by B2: `SUPABASE_URL`-style Supabase client variables (exact names and Production presence: not verified here).

## 6. Feature flags and defaults
| Flag | Default | Rule |
|---|---|---|
| `DEVICE_TOKEN_ENFORCE` | unset = OFF (log-only) | Read as `=== 'true'` (src/lib/device-auth.ts). **Must stay unset until every phone runs the patched companion.** Setting it makes unenrolled/old companions fail with 401 immediately |
| `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION` | unset = false | `=== 'true'` |
| Other repo flags (`WA_RECEIPTS_ENABLED`, `AUTOMATION_CLAIMS_ENABLED`, `FOLLOPS_AI_DRAFTS_ENABLED`, `SOCIAL_PUBLISHING_WRITES_ENABLED`, `SOCIAL_AI_ENABLED`, `WHATSAPP_LABEL_WRITES_ENABLED`) | all OFF | not part of B2; no `vercel.json`/`.env.example` entry enables any |

**#55 breaks old companion builds on four endpoints EVEN WITH ENFORCEMENT OFF** (SECURITY-RELEASE-CANDIDATE-1.md section 3/6): `sendForwardCommand` is always 401 anonymously; `getForwardStatus` without a `phone` parameter is 401; `getGSMCalls` is session-only; `getInsights` is gated (anonymous with phone stays allowed and logged only while enforcement is off). Phone call-forwarding features stop on unpatched phones the moment #55 is live. Patched companion code exists only as unmerged, uncompiled, untested-on-device dev branches: dhd-crm-companion `feat/device-token-auth` 1ad274c, dhd-crm-calllogsync `feat/device-token-auth` bfb2436 (heads as last reported by the checkpoint; re-verify on GitHub). Required order before #55: issue per-phone tokens (needs the migration and #48), build and test the patched app on a phone, install on every phone, confirm the `[device-auth] unauthenticated device call` log lines stop. Alternatively the owner accepts temporarily broken forwarding. Real phone acceptance is owner-gated.

## 7. Does merging trigger an automatic Vercel production deployment?
Known from repo/evidence: `vercel.json` sets no production branch and no ignored build step (one unrelated branch has `deploymentEnabled:false`). The recorded working position (HOSTED-BASELINE-PLAN-2026-12.md section 4; checkpoint 2026-12-24; B3-qa.md): master is the production branch; a merge to master may auto-trigger a Vercel production deployment; PR branches get Preview deployments only.
- Treat **every merge that lands on master as a production deployment**, including partial stack landings. Because the stack is stacked, merging a PR into its base PR branch (for example #44 into #41's branch) deploys only a Preview (that branch is not master; B3-qa.md makes the same point for #56).
- The first stack merge (#41) to master is itself a deploy of the F4 identity change without the session gate, and #44 is behaviour-changing (anonymous 401/403). Do not leave production between #41 and #44 longer than needed.
- Owner/Vercel project settings to confirm: production branch is master; auto-deploy on push enabled; any dashboard Ignored Build Step; whether Preview deployments use Production env vars (should not); the current production deployment ID as rollback target; which Vercel environment (Production vs Preview) each variable is in.

## 8. Rollback limits
- Application rollback: Vercel promote / instant rollback to the previous production deployment (record its ID before merging); no rebuild; env var changes apply only to new deployments, so redeploy after reverting env.
- Git revert, top of the stack first: #55, #49, #48, #47, #45/#46, #44, #41. Never revert a base while a dependent is merged. Reverting #55 re-opens the four anonymous companion endpoints; reverting #44 re-opens contacts/crm/tasks to anonymous callers; weigh before acting.
- Companion rollback is reinstalling the previous APK; old APKs work again only if #55 is reverted.
- **An application rollback is not a database restore.** Migrations are not rolled back by Vercel or revert. `device_tokens` drop (section 4) destroys issued tokens and cannot be restored; it never touches contacts, deals, chats, settings or integration configuration.
- Supabase Free plan; **no verified backup**; no point-in-time recovery. The owner's waiver (D1) is not a rollback guarantee: a data-affecting mistake is not recoverable, which is why destructive migrations stay prohibited. Baseline and restricted recovery copy: HOSTED-BASELINE-PLAN-2026-12.md (owner-run, off-repo, not yet executed).
- #41 changes contact identity and phone matching in code; reverting restores code behaviour but does not undo any contact backfill the owner may later approve. The F4 backfill is outside this packet.

## 9. Owner actions (all NOT YET AUTHORIZED)
1. Reconcile the 20261021 migration history read-only and report (blocks any hosted migration).
2. Run the HOSTED-BASELINE baseline queries and take the off-repo recovery copy (Free plan, no backup) before any hosted migration.
3. Decide the F4 phone-policy residuals blocking #41 and therefore #44 and everything above it: 7-digit input treated as Jamaican; legacy contacts without a raw `phone` go to review until an owner-approved backfill (WP-F4-CONTACT-RECONCILIATION.md).
4. Decide whether Evolution is on a private address (`WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION`).
5. Companion: build, test and install the patched app on every phone; answer who may issue forwarding commands and the premium-rate/international target policy (open; no denylist invented).
6. Record rollback target deployment ID and env var names (not values); confirm `SUPABASE_SECRET_KEY` in Production.
7. Confirm Vercel project settings (section 7) and GitHub retargeting behaviour (section 2).
8. Choose stack landing method (eight sequential master merges vs one) and a low-traffic window; have a rep and a manager login ready for the post-deploy checks.
9. Decide the issuance of device tokens and the later, separate decision on `DEVICE_TOKEN_ENFORCE=true`.
10. Decide on #56 / `CRON_SECRET` separately (packet B3).

## 10. Open LOW findings accepted (acceptance itself NOT YET AUTHORIZED)
- #48 LOW (A2-qa): token_hash UNIQUE constraint became same-named unique index; 4 surviving verifier mutants (optional hardening).
- #48 LOW (A2-sec-delta): marker check `prosrc LIKE '%device_tokens_immutable%'` is best-effort; foreign overload may be adopted; differently named triggers/rules on a pre-existing table are adopted silently; check-constraint verification is substring-based.
- #55 (checkpoint): no test for invalid target on the device-token path (defence in depth exists); `Cache-Control: no-store` not covered by a mutant.
- #45: earlier noted missing 2001::/23 regression test and no-content-type rejection (listed fixed in 667327b per checkpoint step A; re-review PASS).
- #47: disclosed regression R1 (detail not verified here).
- #48 earlier: `call_transcripts` read used `.single()` (fixed in bd8cce9 per checkpoint).
- Carried from integration: premium-rate/international forwarding policy is open; the `?secret=` cron query form still accepted; webhook signature verification (WhatsApp, WooCommerce) not part of B2.

## 11. Recommendation (recommendation only)
**GO, conditional**, for the stack on the reviewed heads, in order, with all flags OFF, **only if** the owner (a) accepts that every merge to master probably deploys to production, (b) has done actions 1-3 and 6-8, and (c) either has the patched companion on every phone or knowingly accepts that call forwarding stops on unpatched phones when #55 lands. Reasoning: the stack closes anonymous access to contacts/crm/tasks and the device endpoints, and the evidence is PASS/PASS at reviewed heads plus a green integration candidate. **NO-GO** for #55 specifically until the companion decision is made, and NO-GO for applying `20261217000100` until the migration history is reconciled and the baseline/recovery copy exists. Reasonable split: authorize #41 and #44 to #49 first, #55 later with the companion.

## 12. Exact owner-authorization wording needed
Templates only; none is given. Every line: NOT YET AUTHORIZED. Merge and deploy consequence are one authorization; migration and flags are separate.
- **Merge + deploy (code):** "I authorize merging PRs #41 (41487b4173adf46a4718aa14f235a95b4e365bca), #44 (e5d7b91fda6549a6d2cba03f5cd2c218e499191a), #45 (667327b9d2560091f8c992c383e92aff1bdcc941), #46 (cac83edf984bf03e440a9e13a5e577c2dc0c86fd), #47 (a7c7db64e3da50174e904ea4c87af39dbf021764), #48 (d5455a78d487adb3e79d6df5d1d41a2d20f25315), #49 (d3edf8f598a542c020ec98f5dcb894fac6081c71) into master in that order. I understand each merge to master will probably trigger an automatic Vercel production deployment, that #44 makes anonymous callers get 401/403, and that an application rollback is not a database restore." (If staged: name the subset.)
- **#55 separately:** "I authorize merging PR #55 (cd21b95646ec315847cee6adaf125b2d520a7798). I understand it will probably deploy to production and that old companion builds lose `sendForwardCommand`, `getForwardStatus` without phone, and `getGSMCalls`, and gated `getInsights`, even with `DEVICE_TOKEN_ENFORCE` unset."
- **Hosted migration (separate):** "I authorize applying only `20261217000100_device_tokens.sql` (from PR #48 head d5455a7) to the hosted project, alone, after I have reported the 20261021 reconciliation result and completed the baseline and recovery copy. I accept that there is no verified backup."
- **Flags (each separate):** "I authorize setting `<FLAG>` to `<value>` in Vercel Production." For `DEVICE_TOKEN_ENFORCE` the sentence must additionally state that every phone runs the patched companion. This packet authorizes no flag.
