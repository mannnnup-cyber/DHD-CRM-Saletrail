# Release order and integration plan — December 2026 branches

Status: planning document. **Nothing below has been merged, deployed or applied to a hosted system.** Individual PR test passes do not prove the combination works; this plan is backed by a local trial merge (see Evidence).

## The branches

| PR | Branch | Base | Head (at writing) | Purpose | Reviews |
|---|---|---|---|---|---|
| #37 | `docs/social-media-wacrm-roadmap-2026-12-13` | master | head moves with this doc | roadmap, reconciliation, WP-SOCIAL-01 plan | QA (docs) |
| #39 | `fix/automation-endpoint-auth` | master | `62ed97b` | cron Bearer compatibility (lenient) | QA + security PASS |
| #42 | `fix/automation-endpoint-auth-strict` | #39 | `e4a2cd1` | strict cron (fail closed) | security PASS; QA pending |
| #41 | `feat/f4-contact-reconciliation` | master | `41487b4` | shared identity resolver, filter-injection fix, country-aware phones | QA + security PASS at `2e0e1c8`; `41487b4` adds only a docs file (verified by diff) |
| #38 | `feat/content-studio-refresh` | master | `960c060` | Content Studio BB-01..07 (fails closed over absent tables) | QA + security PASS |
| #40 | `feat/content-pack-import` | #38 | `6aaea3e` | draft-only content-pack importer + real-Postgres concurrency test | QA + security PASS (post-rebase delta QA PASS) |
| #43 | `feat/content-pack-media` | #40 | `cede0ec` | WP-SOCIAL-02b explicit upload/attach of imported media (gated, mock-tested only) | QA + security PASS (two should-fix applied) |

## Overlaps and dependencies

