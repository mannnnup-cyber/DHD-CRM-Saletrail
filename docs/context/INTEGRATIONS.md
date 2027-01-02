# Integrations — FollOps

## Supabase

| Aspect | Detail |
|--------|--------|
| Purpose | Database, tables, realtime subscriptions |
| Status | Active — RLS lockdown applied (38/38 tables) |
| Credential | `SUPABASE_SECRET_KEY` preferred → `SUPABASE_SERVICE_ROLE_KEY` fallback → anon |
| Security | P0: legacy `service_role` key still enabled by owner deferral |
| Notes | All public tables under RLS; 29 permissive policies dropped; anonymous reads blocked |

## Vercel

| Aspect | Detail |
|--------|--------|
| Purpose | Deployment, serverless API runtime, daily cron |
| Status | Active |
| Notes | `vercel.json` defines daily 9am cron for automation engine; maxDuration per function |

## Evolution API / WhatsApp

| Aspect | Detail |
|--------|--------|
| Purpose | WhatsApp send/receive (secondary provider) |
| Status | Active (Docker at `http://76.13.31.176:8080`) |
| Instance | `dhd-crm-wa`, phone 18765202038 |
| Notes | Baileys — outbound calls NOT supported (inbound CALL events only); port changed from :32768 in Sep 2026; webhook signature checks absent |

## Green API / WhatsApp

| Aspect | Detail |
|--------|--------|
| Purpose | WhatsApp send/receive (primary provider) |
| Status | Active |
| Notes | Uses `GREENAPI_INSTANCE_ID` + `GREENAPI_TOKEN`; controlled by `WHATSAPP_ACTIVE_PROVIDER` app_setting |

## WooCommerce

| Aspect | Detail |
|--------|--------|
| Purpose | Order/customer sync |
| Status | **Code hardened (branch `fix/woocommerce-connector`) — live REST access UNVERIFIED.** Prior live symptom: REST 403 (store rejects stored consumer key). The connector now reports *why* it fails: a 403 with a WooCommerce JSON body = key/permission problem (regenerate a Read key); a 403 with an HTML body = firewall/WAF block (key regeneration will not help). Test Connection now probes `orders` (the permission Sync needs). |
| Credentials | `WC_STORE_URL`, `WC_CONSUMER_KEY`, `WC_CONSUMER_SECRET` (owner action if the store still rejects the key: WooCommerce → Settings → Advanced → REST API → new **Read** key, update Vercel, redeploy) |
| Shared code | `src/lib/woocommerce/orders.ts` (pure mapping/diagnosis), `src/lib/woocommerce/persist.ts` (contact linking + order upsert). Used by both the REST sync and the webhook. |
| Notes | Webhook receiver (`api/woocommerce-webhook.ts`) now writes to `woo_orders` (it previously targeted a non-existent `woocommerce_orders` table) and reads the raw body so WooCommerce's HMAC verifies; no active webhook yet; `WC_WEBHOOK_SECRET` pending. Signature algorithm and fail-closed behaviour unchanged. |
| Known limits | `woo_orders.status` CHECK allows only pending/processing/completed/cancelled/refunded/failed. `on-hold` and custom DHD statuses are saved as the nearest allowed status (reported as `degradedStatus` by `syncOrders`) until the owner relaxes the constraint. `/api/woocommerce` is still unauthenticated (see SECURITY / Stage 2 API auth), and `syncOrders` is a write path on it. First production sync backfills real order dates, which can trigger a burst of stale-order automation tasks (see CHANGELOG 2026-11-30 deploy warning). `WC_STORE_URL` is always treated as https and redirects are never followed. |

## BrightBean Studio

| Aspect | Detail |
|--------|--------|
| Purpose | Social media scheduling/publishing (free hosted plan) |
| Status | **Partial — Social Inbox live (PR #10); `/accounts/` returned 200 on re-check (was HTTP 500 from 2026-09-07); YouTube token expired; Content Studio publishing unmerged and never run against a hosted database** |
| Credentials | `BRIGHTBEAN_API_KEY` in `app_settings` (password type, masked) with `BRIGHTBEAN_API_KEY` env fallback; DB wins over env |
| Notes | `/me/` works; YouTube needs owner reconnect; publishing: see `docs/context/DEVELOPMENT_ROADMAP.md` |

## IMAP / Email

| Aspect | Detail |
|--------|--------|
| Purpose | Email inbox sync, compose, send |
| Status | Active |
| Credentials | `IMAP_HOST`, `IMAP_USER`, `IMAP_PASS` (env-first, `app_settings` fallback) |
| Notes | IMAP library behavior; email credentials are security-sensitive |

## Resend

| Aspect | Detail |
|--------|--------|
| Purpose | Outbound email |
| Status | **Broken** — outbound email failing (suspected domain verification; unconfirmed) |
| Credentials | `RESEND_API_KEY` (env-first, `app_settings` fallback) |

## Android Companion

| Aspect | Detail |
|--------|--------|
| Purpose | GSM call sync from rep devices |
| Status | Active |
| Notes | Syncs via `POST /api/whatsapp?action=addGSMCall`; device info (android_version, device_brand) stored in `devices` table; `rep_phone`/`devices.phone_number` format must match (10-digit, no country code) |

## AI Providers

| Aspect | Detail |
|--------|--------|
| Purpose | AI enrichment, email analysis, reply drafting |
| Status | Active |
| Providers | OpenAI + Anthropic Claude |
| Notes | Both APIs validated in Settings; multi-provider key management |

## Other Confirmed Integrations

| Integration | Purpose | Status |
|-------------|---------|--------|
| GitNexus | Codebase indexing for AI-assisted development | Active |
| Context7 | Up-to-date framework/library docs | Active |

## Security-Sensitive Integrations

- **WooCommerce** — REST credentials, webhook endpoint
- **BrightBean** — API key (password type, masked)
- **IMAP/Email** — email credentials
- **Resend** — email API key
- **Evolution API** — WhatsApp auth key
- **Green API** — WhatsApp auth tokens
- **WhatsApp webhooks** — no signature check (fail-open for WooCommerce; absent for WhatsApp)

## Known Pre-existing Issues

| Issue | Status | Classification |
|-------|--------|----------------|
| WooCommerce REST 403 | Code fix in review | Diagnostics + auth/UA hardening on `fix/woocommerce-connector`; needs live verification, and possibly a new Read key (owner) or a firewall allow-rule on the store |
| Resend outbound failing | Pending | Broken — suspected domain verification |
| Automation cron not running | Pending | Broken — CRON_SECRET unset + header mismatch |
| BrightBean `/accounts/` HTTP 500 | Resolved | Read-only check returned 200 (task board, WP-SOCIAL-INBOX) |
| BrightBean YouTube OAuth | Pending | Token expired, needs reconnect |
| Evolution API webhook signature | Pending | No signature check |
