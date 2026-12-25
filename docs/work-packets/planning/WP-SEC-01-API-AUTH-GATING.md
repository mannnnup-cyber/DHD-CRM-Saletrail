# WP-SEC-01 Authentication gating of anonymous CRM endpoints

## Metadata

- **Work Packet ID:** `WP-SEC-01`
- **Title:** Session gate for api/contacts.ts, api/crm.ts, api/tasks.ts
- **Status:** `Review` (local branch `fix/api-auth-gating`, based on F4 head 41487b4; independent security and QA review pending; not self-approved)
- **Priority:** P0
- **Assigned Agent(s):** Backend agent (single implementer)
- **Authorization:** explicit narrow scope from the coordinator: gate existing endpoints with the existing canonical contract; no redesign.

## Objective

Every action of `api/contacts.ts`, `api/crm.ts` and `api/tasks.ts` was anonymous, CORS `*`, using the service-role client (bulk read of up to 5000 contacts, merge, enrichment spend, SSRF via `scrapeWebsite`, task writes). Require a verified Supabase session with an active `user_profiles` row, and owner/manager for spend/SSRF/destructive actions.

## Scope done

1. New `src/lib/api-auth.ts` (`authenticateRequest`, `MANAGER_ROLES`): same contract as `authenticate()` in `api/users.ts` (Bearer -> `auth.getUser` -> active profile -> optional role list), fail-closed 503 on missing config or lookup error. `api/users.ts` is untouched; no new `api/*.ts` file (still 12).
2. Gates run after the OPTIONS check and before any DB access:
   - `contacts`: every action. Owner/manager only: `mergeContacts`, `migrate`, `enrichContacts`, `previewEnrichment`, `enrichLead` (merge/destructive, spend, SSRF). `editIdentity` keeps its own existing owner/manager gate. Unknown actions also require a session.
   - `crm`: every target/action except cron run and `target=analyze` (see open items). Owner/manager only: `automation&action=toggleRule`.
   - `tasks`: GET/POST/PATCH (and the 405 path) require a session.
   - No pre-existing rep privacy rules exist in these handlers (grep: none), so none were widened. Roles in the codebase: owner, manager, sales_rep, rep; any active profile passes the "any user" gate.
3. SPA: `authHeaders()` added to all 24 gated calls in ActionList, App, ContactProfile (10), Contacts, DataContext, Dashboard, LeadImport (2), Reports, Settings (getStatus, toggleRule), Tasks (3), Team. Failures keep each page's existing `!r.ok` handling (no new global 401 flow); a missing/expired token shows the page's existing error state and needs re-login.
4. CORS: removed `Access-Control-Allow-Origin: *` on the three endpoints. All SPA calls are relative same-origin fetches and cron/server callers do not use CORS, so nothing breaks; cross-origin browser pages are now refused. `Authorization` added to allowed headers (`X-Cron-Secret` too on crm).
5. Tests (see below), docs, mutation evidence.

## Not done / open owner questions

- **P0 OPEN: `crm?target=analyze` (analyzeCall, batchAnalyze, getMetrics) left anonymous.** They take `user_id`/`org_id` from the body and write `call_insights` with the service-role client, the shape of a device-facing API. The SPA never calls them and `COMPANION_APP_ROADMAP.md`/INTEGRATIONS only document `api/whatsapp?action=addGSMCall` for the companion, but the companion repo is not available here, so non-use cannot be proven. Needs owner confirmation plus a companion token design (separate packet). Pinned by a test so a change is deliberate.
- **`api/recordings.ts`**: out of scope here; addressed by WP-SEC-05 (per-device tokens, branch `feat/device-token`, review pending). Still open until that ships and enforcement is on.
- **RESOLVED by WP-SEC-03 (see `WP-SEC-03-ANALYZE-AUTH.md`; companion repos proved no caller, analyze now gated). Original note:** `crm?target=analyze` (analyzeCall, batchAnalyze, getMetrics) left anonymous.** They take `user_id`/`org_id` from the body and write `call_insights` with the service-role client, the shape of a device-facing API. The SPA never calls them and `COMPANION_APP_ROADMAP.md`/INTEGRATIONS only document `api/whatsapp?action=addGSMCall` for the companion, but the companion repo is not available here, so non-use cannot be proven. Needs owner confirmation plus a companion token design (separate packet). Pinned by a test so a change is deliberate.
- **P0 OPEN: `api/recordings.ts`** out of scope, unchanged.
- **Cron fails open:** `crm automation run` only checks `CRON_SECRET` when it is configured (`if (configured && secret !== configured)`). Confirm `CRON_SECRET` is set in production; if not, run is anonymous. Unchanged here by instruction. Also the Settings "Run now" button calls it with no secret (allowlisted in the SPA scan test); with `CRON_SECRET` set it already returns 401. Decide whether to send a session-gated manual-run path.
- SSRF guard for `scrapeWebsite` (private/metadata address blocking) is a follow-up; only the owner/manager gate was added.
- `opportunities&action=dismiss` still trusts `dismissedBy` from the body (could be set from the session); follow-up.
- `tasks` has no per-assignee ownership checks (any active user can read/update any task), matching previous behaviour minus anonymity.
- The task named `tests/crm-automation-auth.test.ts` does not exist on this base; cron behaviour is covered by the new cron tests.

