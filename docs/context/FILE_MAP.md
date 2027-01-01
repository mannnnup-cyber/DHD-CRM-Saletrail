# File Map — FollOps

Attribution (WP-SOCIAL-04 reporting slice, branch `feat/marketing-attribution`): `src/lib/attribution/index.ts` (pure, tested first/last-touch and verified-net logic), `src/lib/attribution/report.ts` (capped read-only loader), `action=attribution` in `src/lib/inbox/social-server.ts` via `api/social.ts`; tests `src/lib/attribution/index.test.ts`, `tests/attribution-api.test.ts`. Doc: `docs/work-packets/planning/WP-SOCIAL-04-ATTRIBUTION-REPORTING.md`.

Label recovery (local branch, 2026-11-25): `src/components/WhatsAppLabels.tsx`
and `src/pages/WhatsApp.tsx` expose mobile selected-chat controls with the existing
hook. `src/lib/whatsapp/{inbox.ts,phone-labels-server.ts,use-phone-labels.ts}`
project/validate sanitized unknown reasons without changing mutation authority.
`tests/browser/label-regressions.mjs` exports synthetic rendered assertions.
Evidence and limits: `docs/WHATSAPP-LABEL-READ-RECOVERY.md`.

WP-SEC-02 (local branch, 2026-12-16): `src/lib/safe-fetch.ts` SSRF-safe HTML fetch used by `scrapeWebsite`; tests `tests/safe-fetch.test.ts`; see `docs/work-packets/planning/WP-SEC-02-SCRAPER-SSRF-GUARD.md`.

WP-SEC-06 (local branch, 2026-12-21): `src/lib/device-endpoint-auth.ts` gates `sendForwardCommand`, `getForwardStatus`, `getInsights`, `getGSMCalls`; test `tests/device-endpoints-auth.test.ts`.
WP-SEC-07 (local branch, 2026-12-26): strict cron proof in `api/crm.ts` automation run gate; test `tests/cron-strict-after-runnow.test.ts`; see `docs/work-packets/planning/WP-SEC-07-CRON-STRICT-AFTER-RUNNOW.md`.

WP-SEC-05 (local branch, 2026-12-17): `src/lib/device-auth.ts`, `src/lib/device-tokens-admin.ts`, `DeviceTokensPanel.tsx`, migration `20261217000100_device_tokens.sql`; tests `tests/device-token-auth.test.ts`, `tests/device-tokens-migration.test.ts`, `tests/device-tokens-migration.pg.test.ts` (real PG, opt-in); env `DEVICE_TOKEN_ENFORCE`; see `docs/work-packets/planning/WP-SEC-05-DEVICE-TOKENS.md`.

WP-SEC-01 (local branch, 2026-12-16): `src/lib/api-auth.ts` gates api/contacts.ts, api/crm.ts, api/tasks.ts; tests `tests/api-auth-gating.test.ts`, `tests/spa-api-auth-headers.test.ts`; see `docs/work-packets/planning/WP-SEC-01-API-AUTH-GATING.md`.
WP-SEC-01 (local branch, 2026-12-16): `src/lib/api-auth.ts` gates api/contacts.ts, api/crm.ts, api/tasks.ts; tests `tests/api-auth-gating.test.ts`, `tests/spa-api-auth-headers.test.ts`; see `docs/work-packets/planning/WP-SEC-01-API-AUTH-GATING.md`. WP-SEC-03 (local branch, 2026-12-17): crm `target=analyze` gated in api/crm.ts; see `docs/work-packets/planning/WP-SEC-03-ANALYZE-AUTH.md`.

F4 contact reconciliation (local branch, 2026-12-14): `src/lib/contacts/identity.ts` is the one shared contact identity resolver; see `docs/work-packets/planning/WP-F4-CONTACT-RECONCILIATION.md`.

This file explains the key files, folders, routes, dependencies, integrations,
and environment variables in the project. The JSON block is intended to stay
parseable by AI tools and harness systems.

Account setup (2026-10-14): Settings Team invitations call api/users.ts;
passwordless provisioning and one-time setup delivery use the modern secret and
the existing RECOVERY_FROM_EMAIL / RECOVERY_APP_URL settings. Recovery.tsx
accepts mode=setup only for presentation; api/recovery-clear.ts still verifies
the fixed recovery OTP type. Delivery failure exposes pending status for retry.

