# WP-SEC-03 Authentication gating of crm?target=analyze

## Metadata

- **Work Packet ID:** `WP-SEC-03`
- **Title:** Gate `api/crm.ts?target=analyze` (analyzeCall, batchAnalyze, getMetrics)
- **Status:** `Review` (local branch `fix/analyze-auth`, stacked on `fix/api-auth-gating` head e5d7b91 / PR #44; independent security and QA review pending; not self-approved)
- **Priority:** P0
- **Assigned Agent(s):** Backend agent (single implementer)
- **Authorization:** coordinator packet; local only, no merge/deploy/hosted/config change.

## Objective

WP-SEC-01 left `analyze` anonymous because the companion's use was unknown. analyzeCall/batchAnalyze write `call_insights` with the service-role client and getMetrics read it by body-supplied `user_id`/`org_id`.

## Evidence that no anonymous caller exists (grep, re-verified)

- `src/`: no fetch to `target=analyze`, `analyzeCall`, `batchAnalyze` or `getMetrics`. Only `src/pages/CoachingDashboard.tsx` touches `call_insights`, via its own direct supabase client update of `coaching_notes` (not this endpoint; pre-existing, out of scope).
- `/home/claude/dhd-crm-companion` and `/home/claude/dhd-crm-calllogsync` (read-only): no code reference to `analyze`, `call_insights` or `/api/crm`. The only hits are planning docs in the companion (`TESTING_QUICKSTART.md`, `IMPLEMENTATION_STATUS.md`, `READY_TO_TEST.md`) mentioning a hypothetical Vercel cron to a non-existent `/api/analyze?action=batchAnalyze`, plus the SQL schema `supabase/migrations/add_call_recording_schema.sql` defining `call_insights`. This repo's `vercel.json` has only the automation-run cron, so no scheduled caller exists. If that cron is ever wanted it must use a cron secret, not anonymity.
- Other `api/*.ts`: only `api/crm.ts` and `api/recordings.ts` (which writes `call_transcripts`, not calling analyze) are related.

## Scope done

1. `api/crm.ts`: removed `isOpenAnalyze`. Gate runs before any DB access. Owner/manager only: `analyzeCall`, `batchAnalyze`, and any unknown analyze action (fail closed). `getMetrics`: any active session, then scoped:
   - `call_insights` has `user_id` (rep) and `org_id`; `user_profiles` has no org link in this codebase and `recordings` resolves org from a settings row. So scoping follows `user_id`.
   - non-manager: query always `.eq('user_id', caller.userId)`; client `org_id` ignored; a different `user_id` -> 403 before the query.
   - owner/manager: optional `user_id` and/or `org_id` filters, org-wide when neither is given (previously both were required; managers can now omit them, no widening for reps).
   - body is read defensively (`req.body` may be undefined).
2. CORS unchanged from #44 (no wildcard origin; `Authorization` and `X-Cron-Secret` allowed, OPTIONS touches nothing); the stale comment was replaced.

## Tests

`tests/api-auth-gating.test.ts` (254 tests, was 226). Mock now also records `.eq()` filters. Anonymous/non-bearer/forged/inactive/no-profile -> 401/403 with zero (or profile-only) DB access, rep and sales_rep denied on analyzeCall/batchAnalyze/unknown action, managers pass, getMetrics scoping (rep pinned, foreign user_id 403, own user_id allowed, manager filters/org-wide), source no longer contains `isOpenAnalyze`. Completeness scan green (scans `target === 'analyze'` and each `action ===`).

Mutation checks (each reverted): analyze write actions opened to reps -> 3 failures; rep scoping removed -> 1; foreign user_id allowed -> 1; analyze exempted from the gate again -> 25.

### Existing test lines changed (no assertions weakened)

- Removed `'open'` from `type Kind`; the 3 `(OPEN P0)` matrix entries replaced by 4 gated entries (analyzeCall, batchAnalyze, unknown: manager; getMetrics: any).
- The `describe('documented OPEN P0 analyze actions')` block (asserting anonymous access) deleted and replaced by the stricter scoping block; the same behaviours are now covered by the generic anonymous/role tests over the matrix.
- Mock `eq` also pushes to `h.eqs`; `beforeEach` also clears it (recording only).

## Verification (local)

Full `npx vitest run`: 44 files, 1065 tests pass (base 1035). `npx tsc --noEmit` clean, `npm run build` passes, `git diff --check` and secret scan clean (no new secrets, no key usage change; admin client keeps `SUPABASE_SECRET_KEY` precedence). GitNexus unavailable: callers found by grep.

## Still open

- `api/recordings.ts` remains anonymous (separate packet).
- Companion device-token design (per-device bearer, constant-time compare) remains open for recordings/addGSMCall-style device endpoints.
- `batchAnalyze` still upserts without `user_id` and processes arbitrary 20 transcripts (existing behaviour, now manager-only).
- `getMetrics` response shape unchanged for callers who supplied both ids; a manager previously always filtered by both.

## Release note

Ship with #44. Any unknown external caller of `target=analyze` will now get 401.
