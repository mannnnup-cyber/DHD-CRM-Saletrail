# WP-SEC-07 Strict cron proof after Run now

Branch `fix/cron-strict-after-runnow`, from `origin/fix/run-now-session-auth` (PR #49). Replaces the conflicting PR #42 (`fix/automation-endpoint-auth-strict` e4a2cd1), delivering its intent on top of #49.

## Change
`api/crm.ts` gate: for `target=automation&action=run` the cron proof (`verifyCron`: Bearer, `X-Cron-Secret`, `?secret=`) uses mode `'strict'`. `CRON_SECRET` unset => proof fails (no lenient warn path) and the request falls to the owner/manager session gate (anonymous 401, rep 403, owner/manager OK). The proof unlocks only `automation&run`. No secret reaches the browser. Nothing else from #49 changed.

## Tests (`tests/cron-strict-after-runnow.test.ts`)
Secret unset + no session => 401 (header, Bearer, query, empty variants); secret unset + owner/manager => runs; rep => 403; valid proof (3 forms) runs without session lookup; wrong/missing proof falls to session gate; proof with real secret never unlocks other automation actions, opportunities, dashboard, contacts (401, no DB access); source guard for strict/no lenient/session path.
Mutation proofs (each run manually, each fails tests): lenient mode restored (3 fail), proof accepted for any action (1 fail), session path removed for run (3 fail).

## Owner gate (not done here; no hosted systems, Vercel config or secrets touched)
1. Set `CRON_SECRET` in Vercel production (long random, not shared in chat); redeploy.
2. Verify a scheduled run returns 200 in Vercel logs (Vercel cron sends `Authorization: Bearer <CRON_SECRET>`).
3. Only then merge/deploy this branch. If deployed with the secret unset, the scheduled run fails closed (401); manual "Run now" still works.
4. Verify afterwards: anonymous request to the run endpoint => 401.

## Not covered
Other `api/crm.ts` actions' broader auth is covered by earlier WPs; `target=analyze` remains open (WP-SEC-01 note).
