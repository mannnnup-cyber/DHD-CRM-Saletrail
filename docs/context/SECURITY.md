# FollOps — Security Context

## Completed Containment (Verified)

| Step | Commit | Status |
|------|--------|--------|
| Git HEAD secret containment | `6c8b0d7` | Done — `.env.production` untracked, docs sanitized |
| Env-first secret precedence | `f6857da` | Done — Evolution/BrightBean/Resend/IMAP env → DB fallback |
| User-management auth/roles | `cc39569` | Done — JWT + role enforcement, owner/manager gates |
| Server handlers to service-role DB client | `ef1745b` | Done — 9 handlers prefer `SUPABASE_SERVICE_ROLE_KEY` |
| Modern `SUPABASE_SECRET_KEY` path | `2933dbd` | Done — all 11 privileged handlers prefer `SUPABASE_SECRET_KEY` with legacy fallback |
| RLS lockdown (production DB) | 2026-09-07 | Done — 38/38 public tables under RLS, 29 permissive policies dropped |
| Production backup/baseline | 2026-09 | Done — pg_dump trio + REST export + git bundle |
| Account-takeover containment (`api/users.ts`) | `cc39569` | Done — unauth probes 401, rep denial 403, manager allow 200 |

## Open Security Items

### WP-SEC-01 CRM endpoint gating — 2026-12-16 (local, review pending)

`api/contacts.ts`, `api/crm.ts`, `api/tasks.ts` now require a verified session and active profile (`src/lib/api-auth.ts`); owner/manager for mergeContacts, migrate, enrichment and automation toggleRule; wildcard CORS removed. `crm?target=analyze` is now gated too (WP-SEC-03, local branch `fix/analyze-auth`: analyzeCall/batchAnalyze owner/manager, getMetrics session and caller-scoped). STILL OPEN (P0, owner decision): `api/recordings.ts` is anonymous pending a companion device-token design; `crm automation run` fails open if `CRON_SECRET` is unset; `scrapeWebsite` has no private-address SSRF guard beyond the owner/manager gate. Details: `docs/work-packets/planning/WP-SEC-01-API-AUTH-GATING.md`.

### WP-RUNNOW-01 automation run and dismissedBy — 2026-12-18 (local, review pending)

`crm?target=automation&action=run` accepts cron proof (`verifyCron`) or an owner/manager session (`authenticateRequest`); rep/other roles 403, anonymous 401, so the browser needs no CRON_SECRET. A Bearer JWT never matches the secret, so it falls through to the session check. `dismissed_by` is taken from the verified session, never the body. Residual: if `CRON_SECRET` is unset the run stays open (legacy lenient mode, unchanged); set it in production.

### WP-SEC-06 remaining anonymous endpoints - 2026-12-21 (local, review pending)

`sendForwardCommand`, `getForwardStatus`, `getInsights`, `getGSMCalls` in `api/whatsapp.ts` now require a session or a phone-bound device token (`src/lib/device-endpoint-auth.ts`). Forward commands: owner/manager or bound device only, never anonymous, target number validated, issuer recorded server-side. `getGSMCalls`: session only. Reps see only their own phone. Tokenless read calls with a `phone` param tolerated only while `DEVICE_TOKEN_ENFORCE` is off. Target numbers are format-checked only. OPEN OWNER DECISION: whether to restrict premium-rate/international forwarding targets (country-prefix allowlist, or deny device-issued enable to non-local numbers); no denylist has been invented. Parameter arrays/objects are rejected with 400. Details: `docs/work-packets/planning/WP-SEC-06-REMAINING-ANONYMOUS-DEVICE-ENDPOINTS.md`.

### WP-SEC-05 companion device tokens — 2026-12-17 (local, server side, review pending)

`api/recordings.ts` is no longer anonymous: `uploadRecording` takes a per-device bearer token (`src/lib/device-auth.ts`, table `device_tokens`, SHA-256 only, optional phone binding, owner-only create/list/revoke); list/transcript need a session; transcribe needs owner/manager. Companion actions in `api/whatsapp.ts` (`addGSMCall`, `addWhatsAppCall`, `getDeviceCommands`, `ackCommand`) use the same tokens. `DEVICE_TOKEN_ENFORCE=true` (default off) rejects tokenless calls; bad or revoked tokens are always 401. STILL OPEN: companion app must ship with the token (the remaining endpoints are covered by WP-SEC-06). Details: `docs/work-packets/planning/WP-SEC-05-DEVICE-TOKENS.md`.
### AI reply drafts (WP-AI-01) — 2026-12-20

