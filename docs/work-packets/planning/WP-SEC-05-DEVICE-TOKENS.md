# WP-SEC-05 Per-device bearer tokens for the Android companion

## Metadata

- **Work Packet ID:** `WP-SEC-05`
- **Title:** Per-device bearer tokens gate the companion-facing endpoints and `api/recordings.ts`
- **Status:** `Review` (local branch `feat/device-token`, based on `fix/media-proxy-ssrf` a7c7db6; server side only. Companion-app patch, Security and QA review pending; not self-approved.)
- **Constraints:** local only; migration NOT applied anywhere; no deploy, no config or credential change; enforcement default OFF.

## Problem

The companion app sends no credentials. `api/recordings.ts` (upload, list, transcript, and the OpenAI-spending transcribe) and the companion actions of `api/whatsapp.ts` (`addGSMCall`, `addWhatsAppCall`, `getDeviceCommands`, `ackCommand`) were fully anonymous. This closes the open P0 from WP-SEC-01 for `api/recordings.ts`.

## Design

- Migration `supabase/migrations/20261217000100_device_tokens.sql` (additive, not applied): `device_tokens(id,label,device_phone,token_hash,token_prefix,created_by,created_at,last_used_at,revoked_at)`, unique hash, RLS on with no policies, browser roles revoked, service_role SELECT/INSERT/UPDATE only (no DELETE); trigger makes revocation one-way and the credential/phone immutable.
- Token: `dht_` + 256 random bits (base64url). Only the SHA-256 is stored; the raw token is returned once by create and never logged.
- `src/lib/device-auth.ts`: `verifyDeviceToken`, `authenticateDevice`, `deviceAuthMode()` (`DEVICE_TOKEN_ENFORCE === 'true'` strictly, default off), phone binding helpers. Hash comparison uses `crypto.timingSafeEqual`; `last_used_at` is updated best-effort and throttled to once a minute.
- Behaviour: valid token proceeds (a phone-bound token must match the request phone, else 403; for `ackCommand` the command's own `device_phone` is checked); invalid, revoked, malformed or user-JWT credential is 401 ALWAYS; no credential is 401 only when enforcing, otherwise allowed with the log line `[device-auth] unauthenticated device call action=<x>` (no phone, IP, token or hash).
- `api/whatsapp.ts`: gate runs once at the top of the handler for the four device actions (before the switch, so pinned case bodies are unchanged; `tests/settings-scope.test.ts` needed no change). `addWhatsAppCall` was added to the list in the brief because the app calls it too.
- `getForwardStatus` is NOT gated: it is used by the web SPA (`Settings.tsx`, no session). The app's `useForwarding.ts` calls it with a relative URL inside the WebView (bundled assets), so it is not a device call. It and `sendForwardCommand` remain anonymous (pre-existing, flagged below).
- `api/recordings.ts`: `uploadRecording` authenticates the device BEFORE parsing the multipart body, binds `device_phone` after parsing (temp file deleted on refusal); `listRecordings` and `getTranscript` need a session (non-managers list only their own user_id and read only transcripts of recordings whose user_id is theirs, 404 otherwise); `processTranscriptions`/`transcribe` need owner or manager. No SPA code calls any recordings action (grep of `src/`), so no `authHeaders()` change was needed.
- Management (no new api file): `deviceTokenCreate` (POST, label and devicePhone both required: every token is phone-bound), `deviceTokenList` (GET), `deviceTokenRevoke` (POST) routed from `api/whatsapp.ts` to `src/lib/device-tokens-admin.ts`, owner only via `authenticateRequest`. List returns prefix, label, phone, timestamps, never hashes. Max 200 active tokens. UI: `src/components/DeviceTokensPanel.tsx` inside the Companion connect card (owners only; renders nothing otherwise).

## Rollout plan

1. Apply the migration (owner) and deploy the server with enforce OFF (default). Nothing changes for existing phones.
2. Owner creates one token per phone, entering that phone's number (required; Calls page, Companion connect, Phone access tokens) and installs the updated app with the token pasted in. Bind the phone as the digits the app stores as its device phone.
3. Watch the logs for `[device-auth] unauthenticated device call`; when the count stays at zero across a full sync cycle (CommandWorker 15 min, SyncWorker 60 min) all phones have migrated.
4. Owner sets `DEVICE_TOKEN_ENFORCE=true` in Vercel and redeploys; verify an old/tokenless call returns 401 and a tokened phone still syncs.
5. Lost phone or leak: revoke in the panel; effective on the next request.
Rollback: unset `DEVICE_TOKEN_ENFORCE`.

## Tests

`tests/device-token-auth.test.ts` (64): valid/invalid/revoked/malformed/JWT/missing x enforce on/off for each of 5 device actions, zero DB touch and no multipart parse on refusal, binding (formats, mismatch, omitted phone, ack of another phone's command, upload temp-file deletion), last_used_at throttle and failure tolerance, timingSafeEqual used, no token/hash/phone in logs, recordings session and manager gates, device token does not open user actions, admin owner-only, raw token once, only hash stored, list has no hash, immediate revocation, validation, cap. `tests/device-tokens-migration.test.ts` (7, PGlite, new devDependency `@electric-sql/pglite` 0.5.10, same version as the studio branch): RLS/no policies/grants, unique hash, format checks, one-way revocation, immutability, FK set null. `tests/provider-redaction*.test.ts` adjusted minimally (session header for listRecordings; runtime copy list gained the three new lib files).
Mutation checks (each failed the suite, then reverted): enforce mode forced off (10 failures), invalid credential accepted in log mode (26), revoked check removed (6), binding check removed (2), recordings manager gate removed (2), timingSafeEqual replaced by `!==` (1), hash projection removed from create response (1), admin opened to managers (1).

## Migration repeatability (2026-12-24)

`20261217000100_device_tokens.sql` is unapplied on hosted, so it was edited in place to be safely repeatable and additive only (no DROP/DELETE/TRUNCATE of data): prerequisite check for `user_profiles`; `CREATE TABLE IF NOT EXISTS`; a verification block that RAISES (whole transaction rolls back, nothing partial) if an existing `device_tokens` lacks the expected columns, types, NOT NULLs, primary key or the hash-format, phone-format, prefix and label checks; `CREATE UNIQUE INDEX IF NOT EXISTS device_tokens_token_hash_key` plus a check that `token_hash` is covered by a plain unique index; `CREATE OR REPLACE FUNCTION device_tokens_guard`; `DROP TRIGGER IF EXISTS device_tokens_guard` (its own trigger) then recreate; idempotent RLS enable and REVOKE/GRANT (service_role SELECT/INSERT/UPDATE only). Note: `device_phone` stays nullable in the schema (format-checked when present); "every token is phone-bound" is enforced by the API at creation, not by the table.

Tests: `tests/device-tokens-migration.test.ts` (PGlite, normal CI) and `tests/device-tokens-migration.pg.test.ts` (real PostgreSQL, skipped unless `FOLLOPS_TEST_PG_URL` is a throwaway superuser URL, e.g. `postgresql://postgres@127.0.0.1:55432/postgres`). The latter covers clean install, three applies, partial states, adoption of a compatible existing table, five incompatible-table failures with no change, missing prerequisite, byte-for-byte row preservation with guard behaviour after reapply, hosted-like role privileges, and 10 mutation proofs. Verified on PostgreSQL 16.15.

## Open items and limits

- Companion-app patch (send `Authorization: Bearer`, Device token setting, warning when unset) is the next step; until then every phone is unauthenticated and logged.
- Anonymous and unchanged: `getForwardStatus` (returns target numbers), `sendForwardCommand` (comment says managers/owners but no check exists), `getGSMCalls`, `getInsights`, `checkVersion`; `crm?target=analyze` (WP-SEC-01). Follow-up WP recommended.
- Tokens are always phone-bound (create requires devicePhone; the DB column stays nullable for legacy rows, where a null-phone token acts for any phone). Token bound to digits must equal the digits the app sends (country-code form matters).
- `api/recordings.ts` has `bodyParser:false`, so JSON actions read `req.body` that Vercel may not populate (pre-existing; actions were already unreliable). Not changed.
- Tokens are bearer secrets stored on the phone (app side, plain app storage unless the app patch says otherwise).

## Follow-ups (not in this packet)

- `getForwardStatus`, `sendForwardCommand`, `getGSMCalls`, `getInsights` are still anonymous.
- Add a token expiry column (`expires_at`) and enforce it in `verifyDeviceToken`.
- `api/recordings.ts` org_id scoping: `listRecordings` trusts a body `org_id`; `getTranscript`/upload are not org-scoped.
- Confirm `api/recordings.ts` prefers `SUPABASE_SECRET_KEY` (it does: `SUPABASE_SECRET_KEY || SUPABASE_SERVICE_ROLE_KEY`) and that Vercel has it set.

## Review fixes (post Security/QA PASS at c7644b0)

`getTranscript` ownership check for non-managers; `devicePhone` required at token creation. Tests: transcript ownership, missing/short/non-string phone rejected. Mutation checks: ownership check removed (1 failure), phone requirement relaxed to optional (1 failure).

`getTranscript` duplicate robustness (PR #48 finding): ownership is resolved first from `audio_recordings` (user_id + call_id); the transcript is then read with `order(generated_at desc, id desc).limit(1).maybeSingle()` so duplicate `call_id` rows cannot error or cross users. Test: duplicate rows, ownership enforced, no error. Mutation check: reverting to `.single()` fails the duplicate test.

Owner/schema question (no change made): nothing under `supabase/migrations` or `supabase/*.sql` defines `call_transcripts` or a unique constraint on `call_id` (table is not created in repo; only `COMPANION_APP_ROADMAP.md` sketches it, with `call_id` as a non-unique FK and no UNIQUE). The hosted schema should be checked read-only to confirm whether `call_transcripts.call_id` is unique. Any constraint or dedupe needs an owner-approved, non-destructive migration.