```json
{
  "project": {
    "name": "FollOps (formerly DHD CRM SalesTrail)",
    "runtime": "React 19 + TypeScript + Vite 7 + Tailwind CSS",
    "deployment": "Vercel (frontend + serverless API)",
    "packageManager": "npm",
    "database": "Supabase (PostgreSQL)",
    "companionApp": "DHD-CRM-Companion (Android, separate repo)",
    "entrypoints": [
      {
        "file": "src/main.tsx",
        "purpose": "Mounts the React application"
      },
      {
        "file": "src/App.tsx",
        "purpose": "App shell, auth gate, header, route table"
      }
    ],
    "criticalNote": "The browser Supabase client in src/lib/supabase.ts falls back to {} if env vars are missing. Never call supabase.from() directly from page components — always use /api/* fetch calls instead. DataContext wraps all supabase calls with .catch(() => []) which silently hides this failure."
  },
  "routes": [
    { "path": "/inbox", "file": "src/pages/UnifiedInbox.tsx", "purpose": "Authenticated read-only saved-email Inbox with bounded plaintext detail, assigned-contact access and date/UUID pagination", "dependsOn": ["api/email.ts", "src/lib/inbox/email.ts", "src/lib/auth.ts"] },
    { "path": "/recovery", "file": "src/pages/Recovery.tsx", "purpose": "Public password recovery outside CRM auth/data providers; fragment token kept in memory and removed from URL; submits password and one-time recovery token to server", "dependsOn": ["api/recovery-clear.ts"] },
    { "path": "/", "file": "src/App.tsx", "purpose": "Redirects to /dashboard" },
    { "path": "/dashboard", "file": "src/pages/Dashboard.tsx", "purpose": "Main CRM analytics dashboard with ActionList widget", "dependsOn": ["src/context/AppContext.tsx", "src/components/ActionList.tsx"] },
    { "path": "/contacts", "file": "src/pages/Contacts.tsx", "purpose": "Master contact list with search, filters, WhatsApp button, status badge", "dependsOn": ["src/context/AppContext.tsx", "api/contacts.ts"] },
    { "path": "/contacts/:id", "file": "src/pages/ContactProfile.tsx", "purpose": "360° contact view: header, activity timeline, WooCommerce orders, deals, action bar", "dependsOn": ["api/contacts.ts", "api/whatsapp.ts", "api/woocommerce.ts"] },
    { "path": "/calls", "file": "src/pages/CallLogs.tsx", "purpose": "GSM + WhatsApp call history. Rep filter, date filter, type filter, paginated, stats bar", "dependsOn": ["api/whatsapp.ts"] },
    { "path": "/tasks", "file": "src/pages/Tasks.tsx", "purpose": "Task management: stats, filters, complete toggle, add task modal", "dependsOn": ["api/tasks.ts"], "note": "Uses fetch('/api/tasks') — NOT supabase.from(). Direct Supabase client is broken in browser." },
    { "path": "/pipeline", "file": "src/pages/Pipeline.tsx", "purpose": "Sales deal pipeline (kanban)", "dependsOn": ["src/context/AppContext.tsx", "src/data/constants.ts"] },
    { "path": "/quotes", "file": "src/pages/Quotes.tsx", "purpose": "Quote generation, Approve/Decline/Convert to Invoice", "dependsOn": ["src/context/AppContext.tsx"] },
    { "path": "/invoices", "file": "src/pages/Invoices.tsx", "purpose": "Invoice management, Mark Paid, overdue detection", "dependsOn": ["src/context/AppContext.tsx"] },
    { "path": "/leads", "file": "src/pages/LeadImport.tsx", "purpose": "Lead import with duplicate detection, AI enrichment, bulk enrichment", "dependsOn": ["src/context/AppContext.tsx", "api/contacts.ts"] },
    { "path": "/social", "file": "src/pages/SocialMedia.tsx", "purpose": "Social media management via BrightBean Studio", "dependsOn": ["api/social.ts"] },
    { "path": "/whatsapp", "file": "src/pages/WhatsApp.tsx", "purpose": "WhatsApp inbox. Contact pre-load via localStorage key dhd_wa_open_contact", "dependsOn": ["api/whatsapp.ts", "src/context/AppContext.tsx"] },
    { "path": "/email", "file": "src/pages/EmailInbox.tsx", "purpose": "Owner/manager-only legacy email management; authenticated API calls, no browser realtime or local email cache fallback", "dependsOn": ["api/email.ts", "src/context/AppContext.tsx", "src/lib/auth.ts"] },
    { "path": "/woocommerce", "file": "src/pages/WooCommerce.tsx", "purpose": "WooCommerce order and customer sync UI", "dependsOn": ["api/woocommerce.ts", "src/context/AppContext.tsx"] },
    { "path": "/companion", "file": "src/pages/CompanionApp.tsx", "purpose": "Companion Android app: setup guide, download link, device list, version check, health status", "dependsOn": ["api/whatsapp.ts"] },
    { "path": "/call-sync", "file": "src/pages/CallSync.tsx", "purpose": "Legacy Google Sheets / MacroDroid call sync workflow documentation", "dependsOn": ["src/context/AppContext.tsx"] },
    { "path": "/coaching", "file": "src/pages/CoachingDashboard.tsx", "purpose": "Coaching dashboard (skeleton — data integration pending)", "dependsOn": ["src/context/AppContext.tsx"] },
    { "path": "/recording-settings", "file": "src/pages/RecordingSettings.tsx", "purpose": "Call recording configuration", "dependsOn": ["api/recordings.ts"] },
    { "path": "/templates", "file": "src/pages/Templates.tsx", "purpose": "Message template management", "dependsOn": ["src/context/AppContext.tsx"] },
    { "path": "/team", "file": "src/pages/Team.tsx", "purpose": "Manager-only team view with live Supabase data: calls, WhatsApp, deals per rep", "dependsOn": ["api/crm.ts", "api/users.ts"] },
    { "path": "/reports", "file": "src/pages/Reports.tsx", "purpose": "CRM reporting and performance metrics (partially live data)", "dependsOn": ["src/context/AppContext.tsx"] },
    { "path": "/holidays", "file": "src/pages/Holidays.tsx", "purpose": "Jamaica holiday configuration", "dependsOn": ["src/context/AppContext.tsx"] },
    { "path": "/settings", "file": "src/pages/Settings.tsx", "purpose": "Integration settings: WhatsApp providers, WooCommerce, email (IMAP), AI API keys, automation rules", "dependsOn": ["api/settings.ts", "api/whatsapp.ts", "api/crm.ts"] },
    { "path": "/docs", "file": "src/pages/Documentation.tsx", "purpose": "In-app technical and user documentation", "dependsOn": [] }
  ],
  "components": [
    { "name": "Sidebar", "file": "src/components/Sidebar.tsx", "purpose": "Navigation, route labels, role-based section filtering, logout", "dependsOn": ["src/context/AppContext.tsx", "lucide-react"] },
    { "name": "ActionList", "file": "src/components/ActionList.tsx", "purpose": "Daily missed-opportunity action list widget shown on Dashboard", "dependsOn": ["api/crm.ts"] },
    { "name": "CompanionConnect", "file": "src/components/CompanionConnect.tsx", "purpose": "Compact companion app connection status widget", "dependsOn": ["api/whatsapp.ts"] },
    { "name": "ContactModal", "file": "src/components/ContactModal.tsx", "purpose": "Quick-view contact detail modal", "dependsOn": ["src/context/AppContext.tsx"] }
  ],
  "context": [
    { "name": "AppContext (thin shell)", "file": "src/context/AppContext.tsx", "purpose": "Stacks AuthContext, SyncContext, DataContext. Re-exports useApp() for backward compatibility.", "dependsOn": ["src/context/AuthContext.tsx", "src/context/SyncContext.tsx", "src/context/DataContext.tsx"] },
    { "name": "AuthContext", "file": "src/context/AuthContext.tsx", "purpose": "Demo user list, login, logout. Swap point for Supabase Auth later.", "dependsOn": [] },
    { "name": "SyncContext", "file": "src/context/SyncContext.tsx", "purpose": "Synced calls from companion app, Supabase connection flag, call conversion helpers.", "dependsOn": ["src/lib/supabase.ts"] },
    { "name": "DataContext", "file": "src/context/DataContext.tsx", "purpose": "All CRM state, localStorage persistence, Supabase startup load, all mutations. Uses supabase.from() with .catch(() => []) — failures are silent.", "dependsOn": ["src/data/types.ts", "src/data/store.ts", "src/lib/supabase.ts"], "storageKeys": ["dhd_salestrail_state", "dhd_synced_calls"] }
  ],
  "apiEndpoints": [
    { "file": "api/recovery-clear.ts", "purpose": "POST-only recovery completion: request-scoped anon client verifies recovery OTP, updates password in recovered session, then clears active verified user's forced-change flag; rejects bearer-only cleanup; reports partial cleanup failure without exposing secrets", "risk": "One-time recovery token authorization and password update; no admin password mutation" },
    { "file": "api/crm.ts", "purpose": "Core CRM engine: automation runner (cron), opportunity/action-list rules, team statistics endpoint", "actions": ["runAutomation (cron proof or owner/manager session)", "opportunities (dismiss records session user)", "teamStats"], "risk": "Automation logic creates tasks in Supabase; changes here affect daily pipeline execution" },
    { "file": "api/crm.ts", "purpose": "Core CRM engine: automation runner (cron), opportunity/action-list rules, team statistics endpoint", "actions": ["runAutomation (cron)", "opportunities", "teamStats", "ops/responseTimes (WP-OPS-01, GET, owner/manager session, read-only)"], "risk": "Automation logic creates tasks in Supabase; changes here affect daily pipeline execution" },
    { "file": "api/tasks.ts", "purpose": "Task CRUD: GET (list with contact+rep name joins), POST (create), PATCH (update/toggle complete)", "actions": ["GET /api/tasks", "POST /api/tasks", "PATCH /api/tasks"], "note": "Created because browser Supabase client is broken — Tasks.tsx must use this endpoint" },
    { "file": "api/contacts.ts", "purpose": "Contact identity resolution (shared helper; 409 ambiguous), list, get by id, migrate leads, parameterised search/searchOrders (no .or() interpolation). Every action requires a session (WP-SEC-01); owner/manager only for mergeContacts, migrate, enrichment", "actions": ["list", "get", "resolve", "migrate", "search", "searchOrders"] },
    { "file": "src/lib/safe-fetch.ts", "purpose": "WP-SEC-02 safeFetchHtml + WP-SEC-04 safeFetchMedia: SSRF-safe fetch (public IPs only, DNS-pinned connection, manual redirects max 3, generic errors; HTML 8s/1MB or media 20s/4.4MB; optional exact internal host:port exception); used by api/contacts.ts scrapeWebsite and src/lib/whatsapp/media-server.ts proxyMediaUrl", "dependsOn": [] },
    { "file": "src/lib/device-endpoint-auth.ts", "purpose": "WP-SEC-06 gate for sendForwardCommand/getForwardStatus/getInsights/getGSMCalls (session roles or phone-bound device token; anonymous never for forward command or GSM calls)" },
    { "file": "src/lib/device-auth.ts", "purpose": "WP-SEC-05 per-device bearer token verification (SHA-256 lookup, timingSafeEqual, revoked/phone-bound checks), deviceAuthMode() from DEVICE_TOKEN_ENFORCE === 'true' (default off), gate for api/whatsapp.ts companion actions" },
    { "file": "src/lib/device-tokens-admin.ts", "purpose": "WP-SEC-05 owner-only deviceTokenCreate/List/Revoke, routed from api/whatsapp.ts; raw token returned once, never hashes" },
    { "file": "src/components/DeviceTokensPanel.tsx", "purpose": "WP-SEC-05 owner UI inside CompanionConnect to create, copy-once, list and revoke phone tokens" },
    { "file": "supabase/migrations/20261217000100_device_tokens.sql", "purpose": "WP-SEC-05 additive, repeatable device_tokens table with compatibility verification (RLS, no policies, service_role only); NOT applied" },
    { "file": "tests/device-tokens-migration.pg.test.ts", "purpose": "WP-SEC-05 real PostgreSQL migration tests (repeat, partial, incompatible, privileges, mutations); skipped unless FOLLOPS_TEST_PG_URL" },
    { "file": "src/lib/api-auth.ts", "purpose": "WP-SEC-01 shared session gate authenticateRequest(req,res,roles?) for api/contacts.ts, api/crm.ts, api/tasks.ts (Bearer -> getUser -> active user_profiles -> optional roles); api/users.ts keeps its own copy", "dependsOn": [] },
    { "file": "src/lib/contacts/identity.ts", "purpose": "WP-F4 single identity resolver shared by WhatsApp, email, WooCommerce, GSM and /api/contacts: parameterised exact lookups, last-10-digit phone identity, phoneFromChatId (no LID/group), ambiguous/error outcomes, in-process creation lock, never merges", "dependsOn": [] },
    { "file": "src/lib/contacts/fake-contacts.ts", "purpose": "Test-only PostgREST-like contacts fake (throws on .or()); no production importer" },
    { "file": "api/whatsapp.ts", "purpose": "WhatsApp: inbox, send, webhook (Green API + Evolution API), GSM call sync, device management", "actions": ["send", "getMessages", "getAllCalls", "addGSMCall", "getGSMCalls", "getDevices", "updateDeviceName", "addWhatsAppCall", "getLatestRelease", "checkVersion"], "risk": "Handles private customer messaging data; supports two provider formats (Green API + Evolution API)" },
    { "file": "api/woocommerce.ts", "purpose": "WooCommerce: order/customer sync, product fetch, order list", "actions": ["orders", "customers", "products", "syncOrders (per_page, page, max_pages)", "test", "configured"], "envVariables": ["WC_STORE_URL", "WC_CONSUMER_KEY", "WC_CONSUMER_SECRET"], "dependsOn": ["src/lib/woocommerce/orders.ts", "src/lib/woocommerce/persist.ts"], "risk": "Credentials and third-party API; syncOrders modifies contacts and woo_orders tables; endpoint is unauthenticated with CORS * (Stage 2 API auth)" },
    { "file": "api/woocommerce-webhook.ts", "purpose": "Dedicated WooCommerce webhook receiver: raw-body HMAC verification (bodyParser disabled), save-time ping ack, order.created/order.updated upsert into woo_orders", "envVariables": ["WC_WEBHOOK_SECRET"], "dependsOn": ["src/lib/webhook-security.ts", "src/lib/woocommerce/persist.ts"], "risk": "Public endpoint — fail-closed HMAC; security-sensitive" },
    { "file": "src/lib/woocommerce/orders.ts", "purpose": "Pure WooCommerce helpers: store-URL normalisation, order→woo_orders row mapping, status fallback, REST failure classification (key vs permission vs firewall)", "risk": "Low — no I/O" },
    { "file": "src/lib/woocommerce/persist.ts", "purpose": "Server-side contact resolution, woo_orders upsert with CHECK-constraint status fallback, per-contact stats refresh, time-budgeted batch sync", "risk": "Writes contacts and woo_orders using the server Supabase client passed in by callers" },
    { "file": "supabase/migrations/20261018000100_brightbean_content_studio.sql", "purpose": "Content Studio schema (13 social_* tables, 6 functions); safely repeatable: idempotent DDL plus per-table verification that raises on an incompatible existing table; unapplied on hosted" },
    { "file": "tests/content-studio-migration-repeatable.pg.test.ts", "purpose": "Real PostgreSQL proof of migration repeatability, incompatible-object rejection, data preservation and mutation proofs; skipped unless FOLLOPS_TEST_PG_URL" },
    { "file": "api/whatsapp.ts (AI draft actions)", "purpose": "Delegates aiDraftCreate/aiDraftList/aiDraftEdit/aiDraftApprove/aiDraftReject to src/lib/ai-drafts/server.ts. DRAFT ONLY: approval records approver + exact text; nothing is sent.", "envVariables": ["FOLLOPS_AI_DRAFTS_ENABLED (must equal \"true\"; default off)"], "risk": "Model provider is an external integration; none wired. Owner-gated." },
    { "file": "api/social.ts", "purpose": "BrightBean Studio REST API proxy: social media accounts, workspace status, per-account analytics", "actions": ["status (default)", "accounts", "analytics"], "envVariables": ["BRIGHTBEAN_API_KEY", "BRIGHTBEAN_API_URL (optional, defaults to https://studio.brightbean.xyz/api/v1)"], "note": "API key is read from the app_settings table (setting_key BRIGHTBEAN_API_KEY, password type — masked in the Settings UI) with the env var as fallback; DB wins over env. Returns { success: true, configured: false } when no key is set so the UI can show the setup guide." },
    { "file": "api/social.ts", "purpose": "BrightBean Studio REST API proxy: social media accounts, workspace status, per-account analytics", "actions": ["status (default)", "accounts", "analytics", "attribution (read-only report, owner/manager, no provider call)"], "envVariables": ["BRIGHTBEAN_API_KEY", "BRIGHTBEAN_API_URL (optional, defaults to https://studio.brightbean.xyz/api/v1)"], "note": "API key is read from the app_settings table (setting_key BRIGHTBEAN_API_KEY, password type — masked in the Settings UI) with the env var as fallback; DB wins over env. Returns { success: true, configured: false } when no key is set so the UI can show the setup guide." },
    { "file": "api/settings.ts", "purpose": "Read/write app_settings table; masks password-type settings on read", "envVariables": ["SUPABASE_PROJECT_URL", "SUPABASE_ANON_KEY"], "risk": "Handles secret storage and masking — never return raw password values" },
    { "file": "api/email.ts", "purpose": "All email actions authenticated. inbox is read-only with owner/manager shared access or verified rep contact assignment. Legacy management actions owner/manager only with explicit mutation methods.", "dependsOn": ["src/lib/inbox/email-server.ts", "src/lib/inbox/email.ts", "src/lib/inbox/normalize-email.ts"], "risk": "Email credentials, message privacy, IMAP library behavior" },
    { "file": "api/users.ts", "purpose": "Supabase auth + user management. login/refresh public (return accessToken). setupStatus public boolean. ALL other actions require Authorization: Bearer access token verified server-side; role loaded from user_profiles. owner/manager: list, invite, update, remove, resetPassword, listDevices, linkDevice. teamDirectory: any authenticated user (id+name). changePassword: self-service via token identity. createOwner: public only while zero owners exist. Temp passwords NEVER returned in responses.", "dependsOn": ["user_profiles Supabase table", "Supabase Auth admin API"] },
    { "file": "api/recordings.ts", "purpose": "Call recording settings and management" }
  ],
  "libraries": [
    { "file": "src/lib/ops/response-time.ts", "purpose": "WP-OPS-01 pure response-time and assignment measurement (first response, response, business-hours clock, SLA, assignment delay); unknown stays unknown", "tests": ["tests/ops-response-time.test.ts"] },
    { "file": "src/lib/ops/response-report.ts", "purpose": "WP-OPS-01 read-only report handler dispatched from api/crm.ts target=ops action=responseTimes; owner/manager session via canonical authenticate pattern (swap to src/lib/api-auth.ts once WP-SEC-01 lands); reads whatsapp_messages and whatsapp_chats only", "risk": "Read-only; bounded 90-day window and 20,000 rows" },
    { "file": "src/lib/automation/{state,client,index}.ts", "purpose": "WP-AUTO-01 pure claim/stop-condition/outbox state machine and thin RPC wrappers for automation_claim_run / automation_finish_run / automation_enqueue. Enqueue only; no sender, no network. Used by api/crm.ts fireTask behind AUTOMATION_CLAIMS_ENABLED === 'true' (default off)." },
    { "file": "src/lib/guided/flow.ts", "purpose": "Pure deterministic guided-conversation state machine (quote intake pilot); suggests text/quick replies only, never sends" },
    { "file": "src/lib/ai-drafts/*.ts", "purpose": "Pure libs: redact (PII removal before any model call), ground (staff snippet retrieval), draft (injected model client, handoff when ungrounded), approval (pending/approved text-bound), config (flag), server (authenticated action handler)" },
    { "file": "supabase/migrations/20261220000000_ai_reply_drafts.sql", "purpose": "Additive ai_reply_drafts table, RLS on/no policies. NOT APPLIED; owner-gated." },
    { "file": "src/lib/supabase.ts", "purpose": "Supabase client, database types, db helper methods. Browser client falls back to {} if env vars missing.", "envVariables": ["VITE_SUPABASE_URL", "VITE_SUPABASE_ANON_KEY"], "warning": "Never call supabase.from() directly from page components. All Supabase queries must go through /api/* endpoints or use DataContext which wraps with .catch(() => [])." },
    { "file": "src/lib/supabase-service.ts", "purpose": "Additional Supabase service layer" },
    { "file": "src/lib/auth.ts", "purpose": "getAccessToken()/authHeaders() - reads persisted Supabase access token (localStorage dhd_auth) for Authorization: Bearer headers on authenticated API calls" },
    { "file": "src/lib/whatsapp/receipts.ts", "purpose": "WP-WA-01: parse Evolution messages.update, pure monotonic status reducer (sent<delivered<read, failed explicit), compare-and-set apply to whatsapp_messages.delivery_status", "envVariables": ["WA_RECEIPTS_ENABLED"], "risk": "Fed by an unauthenticated webhook; off unless WA_RECEIPTS_ENABLED=1" },
    { "file": "src/utils/cn.ts", "purpose": "Class name merge utility (clsx/twMerge)" }
  ],
  "database": [
    { "table": "automation_run_claims / automation_outbox / automation_stop_signals / automation_controls", "purpose": "WP-AUTO-01 (migration 20261219000100, NOT APPLIED): unique claim per rule+subject+window, transactional outbox (future sending boundary), stop signals (opt_out, human_reply) and kill switch. RLS on, service_role only." },
    { "table": "contacts", "purpose": "Master customer record. All other tables link here via contact_id FK." },
    { "table": "interactions", "purpose": "Unified activity log: calls, emails, WhatsApp messages, notes, all linked to contacts." },
    { "table": "cellular_calls", "purpose": "GSM call records synced from Android companion app. Includes rep_phone, rep_name, rep_id, call_type, duration." },
    { "table": "devices", "purpose": "Registered companion devices. phone_number is the filter key for call log rep filter." },
    { "table": "whatsapp_messages", "purpose": "WhatsApp conversation messages. Supports Green API and Evolution API providers." },
    { "table": "woo_orders", "purpose": "WooCommerce order snapshot. status CHECK allows: pending, processing, completed, cancelled, refunded, failed. on-hold/custom DHD statuses are stored as the nearest allowed value until the constraint is relaxed (owner-gated). created_at/updated_at are the WooCommerce dates." },
    { "table": "tasks", "purpose": "CRM tasks and follow-ups. Created by automation engine or manually. Columns: title, description, due_date, completed, priority, contact_id, assigned_to." },
    { "table": "automation_rules", "purpose": "Pipeline automation rule definitions: trigger_type, conditions, actions, priority, active flag." },
    { "table": "automation_runs", "purpose": "Log of automation executions. Prevents duplicate task creation for same entity." },
    { "table": "app_settings", "purpose": "Persistent app configuration (WhatsApp providers, API keys, integration config). Passwords masked on read." },
    { "table": "user_profiles", "purpose": "CRM user profiles linked to Supabase auth users. Used for rep assignment." },
    { "file": "supabase/schema.sql", "purpose": "Primary database schema" },
    { "file": "supabase/email_schema.sql", "purpose": "Email and app_settings schema" }
  ],
  "configuration": [
    { "file": "tests/wa-receipts-handler.test.ts", "purpose": "WP-WA-01 actual handler wiring: inert by default, gated receipt path, upsert path untouched" },
    { "file": "src/lib/whatsapp/receipts.test.ts", "purpose": "WP-WA-01 parser, reducer (monotonic, idempotent, failed), compare-and-set apply" },
    { "file": "tests/recovery-email.test.ts", "purpose": "Actual reset initiation handler tests: owner/manager role checks, trusted fragment link generation, and sanitized delivery failures" },
    { "file": "tests/recovery-clean.test.ts", "purpose": "Actual recovery completion handler tests: one-time token verification, password update prerequisite, same-user active profile cleanup, sanitized failures, and session isolation" },
    { "file": "tests/recovery-page.test.tsx", "purpose": "React DOM recovery form and public-route tests using jsdom; tests actual user interactions and fetch requests" },
    { "file": "package.json", "purpose": "NPM scripts, runtime dependencies, dev dependencies" },
    { "file": "vite.config.ts", "purpose": "Vite build configuration" },
    { "file": "tsconfig.json", "purpose": "TypeScript compiler configuration" },
    { "file": "vercel.json", "purpose": "Vercel deployment config. Includes daily cron at 9am for automation engine." },
    { "file": ".env.example", "purpose": "Documented environment variable names — no real secrets" },
    { "file": "CLAUDE.md", "purpose": "AI agent operating instructions: GitNexus workflow, impact analysis rules, never-do list" },
    { "file": "AGENTS.md", "purpose": "Root AI agent guide (alias of CLAUDE.md content for non-Claude agents)" }
  ],
  "documentation": [
    { "file": "docs/work-packets/active/WP-OPS-01.md", "purpose": "WP-OPS-01 definitions, evidence boundary, development verification vs live operational acceptance" },
    { "file": "docs/context/PRODUCT.md", "purpose": "FollOps product context, philosophy, workflows, capabilities, terminology, principles" },
    { "file": "docs/context/ARCHITECTURE.md", "purpose": "System structure, data flow, integrations, risk areas" },
    { "file": "docs/context/FILE_MAP.md", "purpose": "Human and machine-readable map of routes, files, APIs, tables, env vars" },
    { "file": "docs/context/SECURITY.md", "purpose": "Security containment state, open items, credential precedence, RLS state" },
    { "file": "docs/context/COMMENTING_STANDARD.md", "purpose": "Commenting and documentation expectations for code and AI agents" },
    { "file": "docs/context/TASK_BOARD.md", "purpose": "Current task status, owners, blockers, next steps" },
    { "file": "docs/context/MILESTONES.md", "purpose": "Project phases and delivery status" },
    { "file": "docs/context/CHANGELOG.md", "purpose": "Major updates, fixes, decisions, completed changes — newest first" },
    { "file": "docs/context/PROMPT_TEMPLATE.md", "purpose": "Reusable structured prompt format for AI-assisted coding tasks" },
    { "file": "docs/context/INTEGRATIONS.md", "purpose": "Integration architecture/status for all external services" },
    { "file": "docs/context/BRAND.md", "purpose": "Approved FollOps brand direction for future implementation" },
    { "file": "docs/context/DECISIONS.md", "purpose": "Append-only architectural/product decision log" },
    { "file": "docs/context/DEVELOPMENT_ROADMAP.md", "purpose": "Unified development roadmap: reliability, social, WACRM-derived packets, sequence and owner decisions" },
    { "file": "docs/SOCIAL-WACRM-RECONCILIATION-2026-12-13.md", "purpose": "Evidence reconciliation: development status, social gaps, WACRM evaluation" },
    { "file": "docs/work-packets/planning/WP-SOCIAL-01-STUDIO-REFRESH.md", "purpose": "Planned packet: refresh Content Studio onto current master" }
  ],
  "tooling": [
    { "name": "jsdom", "purpose": "Development-only DOM environment for behavioral recovery UI tests; no application runtime dependency" },
    { "name": "GitNexus", "purpose": "Codebase indexing and dependency tracing. Run npx gitnexus analyze after major changes.", "setupCommands": ["npx gitnexus analyze --skip-agents-md", "npx gitnexus setup"] },
    { "name": "Context7", "purpose": "Up-to-date library and API documentation for AI-assisted development", "setupCommands": ["npx ctx7 setup"] }
  ],
  "environmentVariables": {
    "frontend": [
      { "key": "VITE_SUPABASE_URL", "purpose": "Supabase project URL" },
      { "key": "VITE_SUPABASE_ANON_KEY", "purpose": "Supabase anon/public key" }
    ],
    "serverside": [
      { "key": "AUTOMATION_CLAIMS_ENABLED", "purpose": "WP-AUTO-01 flag; only the exact string true makes api/crm.ts fireTask claim runs via automation_claim_run. Default off. Requires migration 20261219000100 applied." },
      { "key": "RECOVERY_FROM_EMAIL", "purpose": "Recovery-only sender with a verified Resend domain; env first, app_settings fallback; does not change other mail senders" },
      { "key": "RECOVERY_APP_URL", "purpose": "Trusted public HTTPS recovery-link origin; defaults to public CRM alias, never request host or protected generated Vercel URL" },
      { "key": "SUPABASE_PROJECT_URL", "purpose": "Supabase URL for API handlers" },
      { "key": "SUPABASE_ANON_KEY", "purpose": "Supabase anon key for API handlers" },
      { "key": "SUPABASE_SECRET_KEY", "purpose": "Preferred privileged Supabase credential (server-side only)" },
      { "key": "SUPABASE_SERVICE_ROLE_KEY", "purpose": "Legacy privileged Supabase credential (fallback — P0 open item: disable)" },
      { "key": "WC_STORE_URL", "purpose": "WooCommerce store base URL" },
      { "key": "WC_CONSUMER_KEY", "purpose": "WooCommerce REST API consumer key" },
      { "key": "WC_CONSUMER_SECRET", "purpose": "WooCommerce REST API consumer secret" },
      { "key": "GREENAPI_INSTANCE_ID", "purpose": "Green API WhatsApp instance ID" },
      { "key": "GREENAPI_TOKEN", "purpose": "Green API authentication token" },
      { "key": "EVOLUTION_API_URL", "purpose": "Evolution API server URL (Railway)" },
      { "key": "EVOLUTION_API_KEY", "purpose": "Evolution API authentication key" },
      { "key": "FOLLOPS_AI_DRAFTS_ENABLED", "purpose": "AI reply drafting flag; only the exact string true enables; default off; stays off until owner approves" },
      { "key": "BRIGHTBEAN_API_KEY", "purpose": "BrightBean Studio API key (bb_studio_..., workspace-scoped) for social media module" },
      { "key": "BRIGHTBEAN_API_URL", "purpose": "BrightBean Studio API base URL (optional; defaults to https://studio.brightbean.xyz/api/v1)" },
      { "key": "IMAP_HOST", "purpose": "Email server host" },
      { "key": "IMAP_USER", "purpose": "Email account username" },
      { "key": "IMAP_PASS", "purpose": "Email account password" },
      { "key": "OPENAI_API_KEY", "purpose": "OpenAI API key for AI enrichment" },
      { "key": "ANTHROPIC_API_KEY", "purpose": "Anthropic Claude API key for AI analysis" }
    ]
  },
  "riskChecklist": [
    "Changing AppContext or DataContext can affect persistence, Supabase sync, and most pages.",
    "Changing routes in App.tsx must be mirrored in Sidebar.tsx and FILE_MAP.md.",
    "Never call supabase.from() directly in page components — browser client falls back to {}.",
    "Changing Supabase table schemas requires updating SQL files, API handlers, and type definitions.",
    "Changing api/whatsapp.ts affects GSM call sync, WhatsApp inbox, device management, AND the companion Android app.",
    "The cellular_calls.rep_phone and devices.phone_number must stay in the same format for the rep filter to match.",
    "Changing automation_rules format in crm.ts affects all 11 pipeline rules and daily cron runs.",
    "Changing environment variable names must be mirrored in .env.example, Vercel settings, and docs.",
    "Security-sensitive files: api/users.ts, api/woocommerce-webhook.ts, api/whatsapp.ts, api/social.ts, api/email.ts, api/settings.ts, src/lib/auth.ts",
    "P0 OPEN: legacy SUPABASE_SERVICE_ROLE_KEY remains enabled — credential remediation NOT complete"
  ]
}
```