Hardening round 2: Unicode format characters (zero-width, BOM, soft hyphen, bidi) are stripped before matching and in the tripwire; rep draft listing is filtered in the query before the limit; handles (@name) and variant name intros (im/mi name) are redacted. Name redaction is best-effort pattern matching and is part of the owner data-policy decision. Hardening: redaction normalises Unicode/digits and covers spelled emails/digits, suffix-less addresses and scheme-less links, with a fail-closed tripwire; snippets are owner/manager-only, redacted and capped; approve/reject are owner/manager-only; reps see only their drafts; revision-guarded updates (409); flag-off and unauthenticated responses are identical 404s. knownNames are derived server-side (contact name by contactId, caller profile name) plus any supplied names; if no contactId is passed the customer's name is only caught by pattern rules (documented residual). Redaction is best-effort, not a guarantee: free-text identifiers can still pass, so the owner data-policy gate stands. A model provider is an EXTERNAL INTEGRATION. None is wired in code; sending real customer content to a provider remains owner-gated (model, data policy, DPA, cost cap). The feature is OFF unless `FOLLOPS_AI_DRAFTS_ENABLED === 'true'` and stays off until the owner approves. Safeguards: redaction of phones, emails, names, addresses and payment details before any model call (with residual-PII tripwire); grounding only in staff-curated snippets, else hand to human; drafts are stored pending with author=ai; approval binds approver and exact text, edits void approval; no code path sends. Table `ai_reply_drafts` (not applied) has RLS enabled with no policies.

### Email-first Inbox scoped controls — 2026-10-14

New Inbox access requires a fresh verified JWT and active canonical profile;
rep identity additionally requires the exact active legacy UUID and verified
email agreement. Persisted contact assignment filters the database query before
pagination; unassigned/unresolved/foreign messages are denied to reps. All legacy
email actions require owner/manager, closing the old read and mutation bypass.
New privileged paths require SUPABASE_SECRET_KEY. Response projection omits HTML,
AI analysis and arbitrary metadata; plain rendering prevents email HTML execution
and remote image loads. Cache fallback/realtime browser reads are removed.

Live metadata confirmed relevant FK columns and RLS-enabled tables with no
policies. No policies or credentials were changed. Best-effort warm-process
rate limiting and bounded requests are not distributed enforcement. No global
CSP is introduced; this work does not clear every historical Gate B requirement
or the deferred legacy-key P0. Independent review and deployed proof belong to
WP-INBOX-EMAIL-MVP; other channels/AI/autonomous actions remain outside scope.

### Recovery repair on implementation branch (2026-10-13)

The bearer-only forced-password-change cleanup endpoint is replaced by verified
one-time recovery completion: request-scoped anon auth, fixed recovery OTP type,
user-session password update, then active verified-user profile cleanup. The
rewritten endpoint requires the modern `SUPABASE_SECRET_KEY`; no legacy key
fallback or admin password mutation. Client-supplied IDs/types cannot choose the
account. Tokens/passwords/session data are not logged or returned. Independent
QA/Security and live deployment verification are release gates; this statement
does not change the production containment baseline or close the deferred P0.

### P0 — Compromised Legacy Supabase `service_role` Key (Deferred by Owner)

The legacy `SUPABASE_SERVICE_ROLE_KEY` (in public git history since
commit `273ea13`) remains **ENABLED** as a fallback. The owner has
intentionally deferred disabling it.

**When done:** owner disables ONLY the legacy `service_role` key
(not anon/JWT/publishable/sb_secret), then AI runs smoke suite +
old-key invalidation probe. Rollback = re-enable key (instant, no
redeploy).

**Supabase credential remediation is NOT complete until this lands.**

### Other Open Items

