# B3 Security review: PR #56 fix/cron-strict-after-runnow @ca48f18 (base #49 d3edf8f)

Verdict: PASS (with one test-gap finding and owner rollout pre-conditions). Read-only review; no secrets read or logged.

Diff scope: api/crm.ts (1 line: mode 'lenient' -> 'strict') + tests/cron-strict-after-runnow.test.ts. Nothing else.

## Findings (ranked)
1. MEDIUM (test gap, not a code defect): mutant "isCronRun = action==='run' only (drop target==='automation')" SURVIVES (7/7 pass). Tests do not cover valid proof + action=run on a non-automation target. Current code is correct (both conditions checked with strict === on strings). Recommend adding a test: valid proof + target=contacts&action=run => 401 and no DB access.
2. MEDIUM (rollout hazard, documented): with strict mode and CRON_SECRET unset/empty in production, the 09:00 UTC Vercel cron (vercel.json: /api/crm?target=automation&action=run) gets 401 and automation silently stops. WP documents the owner gate: set CRON_SECRET in Vercel prod, redeploy, verify scheduled 200, only then merge; anonymous => 401 after. Confirmed present in WP-SEC-07. Recommend PR body repeat this and that merge is blocked on owner confirmation.
3. LOW: CRON_SECRET of whitespace only is truthy, so proof then requires matching that string (Bearer value is trimmed, so a whitespace secret could never match via Bearer; fails closed). Unset and empty both => strict fail. No bypass.

## Verified
- verifyCron strict: !configuredSecret => {ok:false}; unset, '' fail closed (handler uses process.env.CRON_SECRET || '').
- safeEqual (timingSafeEqual, length-mismatch dummy compare) retained, unchanged.
- Proof unlocks only automation&run: isCronRun uses === 'automation' && === 'run'; array/repeated query values (string[]) and case variants do not match, so proof is false and the session gate applies. Downstream routing destructures the same query, so no gate/route mismatch.
- With proof failed: authenticateRequest with MANAGER_ROLES (isCronRun => managerOnly): anonymous 401, rep 403, owner/manager pass. Settings "Run now" (session) unaffected; no secret in the browser.
- No logging of secrets added; no legacy service_role use added; no RLS/DB/credential changes. No regression vs #49 (strictly tighter: only the unset-secret lenient-open path removed).
- ?secret= query proof still accepted (pre-existing; secrets in URLs can land in logs; Vercel cron uses Bearer, so consider dropping query form later).

## Tests / mutants (run myself in scratch worktree /var/tmp/b3sec)
- tests/cron-strict-after-runnow.test.ts: 7/7 pass.
- M1 lenient restored: 3 fail (killed). M2 proof for any action: 1 fail (killed). M3 no session for run: 3 fail (killed). M5 drop managerOnly for run: 1 fail (killed). M4 drop target check: survived (finding 1).