## Maintenance Rule

Update this file whenever routes, shared components, state shape, database tables,
serverless API handlers, integrations, environment variables, or developer tooling change.
Also update CHANGELOG.md with a summary of what changed and why.

## Social Inbox implementation — 2026-10-15

- src/components/SocialInbox.tsx: actual provider social list/detail, account
  filter, cursor pages, explicit draft/send controls and uncertain retry recovery.
- src/lib/inbox/social.ts: bounded plaintext message/reply/account contracts.
- src/lib/inbox/social-server.ts: all social action auth, request-scoped keys,
  fixed provider routes, permission/scope checks and safe reply lifecycle.
- api/social.ts: native ESM-compatible authenticated server entrypoint.
- src/pages/UnifiedInbox.tsx: Email/Social channel selection; owner/manager social.
- src/pages/SocialMedia.tsx: bearer-authenticated existing analytics/status calls.
- tests/social-api.test.ts, social-ui.test.tsx, social-runtime.test.ts: synthetic
  actual-handler, actual-component and emitted native ESM verification.
- Server configuration: SUPABASE_PROJECT_URL or SUPABASE_URL,
  SUPABASE_ANON_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SECRET_KEY;
  BRIGHTBEAN_API_KEY env first then app_settings fallback; BRIGHTBEAN_API_URL
  trusted HTTPS origin at /api/v1 (defaults to hosted BrightBean).


