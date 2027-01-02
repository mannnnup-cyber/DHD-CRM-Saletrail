# Release packet F: automation claims foundation and AI reply drafts, PRs #52 and #54

Status: PROPOSAL / EVIDENCE PACKET. Prepared 2026-12-26 from repo docs on the docs branch, the two PR branches read with `git show` (work packets, migrations, `src/lib`, `api` diffs, tests) and read-only GitHub REST reads of PR heads and bases. No hosted system (Vercel, Supabase, Evolution, any AI provider) was touched. Anything not in the docs or code is marked "not verified".

**Every decision in this packet is NOT YET AUTHORIZED.** Nothing here is owner approval. Merge (with its deploy consequence), hosted migration, env var changes and each feature flag need separate explicit owner authorization (OWNER-DECISIONS-2026-12.md D2). The backup waiver (D1) is not a release authorization and not a rollback guarantee.

Companion documents: `docs/ops/AI-PROVIDER-RECOMMENDATION.md` (provider and data-policy options, NOT APPROVED) and the retention recommendation in its section 8 (derived from the automation replay window; also summarised in section 5 below).

Not part of F: security core B2, operations D (#50/#51/#53), social E, cron packets B1/B3.

## 1. PRs, exact heads, base branches (GitHub REST 2026-12-26; both draft, open, mergeable_state clean)
| PR | Head branch | Head SHA | Base branch | Files changed |
|---|---|---|---|---|
| #52 WP-AUTO-01 automation foundation | feat/automation-foundation | 20cf518394f7cb78ea0e98f73cd1fb391ddd0bb3 | master (e0c4c550cc4f33248f2ccd9cf492a0356deff13c) | 13 |
| #54 WP-AI-01 / WP-FLOW-01 guided AI drafts | feat/guided-ai-drafts | 5b0594f9d95eb0e02aa0f4a109169775e9757c35 | master (e0c4c550cc4f33248f2ccd9cf492a0356deff13c) | 16 |

Both heads match `refs/pull/N/head` and `git ls-remote` on 2026-12-26. Both branch from master `e0c4c55` (merge-base verified). They are independent of each other and of the B2 stack in code, but: (a) both touch `docs/context/CHANGELOG.md` and `FILE_MAP.md`; a trial `git merge-tree` of the two heads conflicts in exactly those two files (docs only), so whichever merges second needs a docs conflict resolution and a re-check; (b) #52 edits `api/crm.ts` and #54 edits `api/whatsapp.ts`, the same files the B2 stack (#44, #55) edits, so merge order against B2 needs a re-run of tsc/vitest/build after each retarget. `integration/2026-12d` already contains both heads (see section 3).

What they do:
- **#52 (flag `AUTOMATION_CLAIMS_ENABLED`)**: adds durable run claims (one per rule + subject + window), a kill switch, opt-out/human-reply stop signals and a transactional outbox, plus one hook in `api/crm.ts` `fireTask` (src/lib/automation/hook.ts). It creates tasks only. **No sender exists**; outbox rows can only be created `pending` and `approved`/`sent` cannot be set (migration trigger `automation_outbox_guard`).
- **#54 (flag `FOLLOPS_AI_DRAFTS_ENABLED`)**: adds five actions (`aiDraftCreate|List|Edit|Approve|Reject`) in `api/whatsapp.ts` that produce a draft reply for staff approval, a redaction layer, snippet grounding, an approval record, and a pure guided quote-intake state machine (`src/lib/guided/flow.ts`, which no code path wires in yet: `git grep` of the branch finds no importer in `src` or `api`). **No model provider is wired**: `productionDeps()` passes `model: null` (src/lib/ai-drafts/server.ts line 125), so even with the flag on, `generateDraft` returns a hand-off (`no_grounding`) and nothing leaves the system. No UI. No send integration (a follow-up must call `isSendable` before any send).

## 2. Dependency and merge order
- Neither PR depends on the other. #52's migration depends on `public.automation_rules` from the loose file `supabase/automation-schema.sql` (hosted presence UNKNOWN; if missing the migration fails atomically). #54's migration has no foreign keys.
- Suggested order if both are authorized: #52 then #54 (or the reverse; no code dependency), each as its own authorization, then the docs conflict resolved on the second. Never as a side effect of another packet.
- #54's AI draft actions reuse `api/whatsapp.ts`; #55 (B2) gates other endpoints in that file. Re-run `tests/settings-scope.test.ts`-style baseline checks and the full suite on whichever lands second (as B2 section 2 notes for #55).

## 3. Tests run and review evidence (with sources)
| PR | Head | Security | QA | Source |
|---|---|---|---|---|
| #52 | 20cf518 | PASS (idempotent migration d9ba944; flake fix 20cf518) | PASS (7 clean real-PG runs by QA) | FOLLOPS-CHECKPOINT.md entries 2026-12-21 23:40 and 2026-12-22 03:50 |
| #54 | 5b0594f | PASS delta for 5b0594f (checkpoint 2026-12-21 08:35); earlier PASS for merge with flag off, enabling blocked by owner decisions | PASS delta for 5b0594f, minor gap: town tripwire clause (checkpoint 2026-12-21 19:05) | FOLLOPS-CHECKPOINT.md; REVIEW-EVIDENCE-2026-12.md (its table lists older heads 950b300 and 8322ce4; **the checkpoint heads above win**) |

- #52 tests: `tests/automation-state.test.ts` (behaviour, boundaries, 10 mutation checks) and `tests/automation-claims-concurrency.pg.test.ts` (real PostgreSQL, skipped unless `FOLLOPS_TEST_PG_URL`; 14 scenario groups at 8 and 16 workers including rerunnable-migration apply test `(14)`, plus mutation proofs). Counts: PG 29/29 at 20cf518 (implementer x10, QA 7 clean runs; checkpoint 2026-12-22 03:50). Matrix: migration idempotent, apply-3x tested.
- #54 tests: `tests/ai-drafts.test.ts` (33 tests at the first commit per WP-AI-01; the file has grown through two hardening rounds, current per-file count **not re-run for this packet: not verified**), and `tests/provider-redaction-runtime.test.ts` (source list extended to load the new modules without machine configuration).
- Combined candidate `integration/2026-12d` (head 10d17fe, contains #52 20cf518 and #54 5b0594f): tsc clean; vitest 1590 passed and 110 skipped (real-PG); build ok; 12 non-test `api/*.ts` files; real-PG 110/110 at 6c6671a; security PASS and QA PASS on the manual merges (reports/A5-sec.md, A5-qa.md); mocked browser smoke PASS (BROWSER-SMOKE-integration-2026-12d.md). Source: INTEGRATION-CANDIDATE-2026-12d.md. That candidate also contains other packets; **F alone on master was not run as its own integration: not verified.**
- I did not re-run any test for this packet (docs only).
- Never verified by anyone: live Supabase/RLS and role defaults, Vercel runtime, any real model provider, any live customer data.
- Known limitations carried from the work packets: (#52) task insert and claim finish are two calls, so a crash between them can create one extra task after lease expiry; `fireTask` callers still count a skipped claim in `tasksCreated` (log counter only); stop signals are tables only, nothing writes them yet; outbox DELETE/TRUNCATE and owner-role SQL bypass the guard (acceptable while no sender). (#54) name redaction is best-effort, not guaranteed; reps cannot supply snippets so they get hand-offs until a server-side snippet store exists; no UI; no send integration.

## 4. Migrations: order, safety, owner-gated application
Application order (explicit, never CLI auto-order; each its own authorization):
1. `supabase/migrations/20261219000100_automation_foundation.sql` (#52 head 20cf518)
2. `supabase/migrations/20261220000000_ai_reply_drafts.sql` (#54 head 5b0594f)
They are independent (MIGRATION-SAFETY-MATRIX-2026-12.md: items 6 and 7 do not depend on 1 or 3); this order matches the matrix. **Both are NOT YET AUTHORIZED for hosted application.** A hosted apply remains blocked by the open history reconciliation of `20261021172932` vs hosted `20261021203508` (MIGRATION-HISTORY-RECONCILIATION-20261021.md) and the owner's read-only baseline (HOSTED-BASELINE-PLAN-2026-12.md); never `db push` blindly.

**20261219000100 automation_foundation** (matrix row 6, additive-safe, idempotent):
- Creates `automation_controls` (seed row `id=true, kill_switch=false`, `ON CONFLICT DO NOTHING`), `automation_stop_signals`, `automation_run_claims` (unique index on rule, subject type, subject id, window key), `automation_outbox` (unique idempotency key), functions `automation_claim_run`, `automation_finish_run`, `automation_enqueue`, `automation_outbox_guard`, and the trigger `automation_outbox_guard` on its own table (`DROP TRIGGER IF EXISTS` on its own trigger only). RLS enabled, no policies, PUBLIC/anon/authenticated revoked, service_role only. Wrapped in BEGIN/COMMIT.
- Foreign keys to the existing `automation_rules(id)` ON DELETE CASCADE from the new tables (deleting a rule deletes its claims and outbox rows). The existing table is not altered or read at migration time.
- No UPDATE/DELETE/DROP/TRUNCATE of existing data (matrix destructive grep). Idempotent: `IF NOT EXISTS`, `OR REPLACE`; second apply tested (PG test group 14: data, kill switch and stop signals kept, one guard trigger).
- **service_role is granted SELECT/INSERT/UPDATE only on the claims, stop-signal and outbox tables: no DELETE** (migration lines 65-68). A retention purge therefore needs a separate, separately authorized migration or an owner-role job (see section 5).
- Privacy: `subject_id` (claims, stop signals, outbox) may hold raw contact ids and, for chat/phone subjects, raw phone or chat ids. Payloads are capped at 8 KB and must hold references only.

**20261220000000 ai_reply_drafts** (matrix row 7, additive-safe, idempotent):
- Creates `ai_reply_drafts` (no foreign keys; columns include `conversation_ref`, `text` up to 1500 chars, `sources`, approver ids, `approved_text` and its SHA-256), function `ai_reply_drafts_guard` and own trigger (rejected is terminal; author and creator immutable). RLS on, no policies, privileges revoked from anon/authenticated/public.
- **No explicit service_role GRANT in the file**: it relies on role defaults, **not verified on hosted**. If defaults do not cover it, draft insert fails closed (503) once enabled; check with the baseline queries before enabling.
- Draft rows contain AI-written reply text derived from redacted customer messages and may be shown to staff; `conversation_ref` is an opaque caller-supplied string (max 200 chars): what the SPA would put there is not defined yet (no UI): not verified.
- Idempotent: yes (`create table if not exists`, `create or replace`, own-trigger drop-if-exists). No migration-time UPDATE/DELETE.

Merging code does not require either migration. With flags off nothing reads or writes these tables. Behaviour of the code before the tables exist with the flag on: #52 hook fails closed (task skipped, count-only log; unit tested), #54 returns hand-off before any store write because no model is wired; storage failure is 503.

Rollback of schema (OWNER-APPROVED ONLY, emergency): for #52 drop trigger `automation_outbox_guard`, the four functions and four tables (loses claim, stop-signal and outbox history; the kill switch row goes with it); for #54 drop trigger, function and table (loses drafts only). Neither touches contacts, deals, chats, settings or integration configuration.

## 5. Environment variable names (names only) and flags
| Name | Default | Rule (code) |
|---|---|---|
| `AUTOMATION_CLAIMS_ENABLED` | unset = OFF | `=== 'true'` exactly (src/lib/automation/state.ts line 80-81) |
| `FOLLOPS_AI_DRAFTS_ENABLED` | unset = OFF | `=== 'true'` exactly (src/lib/ai-drafts/config.ts); `TRUE`, `1`, `yes`, ` true` are OFF (tested) |
- Both read from `process.env` at request time. **Env var changes apply only to new Vercel deployments**: redeploy after setting.
- Existing names used by the new code, already used elsewhere (presence in Production not verified): `SUPABASE_SECRET_KEY` (preferred secret; the AI draft store and auth require it and fail with 503 if missing), `SUPABASE_PROJECT_URL` / `SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_ANON_KEY` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`. `api/crm.ts` additionally falls back to `SUPABASE_SERVICE_ROLE_KEY` (existing behaviour, owner decision recorded in B2).
- **No AI provider variable exists in the code** (no API key name, no model name, no endpoint). Introducing one is a new, separately reviewed code change plus an owner decision (see the provider recommendation). This packet authorizes none.

### Replay window and raw-identifier retention (RECOMMENDATION, NOT APPROVED)
Derived from the code (full derivation in AI-PROVIDER-RECOMMENDATION.md section 8):
- Dedupe window = bucket `cd{hours}:{floor(now/(hours*3_600_000))}` (src/lib/automation/state.ts lines 72-77), `hours` = the rule's `cooldown_hours` (default 24; falls back to 24 if invalid). A claim row can only collide with another claim inside its own bucket, so after the bucket ends the row is no longer needed for duplicate prevention.
- Seed rules use 8, 168, 24, 72 and 720 hours (supabase/automation-schema.sql); the largest seeded window is 720 hours (30 days). Other values on hosted rules: not verified.
- Lease 300 s default, max 3 attempts (src/lib/automation/client.ts lines 13-15): retries only matter inside the same bucket.
- Recommended: keep raw `subject_id` in claims for the longest active `cooldown_hours` plus a one-day margin, with a planned purge at that age (with seeded values, 31 days, round to 35); keep stop signals (opt-out) for as long as the opt-out must be honoured, preferably stored as a keyed hash; or switch the caller to HMAC identifiers so no purge is needed. Owner decision; no purge mechanism exists in the PR.

## 6. What each feature does when its flag is OFF (default)
- **`AUTOMATION_CLAIMS_ENABLED` off:** `guardAutomationRun` returns `{proceed:true, claimId:null}` before any RPC (hook.ts line 13; tested "flag off: no RPC at all"). `fireTask` behaves as on master; the existing `wasRecentlyFired` cooldown check against `automation_runs` still runs first. No claim, stop-signal or outbox write. Kill switch and stop signals are **not consulted** while the flag is off (they only apply when it is on). Nothing is ever sent by this PR in either state.
- **`FOLLOPS_AI_DRAFTS_ENABLED` off:** every AI draft action returns an identical `404 {error:'Not found.'}` for unauthenticated and flag-off callers, **before** authentication or any data access (server.ts lines 66-75; tested "is 404 and touches nothing when flag off"). The model is never called; the guided flow library is unused. Non-AI actions in `api/whatsapp.ts` are unaffected (the new dispatch line only matches the five AI action names).
- **Flag ON but nothing else approved:** #52 starts writing claims (service_role) and may skip tasks (kill switch, stop signals, fail-closed on RPC error, including when the table does not exist yet). #54 authenticates owner/manager/rep, requires the store, and, because no model client is wired, returns hand-offs only. Neither sends a customer message.

## 7. Does merging trigger an automatic Vercel production deployment?
Same working position as B2 section 7 (HOSTED-BASELINE-PLAN-2026-12.md section 4; checkpoint 2026-12-24): `vercel.json` sets no production branch and no ignored build step (one unrelated branch has `deploymentEnabled:false`); master is treated as the production branch. **Treat every merge to master as a production deployment**, including merging #52 or #54 alone. These PRs have base `master`, so merging either one deploys to production (unlike stacked PRs, whose base is another PR branch). With both flags unset the deployed behaviour is unchanged except: new unreachable-by-default code paths, the extra dispatch line in `api/whatsapp.ts`, and the import in `api/crm.ts`.
- Owner/Vercel settings to confirm: production branch is master; auto-deploy on push enabled; any dashboard Ignored Build Step; whether Preview deployments use Production env vars (should not; a Preview must never have either flag set to `true` with Production secrets); the current production deployment ID as rollback target; which Vercel environment each variable is in.

## 8. Rollback limits
- Application rollback: Vercel promote / instant rollback to the previous production deployment (record its ID before merging), or `git revert` of the merge. With flags off a revert is behaviourally a no-op for users.
- Turning a flag off needs a **redeploy** (env changes apply to new deployments only). Flag off for #52 stops new claims immediately after redeploy but does not delete claims, stop signals or outbox rows; an outbox row already `pending` stays pending (nothing can send it). Flag off for #54 makes the endpoints 404 again; already-stored drafts remain in the table.
- **An application rollback is not a database restore.** Migrations are not rolled back by Vercel or revert. Dropping the tables destroys claim history, stop signals (including recorded opt-outs: re-collecting consent is a business problem, not a technical one) and drafts, and cannot be undone: Supabase Free plan, no verified backup, no point-in-time recovery; D1 waiver is not a rollback guarantee.
- Data sent to an external AI provider can never be recalled by any rollback. That is why the flag stays OFF and no provider is wired in this packet.
- #52 limitation: a crash between task insert and claim finish can leave one extra task after the lease expires (WP-AUTO-01 known limitations); not an outage.

## 9. Owner actions (all NOT YET AUTHORIZED)
1. Reconcile the 20261021 migration history and run the hosted baseline (blocks any hosted migration; same as B2 actions 1-2).
2. Decide whether to merge #52 and/or #54 at all now; both are inert with flags off (reasoning in section 10).
3. #52 before enabling the flag: decide retention/purge or HMAC for raw `subject_id` (section 5 recommendation); decide who owns the kill switch and how stop signals get written (opt-out consent policy; nothing writes them yet); accept the two-call task/claim limitation.
4. #54 before enabling the flag: approve provider, data policy, retention and redaction level, cost cap and a snippet store (AI-PROVIDER-RECOMMENDATION.md sections 6-7), and complete the test plan in its section 9. Until then keep `FOLLOPS_AI_DRAFTS_ENABLED` unset.
5. Record the rollback deployment ID and confirm the Vercel settings in section 7.
6. Choose a low-traffic window; have an owner/manager login ready for post-merge checks.
7. After any migration apply, re-run baseline queries: only the new tables/functions/triggers may be new; confirm service_role can insert into `ai_reply_drafts`.

## 10. Recommendation (recommendation only; NOT YET AUTHORIZED)
- **#52 merge with flag OFF: GO, conditional** on the owner accepting that a merge to master probably deploys to production, and on a full-suite re-run after merging (api/crm.ts overlaps B2). Reasoning: security PASS and QA PASS at the exact head, flag-off path is a no-RPC early return, migration is idempotent and additive, no sender exists.
- **Applying `20261219000100`: NO-GO** until history reconciliation and baseline are done, and the migration is needed only when the flag will be enabled.
- **Enabling `AUTOMATION_CLAIMS_ENABLED`: NO-GO** until the retention/hash decision (section 5) and a stop-signal writer or an explicit decision that stop signals stay manual.
- **#54 merge with flag OFF: GO, conditional** as for #52 (security PASS for merge with flag off, QA PASS at the exact head, 404 before any data access, no provider code).
- **Applying `20261220000000`: NO-GO** until a provider is approved (no table is needed before then) and the service_role privilege check is done.
- **Enabling `FOLLOPS_AI_DRAFTS_ENABLED`: NO-GO** until provider, data policy, redaction level, retention and cost cap are owner-approved and the test plan passes. Even then a provider client does not exist yet: code and review work remain.
- Because both are inert and neither migration is needed until the owner approves the policies, the lowest-risk path is to defer both merges until the B2 stack has landed and been verified, then merge F with flags off.

## 11. Exact owner-authorization wording needed
Templates only; none is given. Every line: **NOT YET AUTHORIZED**. Merge and deploy consequence are one authorization; migrations and flags are each separate.
- **Merge + deploy #52:** "I authorize merging PR #52 (20cf518394f7cb78ea0e98f73cd1fb391ddd0bb3) into master. I understand the merge will probably trigger an automatic Vercel production deployment, that `AUTOMATION_CLAIMS_ENABLED` stays unset, and that an application rollback is not a database restore."
- **Merge + deploy #54:** "I authorize merging PR #54 (5b0594f9d95eb0e02aa0f4a109169775e9757c35) into master. I understand the merge will probably trigger an automatic Vercel production deployment, that `FOLLOPS_AI_DRAFTS_ENABLED` stays unset, that no AI provider is connected, and that no customer data is sent anywhere."
- **Hosted migration (separate each):** "I authorize applying only `20261219000100_automation_foundation.sql` (from PR #52 head 20cf518) to the hosted project, alone, after I have reported the 20261021 reconciliation result and completed the baseline and recovery copy. I accept that there is no verified backup." (and the same sentence naming `20261220000000_ai_reply_drafts.sql` from PR #54 head 5b0594f).
- **Flag (separate each):** "I authorize setting `AUTOMATION_CLAIMS_ENABLED` to `true` in Vercel Production, having decided identifier retention as `<decision>` and the stop-signal source as `<decision>`." / "I authorize setting `FOLLOPS_AI_DRAFTS_ENABLED` to `true` in Vercel Production. I have approved provider `<name>`, region `<region>`, retention `<period>`, redaction level `<level>` and a cost cap `<amount>`, and the test plan has passed at head `<sha>`." This packet authorizes no flag and no provider.

## 12. Everything NOT YET AUTHORIZED (summary)
Merge of #52; merge of #54; applying `20261219000100`; applying `20261220000000`; setting `AUTOMATION_CLAIMS_ENABLED`; setting `FOLLOPS_AI_DRAFTS_ENABLED`; choosing, contracting or wiring an AI model provider; creating any provider API key or env var; sending any customer content (even redacted) to an external service; any purge or hashing job for claim identifiers; writing stop signals or building an outbox sender; any live customer messaging; any hosted setting, credential or Vercel change; accepting the residual limitations in section 3.
