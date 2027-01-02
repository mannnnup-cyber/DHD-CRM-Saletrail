# A2 Security delta re-check: device_tokens migration (0183ab5..d5455a7, feat/device-token)

Verdict: PASS (previous MEDIUM closed). Read-only review; own throwaway PG16 cluster (stopped and deleted afterwards). No hosted system touched.

## Test run
`tests/device-tokens-migration.pg.test.ts` on real PG16 at d5455a7: 25/25 passed (3 new cases included).

## Adversarial probes (migration applied to a pre-built hostile table, snapshot before/after of policies, functions+body md5, triggers, RLS flag, ACL)
| Scenario | Result |
|---|---|
| Policy FOR SELECT TO public / TO authenticated FOR ALL / RESTRICTIVE | rejected, zero change |
| Foreign guard fn (no marker) / SECURITY DEFINER / no search_path / search_path=public | rejected, zero change |
| Foreign overload device_tokens_guard(int) without marker | rejected (conservative, name-only match), zero change |
| Same-named trigger bound to other function | rejected, zero change |
| Same-named trigger on a different table | not rejected, correct (trigger names are per table) |
| Clean fresh apply, then second apply | both rc=0, no false rejection; idempotence holds |
| Pre-created compliant table, no policies | accepted |
| proconfig comparison | PG16 stores `{search_path=""}` for `SET search_path = ''`; `ARRAY['search_path=""']` matches (clean re-run passes, variants fail) |

Rejection leaves zero change: the migration is one transaction and every rejecting DO block aborts under ON_ERROR_STOP, so the pre-state snapshot equalled the post-state in all rejected cases.

## Residual findings (all LOW, no action blocking)
1. Marker check is weak: `prosrc LIKE '%device_tokens_immutable%'` is satisfied by a comment containing the string, and a foreign function with that marker plus `search_path=""` is accepted. Impact is nil in practice because the migration then does CREATE OR REPLACE with its own body (the foreign body is replaced), but the "refuse to overwrite" intent is only best-effort. Optional hardening: compare md5(prosrc) to the canonical body, or check prorettype/pronargs=0.
2. A foreign overload with args (e.g. `device_tokens_guard(int)`) that carries the marker and `search_path=""` is accepted and left in place. It is never called by our trigger; harmless. If such an overload exists AND a guard trigger exists, `to_regproc('public.device_tokens_guard')` is ambiguous and errors (fails closed). Not exercised separately.
3. Not covered: differently named triggers or rewrite rules on a pre-existing device_tokens table (e.g. an AFTER INSERT trigger or a rule that copies hashes elsewhere) are adopted silently; the table has not been seen to carry them in the intended flow. Optional: reject any non-internal trigger other than device_tokens_guard and any pg_rewrite rule on the table.
4. Pre-existing from the earlier review: check-constraint verification is substring-based (acknowledged in CHANGELOG).

## Prior MEDIUM
Policies on the table, a foreign same-named function, and a same-named trigger bound to another function are now all rejected with a clear error and no state change. Closed.

No secrets seen. Legacy service_role key not used in the diff.
