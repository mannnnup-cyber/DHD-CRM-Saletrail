# Release packet B3: strict cron proof, PR #56 (supersedes #42)

Status: PROPOSAL / EVIDENCE PACKET. Prepared 2026-12-30 from repo docs, `git diff` in the local clone and read-only GitHub REST reads of PR heads and bases. No hosted system (Vercel, Supabase) was touched. Anything not in those sources is marked "not verified".

**Every decision in this packet is NOT YET AUTHORIZED.** Nothing here is owner approval. Merge (with its deploy consequence), setting `CRON_SECRET` and any redeploy each need separate explicit owner authorization (OWNER-DECISIONS-2026-12.md D2; D4 policies are not release authorizations). Format follows PACKET-B2.

## 1. PR, exact head and base (GitHub REST 2026-12-30; open, draft)
| PR | Head branch | Head SHA | Base branch | Base SHA |
|---|---|---|---|---|
| #56 strict cron proof (WP-SEC-07) | fix/cron-strict-after-runnow | c265d2620d3f03b962ee64ae565c72823667ee44 | fix/run-now-session-auth (#49) | d3edf8f598a542c020ec98f5dcb894fac6081c71 |

- Git ancestry verified in the clone: `d3edf8f` is an ancestor of `c265d26`. Commits on #56 above #49 (`git log d3edf8f..c265d26`): `a25e379` (the change), `ca48f18` (merge of the #49 head d3edf8f), `c265d26` (review fixes).
- **#42 (fix/automation-endpoint-auth-strict, e4a2cd1, base = #39 branch) is SUPERSEDED by #56.** Do not merge #42. The 2026-12-30 assessment is in `docs/ops/PR-TRIAGE-14-15-42.md`.
- Dependency: #56 is stacked on #49, which is stacked on #48 > #47 > #45/#44 > #41. The stack must be on master (B2, mandatory order in PACKET-B2 s2) before #56 can reach master. #56's base lacks #46 (PACKET-B2 s2); when #56 meets the integration the hand-merged `api/crm.ts` gate needs only the cron mode set to `'strict'` plus matching test updates (queue note B3-rev). The combined candidate with both #55 and #56 is queue item Y3 (not done at the time of writing).

## 2. What it changes
- `api/crm.ts`: one line. The cron-proof check for `target=automation&action=run` goes from `verifyCron` mode `'lenient'` to `'strict'`. With strict mode, `CRON_SECRET` unset or empty means the cron proof can never succeed (fail closed). The session path from #49 (owner or manager session, used by Settings "Run now") is unchanged. A valid proof unlocks only `automation&run`, nothing else.
- New test file `tests/cron-strict-after-runnow.test.ts`; docs WP-SEC-07, CHANGELOG, TASK_BOARD, FILE_MAP.
- No migration, no new environment variable, no flag, no dependency change.
- `?secret=` query proof is still accepted (pre-existing; secrets in URLs can land in logs; Vercel cron sends the Bearer header). Dropping the query form is a later change, not part of #56.

## 3. Review evidence and the delta ca48f18..c265d26
| Review | Head | Result | Source |
|---|---|---|---|
| Security (B3-sec) | ca48f18 | PASS; MEDIUM test gap (mutant dropping the `target==='automation'` check survived); MEDIUM rollout hazard (documented); LOW whitespace-only secret fails closed | docs/ops/reports/B3-sec.md |
| QA (B3-qa) | ca48f18 | PASS; LOW duplicate FILE_MAP line; info items; 5 mutants killed | docs/ops/reports/B3-qa.md |
| Implementation report | a25e379 (later merged up to ca48f18) | tsc clean, vitest 1239, build ok | docs/ops/reports/B3-prep.md |

**Delta ca48f18..c265d26 verified with `git diff --stat ca48f18 c265d26` on 2026-12-30:** exactly two files, `docs/context/FILE_MAP.md` (1 line removed: the duplicate WP-SEC-05 line) and `tests/cron-strict-after-runnow.test.ts` (11 lines added: a test that a valid proof with `action=run` on `team`, `ops`, `leads`, `contacts` still returns 401). No `api/` or `src/` file changed. This delta fixes the two findings the reviews raised. A separate independent re-review at c265d26 is **not recorded: not verified**; the delta is tests plus docs only and its content was read in the diff.

Tests (recorded, not re-run for this packet): at c265d26 vitest 1241 passed (queue note B3-rev; 25 real-PG tests skipped as elsewhere); at ca48f18 B3-qa recorded tsc clean, vitest 1240 passed and 25 skipped, build ok, 12 non-test api files. Not run on master alone: not verified. Never verified: live Vercel cron behaviour.

