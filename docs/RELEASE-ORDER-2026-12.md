# Release order and integration plan — December 2026 branches

Status: planning document. **Nothing below has been merged, deployed or applied to a hosted system.** Individual PR test passes do not prove the combination works; this plan is backed by a local trial merge (see Evidence).

## The branches

| PR | Branch | Base | Head (at writing) | Purpose | Reviews |
|---|---|---|---|---|---|
| #37 | `docs/social-media-wacrm-roadmap-2026-12-13` | master | see PR | roadmap, reconciliation, WP-SOCIAL-01 plan | QA (docs) |
| #39 | `fix/automation-endpoint-auth` | master | `62ed97b` | cron Bearer compatibility (lenient) | QA + security PASS |
| #42 | `fix/automation-endpoint-auth-strict` | #39 | `e4a2cd1` | strict cron (fail closed) | security PASS; QA pending |
| #41 | `feat/f4-contact-reconciliation` | master | see PR | shared identity resolver, filter-injection fix, country-aware phones | QA + security PASS at 2e0e1c8 |
| #38 | `feat/content-studio-refresh` | master | `960c060` | Content Studio BB-01..07 (fails closed over absent tables) | QA + security PASS |
| #40 | `feat/content-pack-import` | #38 | see PR | draft-only content-pack importer + real-Postgres concurrency test | QA + security PASS (post-rebase delta QA PASS) |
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

## Evidence (local, 2026-12-15)

Trial merge worktree `integration/2026-12-trial` (not pushed as a PR, #43 added afterwards individually: 763 passed/13 skipped on its own branch): master `e0c4c55` + #39 + #41 + #38 + #40 + #42. Only docs files conflicted (union-resolved). Result: `tsc` clean, **904 tests passed, 13 skipped** (the real-Postgres harness skips without `FOLLOPS_TEST_PG_URL`), `npm run build` passes, 12 API entry points. Not covered: hosted Supabase behaviour, real WhatsApp/BrightBean/Woo traffic, browser UI beyond jsdom tests.

## Still open after this release

Unauthenticated `api/crm.ts` and `api/contacts.ts` actions (separate security packet); legacy `SUPABASE_SERVICE_ROLE_KEY` fallback (owner decision); WP-SOCIAL-02b media upload/attach; WP-OPS-01, WP-WA-01, WP-AUTO-01, attribution, guided conversations/AI drafts.