- **Stacks:** #42 depends on #39. #40 depends on #38 (it uses the studio tables; migration `20261213000100` requires `20261018000100`). When a base merges, GitHub retargets the stacked PR to master — see the cron trap below.
- **Source overlap: none.** A trial merge of all five code branches onto master `e0c4c55` produced **no source-file conflicts**. Hot files are touched by exactly one branch each: `api/crm.ts` (#39/#42 only), `api/social.ts` (#38 only; +2 lines), `api/contacts.ts`, `api/email.ts`, `api/whatsapp.ts`, `src/lib/woocommerce/persist.ts` (#41 only).
- **Documentation conflicts are certain.** Every branch edits the top of `docs/context/CHANGELOG.md` and `TASK_BOARD.md` (and #38/#40/#41 `FILE_MAP.md`). Resolve by keeping every entry; keep `FILE_MAP.md` JSON valid; recompute the test counts in TASK_BOARD after the last merge.
- **Test baselines:** `tests/settings-scope.test.ts` compares handler source against a baseline commit; #41 changed its exemptions for `api/whatsapp.ts`. Any future packet that edits `api/whatsapp.ts` handlers (WP-WA-01) must re-check it against #41's reviewed rules.
- **New dependencies (#38):** runtime `jpeg-js@0.4.4` and `pngjs@7.0.0` (server-side image dimension validation) and dev `@electric-sql/pglite@0.5.10`. Confirm lockfile and `npm audit` before release.
- **API entry points:** still exactly 12 (`api/*.ts`, excluding tests) in the integrated trial.
- **Migrations:** `20261018000100_brightbean_content_studio.sql` (#38) sorts **before** master's `20261021172932_whatsapp_inbox_read_state.sql`, and `20261213000100_social_content_pack_import.sql` (#40) follows. Do not let the CLI auto-order: apply approved SQL explicitly. Neither is applied anywhere. Merging #38/#40 without the migration is safe (publishing fails closed with a 503; proven by `tests/publishing-not-ready.test.ts`) but the feature is inert.
- **Superseded / do not revive:** PR #14 (Woo, superseded by #30/#34/#36); `feat/brightbean-content-studio` and `feat/contact-001a-secure-review` are donors only — do not merge them.

## Recommended merge order (each step needs separate owner authorisation)

1. **#37** docs (no runtime effect).
2. **#39** cron compatibility → deploy. Then **owner sets `CRON_SECRET`** in Vercel production and redeploys (env changes apply only to new deployments); verify the next 09:00 scheduled run returns 200.
3. **#41** F4 contacts. Before release: decide on the residual phone-policy risks in `WP-F4-CONTACT-RECONCILIATION.md` (7-digit input treated as Jamaican; legacy contacts without a raw `phone` go to review until backfilled — owner-approved backfill needed).
4. **#38**, then **#40**, then **#43** (retarget each stacked PR to master after its base merges). Inert until the migration is applied; #43 adds no migration and no api file, and its provider write path stays behind `SOCIAL_PUBLISHING_WRITES_ENABLED`.
5. **#42** strict cron — **only after step 2 is verified.** Then verify an unauthenticated call returns 401 and the scheduled run still succeeds.
6. Hosted work (WP-SOCIAL-03): verified Supabase backup, decide the pre-apply items in `docs/BRIGHTBEAN-CONTENT-STUDIO-DELIVERY.md` (user-deletion FKs first), apply the two migrations explicitly in order on staging, run the real-Postgres concurrency test against a staging-like database, then a controlled BrightBean publishing test. Only then consider `SOCIAL_PUBLISHING_WRITES_ENABLED`.

## Cron trap (important)

#42 is stacked on #39. When #39 merges, GitHub retargets #42 to master and it looks mergeable at once. Merging it before `CRON_SECRET` exists and is verified makes the daily automation fail with 401 at 09:00. Keep #42 a draft, titled "do not merge yet", until step 2 is verified. Rollback: set the secret and redeploy, or revert #42. Setting `CRON_SECRET` in preview-only scope does nothing — cron runs on production. `?secret=` is still accepted (URL/log leakage risk); drop it after cutover.

## Evidence (local, 2026-12-16)

Integration branch `integration/2026-12` (head `d864a2e`, pushed without a PR): master `e0c4c55` + #37 + #39 + #42 + #41 + #38 + #40 + #43. Only docs files conflicted (resolved by keeping every entry). Results: `tsc` clean, **919 passed, 13 skipped**, `npm run build` passes, 12 API entry points, FILE_MAP JSON valid.

- **Real PostgreSQL:** the concurrency harness passed 13/13 on native PostgreSQL 16.15 against the integrated tree (16 and 8 separate connections; the three migrations applied cleanly in explicit order; negative control with the locks removed fails). Not covered: hosted Supabase/PgBouncer, hosted roles/RLS, more than 16 connections.
- **Browser smoke (mocked API, synthetic data):** Studio not-ready state, Import pack preview (6 images, 12 rows), import and repeat import, media-missing state, upload/attach, gate-off message, uncertain upload (no retry), contacts page render, and an XSS caption rendered as text: all PASS, no page errors. Mock response shapes were inferred from client code, so server contract mismatches are not ruled out.
- **Not covered:** hosted Supabase, real WhatsApp/BrightBean/Woo traffic, real customer data.

## Release groups (each independently reversible; every step needs owner authorisation)

| Group | Contents | Gate before release | Rollback |
|---|---|---|---|
| A — cron containment | #37, #39, then #42 | Owner sets `CRON_SECRET` in production and redeploys; one scheduled 09:00 run verified 200; then #42; verify unauthenticated call returns 401 | revert #42 (or set secret and redeploy) |
| B — customer identity | #41 | Decide phone-policy residuals (7-digit input; backfill of legacy contacts without raw `phone`); confirm customer associations on a copy of data | revert #41 (no migration) |
| C — social code | #38, #40, #43 | Dependencies reviewed (`jpeg-js`, `pngjs`); inert until migrations applied | revert PRs; no data written while migrations unapplied |
| D — activation | verified Supabase backup → staging migrations in explicit order → real-Postgres concurrency run on staging → controlled upload → first approved live post | Verified backup; decide user-deletion FK pre-apply item; owner approval for each hosted step | restore from backup; keep `SOCIAL_PUBLISHING_WRITES_ENABLED` off |

Group A should ship first, before B, so cron containment does not wait on identity changes. A separate security packet (WP-SEC-01, below) is more urgent than C and D.

## Exact owner actions (no credentials in chat or commits)

1. **`CRON_SECRET`:** generate a long random value, add it to Vercel **Production** environment variables, redeploy, confirm the next 09:00 run returns 200 in the logs. Only then merge #42.
2. **Supabase backup:** provide a verified backup or native Postgres connection for the project (the October blocker); confirm restore is possible before any migration is applied.
3. Decide the pre-apply items in `docs/BRIGHTBEAN-CONTENT-STUDIO-DELIVERY.md` (user-deletion foreign keys first).
4. Decide the F4 residual phone-policy items listed in `WP-F4-CONTACT-RECONCILIATION.md`.
5. Confirm whether the Android companion calls `api/crm` analyze or `api/recordings` without a token (WP-SEC-01 open question).

## Security finding requiring urgent containment (WP-SEC-01)

A static assessment (2026-12-16) found that every action in `api/contacts.ts` and `api/crm.ts` (except the cron-protected automation run) and all of `api/tasks.ts` and `api/recordings.ts` are reachable anonymously with CORS `*` and the service-role client. Anonymous callers could bulk-read contacts, merge or re-link records, add notes, toggle automation rules, and use the enrichment website scraper as an SSRF proxy; `recordings` exposes transcripts and can incur transcription spend. This is true of production today, independent of these PRs. Containment packet WP-SEC-01 (branch `fix/api-auth-gating`, stacked on #41) gates contacts/crm/tasks with the existing authenticate helper and updates the SPA to send tokens; `recordings` and `analyze` are held back pending companion-app confirmation, and an SSRF guard on the scraper is a follow-up. Until it ships, the exposure remains. **Treat as the top security priority, ahead of Groups B–D.**

## Still open after this release

WP-SEC-01 completion (recordings, analyze, SSRF guard); `?secret=` cron query form to drop after cutover; legacy `SUPABASE_SERVICE_ROLE_KEY` fallback (owner decision); WP-OPS-01, WP-WA-01, WP-AUTO-01, attribution, guided conversations/AI drafts.

---

# Update 2026-12-20: second integration trial (`integration/2026-12b`) and PRs #44-#54

Trial only: nothing merged to master, no PR for the trial branch, nothing deployed or applied. Branch `integration/2026-12b` = master `e0c4c55` + #37, #39, #42, #41, #38, #40, #43, #44, #45, #46, #47, #48, #49, #50, #51, #52, #53, #54 (all `--no-ff`, in that order). Note: #37's own copy of this doc on its PR branch is NOT updated; this file on the integration branch is the current one.

## Additional branches

| PR | Branch | Base | Purpose |
|---|---|---|---|
| #44 | `fix/api-auth-gating` | #41 | WP-SEC-01: session gate on contacts/crm/tasks, owner/manager for merge/migrate/enrichment/toggleRule, SPA sends tokens, no wildcard CORS |
| #45 | `fix/scrape-ssrf-guard` | #44 | SSRF guard on the enrichment scraper (`src/lib/safe-fetch.ts`) |
| #46 | `fix/analyze-auth` | #44 | `crm?target=analyze` gated (manager-only except getMetrics) |
| #47 | `fix/media-proxy-ssrf` | #45 | WhatsApp media proxy SSRF guard (reuses safe-fetch) |
| #48 | `feat/device-token` | #47 | WP-SEC-05 device tokens for the Android companion (`api/recordings.ts`, whatsapp device actions) |
| #49 | `fix/run-now-session-auth` | #48 | Settings "Run now": automation run accepts cron proof OR owner/manager session |
| #50 | `feat/ops-response-time` | master | WP-OPS-01 read-only response-time metrics (`crm?target=ops&action=responseTimes`) |
| #51 | `feat/wa-receipts` | master | WP-WA-01 delivery/read receipts |
| #52 | `feat/automation-foundation` | master | WP-AUTO-01 claims/outbox foundation (flag-gated) |
| #53 | `feat/marketing-attribution` | master | WP-SOCIAL-04 attribution report |
| #54 | `feat/guided-ai-drafts` | master | WP-AI-01 guided AI reply drafts (human-approved, flag-gated) |

## Dependencies and stacking

- Chain: #41 -> #44 -> (#45, #46); #45 -> #47 -> #48 -> #49. GitHub retargets each to master as its base merges; merge strictly in this order.
- #44 also depends on #41 (identity resolver, contacts API). #42 depends on #39.
- #50-#54 are master-based and independent of each other in behaviour, but all touch the docs files and several share hot files (see resolutions).
- #49 and #42 interact: see resolution below (cron proof is strict; session alternative added).

## Migrations in apply order (none applied anywhere; explicit manual apply only)

1. `20261018000100_brightbean_content_studio.sql` (#38)
2. `20261021172932_whatsapp_inbox_read_state.sql` (master, already merged; apply status to be confirmed)
3. `20261213000100_social_content_pack_import.sql` (#40)
4. `20261217000100_device_tokens.sql` (#48)
5. `20261218000000_whatsapp_delivery_status.sql` (#51)
6. `20261219000100_automation_foundation.sql` (#52)
7. `20261220000000_ai_reply_drafts.sql` (#54)

No duplicate timestamps. #50 and #53 add no migration. Back up first (owner action 2).

## Environment flags (all default OFF / safe unless noted)

| Flag | Default | Effect |
|---|---|---|
| `CRON_SECRET` | unset | Required before strict cron (#42) or the scheduled run returns 401/503 |
| `DEVICE_TOKEN_ENFORCE` | unset = log-only | `true` makes the Android companion token mandatory on recordings/device actions (#48). Enable only after the companion sends tokens |
| `WA_RECEIPTS_ENABLED` | unset = off | `1` processes WhatsApp ack events (#51); needs migration 5 |
| `AUTOMATION_CLAIMS_ENABLED` | unset = off | `true` enables run claims/outbox (#52); needs migration 6 |
| `FOLLOPS_AI_DRAFTS_ENABLED` | unset = off | enables AI draft actions (#54); needs migration 7 and provider approval |
| `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION` | unset = false | `true` lets the media proxy reach the configured internal Evolution host (#47); keep off unless Evolution is on a private address |
| `SOCIAL_PUBLISHING_WRITES_ENABLED` | unset = off | provider writes (#38/#43); only after UAT |
| `SOCIAL_AI_ENABLED` | unset = off | Studio AI suggestions; only after provider/data-use approval |

## Owner actions in order

1. Verified Supabase backup / native Postgres connection.
2. Set `CRON_SECRET` in Production, redeploy, verify one scheduled 09:00 run (200).
3. Ship #37, #39, #41, then #44 (session gate). Confirm the SPA and the Android companion still work (companion: see step 6 before #48 enforcement).
4. Ship #45, #46, #47 (security fixes; behaviour only tighter). If Evolution runs on an internal address, decide `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION`.
5. Ship #42 (strict cron) once step 2 is verified.
6. Ship #48 with `DEVICE_TOKEN_ENFORCE` unset (log-only); apply migration 4; issue device tokens; update the companion; only then set `DEVICE_TOKEN_ENFORCE=true`. Then #49.
7. #38, #40, #43 (inert until migrations 1 and 3); #50, #53 any time.
8. #51, #52, #54: merge flags-off; apply the respective migration before turning each flag on.
9. Decide F4 phone-policy residuals; pre-apply items in `docs/BRIGHTBEAN-CONTENT-STUDIO-DELIVERY.md`.

## Safe to merge with flags off

#37 (docs), #39, #41, #44, #45, #46, #47 (tighter auth/SSRF; check the clients still authenticate), #48 (log-only), #50 (read-only), #53 (read-only report), #51/#52/#54 (flags off, migrations not needed), #38/#40/#43 (fail closed without migrations). Not safe before the owner action: #42 (needs `CRON_SECRET` verified), #49 only after #48. #44 is behaviour-changing: unauthenticated callers (including any companion call to `crm?target=analyze`) now get 401/403.

## Integration conflict resolutions (trial 2)

- docs/context/CHANGELOG.md (#39): union of both entries
- #42 docs-union: docs/context/CHANGELOG.md
- #41 docs-union: docs/context/TASK_BOARD.md
- #38 docs-union: docs/context/CHANGELOG.md docs/context/TASK_BOARD.md
- #40 docs-union: docs/context/CHANGELOG.md docs/context/TASK_BOARD.md
- #43 docs-union: docs/context/CHANGELOG.md docs/context/TASK_BOARD.md
- api/crm.ts (#44): imports - kept both verifyCron (#42) and authenticateRequest/MANAGER_ROLES (#44); docs/context/TASK_BOARD.md union
- #45 docs-union: docs/context/TASK_BOARD.md
- api/crm.ts (#46): imports merged: verifyCron + authenticateRequest, MANAGER_ROLES, type ApiCaller; FILE_MAP/TASK_BOARD union
- #47 docs-union: docs/context/TASK_BOARD.md
- #48 docs-union: docs/context/TASK_BOARD.md docs/work-packets/planning/WP-SEC-01-API-AUTH-GATING.md
- api/crm.ts (#49): gate combined: strict verifyCron (#42) OR manager session (#49 run-now); analyze stays manager-only (#46) instead of #49's open analyze; imports union; TASK_BOARD union
- api/crm.ts (#50): imports union (+handleResponseTimes); CHANGELOG/FILE_MAP union
- tests/provider-redaction-runtime.test.ts (#51): sources list union (identity, auth modules, receipts.ts); CHANGELOG/TASK_BOARD union
- api/crm.ts (#52): imports union (+guardAutomationRun/finishRun/windowKey); CHANGELOG/FILE_MAP union
- tests/social-runtime.test.ts (#53): source list union (publishing/* glob + attribution report/index); CHANGELOG/TASK_BOARD union
- api/whatsapp.ts (#54): imports union (device-auth, device-token admin, ai-drafts); tests/provider-redaction-runtime.test.ts (#54): sources union (safe-fetch + ai-drafts files + prior); CHANGELOG/FILE_MAP/SECURITY/TASK_BOARD union
- tests/api-auth-gating.test.ts: added matrix entry for crm ops/responseTimes (#50 route vs #44 matrix guard); tests/crm-automation-auth.test.ts: unauth now falls to session gate (401 'Authentication required' / 503 unconfigured) and unknown automation action needs session (401) — #42 strict cron expectations adapted to #44/#49 combined gate

Rules applied: docs by union; imports in `api/crm.ts` and `api/whatsapp.ts` kept from both sides; `tests/provider-redaction-runtime.test.ts` and `tests/social-runtime.test.ts` source lists are unions (the settings-scope test list needed no change). api/*.ts remains 12 non-test files; migration timestamps strictly ordered and unique.

## Evidence (local, 2026-12-20)

`tsc --noEmit` clean; full vitest 1538 passed, 39 skipped (the 39 are the two real-PG suites); `npm run build` passes; real PostgreSQL 16 on a throwaway cluster (deleted afterwards): importer 13/13 and automation 26/26 pass with `FOLLOPS_TEST_PG_URL`. `git diff --check` reports only trailing-whitespace/blank-EOF in docs and content files already present on source branches. Secret scan of added lines: no hits. Not covered: browser tests, hosted Supabase, real provider traffic.

# Update 2026-12-22: third integration trial (`integration/2026-12c`) - TRIAL ONLY, never merge/PR/deploy

Built fresh from master e0c4c55 with `git merge --no-ff` in order: #37 (a90582b, docs; descendant of ff65705), #39 62ed97b, #42 e4a2cd1, #41 41487b4, #38 960c060, #40 6aaea3e, #43 cede0ec, #44 e5d7b91, #45 667327b, #46 cac83ed, #47 a7c7db6, #48 bd8cce9, #49 ad277dc, #55 203bf47 (feat/device-endpoints, new), then master-based #50 11c27a0, #51 b64fa02, #52 20cf518, #53 9a04ce8, #54 5b0594f. All 19 merged.

## Conflict resolutions (trial 3)

Same as trial 2 for docs (union), `api/crm.ts` (imports union; #49 gate = strict cron proof OR owner/manager session, analyze manager-only except getMetrics), `tests/provider-redaction-runtime.test.ts` and `tests/social-runtime.test.ts` (source lists unioned), plus the two test adaptations (`tests/api-auth-gating.test.ts` matrix entry, `tests/crm-automation-auth.test.ts` expectations). New in this trial:

- #55: docs only (TASK_BOARD, WP-SEC-06 doc union); no code conflict.
- #54 `api/whatsapp.ts`: imports union (device-auth, device-endpoint-auth, device-token admin, ai-drafts). Handler order: aiDraft handler, inbox routes, device-token admin, CORS/OPTIONS, device gate (`gateWhatsAppDeviceAction`), device-endpoint gate (`gateDeviceEndpoint`, #55), then settings and case bodies. Flag-off paths unchanged.
- #54 `tests/provider-redaction-runtime.test.ts`: kept the existing source list and pushed the six ai-drafts files.
- #53 `tests/social-runtime.test.ts`: single-line source list rewritten to include attribution report/index plus the publishing/* glob.
- #51 `tests/provider-redaction-runtime.test.ts`: union (identity, auth modules, receipts.ts).

## Evidence (local, 2026-12-22)

`tsc --noEmit` clean; full vitest 1591 passed, 42 skipped (the two real-PG suites); `npm run build` passes; real PostgreSQL 16 on a throwaway cluster (stopped and deleted): automation 29/29 and importer 13/13 (42/42) with `FOLLOPS_TEST_PG_URL`. 12 non-test api files. Migrations in apply order, no duplicate timestamps: 20261018000100 brightbean_content_studio, 20261021172932 whatsapp_inbox_read_state (already on master; hosted history records 20261021203508, reconcile before any apply), 20261213000100 social_content_pack_import, 20261217000100 device_tokens, 20261218000000 whatsapp_delivery_status, 20261219000100 automation_foundation, 20261220000000 ai_reply_drafts. `git diff --check`: only trailing-whitespace/blank-EOF in files already present on source branches. Secret scan of added lines: no hits. Not covered: browser tests, hosted Supabase, real provider traffic.
