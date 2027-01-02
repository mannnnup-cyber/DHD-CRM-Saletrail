# Security release candidate 1 (PROPOSAL)

**Nothing in this document authorizes merging, deploying, applying migrations, changing credentials or hosted settings, enabling any feature flag, sending customer messages or publishing posts.** Every step below needs separate, explicit owner authorization. The owner's backup waiver (OWNER-DECISIONS D1) is not a release authorization and not a rollback guarantee.

Prepared 2026-12-22 from GitHub (`gh api .../pulls/N`, read-only) and the integration worktree. No hosted system was touched. Placeholders `$BASE` (production URL), `$SESSION` (a real owner/manager session JWT obtained by logging in), `$REP` (rep session), `$TOKEN` (a device token issued for `$PHONE`) are filled by the owner at verification time; never paste them in chat or commits.

## 1. Pull requests at exact current heads

All 19 are DRAFT and unmerged. Review evidence: "S/Q" = independent security / QA review PASS at that head or at an earlier head plus a reviewed delta, per the checkpoint step log (2026-12-21/22) and `REVIEW-EVIDENCE-2026-12.md` (that file's head table predates the fix rounds; the checkpoint log is later and wins; refreshing the evidence table is a pending docs task).

| PR | Head SHA | Base | Review evidence | Migration |
|---|---|---|---|---|
| #37 docs | docs branch tip (moves with every docs push, including this file; read it with `gh api repos/mannnnup-cyber/DHD-CRM-Saletrail/pulls/37 --jq .head.sha`; last verified 85d8494 before this correction) | master | QA docs only | none |
| #38 studio | 960c060459a2ca9a4532d737afce1973a7228c4c | master | S/Q PASS @960c060 | 20261018000100 |
| #39 cron lenient | 62ed97b378359f22334531671ccd4687823fec36 | master | S/Q PASS | none |
| #40 importer | 6aaea3e0cb7428e7e49e6e409187c6dfb3b105a0 | #38 branch | S/Q PASS | 20261213000100 |
| #41 F4 contacts | 41487b4173adf46a4718aa14f235a95b4e365bca | master | S/Q PASS @2e0e1c8, delta = docs file | none |
| #42 cron strict | e4a2cd1f71b3b2eb9f98b4531e9b05d87a5995b4 | #39 branch | S/Q PASS | none |
| #43 media attach | cede0ece16c647e2a5a96f4b3d11778dd353640b | #40 branch | S/Q PASS | none |
| #44 api gating | e5d7b91fda6549a6d2cba03f5cd2c218e499191a | #41 branch | S/Q PASS | none |
| #45 scraper SSRF | 667327b9d2560091f8c992c383e92aff1bdcc941 | #44 branch | S PASS, Q PASS after 2026-12-21/22 delta | none |
| #46 analyze gate | cac83edf984bf03e440a9e13a5e577c2dc0c86fd | #44 branch | S/Q PASS | none |
| #47 mediaProxy SSRF | a7c7db64e3da50174e904ea4c87af39dbf021764 | #45 branch | S/Q PASS @ae4843a, delta docs only (disclosed regression R1) | none |
| #48 device tokens | bd8cce90e59caeee960a58a8eade18bc65ad5308 | #47 branch | S/Q delta PASS @bd8cce9 | 20261217000100 |
| #49 run-now auth | ad277dc25e9e23ba612200935b7bbf6415a5eb68 | #48 branch | S/Q PASS | none |
| #55 WP-SEC-06 | 203bf4775a1370d2f9b9762decc4895cdd595b1a | #49 branch | S PASS + Q PASS @203bf47 (13 behavioural mutants killed) | none |
| #50 response time | 11c27a00d3ba0e8aeb296647bbbf3a8ab306e521 | master | S/Q PASS @11c27a0 | none |
| #51 wa receipts | b64fa02a6cd842adbfb32a570e82cdfb155405e3 | master | S/Q delta PASS @b64fa02 | 20261218000000 |
| #52 automation foundation | 20cf518394f7cb78ea0e98f73cd1fb391ddd0bb3 | master | S/Q PASS @20cf518 | 20261219000100 |
| #53 attribution | 9a04ce85aa09e0410b005217e9362a97db87a6da | master | S/Q PASS | none |
| #54 AI drafts | 5b0594f9d95eb0e02aa0f4a109169775e9757c35 | master | S/Q delta PASS @5b0594f; enabling blocked by owner decisions | 20261220000000 |

Caveat: review claims for the later heads come from the coordinator checkpoint log, not re-verified by this document's author. Master baseline `e0c4c55`; master also carries migration 20261021172932 (status issue, see reconciliation doc).

## 2. Integration trial `integration/2026-12c` at `cf275325d6da4db77bec7a9058beddd5061b6c0f`
Master + 19 PRs (merge order in the checkpoint). Result on 2026-12-22: `tsc --noEmit` clean; vitest 1591 passed, 42 skipped (the two real-PG suites); real PostgreSQL 16 on a throwaway cluster: automation 29/29 + importer 13/13 = 42/42; `npm run build` passes; 12 non-test API files; migrations ordered, no duplicate timestamps; secret scan of added lines clean. Mocked browser smoke on this head: NOT yet run (the checkpoint step is pending; the 2026-12b smoke was at `ba886f0`). Not covered anywhere: hosted Supabase, Vercel runtime, real WhatsApp/Woo/BrightBean traffic, Android builds. The head is a trial branch (last commit "wip: release order section"); it is not a release artifact. Cut the real release from reviewed PR heads at authorization time and re-run the checks.

## 3. PROPOSED release grouping and order (each step: owner authorization required)

Security first; feature PRs optional; all flags stay off.

| Step | Contents | Gate before | Notes |
|---|---|---|---|
| S0 | #37 docs | none | no runtime effect |
| S1 | #39 cron lenient | none | secret still unset: cron stays open (current behaviour) |
| S2 | Owner sets `CRON_SECRET` (Production), redeploy | owner action | verify one scheduled run (09:00 UTC = 04:00 Jamaica) returns 200. Cron trap: do not merge #42 earlier |
| S3 | #41, then #44 | decide F4 phone-policy residuals (7-digit input treated as Jamaican; legacy contacts without raw `phone` go to review) | #44 stacks on #41, so #41 cannot be skipped. #44 is behaviour-changing: anonymous callers get 401/403; SPA sends tokens; wildcard CORS removed |
| S4 | #45, #46, #47 | decide `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION` if Evolution is on a private address | tightening only; #46 makes `crm?target=analyze` manager-only (except getMetrics): any companion use of it breaks |
| S5 | #48 (migration 4 optional first) | companion patch built and tested | log-only while `DEVICE_TOKEN_ENFORCE` unset. Issuing tokens needs migration 20261217000100 |
| S6 | #49 then #55 | companion rollout (section 6) done or accepted | #55 is BREAKING for the unpatched companion even with enforcement off: `sendForwardCommand` is always 401 anonymously; `getForwardStatus` without a `phone` param is 401; `getGSMCalls` session-only |
| S7 | #42 strict cron | S2 verified | see ordering risk below |
| S8 | #50, #53 | none | read-only reports |
| Optional | #51, #52, #54 (flags off, no migration needed to merge); #38, #40, #43 (inert/fail closed until migrations) | per-PR | not security fixes; migrations 1,3,5,6,7 each need the matrix verdict and separate authorization |

Ordering risks (PROPOSAL needs the owner's call): (a) #42 strict cron on its own breaks the Settings "Run now" button, because Run now sends no cron proof; #49 (session OR cron proof) fixes it, so S7 should come at or after S6, or the owner accepts Run now being down. (b) The stack must merge bottom-up and each retargeted PR re-checked: #41 > #44 > (#45, #46); #45 > #47 > #48 > #49 > #55; #39 > #42; #38 > #40 > #43. (c) `DEVICE_TOKEN_ENFORCE=true` is a separate later authorization and is not part of RC1. (d) The `?secret=` cron query form is still accepted (log leakage risk); dropping it is a later change.

## 4. Pre-deployment checklist (owner)
1. Decide scope: which steps S0-S8 and optional PRs; each merge and each deploy is its own authorization.
2. Hosted migration history reconciled for 20261021 (see reconciliation doc). RC1 itself needs migration 20261217000100 only if tokens will be issued; otherwise none.
3. `CRON_SECRET` generated and stored only in Vercel Production env (value never in chat/commits); confirm Production scope, not Preview.
4. Confirm `SUPABASE_SECRET_KEY` present in Production (new code uses it; legacy service-role fallback remains).
5. Record the current production deployment URL/ID (rollback target) and current env var names (not values).
6. Confirm all flags unset: `DEVICE_TOKEN_ENFORCE`, `WA_RECEIPTS_ENABLED`, `AUTOMATION_CLAIMS_ENABLED`, `FOLLOPS_AI_DRAFTS_ENABLED`, `SOCIAL_PUBLISHING_WRITES_ENABLED`, `SOCIAL_AI_ENABLED`, `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION`, `WHATSAPP_LABEL_WRITES_ENABLED`. Exact values read by the code: `DEVICE_TOKEN_ENFORCE === 'true'`, `WA_RECEIPTS_ENABLED === '1'`, the others `=== 'true'`; anything else (including unset) means off.
7. Open owner decisions answered or accepted (section 8).
8. Companion plan chosen (section 6); `npm ci`, `tsc`, `vitest`, `build` re-run at the exact heads to be merged.
9. Choose a low-traffic window; have a rep and a manager login available for checks.
10. Confirm that the tolerance for data loss is understood: no verified backup exists.

## 5. Post-deployment verification
Run after each step that deployed. Paths and parameter spellings follow the test suites (`tests/api-auth-gating.test.ts`, `tests/device-endpoints-auth.test.ts`, `tests/device-token-auth.test.ts`); if a route differs on the deployed build, record that as a finding. Use synthetic/own data only; never run write checks against real customer records.

| Check | Command (sketch) | Expected |
|---|---|---|
| Contacts anonymous | `curl -si "$BASE/api/contacts"` | 401 (after S3); no `Access-Control-Allow-Origin: *` |
| Contacts session | `curl -si -H "Authorization: Bearer $SESSION" "$BASE/api/contacts"` | 200 |
| Tasks anonymous / session | same with `/api/tasks` | 401 / 200 |
| Manager-only action as rep | `curl -si -H "Authorization: Bearer $REP" "$BASE/api/crm?target=analyze"` | 403 |
| Analyze anonymous | `curl -si "$BASE/api/crm?target=analyze"` | 401 |
| Response times | anon / rep / manager on `/api/crm?target=ops&action=responseTimes` | 401 / 403 (manager-only, per matrix) / 200 |
| Recordings list | anon / session on `/api/recordings?action=listRecordings` | 401 / 200 |
| Forwarding command (POST) anonymous | `curl -si -X POST "$BASE/api/whatsapp?action=sendForwardCommand" -H 'Content-Type: application/json' -d '{"devicePhone":"18765550101","command":"forward_enable","targetNumber":"18765550102"}'` (synthetic numbers) | 401 in both enforcement modes (after S6) |
| Forwarding as rep / bound-token / unbound-token | same with `$REP` / `$TOKEN` / token for another phone | 403 / 200 only for the bound phone (use a test phone) / 403 |
| Forwarding bad target | session with `targetNumber":"12+345*67#89"` | 400 |
| Forward status | anonymous without `phone`; anonymous with `phone` (enforce off); `$TOKEN` matching phone; `$TOKEN` wrong phone | 401; 200 filtered (counted in logs); 200 filtered; 403 |
| Insights | `GET /api/whatsapp?action=getInsights&phone=$PHONE` anonymous / token / repeated `phone` param | 200 while enforcement off, logged / 200 / 400 |
| Call logs | `getGSMCalls` anonymous (with and without `phone`) / device token / manager | 401 / 401 / 200 |
| Device actions (#48) | `addGSMCall`, `getDeviceCommands` with no credential / bad token / valid token | 200 + log line while enforce off / 401 / 200 |
| Cron route, `CRON_SECRET` set | `curl -si "$BASE/api/crm?target=automation&action=run"` anonymous; with `Authorization: Bearer <CRON_SECRET>` (owner runs locally, does not paste) | 401; 200 |
| Cron route, secret unset, after #42 | anonymous | 401 (strict verifyCron fails, then the session check returns 401; never 503); the scheduled 09:00 UTC run would fail. Before #42 (lenient, #39): open, 200 |
| Run now | Settings > Run now as owner/manager (needs #49) | succeeds |
| Flags off | read Vercel env names; `getDeviceCommands` still 200 anonymously | no flag set; log-only behaviour present |
| 12 functions | Vercel deployment "Functions" tab or build output lists exactly: contacts, crm, email, recordings, recovery-clear, settings, social, tasks, users, whatsapp, woocommerce-webhook, woocommerce | 12 |
| Browser | log in as owner: Contacts, Tasks, WhatsApp inbox, Settings (forwarding status loads), Call Logs, Content Studio (not-ready state if no migration) | no console errors; no unexpected 401 |

Logs to watch (Vercel runtime logs, 24-48 h; counts only, no PII): 401/403 spikes on `/api/*`; the line `[device-auth] unauthenticated device call action=...` (should drop to zero after the companion is patched and before enforcement); 5xx on `api/crm` at 09:00 UTC (cron); any 500 on `getInsights`/`getForwardStatus`; errors from `api/users.ts` remove if studio is applied.

## 6. Companion app rollout and the #55 dependency
- Patched branches (dev only, never merged, not compiled, no Android SDK was available): dhd-crm-companion `feat/device-token-auth` at 1ad274c, dhd-crm-calllogsync `feat/device-token-auth` at bfb2436 (docs note only; unchanged otherwise). Heads reported by the checkpoint; re-verify on GitHub.
- The patched companion sends `Authorization: Bearer <device token>` on `sendForwardCommand` (mandatory), `getForwardStatus` (plus `phone`) and `getInsights`. The unpatched companion gets 401 on `sendForwardCommand` and on `getForwardStatus` the moment #55 is live; forwarding features on phones stop until updated. That is the intended trade-off for closing the hole.
- Required order: issue per-phone tokens (needs migration 20261217000100 and #48), build and test the patched companion on a phone, install, confirm the `unauthenticated device call` log lines stop, deploy #55 (or accept temporarily broken forwarding), and only later consider `DEVICE_TOKEN_ENFORCE=true`.
- Live phone acceptance (real forwarding) is owner-gated; development agents do not do it.

## 7. Rollback
General: flags stay off; migrations are NOT rolled back automatically.
1. Application rollback (primary): in Vercel, promote/instant-rollback to the previous production deployment recorded in checklist item 5. Takes effect without a rebuild. Env var changes (for example `CRON_SECRET`) apply only to new deployments, so after reverting env, redeploy.
2. Git revert order if reverting code: reverse of merge order, top of each stack first: #55, #49, #48, #47, #45/#46, #44, #41; #42 before #39; #43, #40, #38. Never revert a base while a dependent PR is merged. Revert #42 alone restores lenient cron (the recommended first move if the 09:00 UTC run fails with 401).
3. Reverting #55 re-opens the four anonymous endpoints; reverting #44 re-opens contacts/crm/tasks; weigh before acting.
4. Companion: reinstalling the previous APK is the companion rollback; unaffected by server rollback except that old APKs work again only if #55 is reverted.
5. Migrations: not rolled back. Under the no-backup waiver, a drop destroys data written since apply and cannot be recovered. Drop-only-created-objects statements, OWNER-APPROVED EMERGENCY ONLY and only if the objects hold nothing worth keeping (apply in this reverse order if several):
   - 20261220000000: `drop trigger if exists ai_reply_drafts_guard on public.ai_reply_drafts; drop function public.ai_reply_drafts_guard(); drop table public.ai_reply_drafts;`
   - 20261219000100: `drop trigger if exists automation_outbox_guard on public.automation_outbox; drop function public.automation_outbox_guard(); drop function public.automation_enqueue(uuid,text,jsonb,text); drop function public.automation_finish_run(uuid,boolean,text); drop function public.automation_claim_run(uuid,text,text,text,text,int,int); drop table public.automation_outbox, public.automation_run_claims, public.automation_stop_signals, public.automation_controls;` (confirm the `automation_enqueue` signature with `\df` first)
   - 20261218000000: `alter table public.whatsapp_messages drop column delivery_status, drop column delivery_status_at;` (loses receipt data written since)
   - 20261217000100: `drop trigger device_tokens_guard on public.device_tokens; drop function public.device_tokens_guard(); drop table public.device_tokens;` (devices need new tokens)
   - 20261213000100: `drop trigger social_import_approval_media on public.social_approvals; drop function public.social_import_pack(uuid,uuid,jsonb), public.social_import_status(uuid,uuid,text,uuid), public.social_import_require_media(); drop table public.social_import_map, public.social_import_runs;`
   - 20261018000100: drop its 6 functions and 13 tables (exact objects listed in MIGRATION-SAFETY-MATRIX-2026-12.md section 1; drop children before parents). 20261213000100 (content-pack import) must be rolled back FIRST because it depends on the studio tables. Destroys all studio content.
   - 20261021172932: do not touch until reconciled.
   Limits: nothing created by these migrations can be restored after a drop; anything that was not created by them (contacts, deals, chats, settings, integration config) is never touched by the statements above, and nothing above needs to be run for a code rollback because the new tables are inert when unused.

## 8. Open owner decisions
1. Approve each step of section 3, individually.
2. `CRON_SECRET`: generate/set; verify before #42; ordering of #42 vs #49 (Run now).
3. F4 phone-policy residuals and legacy contact backfill (blocks #41 and therefore #44 and its stack).
4. Studio pre-apply item: user-deletion foreign keys (see matrix row 1).
5. History reconciliation outcome for 20261021.
6. Who may issue forwarding commands (policy applied in #55: owner/manager session or bound device) and premium-rate/international targets (open; no denylist invented).
7. Companion rollout timing; when to set `DEVICE_TOKEN_ENFORCE=true`.
8. `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION` if Evolution is on a private address.
9. Webhook signature verification (WhatsApp, WooCommerce) and a controlled Evolution 2.3.7 test before `WA_RECEIPTS_ENABLED`.
10. Automation `subject_id` retention/hashing; AI drafts model provider and data policy; refund storage for attribution.
11. When the backup waiver ends (real customer data in daily use) and Supabase plan upgrade/backup.

## 9. Unknowns
Hosted state of every migration except the 20261021 history row; user_profiles DDL and cascade from auth.users; hosted PostgreSQL version; Vercel runtime behaviour (including `bodyParser:false` in `api/recordings.ts`); Android builds; Evolution 2.3.7 payloads; whether companion heads are still 1ad274c/bfb2436; browser smoke on cf27532.
