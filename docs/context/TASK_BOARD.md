# Task Board — FollOps

## WP-SOCIAL-02b — Explicit media upload/attach for imported drafts — 2026-12-15

Review: branch `feat/content-pack-media` (on `feat/content-pack-import` @ `6aaea3e`), local only, not pushed to a PR. Implemented and tested with fake providers; independent QA and security review pending. Release gates unchanged: owner-gated migration, `SOCIAL_PUBLISHING_WRITES_ENABLED`, real-provider UAT (alt/processing unverified).

## WP-SOCIAL-02 — Draft-only content-pack importer — 2026-12-13

Update 2026-12-25: migration made safely repeatable (idempotent + shape-verification DO-blocks + prerequisite check); proven on throwaway PG16 (19 tests, 7 mutation proofs). Still unapplied on hosted; owner-gated.

Review: branch `feat/content-pack-import` (on `feat/content-studio-refresh` @ `e259598`), local only. Implemented and tested (PGlite against real migrations, API, UI); independent QA and security review pending. Remaining owner-gated steps: hosted migration (after WP-SOCIAL-01), WP-SOCIAL-02b media upload (design in the WP file), WP-SOCIAL-03 live publication. See `docs/work-packets/planning/WP-SOCIAL-02-DRAFT-IMPORTER.md`.

## WP-SOCIAL-01 — Content Studio port — 2026-12-13

