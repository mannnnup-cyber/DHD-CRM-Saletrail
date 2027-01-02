# Y3 build report: integration/2026-12e (local)

Commands run in `/home/claude/wt-int5` at `1530497` (tree clean):
- Ancestry: `git ls-remote origin refs/pull/*/head`, fetched into `refs/prs/*`, then `git merge-base --is-ancestor <head> HEAD` for #37-#56. Result: 17 ancestors; #37, #42, #45 not ancestors (reasons in INTEGRATION-CANDIDATE-2026-12e.md).
- `npx tsc --noEmit`: exit 0. `npx vitest run`: 72 files / 1598 tests passed, 5 files / 110 skipped. `npm run build`: built in 4.7s.
- Real PG: throwaway PostgreSQL 16 cluster under /var/tmp (deleted), `FOLLOPS_TEST_PG_URL` set; 5 `*.pg.test.ts` files, 110/110.
- Mutation script (7 mutants, see candidate doc): all killed; files restored; `git status` clean.
- No commit was needed in the worktree (no code change). Nothing pushed.
