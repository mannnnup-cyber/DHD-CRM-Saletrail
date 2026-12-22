# WP-AUTO-01 Automation foundation

## Metadata

- **Work Packet ID:** `WP-AUTO-01`
- **Status:** `Review` (local branch `feat/automation-foundation`, from master e0c4c55; no PR)
- **Priority:** P2
- **Dependencies:** WP-SEC-01 (cron auth, separate PRs). Roadmap entry: `docs/context/DEVELOPMENT_ROADMAP.md` on branch `docs/social-media-wacrm-roadmap-2026-12-13`.

## Objective

Make follow-up automation safe and auditable: durable run claims, duplicate prevention, stop conditions and a transactional outbox. First release creates tasks only; no automatic external sends.

## Delivered

- Migration `supabase/migrations/20261219000100_automation_foundation.sql` (additive, **not applied**):
  - `automation_run_claims`: unique index on (rule_id, subject_type, subject_id, window_key); lease, attempts, max_attempts, status `claimed|completed|failed|stopped|exhausted`.
  - `automation_stop_signals` (opt_out, human_reply; clearable) and `automation_controls` (single-row kill switch).
  - `automation_outbox`: unique idempotency key; rows are only ever created `pending` by `automation_enqueue`, which re-checks kill switch and stop signals and completes the claim in the same transaction.
  - Functions `automation_claim_run` (outcomes claimed, duplicate, busy, stopped, exhausted, killed), `automation_finish_run`, `automation_enqueue`. Row lock (`FOR UPDATE`) makes lease reclaim single-winner.
  - RLS enabled, no policies, PUBLIC/anon/authenticated revoked, service_role only. No RLS was changed on existing tables.
- `src/lib/automation/` (`state.ts` pure machine, `client.ts` RPC wrappers, `index.ts`). No network or sender code.
- Hook: `api/crm.ts` `fireTask` claims a run when `AUTOMATION_CLAIMS_ENABLED === 'true'` (default off). Existing cooldown check still runs first. The guard is `guardAutomationRun` (src/lib/automation/hook.ts). If the claim RPC errors while the flag is on it FAILS CLOSED: the task is skipped and a count-only error is logged (no ids or error text), so the kill switch is always honoured. Flag off: no RPC, behaviour unchanged. No new `api/*.ts` file.

## Review fixes (PR #52 security/QA)

- Fail-closed hook (above), unit tested including flag-off no-RPC.
- Outbox write guard trigger `automation_outbox_guard`: rows can only be created (as `pending`) via `automation_enqueue`; plain UPDATE may only cancel a pending row, and the cancel branch requires every column other than status/updated_at to be unchanged (whole-row IS NOT DISTINCT FROM, so rule_id, subject_type, subject_id, payload, idempotency_key, created_at etc. cannot be altered). DELETE/TRUNCATE and owner/postgres-role SQL are outside the guard and acceptable while no sender exists. `approved` and `sent` cannot be set by service_role in this WP (reserved for a future approved-sender role). Residual: a service_role session could set the `automation.enqueue` setting itself; the real boundary is that only server code holds service_role.
- `automation_enqueue` caps payload at 8 KB. Payloads must hold references/metadata only: no PII, no message bodies.
- Privacy decision: `automation_run_claims.subject_id` and stop-signal `subject_id` may hold raw contact ids (phone/chat ids for chat subjects). Least invasive choice taken: keep them raw so uniqueness and stop matching are unchanged; tables are service_role only. OWNER DECISION before enabling the flag: retention period/purge for claim and outbox rows, or switch to a keyed hash (HMAC with a server secret) at the caller.
- Kill-switch mutation now fails on its assertion (control refuses 8/8 with zero rows; mutant claims). Mutations are built lazily so a stale needle fails only its own test. Added mutations: outbox guard, payload cap.

## Tests

- `tests/automation-state.test.ts`: behaviour, boundary and 10 mutation checks (scratch copy of state.ts).
- `tests/automation-claims-concurrency.pg.test.ts`: skipped unless `FOLLOPS_TEST_PG_URL`; one psql process per connection, advisory-lock barrier, 8 and 16 workers; scenarios: same-key claim, expired-lease reclaim race, distinct subjects, same-claim enqueue, shared idempotency key, kill switch, opt-out/human reply, post-claim opt-out, max attempts, role denial. Mutation proofs (all detected): drop unique index, drop claim row lock, drop enqueue row lock, drop outbox unique+conflict, drop kill-switch check, plus an unmutated control.
- Run locally: `FOLLOPS_TEST_PG_URL=postgres://postgres@127.0.0.1:PORT/postgres npx vitest run tests/automation-claims-concurrency.pg.test.ts`.

## Known limitations

- Task insert and claim finish are two calls, not one transaction: a crash between them re-claims after lease expiry and can create one extra task (task creation is not yet routed through the outbox). The flag-off path is unchanged.
- `fireTask` callers still count a skipped claim in `tasksCreated` (log counter only).
- Human-reply and opt-out signals are tables only; nothing writes them yet (needs the inbound-reply hook and the consent policy).
- Removing only the unique index shows up as an ON CONFLICT error, not silent duplicates.
- Remaining: QA and Security review, owner decisions (apply migration, set flag, consent/opt-out policy), a human-approved sender (separate WP).
