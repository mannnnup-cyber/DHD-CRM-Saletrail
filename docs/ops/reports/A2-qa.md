# A2 independent QA: repeatable migrations (#38, #40, #48)

Reviewer: QA agent (read-only). Own throwaway PG16.15 cluster (port 54399, /var/tmp/qa), scratch worktrees; hosted never touched.
Heads: #38 47aec2d, #40 08acb3b, #48 d5455a7 (re-verified after the head change; 0183ab5 results superseded). Dependents: #43 34fe890, #49 d3edf8f, #55 cd21b95.

## Verdicts
- #38 PASS
- #40 PASS
- #48 PASS with LOW findings (one clean-install catalog difference, two weak verifications)

## Evidence
1. Clean-install catalog old vs new: ordered chain applied to fresh DBs from baselines (960c060, 6aaea3e, bd8cce9) and new heads, then `pg_dump -s` (includes ACLs, RLS, triggers, functions) diffed. Identical for all studio and importer objects. ONE difference: device_tokens `token_hash` was `CONSTRAINT device_tokens_token_hash_key UNIQUE` and is now `CREATE UNIQUE INDEX device_tokens_token_hash_key` (same name, same uniqueness semantics; no code uses ON CONFLICT ON CONSTRAINT). Not stated in docs.
2. 3x apply of 018/213/217 on a populated DB (device_tokens, social_workspaces/brands, import tables): data hash and schema dump hash unchanged after passes 2 and 3. Note: 20261021172932 (unchanged by these PRs) is NOT repeatable (`whatsapp_inbox_receipts already exists`); 218/219/220 re-applied cleanly.
3. Partial/compatible completion and 4. incompatible rejection with zero change: all PG suites pass (#38 24, #40 19, #48 25) plus importer concurrency 13/13.
5. Order: 213 alone and 217 without user_profiles raise clear prerequisite errors and leave 0 objects; full ordered set 018, 021, 213, 217, 218, 219, 220 applied on a fresh DB (base schema + stubs) clean, identical old vs new (apart from item 1). (Fresh database in my own cluster, not a second cluster.)
6. Mutation proofs re-run by me against the real SQL files (each must fail tests):
   - #38: RLS enable removed, revoke removed, type verifier off, relkind check, function revoke removed, nullability check off: all 6 caught.
   - #40: column verification off, policy check off, relkind check off, prerequisite function check off: all 4 caught.
   - #48: unique index removed, type check off, PK check off, nullability off, guard revoke-once off, service grant widened, RLS enable removed, pg_policy check off, foreign trigger check off: caught. SURVIVED (not caught): device_phone format-check verification off, label length-check verification off, guard function `prosecdef` condition off, guard `prosrc LIKE` condition off.
7. Full vitest (FOLLOPS_TEST_PG_URL set), tsc --noEmit, npm run build: #38 730 tests, #40 804, #48 1248, all green; dependents #43 819, #49 1258, #55 1302 vitest green, tsc clean on #43/#49/#55 (build not run on dependents).
8. Docs: CHANGELOG/TASK_BOARD/FILE_MAP updated on all three and consistent with code. Inaccuracy: #38/#40 claim a clean-install catalog identical (true for them); #48 docs do not mention the constraint-to-index change.

## Findings (ranked)
1. LOW (#48): clean-install catalog differs (UNIQUE constraint became unique index). Either restore the constraint form or document it; add a catalog-equality assertion to the #48 test.
2. LOW (#48): verification gaps with no test coverage: device_phone and label check substring verification, guard function SECURITY DEFINER / source marker conditions. Add incompatible-case tests.
3. LOW (#48, known): check verification is substring-based; also `DROP TRIGGER IF EXISTS device_tokens_guard` runs after the foreign-trigger check so it only drops our own trigger (acceptable).
4. INFO: 20261021172932 is not re-runnable; if "apply twice" of the whole set is required, it needs the same treatment (out of scope of these PRs).

No security-sensitive files in scope beyond migrations; Security agent review of #48 already addressed (d5455a7).
