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
- **Webhook security** — WooCommerce webhook signature checks fail open; WhatsApp webhook has no signature check
- **Git history cleanup** — old secrets in commit `273ea13` message and earlier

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
