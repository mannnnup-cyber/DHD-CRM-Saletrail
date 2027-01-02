# Integration candidate integration/2026-12e (development only, NOT for production)

Branch `integration/2026-12e`, local head `153049763e73fe103c6f6eb77567bf03ad57a379`, base master `e0c4c550cc4f`. **Local only: not pushed** (GitHub pushes returned 403 when this was written; it exists as a git bundle in `/home/claude/outbox/`). Never merged to master; no deployment; no hosted change.

## What it is
`integration/2026-12d` (10d17fe, which carries #38-#41, #43-#55 except #42) plus **#56** (strict cron after run-now, c265d26) and one test adapted to strict semantics (1530497). Five commits on top of 10d17fe; 132 commits ahead of master.

## Ancestry of PR heads #37-#56 (checked with `merge-base --is-ancestor` against the fetched `refs/pull/N/head`)
| PR | Head | In 12e |
|---|---|---|
| #38 #39 #40 #41 #43 #44 #46 #47 #48 #49 #50 #51 #52 #53 #54 #55 #56 | current heads | yes (ancestor) |
| #37 | e25283f | **no** (docs/context branch; 36 commits not in the candidate; docs only, not needed for the code gate) |
| #42 | e4a2cd1 | **no, intentionally**: the older strict-cron change; superseded by #56 (`a25e379`), which implements strict cron compatible with the #49 session gate |
| #45 | 667327b | **no, one commit behind**: `667327b` (test-only: 2001::/23 block and no-content-type rejection in safe-fetch, plus two docs lines) is not in the candidate; the earlier #45 content arrived via #55. Not merged here; decide whether to take it |

## Verification at 1530497 (run locally, in /home/claude/wt-int5)
- `tsc --noEmit`: clean (exit 0).
- Full vitest: **1598 passed, 110 skipped (real-PG)**, 72 files passed, 5 skipped.
- `npm run build`: OK.
- Exactly 12 non-test `api/*.ts`. No conflict markers. Secret scan of the non-doc diff vs master: matches only env var names (`SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`) and `service_role` grants in SQL; no literal secrets. `git diff --check`: whitespace only in `fake-contacts.ts` EOF and a test file line (pre-existing style, no logic).
- Real PostgreSQL 16 on a throwaway cluster (port 54399, trust auth, stopped and deleted afterwards): automation claims 29, device-tokens migration 25, content-studio migration 24, importer concurrency 13, importer migration 19 = **110/110 passed**.
- Mutation proofs on the combined `api/crm.ts` gate (each run against the 7 gate test files, 328 tests; every mutant restored via git checkout, tree clean): 7/7 killed.
  1. gate `strict` to `lenient`: 4 tests fail.
  2. cron proof unlocks every target (drop `isCronRun &&`): 3 fail.
  3. automation run no longer manager-only for sessions: 3 fail.
  4. analyze actions no longer manager-only: 3 fail.
  5. `toggleRule` no longer manager-only: 1 fails.
  6. unauthenticated caller continues (drop `if (!caller) return`): 49 fail.
  7. `verifyCron` strict with no secret returns ok: 3 fail.

## Not verified
- Mocked browser smoke on this head; independent security/QA review of the 12e delta (the #56 merge) beyond the mutation proofs above.
- Ordered migration chain on a fresh DB (not re-run; see A2-qa.md for the earlier run).
- The #37 and #45 content questions above (owner decision).
- Nothing is pushed; remote state of the branch: does not exist.
