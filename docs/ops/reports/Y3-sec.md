# Y3 Security Review: integration/2026-12e (153049763e73fe103c6f6eb77567bf03ad57a379)

Verdict: PASS (no blocking findings). Read-only review in scratch worktree /var/tmp/sec12e. Nothing pushed.

## Scope
`git diff 10d17fe 1530497 -- api src tests`: api/crm.ts (+2/-2 effective: mode lenient->strict, removal of the lenient warning log), tests/crm-automation-auth.test.ts, tests/cron-strict-after-runnow.test.ts (new). No src/ change. No device endpoint change vs 12d (#55 code already in 12d; only crm.ts is touched).

## Findings (ranked)
1. INFO/operational (not a code defect): with strict, the scheduler run fails (401) until CRON_SECRET is set in Vercel. Session "Run now" still works. Owner must set CRON_SECRET before deploying.
2. LOW: gate and handler read req.query independently; array/repeated values (target=automation&target=x, action[]=run) make isCronRun false (=== on string), so the proof unlocks nothing and a session is required. Fail closed. Case variants (Automation/RUN) likewise do not match in the gate or the router. No bypass found.
3. LOW/info: responseTimes is gated twice (gate requires a session; handleResponseTimes enforces owner/manager itself via authenticateManager). Mutating the inner check alone makes 2 tests fail, so it is covered. Gate-level does not add manager-only for target=ops, so the inner check is the single manager control; keep it.
4. INFO: SUPABASE_SECRET_KEY-first precedence retained; no new use of the legacy service_role key. Open P0 (legacy key still enabled) unchanged and out of scope.

## Checks
- Strict proof: verifyCron strict returns ok=false when configuredSecret is empty; tests cover no header, "Bearer " and empty x-cron-secret => 401 with no DB access. Comparison via safeEqual.
- Proof unlocks only target=automation&action=run (isCronRun); any other target/action with a valid proof still needs a session (test "valid cron proof does not unlock any other crm action or target").
- Owner/manager session passes for automation run; rep => 403. toggleRule manager-only. analyze manager-only except getMetrics (session, caller-scoped); unknown analyze actions fail closed to manager.
- No regression vs #49/#46/#56: api-auth-gating (261), run-now-session-auth (10), cron-strict (8), crm-automation-auth (7) all pass.
- Device endpoints (#55/#48): device-endpoints-auth + device-token-auth 109/109 pass; unchanged vs 12d.
- Logging: the only removed log was the CRON_SECRET-unset warning; no secret, header or query secret logged. Secret-pattern scan of the diff: 0 hits (tests use synthetic values).

## Tests run
4 gate files: 286/286 pass. Mutant run set (6 files, 353 tests) baseline pass.

## Mutants (each applied in scratch worktree then reverted via git checkout)
| # | mutant | result |
|---|--------|--------|
| 1 | strict -> lenient | 4 fail (caught) |
| 2 | proof applies to any automation action | 4 fail (caught) |
| 3 | analyze manager gate removed | 3 fail (caught) |
| 4 | ops inner manager check + managerOnly removed | 10 fail (caught) |
| 5 | cron proof always true | 19 fail (caught) |
| 6 | ops inner manager check only | 2 fail (caught) |
All 6 killed.

## Not verified
Hosted Supabase/Vercel behaviour, real CRON_SECRET, push (no GitHub access).