- **Steps 7-12 — Rotate remaining compromised credentials:** Evolution, BrightBean, Resend, OpenAI, IMAP/Gmail (verify credential type first)
- **Step 13 — `WC_WEBHOOK_SECRET` + delete junk `app_settings` rows**
- **Step 14 — `CRON_SECRET` + cron header fix** (automation never ran; header check must read `Authorization: Bearer`)
- **Step 16 — Git history rewrite** (LAST; 273ea13 message contains Evolution key; force-push + re-clone; old service_role key invalidation MUST precede or accompany)
- **Stage 2 — Full API auth redesign, `app_settings` migration, staging** (encrypted secret storage decision needed)
- **evolution_user DB role** — role exists with publicly-known password (was in `docker-compose.yml`); disable when authorized
- **Webhook security** — WooCommerce webhook signature checks fail open; WhatsApp webhook has no signature check (WP-WA-01 adds a flag-gated status write from this unauthenticated endpoint: monotonic and match-by-id only, off by default; signature verification must land before enabling in production)
- **Git history cleanup** — old secrets in commit `273ea13` message and earlier

## Automation outbox boundary (WP-AUTO-01)

- `automation_outbox` is the future sending boundary. Automations may only ENQUEUE `pending` rows (`automation_enqueue`); no sender exists, nothing is wired to WhatsApp, email or any provider, and no live sends occur.
- Autonomous AI messaging stays DISABLED and owner-gated. Any future sender must require human approval (`pending` to `approved`), re-check opt-out, human-reply and the kill switch at send time, and be separately Security reviewed and owner authorised.
- Outbox rows can only be created by `automation_enqueue` and only cancelled by plain UPDATE (all other columns must remain unchanged); DELETE/TRUNCATE and owner/postgres-role SQL are outside the guard and acceptable while no sender exists; `approved`/`sent` are reserved for a future approved sender. Payloads capped at 8 KB and must carry no PII or message bodies. The claim hook fails closed when the claim RPC errors with the flag on.
- Owner decision before enabling: `subject_id` columns may hold raw contact/phone/chat ids (service_role only); decide retention/purge or a keyed hash.
- Tables and functions are service_role only (RLS on, no policies, PUBLIC/anon/authenticated revoked). Migration `20261219000100_automation_foundation.sql` is unapplied; the claim hook in `api/crm.ts` is off unless `AUTOMATION_CLAIMS_ENABLED` is exactly `true`.

## RLS State

- All 38 public tables: RLS enabled
- All 29 `USING (true)` policies: dropped
- 16 tables previously had RLS fully disabled — now enforced
- Anonymous reads verified returning no private data
- Anonymous writes verified rejected by RLS
- Rollback file: `dhd-backups/rollback-rls-lockdown-20260907.sql`

## Supabase Credential Precedence (Current)

`SUPABASE_SECRET_KEY` → `SUPABASE_SERVICE_ROLE_KEY` → anon fallback
(where applicable)

## Security-Sensitive Files

- `api/users.ts` — auth + role enforcement (security-sensitive)
- `api/woocommerce-webhook.ts` — public endpoint, needs signature validation
- `api/whatsapp.ts` — webhook receiver, no signature check
- `api/social.ts` — handles BrightBean API key
- `api/email.ts` — IMAP credentials
- `api/settings.ts` — secret storage/masking
- `src/lib/auth.ts` — token helper for Authorization headers
- `.env.production` / `.env.local` — never commit, never print

## Rules

- Never place actual credentials in documentation
- Never print secrets in chat, reports, or work packets
- Never commit `.env` files or production credentials
- Do not rotate credentials without explicit owner authorization
- Security agent may recommend changes but must not autonomously mutate production credentials, RLS, production DB state, or destructive infrastructure

## BrightBean Content Studio - 2026-10-19

Content Studio uses fresh identity/canonical role, workspace membership, provider account allowlist, owner-only approval/external publication commands, SQL fingerprints and duplicate/lease fences. New tables RLS-enabled with no browser grants, functions INVOKER/empty search_path. Full PNG/JPEG validation and ephemeral preview URLs. Default-off writes/AI. Local PostgreSQL tests are not hosted security proof. Existing production dependency graph audit has 30 findings including two critical; no advisories found for new pinned image decoders. See ../BRIGHTBEAN-CONTENT-STUDIO-DELIVERY.md for limitations/UAT/rollback.
