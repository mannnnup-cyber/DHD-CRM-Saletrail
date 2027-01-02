# Integration candidate 2026-12e (dev-only)

Branch `integration/2026-12e` (worktree /home/claude/wt-int5), local HEAD `153049763e73fe103c6f6eb77567bf03ad57a379`. Built from `origin/integration/2026-12d` (10d17fe) + merge of #56 (c265d26). NOT PUSHED: GitHub pushes return 403 (Claude GitHub App access lost). Includes #55 and #56, excludes #42.

## Heads and real git ancestry (`git merge-base --is-ancestor <head> integration/2026-12e`)

| PR | branch | head | documented base | actual merge-base with base | ancestor |
|----|--------|------|-----------------|-----------------------------|----------|
| 37 | docs/social-media-wacrm-roadmap-2026-12-13 | e25283f | master | e0c4c55 | NO (docs branch, head moves; docs only) |
| 38 | feat/content-studio-refresh | 47aec2d | master | e0c4c55 | yes |
| 39 | fix/automation-endpoint-auth | 62ed97b | master | e0c4c55 | yes (lenient, superseded by #56 strict) |
| 40 | feat/content-pack-import | 08acb3b | #38 | 47aec2d | yes |
| 41 | feat/f4-contact-reconciliation | 41487b4 | master | e0c4c55 | yes |
| 42 | fix/automation-endpoint-auth-strict | e4a2cd1 | #39 | 62ed97b | NO (deliberately excluded; replaced by #56) |
| 43 | feat/content-pack-media | 34fe890 | #40 | 08acb3b | yes |
| 44 | fix/api-auth-gating | e5d7b91 | #41 | 41487b4 | yes |
| 45 | fix/scrape-ssrf-guard | 667327b | #44 | e5d7b91 | NO: head is 1 commit past 49912c0 (which is included via #47). Missing 667327b = tests/safe-fetch.test.ts (+10), CHANGELOG line, WP-SEC-02 doc note. No production code missing. |
| 46 | fix/analyze-auth | cac83ed | #44 | e5d7b91 | yes |
| 47 | fix/media-proxy-ssrf | a7c7db6 | #45 | 49912c0 (not 667327b: #47 was based on an earlier #45 commit) | yes |
| 48 | feat/device-token | d5455a7 | #47 | a7c7db6 | yes |
| 49 | fix/run-now-session-auth | d3edf8f | #48 | d5455a7 | yes |
| 50 | feat/ops-response-time | 11c27a0 | master | e0c4c55 | yes |
| 51 | feat/wa-receipts | b64fa02 | master | e0c4c55 | yes |
| 52 | feat/automation-foundation | 20cf518 | master | e0c4c55 | yes |
| 53 | feat/marketing-attribution | 9a04ce8 | master | e0c4c55 | yes |
| 54 | feat/guided-ai-drafts | 5b0594f | master | e0c4c55 | yes |
| 55 | feat/device-endpoints | cd21b95 | #49 | d3edf8f | yes |
| 56 | fix/cron-strict-after-runnow | c265d26 | #49 | d3edf8f | yes |

Note: #45 (667327b) is carried as not-ancestor only for the test/docs commit; recommend merging it before any PR-based landing. #46 head cac83ed is an ancestor (content merged via 12d).

## Manual merge decisions
- `api/crm.ts` (handler gate, ~lines 505-528): git auto-merged #56 onto the 12d combined gate. Result: cron proof = `verifyCron(... mode: 'strict')`; proof unlocks only `target=automation&action=run`; analyze manager-only except getMetrics; toggleRule manager-only; run via session requires manager role. Removed the now-dead `CRON_SECRET is not set` lenient warning line.
- `tests/crm-automation-auth.test.ts`: replaced the lenient-mode test with a strict-mode test (no CRON_SECRET => 401, no DB access). Kept #56 `tests/cron-strict-after-runnow.test.ts` and the 12d test "valid cron proof does not unlock any other crm action or target".
- `docs/context/CHANGELOG.md`, `FILE_MAP.md`, `TASK_BOARD.md`: conflict markers removed, both sides kept.

## Verification
- `npx tsc --noEmit`: clean.
- Full vitest: 72 files passed, 5 skipped; 1598 passed, 110 skipped (pg tests).
- `npm run build`: passes.
- Non-test `api/*.ts`: exactly 12.
- `git diff --check` (non-docs) clean; no conflict markers; secret pattern scan of api/src/tests diff clean.
- Real PostgreSQL 16 (own throwaway cluster, port 55466, local only): 5 pg test files, 110/110 passed. Cluster deleted afterwards.

## Mutation proofs (each applied to api/crm.ts, then reverted)
| # | mutant | result |
|---|--------|--------|
| 1 | strict -> lenient | 4 tests fail (crm-automation-auth / cron-strict) |
| 2 | proof accepted on any target/action (isCronRun = true) | 3 fail |
| 3 | session path removed | 14 fail |
| 4 | analyze gate removed | 3 fail (tests/api-auth-gating.test.ts, not in the focused auth files) |
| 5 | manager check removed on run | 2 fail |
| 6 | toggleRule manager-only removed | 1 fail (api-auth-gating) |

## NOT verified
- Push to origin (403); branch exists only locally.
- Hosted Supabase, Vercel deploy, real CRON_SECRET behaviour; owner must set CRON_SECRET before deploying strict (else scheduler run fails, session Run now still works).
- ops responseTimes manager-only not separately mutated.
- No browser/UI test.