Email repair: src/lib/inbox/mailbox-server.ts owns uncached saved configuration, trusted provider/TLS validation and bounded read-only login check. api/settings.ts testEmail now authenticates owner/manager and uses saved settings only. tests/email-sync.test.ts exercises sync/validation with synthetic mocked IMAP and database.

## WhatsApp label/read-state feature branch — 2026-10-21

- `src/lib/whatsapp/inbox.ts`: bounded phone-label projection and unread badge helper.
- `src/lib/whatsapp/inbox-server.ts`: authenticated owner/manager phone label catalog and per-user unread/seen dispatch from `api/whatsapp.ts`; modern secret only.
- `src/lib/whatsapp/inbox.test.ts`: API boundary/provider projection tests.
- `supabase/migrations/20261021172932_whatsapp_inbox_read_state.sql`: additive, unapplied receipt table + two service-only RPCs.
- `scripts/verify-whatsapp-inbox-sql.mjs`: disposable PGlite SQL verification, no hosted connections. Resolve installed PGlite normally or set `FOLLOPS_PGLITE_MODULE` to an external test runtime's module URL.

Shared WhatsApp labels: existing GET single-chat provider readback verified;
no provider patch/redeploy is needed. New `src/lib/whatsapp/phone-labels-server.ts`
projects bounded association reads and gated single-label changes behind existing
authenticated dispatch. `use-phone-labels.ts` owns demand loading/freshness and
mutation reconciliation; `src/components/WhatsAppLabels.tsx` renders the one menu,
filter and compact chips. New server-only activation flag
`WHATSAPP_LABEL_WRITES_ENABLED` defaults false. No schema changes.

