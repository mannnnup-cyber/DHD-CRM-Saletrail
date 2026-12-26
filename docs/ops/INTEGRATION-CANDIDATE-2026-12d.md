# Integration candidate integration/2026-12d (development only, NOT for production)

Branch `integration/2026-12d` head `6c6671a921b1f2657e227ef1e336fd6117b7e6fe`, base master `e0c4c550cc4f33248f2ccd9cf492a0356deff13c`. Never merged to master; no deployment; no hosted change.

## Included heads (merge order)
#43 34fe890 (carries #38 47aec2d, #40 08acb3b) · #55 cd21b95 (carries #49 d3edf8f, #48 d5455a7, #47, #45, #44, #41) · #46 cac83ed · #39 62ed97b (transitional cron) · #50 11c27a0 · #51 b64fa02 · #52 20cf518 · #53 9a04ce8 · #54 5b0594f · docs #37 (2e62b79 at merge).
NOT included: **#42 strict cron** (e4a2cd1). It conflicts with #49's cron-or-session gate in `api/crm.ts`; it must be reworked to be compatible with #49 (queue item B3-prep) and is not releasable until CRON_SECRET is verified in production and a scheduled run is verified.

## Manual merge decisions (need review)
1. `api/crm.ts` gate: #46 (analyze manager-only except getMetrics) combined with #49 (cron proof OR owner/manager session for `automation&action=run`). Final rule: if cron proof ok, pass; otherwise a session is required; manager role needed for toggleRule, automation run, and every analyze action except getMetrics. The open-analyze exemption is gone.
2. #39's in-handler lenient cron check removed (superseded by the #49 gate). The lenient warning "CRON_SECRET is not set" was re-added at the gate.
3. Tests aligned to combined semantics: crm-automation-auth (failed proof now 401 from session gate; mock gets an auth client and anon key), api-auth-gating matrix entry for `crm ops responseTimes` (#50, manager).
4. Docs conflicts resolved keep-both; test source lists merged (redaction runtime, social runtime).
**These combined-gate changes have had no independent security/QA review yet (queue item A5-review).**

## Verification (me, at 6c6671a)
- tsc clean. Full vitest: 1589 passed, 110 skipped (real-PG) in 71 files. Build ok. Exactly 12 non-test `api/*.ts`. No conflict markers. Secret scan of non-doc diff: no matches.
- Real PostgreSQL 16 (own throwaway cluster, stopped and deleted): automation 29, content-studio migration 24, device-tokens migration 25, importer concurrency 13, importer migration 19 = 110/110.
- `git diff --check` flags trailing whitespace/blank EOF only in docs/content files that come from #37 (docs/FollOps-WACRM-Assessment..., content/dhd-social-pilot-2026-10/*); no code files.
- Ordered migration chain on a fresh DB: evidence in docs/ops/reports/A2-qa.md (QA ran 018, 021, 213, 217, 218, 219, 220); not re-run here.
- Mocked browser smoke on this head: NOT yet run (queue A5d).

## Update 2026-12-26
Head is now `10d17feabe0005e4211aad2d3447459e1d7c1048` (adds one test: a valid cron proof unlocks only automation run; verified two gate-widening mutants fail). Independent reviews: security PASS (reports/A5-sec.md), QA PASS (reports/A5-qa.md; its MEDIUM test gap closed). Totals at 10d17fe: 1590 passed + 110 real-PG skipped here (110 passed on PG16 at 6c6671a; only a test file changed since). Browser smoke still pending.