## 4. Owner pre-conditions (all NOT DONE, in this order)
1. Generate `CRON_SECRET` and add it to Vercel **Production** only. The value never goes in chat, git, a PR or a log.
2. Redeploy (environment variable changes apply only to new deployments).
3. Verify one **scheduled** run: the cron path `/api/crm?target=automation&action=run`, schedule `0 9 * * *` (UTC), which is **04:00 Jamaica time**, returns 200 with the secret in place. The lenient code that is on master after B1/#39, or the #49 gate, is what is running at that time, so this check proves the secret and Vercel's Bearer header work before strictness is added. Where Vercel logs show the run result is owner/Vercel project settings to confirm.
4. #49 is already on master (and the B2 order was followed).
5. A written merge authorization that names the deploy consequence (section 7 template).

Vercel cron behaviour relied on: Vercel sends `Authorization: Bearer <CRON_SECRET>` automatically to cron paths when the project variable `CRON_SECRET` exists (stated in B3-qa.md as the Vercel behaviour; not independently verified against a live project).

## 5. Rollout hazard (the cron trap)
**With strict mode and `CRON_SECRET` unset, empty or wrong in Production, the next 09:00 UTC (04:00 Jamaica) scheduled run returns 401 and automation silently stops until fixed.** Settings "Run now" with an owner or manager session keeps working, so the break is easy to miss. #56 targets #49's branch and may look immediately mergeable once #49 is on master: keep it draft until section 4 is verified. After merge verify (a) an unauthenticated call to the run route returns 401, and (b) the next scheduled run still returns 200 (logs), (c) an owner session "Run now" still works.

## 6. Does merging trigger an automatic Vercel production deployment?
Treat as **yes** for a merge to master. Evidence: `vercel.json` has no production-branch setting and no ignored build step (one unrelated branch has `deploymentEnabled:false`), and it defines the cron `/api/crm?target=automation&action=run` at `0 9 * * *`. The recorded working position (HOSTED-BASELINE-PLAN s4, PACKET-B2 s7) is that master is the production branch and a merge deploys. Merging #56 into its base branch (#49's branch) deploys only a Preview; the production risk arises when the change reaches master. **Owner/Vercel project settings to confirm:** production branch is master; auto-deploy on; any dashboard Ignored Build Step; the current production deployment ID as the rollback target; that `CRON_SECRET` is scoped to Production.

## 7. Rollback limits and what it does not do
- Application rollback: Vercel promote / instant rollback to the previous production deployment (record its ID before merging), or `git revert` of the #56 merge. Reverting returns to the #49 gate, in which `CRON_SECRET` unset means lenient/open for the cron route (the transitional state), so a revert restores service but also re-opens the route if the secret is unset. Env var changes need a redeploy.
- Removing `CRON_SECRET` after #56 is live makes every scheduled run 401: do not do that without reverting first.
- No database change, so nothing to restore. An application rollback is not a database restore.
- Not coupled to functional releases: #56 has no dependency on groups D, E or F (PRs #50-#54, #38, #40, #43) and none of them depends on it. Do not hold it for them and do not bundle it into them.

## 8. Sequencing
Release #56 once #49 (and the rest of B2's mandatory order) is on master and the section 4 conditions are verified. It is independent of #55 (companion/device endpoints) in function, although both sit above #49 in the stack. See "B2/B3 sequencing" in PACKET-B1-FINAL-GO-NO-GO.md.

## 9. Exact owner-authorization wording (template only; NOT YET AUTHORIZED)
- **Secret and redeploy (separate, config change):** "I authorize creating `CRON_SECRET` in Vercel Production (value kept private) and redeploying, and I will confirm that one scheduled run returned 200."
- **Merge + deploy:** "I authorize merging PR #56 (c265d2620d3f03b962ee64ae565c72823667ee44) into master after PR #49 (d3edf8f598a542c020ec98f5dcb894fac6081c71) is on master. I confirm `CRON_SECRET` is set in Production and a scheduled run returned 200. I understand the merge will probably trigger an automatic Vercel production deployment, that an unset or wrong secret makes the scheduled automation run return 401, and that an application rollback is not a database restore."

## 10. Recommendation (recommendation only)
**NO-GO today** (owner pre-conditions not done, #49 not on master). **GO, conditional** once sections 4 and 6 are satisfied: the code change is one line with PASS/PASS reviews at ca48f18 and a tests-and-docs-only delta to c265d26.