Review: branch `feat/content-studio-refresh` (draft PR #38) holds BB-01..07 on master `e0c4c55`; tsc, 706 tests and build pass; independent QA and security review PASS with no blocker (pre-apply decisions recorded in `docs/BRIGHTBEAN-CONTENT-STUDIO-DELIVERY.md`, notably user-deletion foreign keys). Migration hardened 2026-12-25: `20261018000100_brightbean_content_studio.sql` is now safely repeatable (additive only; verifier aborts the transaction with a clear error on an incompatible same-named table; real PG16 proof, 24 tests incl. 7 mutation proofs). Still unapplied on hosted. Not merged, migrated or deployed. Next: WP-SOCIAL-02 importer (needs this branch), then owner-gated WP-SOCIAL-03.
## WP-SEC-06 remaining anonymous endpoints - 2026-12-21
IMPLEMENTED LOCALLY (branch `feat/device-endpoints` on PR #49 head ad277dc; no PR, not deployed; Security + QA review pending). Companion patch required before `DEVICE_TOKEN_ENFORCE=true`. Evidence: `docs/work-packets/planning/WP-SEC-06-REMAINING-ANONYMOUS-DEVICE-ENDPOINTS.md`.
## WP-SEC-07 strict cron after Run now — 2026-12-26
IMPLEMENTED LOCALLY (branch `fix/cron-strict-after-runnow` on `fix/run-now-session-auth`; no PR yet). Owner-gated: set `CRON_SECRET` in Vercel production and verify a scheduled run BEFORE merge. Supersedes PR #42. See `docs/work-packets/planning/WP-SEC-07-CRON-STRICT-AFTER-RUNNOW.md`.

## WP-RUNNOW-01 Settings Run now session auth — 2026-12-18
IMPLEMENTED LOCALLY (branch `fix/run-now-session-auth`, on `feat/device-token`; no PR, not deployed; Security + QA review pending). Evidence: `docs/work-packets/planning/WP-RUNNOW-01.md`.

## WP-SEC-05 device tokens (server side) — 2026-12-17
IMPLEMENTED LOCALLY (branch `feat/device-token`, based on `fix/media-proxy-ssrf` a7c7db6; not merged, deployed or migrated; Security + QA review pending): per-device bearer tokens for companion endpoints and `api/recordings.ts`, enforce flag default off, owner-only token management. NEXT: companion-app patch (separate repo branch, owner builds APK), then rollout per the WP. Evidence: `docs/work-packets/planning/WP-SEC-05-DEVICE-TOKENS.md`.

UPDATE 2026-12-24: device_tokens migration rewritten to be safely repeatable (verification block, idempotent statements); still unapplied; real-PG test added (`FOLLOPS_TEST_PG_URL`).

## WP-SEC-04 mediaProxy SSRF — 2026-12-17
IMPLEMENTED LOCALLY (branch `fix/media-proxy-ssrf`, based on `fix/scrape-ssrf-guard` 49912c0; not merged or deployed; Security + QA review pending): `mediaProxy` URL mode relays only URLs exactly equal to a stored `whatsapp_messages.media_url` or on the configured Evolution host, fetched via new `safeFetchMedia` (public IPs, pinned, revalidated redirects, media types, 4.4MB cap). Optional owner flag `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION` (default off) exempts exactly the Evolution host:port. See `docs/work-packets/planning/WP-SEC-04-MEDIAPROXY-SSRF.md`.

## WP-SEC-02 scraper SSRF guard — 2026-12-16
IMPLEMENTED LOCALLY (branch `fix/scrape-ssrf-guard`, based on `fix/api-auth-gating` e5d7b91; not merged or deployed): `src/lib/safe-fetch.ts` used by `scrapeWebsite` (public IPs only, pinned connection, 3 manual redirects, 8s, 1MB, HTML only, generic errors). 1110 tests, tsc, build PASS. Independent security review pending. Follow-up: other user-influenced fetches (whatsapp media URLs) listed in the WP doc. Evidence: `docs/work-packets/planning/WP-SEC-02-SCRAPER-SSRF-GUARD.md`.
## WP-SEC-03 gate crm?target=analyze — 2026-12-17
IMPLEMENTED LOCALLY (branch `fix/analyze-auth`, stacked on `fix/api-auth-gating`; not merged or deployed): analyze requires a session; analyzeCall/batchAnalyze owner/manager; getMetrics caller-scoped. 1065 tests, tsc, build PASS. Independent security and QA review pending. Still open: `api/recordings.ts` and companion device-token design. Evidence: `docs/work-packets/planning/WP-SEC-03-ANALYZE-AUTH.md`.

## WP-SEC-01 API auth gating — 2026-12-16
IMPLEMENTED LOCALLY (branch `fix/api-auth-gating`, based on F4 41487b4; not merged or deployed): session gate on `api/contacts.ts`, `api/crm.ts`, `api/tasks.ts`, owner/manager for merge/migrate/enrichment/toggleRule, SPA sends tokens, wildcard CORS removed. 1035 tests, tsc, build PASS. Independent security and QA review pending. OPEN P0 owner questions: `crm?target=analyze` and `api/recordings.ts` ungated pending companion token design; `CRON_SECRET` must be set (cron run fails open if unset). Evidence: `docs/work-packets/planning/WP-SEC-01-API-AUTH-GATING.md`.

## F4 contact reconciliation — 2026-12-14

IMPLEMENTED / LOCALLY VALIDATED (not merged, deployed or applied anywhere): filter-injection fixes, shared identity resolver with ambiguity results, association preservation. Country-aware phone identity implemented (no cross-country last-10 matches; legacy last-10-only rows go to review). Full 809 tests, tsc, build PASS. Independent QA and security review pending. Owner decisions open: (1) authenticate or disable the unauthenticated `api/contacts.ts` actions incl. `mergeContacts` (CONTACT-001A did this with a UI rewrite, not ported); (2) hosted `security_invoker` view migration (needs backup and approval, not ported); (3) whether to add a persistent duplicate-review queue (new table, owner approval). Evidence: `docs/work-packets/planning/WP-F4-CONTACT-RECONCILIATION.md`.
## WP-WA-01 delivery/read receipts — 2026-12-18

IMPLEMENTED on `feat/wa-receipts` (gated by `WA_RECEIPTS_ENABLED`, off by default; migration `20261218000000_whatsapp_delivery_status.sql` NOT applied). Payload shape verified from Evolution source only; live 2.3.7 unobserved (needs owner-approved controlled test message). Pending: apply migration (owner), webhook authentication decision, wire `delivery_status` into the `messages` read action and UI. See `docs/work-packets/active/WP-WA-01.md`.
## Marketing attribution reporting — 2026-12-19

IMPLEMENTED / LOCALLY VALIDATED (development verification only): WP-SOCIAL-04 reporting slice on `feat/marketing-attribution`; read-only, no migration, no UI. Live acceptance NOT done: needs studio tables migrated, real `social_attributions` evidence and owner confirmation of WooCommerce payment/refund linkage. See `docs/work-packets/planning/WP-SOCIAL-04-ATTRIBUTION-REPORTING.md`.
## Guided flows + AI reply drafts (WP-FLOW-01 / WP-AI-01) — 2026-12-20

Review: libraries, authenticated draft actions and tests implemented locally on `feat/guided-ai-drafts`. Feature OFF by default; no model provider wired; migration not applied; not deployed. Owner decisions pending: model/provider and data policy, snippet content, flow wording, migration apply. Real customer content to a provider remains owner-gated.
## Social media and CRM enhancement roadmap — 2026-12-13

Assessment and planning only; no code, hosted, provider or message change. Unified plan: `docs/context/DEVELOPMENT_ROADMAP.md`. Evidence: `docs/SOCIAL-WACRM-RECONCILIATION-2026-12-13.md`. Master `e0c4c55`.

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| WP-SOCIAL-01 Content Studio refresh onto master | AI | Planned | NEXT. Trial applied BB-01..07 with no source conflicts, tsc clean, 692/701 tests (9 environmental). Draft PR only; no merge. Packet: `docs/work-packets/planning/WP-SOCIAL-01-STUDIO-REFRESH.md` |
| WP-SOCIAL-02 Draft-pack importer | AI | Planned | After 01. Not implemented anywhere today |
| WP-SOCIAL-03 Hosted staging and one live post | Owner+AI | Blocked | Owner: native Postgres connection or verified backup (blocked since Oct 20), exact asset/caption/account/time |
| WP-OPS-01 Response-time and assignment metrics | AI | Planned | Prerequisite for the response-SLA KPI; waits for WhatsApp stability |
| WP-SOCIAL-04 / 06 Funnel attribution; inbox-to-CRM routing | AI | Planned | 04 after SOCIAL-03, OPS-01, F4, F5; 06 after SOCIAL-03, F4 |
| Automation endpoint auth (`api/crm.ts:649-651`) | Owner+AI | Pending | Verified 2026-12-13: open to any caller while `CRON_SECRET` is unset; ignores Vercel's Bearer header. Fix the header check before setting the secret. Same item as Step 14 above |
| WP-WA-01 Evolution delivery/read receipts | AI | Planned | `api/whatsapp.ts:277` ignores ack events; observe payload first |
| WP-AUTO-01, WP-FLOW-01, WP-AI-01 | AI | Planned | WACRM-derived, adapted; human-sent, no auto-send first |
| Close PR #14 (WooCommerce, superseded by #30/#34/#36) | Owner | Pending | Confirm resumable-sync design not needed |
| Decide fate of `docs/state-reconciliation-2026-11-02` | Owner | Pending | Its roadmap is superseded; other files exist only there |
| `resolveContact` unescaped email filter (`api/contacts.ts:27`) | AI | Planned | Fix inside F4 reconciliation; same class as the fixed WooCommerce finding |

## WooCommerce webhook/auth repair — 2026-12-06

Review: strict non-writing WooCommerce setup ping, raw HMAC, fresh owner/manager API access and authenticated UI implemented locally. Full642 tests, TypeScript and build PASS; independent review tracked in `docs/WOOCOMMERCE-WEBHOOK-AUTH-REPAIR.md`. Not pushed or deployed. Hosting Cloudflare403 remains externally blocked; real order sync requires automation/backfill approval. No hosted data or settings changed.

## Label read recovery — 2026-11-25

IMPLEMENTED / LOCALLY VALIDATED: mobile selected-chat label access,
truthful unknown presentation and sanitized read reasons. Not pushed/deployed.
Phone label resync and current logged-out WhatsApp session recovery need the
business phone, presently unavailable. Do not mark full label sync complete from
local tests. Full465 tests, TypeScript, build and2 rendered browser cases PASS;
independent QA/security PASS. Release remains owner-gated. Evidence:
`docs/WHATSAPP-LABEL-READ-RECOVERY.md`.

## WP-AUTO-01 automation foundation — 2026-12-19

IMPLEMENTED LOCALLY (branch `feat/automation-foundation`, no PR): additive unapplied migration (claims, stop signals, kill switch, outbox), `src/lib/automation/` state machine, flag-gated hook in `api/crm.ts` (default off), unit and real-Postgres concurrency tests. No sender, no live sends. Evidence: `docs/work-packets/active/WP-AUTO-01.md`. Owner decisions pending: migration apply, flag, consent/opt-out policy. QA and Security review pending.

## Status Values

Use `Planned`, `In Progress`, `Blocked`, `Review`, or `Done`.

---

## AI Workflow Foundation

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Create AI guard-rail docs | AI | Done | `docs/context/` folder |
| Add root AI operating guide | AI | Done | `AGENTS.md` |
| Add parseable file map | AI | Done | Update when routes/APIs/env vars change |
| Set up GitNexus | AI | Done | Re-run `npx gitnexus analyze` after major changes |
| Set up Context7 | AI | Done | Use before changing framework/library usage |
| Verify build | AI | Done | Re-run after code changes |
| Establish multi-agent development framework | AI | Done | Agent role files, work-packet system, context docs |

---

## Phase 1 — Data Foundation

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| `supabase/v2-contact-links.sql` — contact_id FKs | AI | Done | Applied in Supabase |
| `api/contacts.ts` — identity resolution + REST | AI | Done | resolve, list, get, migrate actions |
| Wire email sync to contacts | AI | Done | Sets contact_id, writes to interactions |
| Wire call logging to contacts | AI | Done | addCall resolves phone, logs to interactions |
| Wire WhatsApp webhook to contacts | AI | Done | Inbound resolves phone, logs to interactions |
| Wire WooCommerce sync to contacts | AI | Done | syncOrders resolves customers, updates stats |
| Migrate leads → contacts (one-time) | Team | Done | Completed via POST /api/contacts?action=migrate |

---

## Phase 2 — Unified Customer Profile

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| `src/pages/Contacts.tsx` list page | AI | Done | Replaces LeadImport as master contact list |
| `src/pages/ContactProfile.tsx` 360° view | AI | Done | Timeline, orders, deals, action bar |
| Cross-link all pages to Contact Profile | AI | Done | Calls, Email, WhatsApp, WooCommerce, Pipeline |
| Inline note creation on timeline | AI | Done | Add note directly in activity timeline |
| Activity type filter tabs on timeline | AI | Done | Filter by call, email, WhatsApp, note |
| Organization hierarchy | AI | Done | Company grouping, parent-child links |
| Enrichment fields | AI | Done | Website, contact preference, timezone, LinkedIn |
| Duplicate detection on import | AI | Done | Checks existing contacts before creating |
| WhatsApp button on contact list | AI | Done | Opens WhatsApp inbox pre-loaded for contact |

---

## Phase 3 — Automation Engine

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| `automation_rules` + `automation_runs` tables | AI | Done | Created in Supabase |
| `api/crm.ts` — automation engine | AI | Done | Runs via daily Vercel cron |
| 11 pipeline automation rules | AI | Done | New leads, WC order status, follow-up cadence |
| Smart channel selector | AI | Done | WhatsApp → Call → Email based on 7-day history |
| Rep assignment via cellular_calls | AI | Done | Last rep who called the contact |
| Automation section in Settings page | AI | Done | View/manage rules |
| `api/tasks.ts` — task CRUD endpoint | AI | Done | GET / POST / PATCH; fixes Supabase browser bug |
| `src/pages/Tasks.tsx` — task management UI | AI | Done | Stats, filters, toggle, add, overdue detection |

---

## Phase 3b — Missed Opportunity Engine

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Opportunity rules in `api/crm.ts` | AI | Done | 6 rules: email, WhatsApp, no-activity, stale deal, missing data |
| `src/components/ActionList.tsx` widget | AI | Done | Surfaces daily actions on Dashboard |
| Replace hardcoded notifications in App.tsx | AI | Done | Wired to live opportunity data |

---

## Phase 4 — AI Enrichment & Lead Import

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Multi-provider AI support (OpenAI + Anthropic) | AI | Done | Both APIs validated in Settings |
| Bulk enrichment in LeadImport | AI | Done | Enriches selected contacts in batch |
| Duplicate detection in import flow | AI | Done | Pre-checks before contact creation |

---

## Phase 4b — Companion Android App

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| `cellular_calls` table | AI | Done | Stores all GSM call records with rep info |
| `devices` table | AI | Done | Tracks registered companion devices |
| `addGSMCall` API action | AI | Done | Receives calls from Android app |
| `getGSMCalls` API action | AI | Done | Paginated call log with filters |
| `getDevices` / `updateDeviceName` actions | AI | Done | Device management |
| GSM calls bridged to interactions | AI | Done | Appears on ContactProfile timeline |
| `src/pages/CompanionApp.tsx` | AI | Done | Setup guide, download, device list, health |
| `src/pages/CallLogs.tsx` full rewrite | AI | Done | GSM + WhatsApp, rep/date/type filters, stats |
| Call log rolling 24h "Last 24h" filter | AI | Done | Fixed UTC midnight edge case |
| Yesterday filter added to call log | AI | Done | 48h-24h window |
| Context-aware empty state in call log | AI | Done | Different message for filter vs no data |
| `api/recordings.ts` | AI | Done | Recording settings support |
| `src/pages/RecordingSettings.tsx` | AI | Done | Call recording configuration |
| Call recording end-to-end (companion) | AI | Done | RecordingUploadWorker + PhoneStateReceiver IDLE hook |
| Android version + brand in sync payload | AI | Done | SyncWorker sends Build.MANUFACTURER, SDK_INT; API stores in devices |
| `supabase/companion-device-info.sql` migration | Team | Planned | Run in Supabase: adds android_version, device_brand to devices |

---

## Phase 5 — Intelligence Dashboard

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Team page with live Supabase data | AI | Done | Real calls, WhatsApp, deals per rep |
| Call log stats panel | AI | Done | Incoming/outgoing/missed/avg duration |
| WhatsApp Evolution API integration | AI | Done | Railway-hosted instance |
| Coaching dashboard skeleton | AI | Done | `src/pages/CoachingDashboard.tsx` |
| Reports with live data | AI | In Progress | Partial — pipeline stats live, revenue pending |
| Full revenue analytics | AI | Planned | Needs Phase 5 rebuild |

---

## Phase 6 — AI Communication Layer

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Anthropic Claude in email analysis | AI | Done | Added alongside OpenAI |
| AI reply drafting in Email Inbox | AI | Planned | Requires API key wired to compose |
| AI WhatsApp draft suggestions | AI | Planned | Match to pipeline stage |
| WhatsApp provider switch UI | AI | Planned | Plan drafted; Green API ↔ Evolution API |

---

## Security — Stage 1 Containment (2026-09)

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Security + architecture baseline audit | AI | Done | P0s: public service-role key, anon-readable DB, users.ts takeover chain, app_settings secrets, fail-open webhooks, dead cron |
| Step 0 — backups + baseline | AI+Owner | Done | pg_dump trio + REST export + git bundle in the Administrator dhd-backups folder (OUTSIDE repo; contains secrets) |
| Step 1 — Git HEAD secret containment | AI | Done | `6c8b0d7`: `.env.production` untracked, docs sanitized, `.gitignore` hardened |
| Step 2 — env-first secret precedence | AI | Done | `f6857da`: Evolution/BrightBean/Resend/IMAP keys env-to-DB fallback |
| Step 3 — users.ts takeover containment | AI | Done (owner-verified via temp-account live tests 2026-09-06) | `cc39569`: JWT + role enforcement; all unauth probes 401, rep denial 403, manager allow 200, changePassword self-service confirmed live |
| Owner: reconnect YouTube in BrightBean Studio | Owner | Pending | Token expired again 2026-09-04 |
| Steps 4-6 — handler flip + RLS lockdown | AI | Done | `ef1745b`: 9 handlers prefer `SUPABASE_SERVICE_ROLE_KEY`; 2026-09-07: RLS enabled on all 38 public tables, all 29 USING(true) policies dropped (16 tables had RLS fully disabled before). Rollback = dhd-backups/rollback-rls-lockdown-20260907.sql |
| New `SUPABASE_SECRET_KEY` path | AI+Owner | Done | `2933dbd`: all 11 privileged handlers prefer `SUPABASE_SECRET_KEY` with legacy fallback; owner created sb_secret key + added to Vercel + redeployed; smoke suite passed on new deployment |
| **P0 (DEFERRED BY OWNER): disable compromised legacy Supabase service_role key + verify invalidation** | Owner+AI | **Deferred** | Legacy `SUPABASE_SERVICE_ROLE_KEY` (in public git history since `273ea13`) remains ENABLED as fallback. Deferral decision 2026-09-07. When done: owner disables ONLY legacy service_role (not anon/JWT/publishable/sb_secret), then AI runs smoke suite + old-key invalidation probe. Rollback = re-enable key (instant, no redeploy). Supabase credential remediation NOT complete until this lands |
| Steps 7-12 — rotate remaining compromised credentials | Owner+AI | Pending | Evolution, BrightBean, Resend, OpenAI, IMAP/Gmail (verify credential type first). Supabase service-role = the deferred P0 above |
| Step 13 — WC_WEBHOOK_SECRET + delete junk app_settings rows | Owner+AI | Pending | No active Woo webhook today (only disabled Make.com) |
| Step 14 — CRON_SECRET + cron header fix | Owner+AI | Review | Header fix done on `fix/automation-endpoint-auth` (draft PR): `run` accepts Bearer via `verifyCron` (lenient). Owner: set `CRON_SECRET` in Vercel, redeploy, confirm 09:00 run, then switch to strict. Rest of `api/crm.ts` still unauthenticated (Stage 2) |
| Step 15 — final probes | AI | Partial | Anon DB reads/writes now blocked (RLS verified); takeover probes 401; re-run full probe set after deferred legacy-key disable + git rewrite |
| Step 16 — git history rewrite (filter-repo) | Owner+AI | Pending | LAST; `273ea13` message contains Evolution key; force-push + re-clone. Old service_role key invalidation MUST precede or accompany this |
| Stage 2 — full API auth redesign, app_settings migration, staging | AI | Pending | Encrypted secret storage decision needed |

## Bugs / Repairs

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Fix pre-existing: WooCommerce REST 403 | AI + Owner | Review | Branch `fix/woocommerce-connector` (local, not pushed/deployed): actionable 401/403 diagnosis, UA + query-credential fallback, URL normalisation, sync no longer silently drops orders, webhook table/raw-body fixes. Live verification pending; owner may still need a new Read key or a store firewall allow-rule |
| Fix pre-existing: Resend outbound (domain verification?) | Owner | Pending | |
| Disable evolution_user DB role | Owner | Pending | Role exists with publicly-known password (was in docker-compose.yml) |
| BrightBean `/accounts/` HTTP 500 | Owner+AI | Done | Read-only check now returns 200; YouTube connection remains separate |
| YouTube BrightBean token expired | Owner | Pending | Reconnect in Studio |
| Automation cron not running | AI | Pending | CRON_SECRET unset + header mismatch |

## Product Development

Unified Inbox email MVP (2026-10-15): Done — read-only email view, bounded
projection, active caller/verified contact-assignment enforcement, and legacy
email bypass closure deployed in PR #7 plus runtime repair PR #8. Independent
QA/security passed; 161 tests/type-check/CI build passed. Hosted synthetic
assignment, pagination, input/access denial and cleanup verification passed.
WhatsApp/social/replies remain outside this release.

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Unified Inbox foundation baseline and next slice | AI | Done | 2026-10-14: existing pure contract/helpers reviewed at 9502f46; synthetic email projection acceptance criteria in WP-INBOX-FOUNDATION. Live activation blocked by caller/data authorization and privacy/schema gates; WhatsApp on hold. No product code added by this review. |
| FollOps rebrand (UI/branding only — no tech identifier changes) | AI | Planned | See BRAND.md; branding may become FollOps, but do NOT rename Git repos, DB tables, API routes, env vars, Supabase/Vercel projects |
| WhatsApp provider switching UI | AI | Planned | Allow switching Green API ↔ Evolution in Settings |
| WooCommerce rep/order association | Team | Planned | WC REST API does not expose admin who created order; need custom meta field |
| WooCommerce DHD custom order statuses sync | AI | Planned | DHD statuses not yet mapped; only pending/completed/cancelled synced |
| Full revenue analytics | AI | Planned | Needs Phase 5 rebuild |
| AI-drafted email reply suggestions | AI | Planned | Requires API key wired to compose |
| AI-drafted WhatsApp message suggestions | AI | Planned | Match to pipeline stage |
| Full Coaching Dashboard data integration | AI | Planned | Real coaching metrics and rep performance data |
| Companion app version bump to 1.1.8 | AI | Done | versionCode 2, versionName 1.1.8 in android/app/build.gradle |
| Supabase RLS policies (least-privilege) | Team | Planned | Define least-privilege table policies for production (after P0 key disabled) |
| Facebook Business Verification | Product Owner | Planned | Required for Meta Cloud API WhatsApp migration |

## UX / Brand

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| FollOps visual design system | AI | Planned | Montserrat headings, Inter body/UI; Navy/Opportunity Gold/Intelligence Blue palette |
| "What should I do next?" screen redesign | AI | Planned | Every important screen should answer this question |
| AI advisor behavior (not reporting engine) | AI | Planned | Eventually AI behaves like a senior business advisor |

## Integrations

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| WooCommerce REST 403 fix | AI + Owner | Review | See Bugs / Repairs. Next: owner-authorised deploy, then Test Connection + Sync Now on production |
| Relax `woo_orders.status` CHECK (allow `on-hold` + DHD custom statuses) | Owner | Planned | Code falls back to the nearest allowed status meanwhile; do not apply without owner authorisation |
| Resend outbound email fix | Owner | Pending | Domain verification? |
| BrightBean `/accounts/` HTTP 500 | Owner+AI | Done | Endpoint verified 200; social message history accessible |
| BrightBean YouTube OAuth reconnect | Owner | Pending | Token expired |
| Evolution API webhook signature checks | AI | Pending | Currently fail open |
| WooCommerce webhook secret (`WC_WEBHOOK_SECRET`) | Owner+AI | Pending | No active webhook today |

## Technical Debt

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Git history rewrite (filter-repo) | Owner+AI | Pending | LAST; `273ea13` message contains Evolution key; force-push + re-clone |
| `evolution_user` DB role disable | Owner | Pending | Publicly-known password |
| Webhook signature enforcement | AI | Pending | WooCommerce fail-open; WhatsApp no check |
| Stale copy: `dhd crm sale trail/` directory | Owner | Known | Never work there — repo is the only live codebase |
| AppContext/DataContext refactor | AI | Deferred | Currently works; high risk if touched |

---

## Password recovery repair — 2026-10-13

Team invitation/reactivation setup links (2026-10-14): Done — passwordless
provisioning, historical UUID preservation, one-time setup emails and pending
delivery retry implemented; 87 tests and independent reviews passed. Actual CRM
setup email delivered; owner completed setup/login; active profile flag cleared.
User-created test account retained. See completed WP-EMAIL-ONBOARDING.

| Task | Owner | Status | Notes |
| --- | --- | --- | --- |
| Fix reset-link completion and prevent bearer-only flag cleanup | AI | Done | Production deployed; live real-token completion/login/replay and independent reviews verified |
| Verify real reset-email delivery and deployed recovery | Owner+AI | Done | Approved recovery-only sender; actual CRM email delivered; owner confirmed form completion; temporary normal account removed |
| WhatsApp reconnection | Owner+AI | Blocked | On hold at owner request; server-management access still needed |

## Work Categories Legend

- **Security** — auth, authorization, RLS, credentials, webhooks, user/customer data, privileged operations
- **Bugs/Repairs** — pre-existing failures, regressions, broken integrations
- **Product Development** — new features, workflow enhancements, AI capabilities
- **UX/Brand** — visual design, branding, usability, accessibility
- **Integrations** — external service connections and their fixes
- **Technical Debt** — cleanup, migration, refactoring, infrastructure

## BrightBean Social Inbox — 2026-10-15

Implementation on feat/brightbean-inbox adds owner/manager list/detail, account
filter, provider cursor pagination, drafts, explicit sends and uncertain retry
reconciliation. All social actions now require active canonical authentication.
PR #10 is deployed as 4595f07. Independent QA/security, all 189 tests, type-check,
build and hosted startup/access-denial checks passed; temporary identity cleanup
was verified. Live owner-browser view remains pending. Real first-page history
is available, but fresh inbound messages and live
customer reply delivery were not exercised. Gmail app-password update remains
an owner blocker; WhatsApp remains on hold. No provider/customer mutation tests.


WP-EMAIL-SYNC-REPAIR (2026-10-16): In Review pending tests and independent QA/security. Server saved credentials replace browser overrides; explicit AI-free manual sync, real saved-login check, truthful persistence count/error notices. Live email import remains a release verification requirement.

## WhatsApp labels and unread — 2026-10-21

Feature branch `feat/whatsapp-labels-unread`: in review. Phone definitions verified
live (nine), compact read-only catalog implemented. Full shared assignments and
filter/chips BLOCKED: Evolution 2.3.7 API omits chat-label associations. Next
provider packet: expose bounded configured-instance chat/label ID projection,
verify initial history plus phone changes, then test assignment readback before
enabling provider writes. Do not create a parallel CRM label catalog.

Personal owner/manager CRM unread receipts implemented; scoped migration remains
UNAPPLIED pending reviewed hosted safeguard/rollout. Historical stored inbound
messages initially count unread until loaded in an open conversation. Reps show
unavailable pending a verified assignment access model. Existing chat statuses,
assignment, calls, provider send/webhooks, email and Social Inbox are preserved.
See active WP-WHATSAPP-LABELS-UNREAD for local test evidence and limitations.

WhatsApp identifier follow-up:23 regression tests pass for mixed/all-unsupported
conversation batches. Existing unsupported conversations no longer poison valid
unread counts; their own count remains explicitly unknown. Production follow-up
verification remains pending. No database/provider changes.

Shared WhatsApp phone labels: In Review. Existing authenticated per-chat provider
GET was verified to expose assignments; the earlier missing bulk projection did
not mean all readback was unavailable. No provider modification is needed.
Demand-loaded associations, one filter, two chips+overflow and gated explicit
single-label operations are implemented on feat/whatsapp-shared-labels. Initial
production gate remains false until live historical readback and independent
review are confirmed. No automated/customer label writes were exercised.

LID label follow-up (2026-10-22): provider assignments live on exact LID identities;
strict direct PN/LID mutation validation is now shared by API and UI. LID payloads
retain the suffix and acknowledgements/readback must match exactly. Null/absent
provider rows remain unknown; no inferred identity merging. Write gate remains
disabled until reviewed live readback. No real label mutations exercised.

WP-INBOX-USABILITY-EMAIL-REFRESH: implementation in review, independent QA/security pending. No hosted contact corrections or provider sync performed by implementation. Automatic mailbox scheduling remains a future packet; current collection is explicit manual import.

WP-INBOX-PARTIAL-SYNC: in review; narrow UI correction for partial manual import failure counts and newest saved-message refresh. No backend/provider changes.


## SECURITY-001A — 2026-10-30

SECURITY-001A settings containment is isolated on fix/security-001a-settings-containment from production b3b55c8. Local verification and independent review are required before commit; publication/deployment remain owner-gated. Full SECURITY-001 callback/device/recording blockers are separate. No hosted changes authorized.


## Independent SECURITY-001 redaction — 2026-11-01

SECURITY-001A is deployed at544ac0e. Independent redaction is locally prepared on fix/security-001-provider-redaction; root final checks/local commit and separate owner release authorization required. Full enforcement remains in separate fix/security-001-final-hardening, blocked by callback/device enrollment and recording prerequisites. No push/deploy/hosted change authorized by this packet.

November1 closeout: security-001-redaction local verification and independent reviews complete; see delivery report. No publication/deployment/hosted mutation.

## F1 release candidate — 2026-11-02

F1 IMPLEMENTED / LOCAL TESTED: 453 tests, TypeScript and production build PASS; independent scoped security/code review PASS. Publication/CI and final browser evidence are tracked in docs/F1-WHATSAPP-MEDIA-INBOX-DELIVERY.md. NOT MERGED / NOT DEPLOYED / NOT PRODUCTION VERIFIED. Next gate: PR review, then separate owner merge/deployment authorization and controlled provider acceptance. Do not duplicate donor work or include unrelated branches.

2026-11-04 follow-up: P2 download propagation corrected; explicit flex growth and committed dimension/lightbox browser assertions added. 455 tests and 25 browser checks PASS; independent follow-up review PASS. Owner granted conditional release authorization. Release remains BLOCKED by Vercel team-access failure and original half-height symptom not reproduced in baseline/F1 fixtures; affected URL/zoom requested. No merge/deploy or hosted changes. See existing delivery report for final evidence and gates.

2026-11-04 screenshot follow-up supersedes those blockers: constrained native ancestor scrolling reproduces 256 px displacement; WhatsApp-only clipping prevents it. Final browser checks 26/26 and independent review PASS. Signed-in Vercel browser verifies the existing Ready production deployment/master path. Release candidate awaits exact-SHA CI/preflight; conditional owner merge/deployment authorization already granted. Other pages, APIs, credentials and hosted data remain unchanged.