Inbox usability: src/lib/contacts/edit-server.ts isolates authenticated owner/manager CRM identity corrections; api/contacts.ts dispatches editIdentity before legacy client guard. Sidebar persists desktop collapse; UnifiedInbox offers explicit AI-free mailbox sync and newest-page refresh. ContactProfile corrections include name/email/phone/company.


## SECURITY-001A — 2026-10-30

SECURITY-001A: src/lib/settings/server.ts (fresh owner/manager guard), projection.ts (safe reads/bounded writes), client.ts (current Bearer transport); api/settings.ts and the private configuration slice in api/whatsapp.ts use these controls. Settings.tsx and WhatsApp.tsx update configuration callers only. tests/settings-containment.test.ts, settings-runtime.test.ts and settings-scope.test.ts cover authorization, emitted startup and baseline preservation. Delivery and acceptance: docs/SECURITY-001A-CONTAINMENT-DELIVERY.md.


## Independent SECURITY-001 redaction — 2026-11-01

src/lib/integrations/provider-projection.ts is the only new application helper in the independent redaction slice; api/whatsapp.ts and api/recordings.ts contain selected log/error/future-raw projections. tests/provider-redaction.test.ts and provider-redaction-runtime.test.ts add synthetic sentinel/native checks; settings-scope.test.ts preserves released controls/UI and all unrelated action cases. See docs/SECURITY-001-PROVIDER-REDACTION.md. No machine-server helper belongs to this branch.

