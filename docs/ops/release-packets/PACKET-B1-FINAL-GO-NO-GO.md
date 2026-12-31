# PACKET B1 final GO / NO-GO: PRs #39 (transitional cron) and #37 (docs)

Status: FINAL DECISION PACKET, PROPOSAL ONLY. Prepared 2026-12-30 by re-reading `PACKET-B1-transitional-cron.md` and re-verifying with `git` in the local clone and read-only GitHub REST. No hosted system (Vercel project, Supabase) was queried. Anything not verifiable from those sources is marked "owner/Vercel project settings to confirm" or "not verified".

## 0. Verdict
- **Technical readiness: GO, conditional** (low risk: no migration, no flag, no data effect, reviewed PASS/PASS; conditions in section 8).
- **Authorization status: NOT YET AUTHORIZED. Nothing in this packet is an owner authorization.** Merge, deploy, `CRON_SECRET`, hosted migrations, flags and live actions each need separate explicit owner authorization (OWNER-DECISIONS-2026-12.md D2). The owner policies recorded 2026-12-30 (D4) are not release authorizations.
- **Honest scope:** #39 is a compatibility step. It protects nothing while `CRON_SECRET` is unset. It must not be presented as a security fix (B1 packet s1, A5-qa carried MEDIUM).
- **Recommended execution order (changed from PACKET-B1 s2): #39 first, then #37**, for the reason in section 3. The owner may reverse it at the cost described there.

## 1. Exact heads verified (GitHub REST 2026-12-30; both open, draft, base master `e0c4c550cc4f33248f2ccd9cf492a0356deff13c`)
| PR | Branch | Head | Mergeable (GitHub) | Files |
|---|---|---|---|---|
| #39 | fix/automation-endpoint-auth | `62ed97b378359f22334531671ccd4687823fec36` (the reviewed head; unchanged since 2026-12-26) | true, state clean | 4 |
| #37 | docs/social-media-wacrm-roadmap-2026-12-13 | **`3ba1c0fbe70eae33a28dbac38cf36b284b579908` when read; it moves with every docs push and will already differ when you read this.** Re-read the head immediately before authorizing | true (state "unstable": a Vercel preview check was still pending when read) | 50 |

**#37 is docs-only, verified:** `git diff --name-only origin/master HEAD` at 3ba1c0f lists 50 files and `grep -v '^docs/'` over that list returns none; the GitHub pull-files list agrees (no non-`docs/` file). Earlier packets said it also carried `content/dhd-social-pilot-2026-10/*`: **that is no longer true** on the docs branch (0 such files; the pack ships with #40). The 50 files are `docs/context/*` edits and additions under `docs/` and `docs/ops/`. The docs-only property must be re-checked against the head read at authorization time (command: `git diff --name-only origin/master <head> | grep -v '^docs/'` must print nothing).

**#39 content, verified with `git diff --name-status origin/master 62ed97b`:** `api/crm.ts` (modified), `docs/context/CHANGELOG.md`, `docs/context/TASK_BOARD.md`, `tests/crm-automation-auth.test.ts` (added). 113 insertions, 4 deletions. Merging #39 into master alone is conflict-free (`git merge-tree` clean).

## 2. Compatibility expectations (what changes)
Cron route: `/api/crm?target=automation&action=run`, scheduled `0 9 * * *` UTC (04:00 Jamaica) in `vercel.json`. Verified from the code at master and at 62ed97b:

