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