November1 closeout: security-001-redaction local verification and independent reviews complete; see delivery report. No publication/deployment/hosted mutation.

## F1 release candidate — 2026-11-02

F1: api/whatsapp.ts; src/lib/whatsapp/media-server.ts; src/lib/whatsapp/attachments.ts and test; src/components/ProtectedMedia.tsx and test; src/pages/WhatsApp.tsx and test; seven-line src/App.tsx layout boundary; tests/f1-media-api.test.ts and existing security preservation/runtime fixtures. See docs/F1-WHATSAPP-MEDIA-INBOX-DELIVERY.md and completed/WP-F1-WHATSAPP-MEDIA-INBOX.md. vercel.json contains only the exact feature-branch no-deployment guard.

## Content Studio port — 2026-12-13

Migration `20261018000100_brightbean_content_studio.sql` is repeatable (idempotent DDL, verifier raises on incompatible existing tables; proof in `tests/content-studio-migration-repeatable.pg.test.ts`).

Publishing core (branch `feat/content-studio-refresh`): `src/lib/publishing/{provider,server,store,commands,ai,analytics}.ts` (server), `{client,calendar}.ts` (browser helpers); `src/pages/ContentStudio.tsx`; `src/components/{PublishingCalendar,ContentPlanning,PublishingAnalytics,PublishingPreview}.tsx`; dispatched from `api/social.ts` as `?module=publishing` (no new API entry point); route `/content-studio` owner/manager in `src/App.tsx` and `Sidebar.tsx`; `supabase/migrations/20261018000100_brightbean_content_studio.sql` (13 tables, 6 functions; authored, not applied). Tests: `tests/publishing-{readiness,handler,provider-contract,commands,preview,sql,not-ready}.test.*`. Delivery and safeguards: `docs/BRIGHTBEAN-CONTENT-STUDIO-DELIVERY.md`, `docs/BB-07-DATABASE-READINESS.md`.

