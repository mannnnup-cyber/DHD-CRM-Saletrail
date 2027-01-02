# B3 QA: PR #56 fix/cron-strict-after-runnow @ ca48f18 (draft, base fix/run-now-session-auth d3edf8f)

Verdict: PASS (no blockers). Reviewed in a scratch worktree; no other worktree touched.

## Verification
1. Ancestry/scope: d3edf8f is an ancestor. Diff vs it = api/crm.ts (1 line: lenient -> strict, plus comment), tests/cron-strict-after-runnow.test.ts, WP-SEC-07 doc, CHANGELOG, FILE_MAP, TASK_BOARD. Nothing else.
2. tsc clean; vitest 49 files passed, 1240 passed / 25 skipped (as expected); build OK; 12 non-test api files; git diff --check clean.
3. Test coverage (7 tests) maps to every required case: secret unset + no session -> 401 (header/Bearer/query/empty variants); + owner/manager -> runs; rep -> 403; valid proof via Bearer, x-cron-secret, ?secret= runs with no user_profiles lookup; wrong/missing proof falls to session gate (owner session still ok); proof unlocks no other action (getStatus, toggleRule, opportunities, dashboard, contacts -> 401, zero DB access); source guard.
   Mutants re-run by me, each restored after:
   - M1 lenient restored: 3 fail
   - M2 proof accepted for any action: 1 fail
   - M3 session path removed for run: 3 fail
   - M4 empty/unset secret accepted (query secret used as configured): 1 fail
   - M5 configuredSecret forced empty: 1 fail
   All caught.
4. vs #42 (e4a2cd1): intent preserved (strict, fail closed when CRON_SECRET unset, owner-gated release sequence, "do not mark resolved until step 5 verified"). Differences: #42's 5-step release sequence and the "other crm actions still open" note are condensed in WP-SEC-07 (owner gate 4 steps) and CHANGELOG (3 steps); post-deploy 401 check is retained as step 4. The old test file crm-automation-auth.test.ts is not modified here (it belongs to the #49 base). Nothing material lost.
5. Owner pre-conditions: stated in CHANGELOG, WP doc, TASK_BOARD and the PR body (set CRON_SECRET in Vercel prod, verify a scheduled run returns 200, separate explicit owner authorization; PR body notes a merge to the production branch may auto-deploy). The "if deployed unset, scheduled run 401s; Run now still works" consequence is documented.

## Findings (ranked)
- Low: docs/context/FILE_MAP.md now has the WP-SEC-05 line duplicated (an older, shorter copy added above the existing one that mentions the pg test). Docs hygiene only; remove the older line.
- Low/Info: PR targets #49's branch, so merging #56 itself does not deploy; the deploy risk arises when the stack reaches the production branch. Keep the owner gate attached to that final merge.
- Info: vercel.json cron path /api/crm?target=automation&action=run at 0 9 * * * matches the gate; the cron only authenticates once CRON_SECRET is set (Vercel sends Bearer automatically).
- Security review: api/crm.ts is not on the QA security-sensitive list, but it changes an auth gate; a Security agent pass is recommended before release (PR body says it is still required).