## Tests

- `tests/api-auth-gating.test.ts` (new, 226 tests incl. both new files). Real `authenticateRequest`; only the Supabase SDK is faked and records every table/rpc call. Table-driven over 38 entries (every contacts action, bare list/get, unknown action, every crm target/action incl. unknown target, tasks GET/POST/PATCH/DELETE, editIdentity):
  - anonymous / non-bearer / forged token -> 401 and `from`/`rpc` never called (catches: gate placed after DB access, missing gate).
  - inactive profile / user with no profile -> 403, only `user_profiles` touched (catches: `is_active` check removed).
  - rep and sales_rep on owner/manager-only entries -> 403 (catches: role list dropped); owner/manager pass; any active user passes "any" entries; allowed calls demonstrably reach `tasks`/`contacts` tables.
  - cron: wrong/missing secret -> 401 even with a session; correct secret reaches runner with no profile lookup; array-valued query cannot spoof the cron route.
  - open analyze entries pinned as still reachable.
  - completeness: regex scan of handler source fails if an `action ===`/`target ===` string or tasks method has no matrix entry; and that the gate textually precedes any `supabase.from/rpc`.
  - CORS: no wildcard origin, Authorization allowed, preflight touches no DB.
- `tests/spa-api-auth-headers.test.ts` (new): scans `src/` for fetches to the three endpoints and fails if one lacks `authHeaders()` (allowlist: Settings cron run only; stale entries fail). Includes a scanner self-test.
- Mutation evidence (each reverted afterwards): removing the tasks gate -> 21 failures; opening toggleRule to reps -> 1; moving `migrate` out of manager-only -> 1; allowing inactive profiles -> 33; dropping the header in Tasks.tsx -> 1; opening all of crm -> 62.

### Existing tests changed (for reviewer diff)

1. `tests/settings-scope.test.ts`: `src/pages/Settings.tsx` removed from the byte-identical-to-baseline list and replaced by a test that strips exactly the two `authHeaders` insertions (getStatus, toggleRule), asserts each occurs exactly once, and requires the result to equal the baseline byte for byte. Reason: Settings.tsx must send the token. All other lines, including the ungated run call, remain pinned. `src/lib/auth.ts` stays byte-identical.
2. `api/contacts-identity.test.ts`: added a `vi.mock('../src/lib/api-auth.js')` that returns an active owner, since these tests target identity/search logic and previously called the handler anonymously. No assertion changed; the gate itself is covered by the new test.

## Verification (local)

Full `npx vitest run`: 44 files, 1035 tests passing (base 809 in 42 files). `npx tsc --noEmit` clean, `npm run build` passes, `git diff --check` clean. GitNexus unavailable: callers mapped by grep of `src/` for `/api/(contacts|crm|tasks)`. Hosted behaviour untested.

## Release note

Client and server must ship together: a new server with an old cached SPA returns 401 on every call (re-login or hard refresh needed; sessions with no stored token get 401). An old server with a new SPA is harmless. After deploy verify the 09:00 cron `crm?target=automation&action=run` still returns 200 (it uses `x-cron-secret`/`secret`, not a session). No env, credential, RLS or migration change.

## Rollback

Revert the commit; no data change.


## Review outcome (2026-12-16) and release-note corrections

Independent security and QA reviews of `93a1938`: PASS, no blocker.

- **Cron check (corrected):** on this base `api/crm.ts` reads only `x-cron-secret` / `?secret=`, and fails open when `CRON_SECRET` is unset. Vercel cron sends `Authorization: Bearer $CRON_SECRET`, so with the secret set the scheduled run already returns 401 on master. PR #39 adds the Bearer form and #42 makes it fail closed. The post-deploy check is therefore "the 09:00 run returns 200", verified together with #39/#42, not assumed.
- **Settings 'Run now' button** (`Settings.tsx` ~662) sends no credentials: once the cron path is correctly protected it returns 401. Follow-up: a session-authenticated owner/manager route for the button (it is the single allow-listed SPA call).
- **Reps and `enrichLead`/`toggleRule`:** now owner/manager only; confirm with the owner that reps do not need `enrichLead` (`ContactProfile.tsx:234`).
- **`dismiss` trusts `dismissedBy` from the request body** (impersonation of the dismissing user); tasks have no per-assignee checks. Follow-up.
- **Still anonymous (owner decisions):** all of `api/recordings.ts` (`crm?target=analyze` was gated afterwards by WP-SEC-03). WhatsApp and WooCommerce webhook signature validation is a separate P1 not re-verified here. Recommended companion design: per-device bearer token, constant-time compare.