| Situation | Master today (e0c4c55) | After #39 (lenient) |
|---|---|---|
| `CRON_SECRET` unset | Route open to any caller; scheduled run works | Same: open, plus a console warning "CRON_SECRET is not set" in the logs. **No `CRON_SECRET` is needed for #39 to work.** |
| `CRON_SECRET` set, Vercel scheduled call | Master reads only `x-cron-secret` header or `?secret=`; Vercel's `Authorization: Bearer` header is ignored, so the scheduled run would get 401 | Bearer accepted (`verifyCron`); scheduled run succeeds |
| `CRON_SECRET` set, Settings "Run now" | Settings sends a plain `fetch('/api/crm?target=automation&action=run')` with no secret (`src/pages/Settings.tsx:662` on master): 401 | Still 401 (no session path in #39). **Do not set `CRON_SECRET` before #49 is released**, or "Run now" breaks |
| `CRON_SECRET` unset, Settings "Run now" | Works (route open) | Works (unchanged) |
| `?secret=` query form | Accepted | Accepted (leakage risk; dropping it is later) |

So for the Vercel cron and "Run now" nothing visible changes while `CRON_SECRET` stays unset. The only change is the extra warning log line and readiness for a Bearer secret. After #49 (B2) the run accepts cron proof or an owner/manager session (Run now keeps working with a secret set).

## 3. Execution order and what happens in each order
1. **Pre-checks (owner), section 8.**
2. **#39 merge** (reviewed head 62ed97b, no conflicts with master). Verify (section 7).
3. **#37 merge** after refreshing its head: `git merge-tree` shows #37 and #39 both edit `docs/context/CHANGELOG.md` and **conflict there** (checked 2026-12-30: `CONFLICT (content)` in that file only). So whichever merges second needs a conflict resolution. Resolving it on the docs branch (merge master into #37 after #39 lands, keep both entries, re-run the docs-only check) leaves the reviewed #39 head 62ed97b untouched. Doing #37 first forces the resolution onto #39's branch and changes its reviewed head: avoid that. A resolution commit on the docs branch is a documentation edit; whether the owner wants an agent to push it is the owner's call (it modifies PR #37 only).
4. #42 is handled before step 2 (section 6).

**If #39 merges before #49 (the normal B1-then-B2 case): the #49 stack will conflict.** Verified with `git merge-tree` on 2026-12-30: merging #49 `d3edf8f` onto #39 `62ed97b` conflicts in `api/crm.ts` (one file; CHANGELOG and TASK_BOARD merge automatically). Merging #49 onto plain master has no conflict. This is the known #39/#49 overlap: `integration/2026-12d` resolved it by removing #39's in-handler lenient check in favour of the #49 gate (manual merge decision 2, reviewed A5-sec PASS and A5-qa PASS). Consequence for the owner: after #39 is on master, the B2 stack (and #56) must be rebased or merged up to master and the `api/crm.ts` conflict resolved as in 12d, then re-tested and re-reviewed at the new heads. That is extra work and a new head for #49 and above, not a safety failure. The alternative is to skip #39 and release #49 (and later #56) directly; #39 then adds nothing. Choosing between them is an owner decision (R6); this packet only records the cost.

## 4. Does each merge trigger an automatic Vercel deployment?
Evidence found:
- `vercel.json` has no production branch setting and no ignored build step; its only `git.deploymentEnabled` entry disables one unrelated branch.
- **GitHub Deployments API (read 2026-12-30) shows Vercel (`vercel[bot]`) creating `Production` deployments for master commits**: `e0c4c55` (2026-12-12T02:12Z, status success), `56b25ce`, `35fba45`, `048ee03`, `0276471`. Those are the merge commits of PRs #36, #35, #34, #33, #32. So the repository's Vercel project has deployed each recent master merge to Production.
- The same API shows `vercel[bot]` creating `Preview` deployments for every push to the docs branch (PR branches get Preview only; 100 Preview deployments in the first page read).
- The repository's GitHub Actions CI (`.github/workflows/ci.yml`) runs on push and pull_request to master; it does not deploy (not verified beyond the file head).

Conclusion: **merging #39 into master will trigger an automatic Production deployment: treat as yes.** Merging #37 (docs only) is **likely also yes** (a production build runs for any push to master unless a dashboard Ignored Build Step exists; none in the repo). Whether docs-only pushes are skipped: owner/Vercel project settings to confirm. Branch protection could not be read (403 from the integration). Repository merge settings: merge commit, squash and rebase are all allowed; **"delete branch on merge" is false**, so stacked PRs are NOT retargeted automatically and branches stay. Production branch name, Ignored Build Step, env var scopes and the current production deployment ID: owner/Vercel project settings to confirm.

## 5. Tests evidence (sources; nothing re-run for this packet)
- #39 at 62ed97b: independent security PASS and QA PASS (REVIEW-EVIDENCE-2026-12.md; SECURITY-RELEASE-CANDIDATE-1.md s1). Per-PR vitest count for #39 alone: not verified (not recorded).
- Combined candidate `integration/2026-12d` head 10d17fe (contains #39 with its in-handler check superseded by #49, and #37): tsc clean; vitest 1590 passed and 110 skipped; build ok; 12 non-test `api/*.ts`; real-PG 110/110 at 6c6671a (INTEGRATION-CANDIDATE-2026-12d.md; reports/A5-qa.md); security PASS (reports/A5-sec.md); mocked browser smoke functional PASS (BROWSER-SMOKE-integration-2026-12d.md). Mocked, not live.
- **#39 + #37 alone on master were not run as their own integration: not verified.** Never verified: a real Vercel scheduled run, live Supabase.
- Carried MEDIUM (A5-qa): lenient mode with `CRON_SECRET` unset leaves the run route callable without credentials (transitional).

## 6. Pre-conditions and #42
- #42 (`fix/automation-endpoint-auth-strict`, e4a2cd1, base = #39's branch) is superseded by #56. Close it (recommendation in PR-TRIAGE-14-15-42.md) or keep it draft before #39 merges; if #39's branch is deleted on merge GitHub may retarget #42 to master where it looks mergeable. Merging it with `CRON_SECRET` unset breaks the scheduled run. "Delete branch on merge" is currently off, so auto-retarget is not expected, but do not rely on it.
- No migration, no flag, no env var change is part of B1.

## 7. Rollback procedure and limits
1. Record before merging: current Production deployment ID (rollback target) and env var NAMES (owner/Vercel to read; not verified here).
2. Application rollback: Vercel promote / instant rollback to that deployment (no rebuild), or `git revert` the #39 merge commit on master (restores `if (configured && secret !== configured)`, the pre-#39 handler) and let it deploy.
3. Verify after any rollback: the scheduled run result in the logs, an owner session works in the SPA.
4. Limits: #39 has no data effect, so there is nothing to restore in the database. An application rollback is not a database restore. Supabase is on the Free plan with no verified backup (D1 exception is not a rollback guarantee). Env var changes apply only to new deployments. Reverting #37 only removes documentation.
5. Post-merge verification (owner or authorized agent, synthetic data): deployed commit SHA equals the merged head; an unauthenticated request to a normal API route behaves as before; the logs after the next 09:00 UTC run show the run completed (and, with `CRON_SECRET` unset, the "CRON_SECRET is not set" warning, which is expected). Do not post secrets in any log.

## 8. Owner pre-conditions (all NOT DONE) and authorization template
Pre-conditions: (1) re-read #37's head and the docs-only check; (2) decide #42 (close or keep draft); (3) record the rollback deployment ID and env var names; (4) confirm Vercel settings (production branch, auto-deploy, Ignored Build Step, Preview env scoping); (5) accept the #39-then-#49 conflict cost (section 3) or choose to skip #39; (6) leave `CRON_SECRET` unset until #49 is released.

Template (nothing is authorized; every line NOT YET AUTHORIZED): "I authorize merging PR #39 (62ed97b378359f22334531671ccd4687823fec36) into master, followed by PR #37 (head `<SHA read at authorization time>`; I have confirmed that every changed file is under docs/). I understand that each merge will trigger an automatic Vercel production deployment, that #39 gives no protection while `CRON_SECRET` is unset, that the #49 stack will need a conflict resolution in `api/crm.ts` afterwards, and that an application rollback is not a database restore." Separate sentences are needed for closing #42, for `CRON_SECRET` (gates B3, not B1), and for any flag; this packet authorizes none of them.

## 9. Everything NOT YET AUTHORIZED (complete list)
Merge of #37 and #39; any Vercel production deployment or rollback; closing #42, #14, #15; setting or rotating `CRON_SECRET`; any hosted migration (none needed for B1; the 20261021 reconciliation still blocks all hosted migrations); any feature flag; any change to Vercel or GitHub settings; any live customer message or social post; sending customer data to an AI provider; advertising spend.

## 10. B2 / B3 sequencing
- **B2 security core** (PACKET-B2, order bottom-up #41, #44, #45, #46, #47, #48, #49): **#46 must merge before or with #47** (otherwise `crm?target=analyze` stays anonymous at the #55 tip); **#45 is merged separately** (not carried by #47 and above). Never authorize "#44 to #49" as a block without #45 and #46. The #41 owner decisions come first (D4 P2-P3 record the phone policy; backfill of legacy contacts still needs its own approval). Hosted migration `20261217000100` (device_tokens, #48) is a separate later step after the history reconciliation and baseline.
- **#55 (device endpoints) separately**, after the companion decision. **Companion rollout before `DEVICE_TOKEN_ENFORCE`**: apply the migration, merge #48 (log-only), issue per-phone tokens, build and test the patched apps, install on every phone, confirm the `[device-auth] unauthenticated device call` lines stop, then separately authorize `DEVICE_TOKEN_ENFORCE=true` (policy D4 P12). Never merge companion branches without authorization.
- **B3 (#56, PACKET-B3-strict-cron.md)** is released **once #49 is on master and `CRON_SECRET` plus one verified scheduled run (200) are in place**, with its own authorization. It is **not coupled to the functional groups D, E and F** (PRs #50-#54, #38, #40, #43): neither waits for the other. It is also independent of #55 in function. Hazard: strict plus unset secret means the 09:00 UTC (04:00 Jamaica) run returns 401 and automation silently stops.
- Combined candidate with #55 and #56 and no #42: queue item Y3 (not done when this packet was written).
- Merging #39 first adds the `api/crm.ts` conflict to B2's #49 and to #56 (section 3); the integration branch already contains the resolution pattern.