## Content-pack media attach (WP-SOCIAL-02b) — 2026-12-15

Branch `feat/content-pack-media`. `src/lib/publishing/commands.ts` (`uploadImage` + `importedAsset`: import-map SHA/facts check, manifest alt, provenance audit, checksum reuse), `src/lib/publishing/client.ts` (`attachImportedMedia`, `attachAll`, `indexLocalFiles`; `studioRequest` errors carry `uncertain`), `src/components/ContentPackImport.tsx` (Upload and attach image / Attach all), `src/components/PublishingPreview.tsx` (provider media id + sha256). Tests: `tests/content-pack-media.test.ts`, `tests/content-pack-media-ui.test.tsx`, PGlite case in `tests/publishing-import-sql.test.ts`. No new migration or api file.

## Content-pack importer (WP-SOCIAL-02) — 2026-12-13

Branch `feat/content-pack-import`. `src/lib/publishing/contentPack.ts` (pure validator/inspector/fingerprint, browser + server), `src/lib/publishing/importer.ts` (server actions `import_preview`, `import_commit`, `import_status` dispatched by `server.ts` under `module=publishing`), `src/lib/publishing/client.ts` (local file hashing helpers appended), `src/components/ContentPackImport.tsx` (tab "Import pack" in `src/pages/ContentStudio.tsx`), `supabase/migrations/20261213000100_social_content_pack_import.sql` (authored, not applied: `social_import_map`, `social_import_runs`, `social_import_pack`, `social_import_status`, approval-requires-media trigger). Tests: `tests/content-pack.test.ts`, `content-pack-api.test.ts`, `content-pack-not-ready.test.ts`, `content-pack-ui.test.tsx`, `publishing-import-sql.test.ts`. Pilot pack: `content/dhd-social-pilot-2026-10/`. Plan: `docs/work-packets/planning/WP-SOCIAL-02-DRAFT-IMPORTER.md`. No new `api/*.ts` file.

Migration repeatability (2026-12-25): `supabase/migrations/20261213000100_social_content_pack_import.sql` is idempotent with shape-verification DO-blocks; proven by `tests/publishing-import-migration-idempotency.pg.test.ts` (skipped unless `FOLLOPS_TEST_PG_URL`).
