# Changelog

## 2026-12-15 — WP-SOCIAL-02b: explicit media upload/attach for imported drafts (branch `feat/content-pack-media`, local only, stacked on #40)

- **What:** the existing gated `upload` action accepts `importRef` and verifies SHA-256/mime/size/dimensions against the import map before any claim; alt comes from the manifest; provenance is audited; same-checksum media is reused without a provider call; uncertain uploads are never re-sent; attach goes through the normal `save` revision flow (earlier approval invalid). UI: per-draft "Upload and attach image", sequential "Attach all", approval preview shows provider media id + sha256.
- **Not changed:** no migration, no new `api/*.ts`, `SOCIAL_PUBLISHING_WRITES_ENABLED` default off, no real provider call, no hosted change. Alt delivery is reported, not claimed.
## 2026-12-25 — WP-SOCIAL-01: Content Studio migration made safely repeatable (PR #38, not applied on hosted)

- **What:** `supabase/migrations/20261018000100_brightbean_content_studio.sql` edited in place (never applied). Tables/indexes use `IF NOT EXISTS`, functions `CREATE OR REPLACE`, seeds `ON CONFLICT DO NOTHING`; a session-local verifier (dropped at the end) checks every existing same-named table for columns, types, nullability, PK/unique/FK/check constraints and raises a clear exception if incompatible (transaction rolls back, nothing partial). Also rejects incompatible existing indexes, SECURITY DEFINER same-named functions and any pre-existing RLS policy on the 13 tables.
- **Policy:** additive only; no pre-existing table is altered or dropped; existing rows, settings and customer records preserved. Clean-install catalog is identical to the previous migration (asserted).
- **Proof:** `tests/content-studio-migration-repeatable.pg.test.ts` (skipped unless `FOLLOPS_TEST_PG_URL`) on a throwaway PostgreSQL 16: clean, 2x/3x, partial, incompatible, data preservation, rollback, grants/RLS, 7 mutation proofs. No hosted access.

## 2026-12-13 — WP-SOCIAL-01: Content Studio ported onto current master (branch `feat/content-studio-refresh`, draft PR, not merged or deployed)

- **What:** BB-01..BB-07 of `feat/brightbean-content-studio` (`d38b7e7`, `6ac7bac`, `ca8d86d`, `40429fc`, `3bbeb8a`, `c38d741`, `7315ec2`) cherry-picked onto master `e0c4c55`: authenticated readiness, workspace drafts, revisions, owner approval, per-destination idempotent claims, calendar and delivery verification, brand/campaign/AI drafting, analytics, additive migration `20261018000100_brightbean_content_studio.sql` (authored, **not applied**).
- **Conflicts:** none in source. `docs/context/*` conflicts resolved to master's text and the Studio notes re-added here; the branch-only `vercel.json` deployment guard and BB-08 docs were not taken.
- **Added:** `tests/publishing-not-ready.test.ts` proving the Studio fails closed with an actionable 503 and no write or provider mutation while the 13 tables and 6 functions are absent (today's hosted state).
- **Gates:** `SOCIAL_PUBLISHING_WRITES_ENABLED` and `SOCIAL_AI_ENABLED` remain default off. No hosted, provider, credential or message change.
- **Verification:** `tsc --noEmit` clean; full suite 706/706 across 44 files (full git history present, so `settings-scope` passes); `npm run build` passes. Real-PostgreSQL SQL tests (PGlite) are local evidence, not hosted Auth/PostgREST proof. GitNexus was unavailable; scope checked with `git diff/status`.
- **Release gates (unchanged):** verified backup and native Postgres connection, approved migration on an isolated project first, hosted role/RLS tests, one owner-authorized live post (WP-SOCIAL-03). The Studio migration timestamp (20261018) sorts before master's `20261021172932`: apply the approved SQL explicitly, not by CLI auto-ordering.
## 2026-12-13 — Automation run accepts Vercel's Bearer cron header (branch `fix/automation-endpoint-auth`, not merged or deployed)

- **Finding (verified on master `e0c4c55`):** `api/crm.ts` read only `x-cron-secret` / `?secret=` for `?target=automation&action=run`, and allowed any caller while `CRON_SECRET` was unset. Vercel cron sends `Authorization: Bearer <CRON_SECRET>`, so setting the secret would have made the scheduled call fail with 401. PR #26's `verifyCron` helper (`src/lib/webhook-security.ts`) already supported Bearer but was never wired into `api/crm.ts`.
- **Change:** the `run` action now uses `verifyCron` in `'lenient'` mode: Bearer, legacy header and query secret are accepted when `CRON_SECRET` is set and everything else gets 401 before any database access; with no secret the run still proceeds (so the daily job is not interrupted) and logs a warning.
- **Tests:** `tests/crm-automation-auth.test.ts` (6): Bearer, legacy header/query, missing/wrong/wrong-length/empty proof, unset-secret warning, other actions unchanged. Full suite 665/665, `tsc` clean.
- **Owner steps:** set `CRON_SECRET` in Vercel and redeploy; confirm the 09:00 run succeeds; then change `mode: 'lenient'` to `'strict'` in `api/crm.ts` (one word) to fail closed.
- **Not changed (known Stage 2 item):** the rest of `api/crm.ts` is unauthenticated with CORS `*` — dashboard aggregates, `getStatus` and `toggleRule` included. A broad API authentication redesign needs its own packet and security review (AGENTS.md).
## 2026-12-15 — Release order and integration plan (`docs/RELEASE-ORDER-2026-12.md`)

- Documents branch stacking, overlaps, migration ordering, new dependencies (#38) and the cron trap; backed by a local trial merge of #39+#41+#38+#40+#42 (no source conflicts; 904 passed/13 skipped; tsc and build clean). Nothing merged or deployed.

## 2026-12-13 — Social media and WACRM reconciliation (docs only, branch `docs/social-media-wacrm-roadmap-2026-12-13`, PR #37)

- **Added:** `docs/SOCIAL-WACRM-RECONCILIATION-2026-12-13.md` (status matrix, social gaps, independent WACRM review), `docs/context/DEVELOPMENT_ROADMAP.md` (unified roadmap, supersedes the Nov 2 roadmap that exists only on `docs/state-reconciliation-2026-11-02`), `docs/work-packets/planning/WP-SOCIAL-01-STUDIO-REFRESH.md`.
- **Corrected:** `INTEGRATIONS.md` BrightBean status (the `/accounts/` 500 is recorded as resolved in the task board and WP-SOCIAL-INBOX).
- **Evidence:** a discarded trial cherry-pick of Studio BB-01..07 onto master `e0c4c55` (no source conflicts, `tsc` clean, 692/701 tests; 9 failures environmental, identical on pristine master in a shallow clone).
- **Not changed:** application code, database, hosted configuration, providers, credentials, messages. GitNexus symbol impact not applicable (documentation only); scope verified with `git diff/status`.

Entries are newest first. Each entry covers a development session or sprint.

## 2026-12-25 — WP-SOCIAL-02: importer migration made safely repeatable (branch `feat/content-pack-import`, PR #40; still unapplied on hosted)

- **Changed:** `supabase/migrations/20261213000100_social_content_pack_import.sql` now uses idempotent forms plus verification DO-blocks (prerequisite check for #38 studio tables, shape checks for existing import tables/functions/trigger) that raise clear errors and roll back on incompatible objects. Additive only; no destructive statements; existing rows untouched.
- **Added:** `tests/publishing-import-migration-idempotency.pg.test.ts` (19 tests, skipped unless `FOLLOPS_TEST_PG_URL`), 7 mutation proofs. Importer concurrency suite 13/13 unchanged.

## 2026-12-13 — WP-SOCIAL-02: draft-only content-pack importer (branch `feat/content-pack-import`, local only, not pushed/migrated/deployed)

- **What:** owner/manager can select a `dhd-content-pack/1` manifest and images, map Instagram/Facebook accounts from readiness metadata, preview twelve rows (local image, full caption text, alt, destination, proposed Jamaica time labelled "proposed — not scheduled", stale flag) and import unapproved media-less drafts. No upload, approval, schedule or provider write.
- **Added:** `src/lib/publishing/{contentPack,importer}.ts`, `src/components/ContentPackImport.tsx`, publishing actions `import_preview|import_commit|import_status` (no new `api/*.ts`), migration `20261213000100_social_content_pack_import.sql` (2 tables, 2 functions, approval-requires-media trigger), tests `content-pack*.test.*`, `publishing-import-sql.test.ts`. Plan: `docs/work-packets/planning/WP-SOCIAL-02-DRAFT-IMPORTER.md`.
- **Changed:** `store.ts` rpc error mapping (+2), `server.ts` (+3 actions), `client.ts` (append), `ContentStudio.tsx` (Import pack tab, approve hidden for media-less imported drafts).
- **Not built:** brand/campaign import (must propose explicit create/link choices; deferred) and upload/attach (WP-SOCIAL-02b, design only). PGlite serialises its single connection, so real-concurrency behaviour of the advisory lock is unproven until tested on a hosted/native Postgres before the migration is applied.
- **Concurrency proof:** `tests/publishing-import-concurrency.pg.test.ts` (skipped unless `FOLLOPS_TEST_PG_URL` is set) ran the real migrations on native PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) on x86_64-pc-linux-gnu with 8/16 separate-connection barrier-released callers: 12 posts/12 map rows, no errors; same-request replay 1 run; CAS and manual-edit races safe; removing the pack lock and ON CONFLICT cleanup demonstrably fails. Commands in the WP doc.
- **Review follow-ups (security should-fix):** invalid `proposedAt` now blocks one item instead of aborting the transaction; object URLs are revoked on unmount.
- **Gates:** hosted migration, media upload (WP-SOCIAL-02b), live publication remain owner-gated and unperformed; write gate unchanged. GitNexus unavailable; callers mapped by grep.
## 2026-12-26 — WP-SEC-07 strict cron proof on top of Run now (branch `fix/cron-strict-after-runnow`, stacked on `fix/run-now-session-auth`, local, DO NOT MERGE until owner steps below)

- **Security:** the cron proof in the `automation&run` gate of `api/crm.ts` is now `verifyCron` mode `'strict'` (supersedes PR #42 on top of #49). With `CRON_SECRET` unset the proof never passes and the lenient open path is gone; the owner/manager session path is unchanged, so Settings "Run now" keeps working. The proof still unlocks only `automation&run`. Tests: `tests/cron-strict-after-runnow.test.ts`. WP: `docs/work-packets/planning/WP-SEC-07-CRON-STRICT-AFTER-RUNNOW.md`.
- **Owner steps BEFORE merge/deploy:** set `CRON_SECRET` (long random, not shared in chat) in Vercel production, redeploy, and confirm a scheduled run returns 200 (Vercel cron sends `Authorization: Bearer <CRON_SECRET>`). Otherwise the daily scheduled run is rejected with 401 by design.

## 2026-12-18 — WP-RUNNOW-01 Settings "Run now" session auth (branch `fix/run-now-session-auth`, stacked on `feat/device-token`, local)

- **Security/Fix:** `crm?target=automation&action=run` now accepts a valid cron proof (`verifyCron`: Bearer, `X-Cron-Secret`, `?secret=`) OR a verified owner/manager session via `authenticateRequest`; other roles get 403, anonymous 401. Settings "Run now" sends `authHeaders()`, no secret in the browser. `opportunities&action=dismiss` stores `dismissed_by` from the session user, ignoring any `dismissedBy` in the body. No new api file. When `CRON_SECRET` is unset the legacy lenient behaviour is unchanged. Tests: `tests/run-now-session-auth.test.ts`. WP: `docs/work-packets/planning/WP-RUNNOW-01.md`.
## 2026-12-25 — WP-SEC-05: device_tokens migration hardening after security review (PR #48)

- **What:** the migration now refuses (rolls back, no change) a pre-existing `device_tokens` table that carries any RLS policy, a same-named `device_tokens_guard()` function that is not ours, or a same-named trigger bound to a different function. Tests: 3 new incompatible-object cases (25 total on real PG16). Remaining LOW note: check-constraint verification is substring-based.

## 2026-12-21 - WP-SEC-06 remaining anonymous endpoints (branch `feat/device-endpoints`, local, not deployed)

- **Security:** `sendForwardCommand` (owner/manager or phone-bound device token, never anonymous), `getForwardStatus`/`getInsights` (session or phone-bound token; reps limited to own phone), `getGSMCalls` (session only; reps own rows) are gated in `api/whatsapp.ts` via `src/lib/device-endpoint-auth.ts`. SPA sends `authHeaders()`. Companion must send its device token on these calls. Details: `docs/work-packets/planning/WP-SEC-06-REMAINING-ANONYMOUS-DEVICE-ENDPOINTS.md`.

## 2026-12-17 — WP-SEC-05 per-device tokens (branch `feat/device-token`, local, server side, not deployed)

- **Security (WP-SEC-05 migration):** `20261217000100_device_tokens.sql` made safely repeatable and additive (IF NOT EXISTS table/index, CREATE OR REPLACE guard, trigger recreated, idempotent RLS/grants) with a verification block that aborts with a clear error on an incompatible existing `device_tokens` table. Still not applied to hosted. New real-PostgreSQL test `tests/device-tokens-migration.pg.test.ts` (opt-in via `FOLLOPS_TEST_PG_URL`).
- **Security:** companion endpoints (`addGSMCall`, `addWhatsAppCall`, `getDeviceCommands`, `ackCommand`, recordings `uploadRecording`) accept per-device bearer tokens (`device_tokens`, hashed, optional phone binding). Enforcement is off by default (`DEVICE_TOKEN_ENFORCE=true` to enable); tokenless calls are counted in logs; bad/revoked tokens are always 401. `api/recordings.ts` list/transcript need a session, transcribe needs owner/manager. Owner-only create/list/revoke actions plus a small panel in Companion connect. Migration not applied. `getTranscript` is limited to the caller's own recordings for non-managers; `devicePhone` is required when creating a token. Details and rollout: `docs/work-packets/planning/WP-SEC-05-DEVICE-TOKENS.md`.

## 2026-12-17 — WP-SEC-04 WhatsApp mediaProxy SSRF (branch `fix/media-proxy-ssrf`, local, not deployed)

- **Security:** `mediaProxy?url=` previously fetched any http/https URL for any authenticated user. It now requires an exact stored `media_url` match or the configured Evolution host, and fetches through `safeFetchMedia` (public IPs, pinned, revalidated redirects, image/audio/video/pdf only, 4.4MB cap). Opt-in `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION=true` exempts exactly the configured Evolution host:port (default off). `msgId` mode unchanged. Tests: `tests/f1-media-api.test.ts`, `tests/safe-fetch.test.ts`.

## 2026-12-16 — WP-SEC-01 API auth gating (branch `fix/api-auth-gating`, local, not deployed)

- **Security:** `api/contacts.ts`, `api/crm.ts` and `api/tasks.ts` were fully anonymous with CORS `*` and the service-role client. All actions now require a verified session plus active profile (`src/lib/api-auth.ts`, same contract as `api/users.ts`); owner/manager only for `mergeContacts`, `migrate`, enrichment (spend/SSRF) and automation `toggleRule`. Exempt: cron `automation&action=run` (CRON_SECRET) and `target=analyze` (open P0, companion token design needed). Wildcard CORS removed on the three endpoints.
- **SPA:** `authHeaders()` on every gated SPA call (the scan test pins the set: 26 gated calls plus the single allow-listed Settings cron 'Run now' call); scan test prevents regressions.
- **Release:** ship client and server together; re-login after deploy; verify cron. Open owner questions in `docs/work-packets/planning/WP-SEC-01-API-AUTH-GATING.md`. Full suite 1035 passing, tsc and build pass.

## 2026-12-16 — WP-SEC-02 scraper SSRF guard (branch `fix/scrape-ssrf-guard`, local, not deployed)

- **Security:** `scrapeWebsite` in `api/contacts.ts` now uses `src/lib/safe-fetch.ts`: http/https on 80/443 only, no userinfo, all resolved addresses must be public (IPv4/IPv6/mapped/obfuscated forms), connection pinned to the validated IP, manual redirects (max 3, each revalidated, no https->http), 8s total, 1MB cap, HTML only, generic errors. Extraction logic unchanged.
- **Tests:** 75 new tests, no external network; three guards mutation-checked. Full suite 1110 passing, tsc and build pass. Other fetch sites listed in `docs/work-packets/planning/WP-SEC-02-SCRAPER-SSRF-GUARD.md`.

---

## 2026-12-17 — WP-SEC-03 gate crm?target=analyze (branch `fix/analyze-auth`, based on `fix/api-auth-gating`, local, not deployed)

- **Security:** removed the open-analyze exemption in `api/crm.ts`. `analyzeCall`, `batchAnalyze` (and unknown analyze actions) require owner/manager; `getMetrics` requires a session and is scoped (non-managers only their own `call_insights` rows, foreign `user_id` -> 403; owner/manager may pass `user_id`/`org_id` or read org-wide). Proof of no anonymous caller: neither Android repo nor the SPA references it. `api/recordings.ts` and the companion device-token design remain open.
- **Tests:** `tests/api-auth-gating.test.ts` updated (1065 total passing). Details: `docs/work-packets/planning/WP-SEC-03-ANALYZE-AUTH.md`.

---

## 2026-12-14 — F4 contact reconciliation (branch `feat/f4-contact-reconciliation`, local, not deployed)

- **Security:** `api/contacts.ts` `resolve`, `search` and `searchOrders`, plus the duplicated resolvers in `api/whatsapp.ts` and `api/email.ts` and the fuzzy last-9 `.or()` in `addWhatsAppCall`, interpolated user input into PostgREST `.or()` filters (same class as the WooCommerce finding). All now use parameterised `.ilike/.eq` queries with exact in-code verification (`src/lib/contacts/identity.ts`). Reviewed-safe interpolation left in place: WhatsApp search (quoted/escaped), inbox cursor (uuid/timestamp validated).
- **Identity:** one shared resolver for WhatsApp, email, WooCommerce, GSM and `/api/contacts`. Phone identity is country-aware (2026-12-14 follow-up): same full E.164 number matches; Jamaican 7-digit, 876/658 and 1876/1658 forms normalise to +1876/+1658; the same last 10 digits under a different or unprovable country code (including legacy last-10-only rows) is `ambiguous`, never a match; WhatsApp `@lid`, group and broadcast ids are not phones. Multiple candidates (shared phone, email and phone owned by different contacts, existing duplicates) return `ambiguous`: nothing is linked, created, filled or merged (`resolve` returns 409 with a count only). A failed lookup no longer creates a duplicate. A per-process lock serialises concurrent resolves for the same identifier.
- **Association preservation:** WooCommerce re-sync/webhook never re-points an already-linked order; email lead conversion fills `contact_id` only when empty.
- **Behaviour changes to note:** group/LID WhatsApp messages no longer create junk contacts; GSM calls now match Jamaican contacts in any stored form (previously never matched); legacy contacts with no raw phone proving the country show as review instead of auto-linking; ambiguous orders/messages are saved unlinked.
- **Tests:** full suite 748 passing in 41 files (baseline 659 in 37); tsc and build pass. Existing-test edits are audited in the WP file. CONTACT-001A: not rebased; decisions per part in the WP file. Hosted behaviour and cross-instance concurrency are unverified.
## 2026-12-18 — WP-OPS-01 response-time and assignment measurement (branch `feat/ops-response-time`)

- **Added:** `src/lib/ops/response-time.ts` (pure: first response, response time, optional business-hours clock, SLA met/breached/pending, assignment delay and reassignment count, nearest-rank percentiles) and `src/lib/ops/response-report.ts`, dispatched read-only from the existing `api/crm.ts` as `GET ?target=ops&action=responseTimes`. Owner/manager session only; no writes, no sends, no provider calls.
- **Honest unknowns:** open waits are never counted as numbers; per-responder figures group under `unknown` because messages store no sender; assignment delay is `unknown` because no assignment timestamp is stored (`whatsapp_chats.updated_at` moves on any edit). No migration.
- **Verification:** development only (synthetic-row unit tests with 5 mutation checks). Live operational acceptance is not done; see `docs/work-packets/active/WP-OPS-01.md`. Auth stacking: uses the canonical authenticate pattern because `src/lib/api-auth.ts` is not on master; swap when WP-SEC-01 merges.
## 2026-12-18 — WP-WA-01 delivery/read receipts, gated and unapplied (branch `feat/wa-receipts`)

- Pure monotonic receipt reducer, Evolution `messages.update` parser (source-verified shape, live 2.3.7 not observed), compare-and-set apply, additive unapplied migration, flag `WA_RECEIPTS_ENABLED` (off by default). `api/whatsapp.ts`: one guarded block; webhook callback unchanged. Details and limitations: `docs/work-packets/active/WP-WA-01.md`. Webhook signature verification still open.

---
## 2026-12-19 — WP-AUTO-01 automation foundation (branch `feat/automation-foundation`)

- **Migration (unapplied):** `supabase/migrations/20261219000100_automation_foundation.sql` adds `automation_run_claims` (unique per rule+subject+window), `automation_stop_signals` (opt_out, human_reply), `automation_controls` (kill switch), `automation_outbox` (idempotency key unique) and SQL functions `automation_claim_run`, `automation_finish_run`, `automation_enqueue`. RLS on, service_role only.
- **Library:** `src/lib/automation/` pure state machine plus RPC wrappers. Enqueue only; no sender.
- **Hook:** `api/crm.ts` `fireTask` claims a run only when `AUTOMATION_CLAIMS_ENABLED === 'true'` (default off); creates tasks only. No new api file.
- **Tests:** unit with 10 mutation checks; real-Postgres (`FOLLOPS_TEST_PG_URL`, skipped otherwise) at 8 and 16 connections with 6 mutation proofs.

## 2026-12-19 — Marketing attribution reporting (branch `feat/marketing-attribution`, WP-SOCIAL-04 reporting slice)

- **Added:** pure `src/lib/attribution/` (first-touch and last-touch side by side; verified net revenue = completed WooCommerce orders only; refunded, cancelled, failed and pending/processing never net; currencies never summed; unknown stays `unattributed`; touches after an order ignored; dedupe by id) and a read-only `GET /api/social?action=attribution&days=1..366` (default 90) in the existing handler. Owner/manager session only, row caps (evidence 2000, orders 2000, quotes 1000, posts 5000) with truncation flags, no PII or evidence text in the response, no provider call.
- **Tests:** 11 library tests (6 mutation checks each caught) and 7 handler tests. Development verification only.
- **No migration.** The social tables come from the unmerged studio branch; on a database without them the report returns `available:false`.
- **Not done / blockers:** see the WP doc (no UTM or post link on orders, partial refunds not stored, quotes link only via deals, no UI).
## 2026-12-20 — AI drafts hardening round 2

- Strip all Unicode Cf characters before matching (also in the tripwire); rep list filtered by creator in the query before limit 20; im/mi-name intros and @handles redacted. Tests and mutation checks added.

---

## 2026-12-20 — AI drafts security hardening (same branch)

- Redaction: NFKC plus non-ASCII digit folding, spelled emails, case-insensitive name intros, suffix-less addresses (Lot/Unit/Apt/#, Jamaican parishes/towns), scheme-less links, spelled digit runs; wider residual-PII tripwire fails closed to hand-off. Snippets are redacted and capped (50 x 1000 chars) before the model.
- Authorization: only owner/manager supply snippets, approve or reject; reps create/get/edit/list only their own drafts; rejecter recorded. Optimistic concurrency on revision (409). Flag-off and unauthenticated return the identical 404. Migration adds rejected_by, REVOKE from anon/authenticated, terminal-reject trigger (not applied).

---

## 2026-12-20 — Guided flows and AI reply drafts (WP-FLOW-01 / WP-AI-01, branch `feat/guided-ai-drafts`)

- Pure libs `src/lib/guided/` (deterministic quote-intake state machine, suggestions only) and `src/lib/ai-drafts/` (redaction, snippet grounding, injected model client, approval records).
- Actions `aiDraftCreate|List|Edit|Approve|Reject` inside `api/whatsapp.ts`; owner/manager/rep session auth; 404 unless `FOLLOPS_AI_DRAFTS_ENABLED === 'true'` (default off). No model provider is wired; tests use a fake. Nothing is ever sent by this code; approval records approver and exact text, edits void approval.
- Additive migration `20261220000000_ai_reply_drafts.sql` prepared, NOT applied. See `docs/work-packets/active/WP-AI-01-guided-ai-drafts.md`.

---

## 2026-12-10 — Re-link phone for a connected-but-silent WhatsApp session (branch `feat/whatsapp-relink`)

- **Evidence:** Evolution reported `open` and the CRM webhook was healthy (Supabase inserts returned 201), but no `messages.upsert` events arrived for hours (newest stored message stuck on Dec 9). Redeploying Evolution reconnected it but replayed only a few old messages, so the session was stale. The old amber button only re-registered the webhook, and Reconnect just closed because the state was `open`.
- **api/whatsapp.ts (`reconnect`):** new optional `relink:true`. Only when the provider says `open` it ends the session (`DELETE /instance/logout/{saved instance}`, credentials only; instance, chats, history and webhook stay), waits until the state leaves `open`, then returns a fresh QR or pairing code as before. If the session cannot be ended it returns a generic 502 and never requests a QR. `reconnectState` ignores the flag. Same owner/manager gate; the instance name still comes from saved settings.
- **UI:** the "No messages received" banner gets **Re-link phone** (owner/manager; reps are told to ask one). It opens the dialog on a confirmation step; `relink:true` is sent once, on the first request, never on the 8 s refresh. The old webhook button is now labelled **Refresh webhook**.
- **Tests:** server tests (no logout without the flag, QR and code after relink, generic failure, `reconnectState` ignores it) and UI tests (confirm first, flag sent once, reps cannot see it). Not run locally (dependencies unavailable here); CI runs them.

---

## 2026-12-02 — Reconnect: pairing code from a QR session, always-fresh QR/code (branch `fix/whatsapp-reconnect-session`)

- **Evidence (Render logs for the Evolution service, v2.3.7):** an unlinked instance restarts itself in QR mode (`pairingCode: null`, a new QR about every 45 s, counter to 30, then "QR code limit reached"). `/instance/connect?number=` on an instance that is already "connecting" only replays that QR session and ignores the number, so no pairing code came back. The previous restart step could not carry the number and did not help. Replaying `connect` does not advance the QR counter, so frequent refreshes are safe.
- **Fix (api/whatsapp.ts, `reconnect` with `method:'code'`):** if the instance is "connecting" and shows a QR but no pairing code (so it is unlinked), end that session with `DELETE /instance/logout/{saved instance}` (removes only the unused session credentials; instance, chats and webhook stay), wait for it to leave "connecting", then request the code with the number and replay a few times to catch the code Evolution issues a moment later. Never done for QR requests, open instances, or sessions that show no QR. The restart call was removed.
- **Fix (dialog):** QR and pairing code refresh every 8 s so the newest one is always on screen (Evolution replaces them every ~45 s, and a code typed from an older screen is rejected by WhatsApp as incorrect/expired). The 30 s countdown was removed. A failed background refresh keeps the code on screen.
- **Tests:** replaced the restart tests with logout-sequence tests (ends an unlinked QR session, keeps a session that already has a code, waits for a late code, never ends a session for QR/open/no-QR) and a UI test for the automatic QR swap.
- **Still unverified on the live phone:** that WhatsApp accepts the code end to end. Run the code tab with the business number and watch the Evolution logs for a non-null `pairingCode`.

---

## 2026-12-01 (later) — Pairing-code fix (branch `fix/whatsapp-pairing-code`)

- **Bug:** "The provider did not return a pairing code." The reconnect dialog opens on the QR tab, which starts a connection attempt ("connecting"); asking for a code then reused that QR session and Evolution ignored the number. Now a code request on a "connecting" instance first restarts the saved instance (credentials/history kept), waits 3 s, then requests the code. QR requests and closed instances are never restarted.
- The empty-code case now logs the provider's reply field names (never values) and the error text tells the user to check the number belongs to the phone being linked.
- Root cause is inferred from Evolution's docs ("do not connect an instance already in connecting state"), not confirmed against the live server.

---

## 2026-12-01 — WhatsApp reconnect from the CRM UI (branch `feat/whatsapp-reconnect`, not merged or deployed)

- **Problem:** when the Evolution/Baileys session dropped, the red "WhatsApp disconnected" banner had no action. The only recovery was Settings → Disconnect (which deletes the instance) → Link WhatsApp (which creates a brand-new instance).
- **New:** owners/managers get a **Reconnect** button on that banner and on the WhatsApp → Setup status card. It re-links the *saved* instance (nothing deleted, history/webhook/instance name untouched) by **QR code** (auto-refreshes every 30 s) or by **pairing code** (enter the business number, type the 8-character code in WhatsApp → Linked devices → Link with phone number instead). The dialog polls the provider and confirms when the phone is linked; it gives up after 5 minutes instead of looping.
- **API:** `POST /api/whatsapp?action=reconnect` (`{method:'qr'|'code', phone?}`) and `?action=reconnectState`. Both are gated in the handler with `settingsOwner` (owner/manager, POST only, 4 KB body cap); `src/lib/settings/*` and `Settings.tsx` are untouched because `settings-scope.test.ts` pins them to the SECURITY-001A baseline. The Settings card has no Reconnect button for the same reason. 401/403/405 are covered by a new containment test. The instance name always comes from saved settings (never the client). Only the QR data-URL / pairing code are returned; other provider fields are dropped. `reconnectState` is a strict provider check with no "recent messages" fallback, so it cannot report connected while a QR is still unscanned. If the saved instance is gone, the response is `needsLink` and the UI points to Settings → Link WhatsApp.
- **Tests added:** helper unit tests (`reconnect-server.test.ts`), backend behaviour tests in `tests/settings-containment.test.ts`, UI tests in `WhatsApp.test.tsx`.
- **Verification limits:** written in an environment without installed dependencies, so `vitest`, `type-check` and `build` were NOT run. Only the pure helper module was executed (all assertions passed) and every changed file was syntax-checked. GitNexus tools were unavailable; scope was verified with `git diff/status`. Run `npm test`, `npm run type-check` and `npm run build`, then try it against the live Evolution server, before merging.
- **Not changed:** the existing Settings → Link/Disconnect flow; `status` behaviour; no credentials or database changes.

---

## 2026-11-30 — WooCommerce connector repair (branch `fix/woocommerce-connector`, local — not pushed or deployed)

- **Diagnosis instead of a bare 403:** failed REST calls now return what happened and what to do — WooCommerce JSON 401/403 (key/permission) vs HTML 403 (firewall/WAF block) vs 404 (URL/permalinks). Credentials and response bodies are never logged or returned.
- **Request hardening:** `WC_STORE_URL` normalised (trailing slash / pasted `/wp-json`), non-default `User-Agent`, 20 s timeout, and a one-time query-string credential retry on 401 for hosts that strip the Authorization header. Test Connection probes `orders`, the permission Sync needs.
- **Sync no longer loses data silently:** upsert errors are checked and reported (`synced`/`failed`/`degradedStatus`/`errors`). Orders with `on-hold` or custom statuses, rejected by the `woo_orders.status` CHECK, are saved with the nearest allowed status instead of vanishing. `subtotal` is computed from line items (REST orders have no top-level subtotal), order `created_at`/`updated_at` come from WooCommerce, `payment_method` is truncated to its VARCHAR(50), re-sync no longer unlinks contacts, contact stats refresh once per contact, and the sync stops cleanly at a 45 s budget (`maxDuration` 60 in `vercel.json`).
- **Webhook:** wrote to a non-existent `woocommerce_orders` table — now `woo_orders` via the shared persist layer. HMAC is verified over the raw request bytes (body parser disabled; WooCommerce signs PHP-encoded JSON that re-serialisation never reproduces). Save-time `webhook_id` ping is acknowledged; 1 MB body cap. Signature algorithm and fail-closed behaviour unchanged — security review required.
- **UI:** Sync Now (and the empty-state Sync Orders button) now also saves orders to the CRM and shows the result; the 15-minute auto-refresh stays display-only. Order-number search no longer throws on numeric order numbers; API failures show their hint.
- **Review round (QA + Security agents) and fixes:** no blockers. Fixed: (a) **contact lookup injection** — `resolveContact` interpolated the checkout-controlled email into a PostgREST `.or()` string (crafted email could match an unrelated contact; `_`/`%`/`*` acted as wildcards, e.g. `john_smith@x.com` matched `johnXsmith@x.com`); now parameterised queries plus exact-match verification, with regression tests; (b) credential-bearing requests no longer follow redirects (`redirect: 'manual'`; a 3xx is reported as a `WC_STORE_URL` problem) and `WC_STORE_URL` is always upgraded to https; (c) unexpected errors return a generic message instead of library text; (d) a single fetch can no longer outlive the sync time budget; (e) webhook: deterministic 413 on declared oversize, 503 (so WooCommerce retries) when the database is not configured, generic 500 body; (f) UI: Sync Now stays disabled through the CRM save (no overlapping syncs), skips the save when the page refresh failed, and follows `nextPage` when the server stops early.
- **Tests:** 34 + 17 unit tests (`src/lib/woocommerce/*.test.ts`), including mutation-checked regression tests for the injection/wildcard cases; handlers additionally exercised against a mocked store/DB (30 checks: auth fallback, redirects, error leakage, raw-body HMAC, ping, size cap). `vitest`, `npm run type-check` and `npm run build` could not be run in the authoring environment (no dependencies installed, installs disabled) — run them before merge.
- **Deploy warning (automation):** orders now carry their real WooCommerce `created_at`/`updated_at` (previously the sync time). The first production sync will backfill historic dates, so `woo_stale_order` (`api/crm.ts`, `updated_at < cutoff`, status not completed/cancelled — refunded/failed are not excluded) can create up to 20 follow-up tasks per rule run for old open orders, and `on-hold` orders are stored as `pending` so pending-triggered rules will fire for them. Review/disable those automation rules (or accept the one-off burst) before the first production sync.
- **Accepted / owner decisions:** `syncOrders` is a write path on an endpoint that is still unauthenticated with CORS `*` (it already served customer PII unauthenticated); `per_page`/`max_pages` are capped (100/10). An interim guard (e.g. restrict that one action) needs a work packet and owner approval. Webhook replay is not defended (WooCommerce sends no timestamp). The security P0 (legacy service-role key) remains open and out of scope.
- **Not changed:** `/api/woocommerce` is still unauthenticated with CORS `*` (Stage 2 API auth); no credentials rotated; no DB constraint/RLS changes; the realtime new-order toast still targets the non-existent `woocommerce_orders` table and is effectively inert in browser builds.

---

## BrightBean social Inbox release

- PR #10 (4595f07) adds owner/manager social history, account filter, pagination,
  threads and explicit draft/edit/discard/send. All social API actions now verify
  active CRM identity, modern secret, provider permissions and account scope.
- Uncertain send requires refresh and informed acknowledgement before retry;
  uncertain draft creation retains retry identity with explicit recovery. No
  exactly-once external delivery guarantee. Empty platform receipts stay unconfirmed.
- All 189 tests across 12 files, type-check/build and independent QA/security
  passed. Actual-component browser checks used synthetic data; hosted startup,
  anonymous/rep/inactive denials and exact temporary identity cleanup passed.
- Provider history reads work; latest sampled page contains old Facebook DMs and
  no eligible reply windows. Facebook/Instagram report connected, YouTube error.
  Fresh incoming/reply delivery and live owner-browser view remain unverified.
  No real customer draft/send, RLS/migration/credential/WhatsApp change performed.

---

## 2026-10-15 — Inbox deployed runtime repair and verification

- PR #7 (bec4efd) deployed the email-only read-only Inbox. PR #8 (8ce7639)
  fixes native ESM helper import resolution; an emitted-handler regression
  verifies missing-token 401 JSON and no-store without network access.
- Independent QA/security passed; all 161 tests across 9 files, type-check and
  CI build passed. Production deployment and live unauthenticated denial passed.
- Hosted synthetic normal-rep checks passed: missing mapping denied, five owned
  emails across three pages including equal microsecond/null timestamps, foreign
  and unresolved rows hidden, bounded plaintext/truncation, invalid inputs and
  legacy mutations denied, inactive account denied. Exact fixtures were removed
  and absence verified. No customer records copied or provider messages sent.
- Existing user-created setup account and Kayci accounts remain untouched.
  WhatsApp remains on hold; social/replies and deferred credential work remain.

---

## 2026-10-14 — Email-first Unified Inbox implementation

- Added read-only Inbox with saved-message selection, contact links, date/UUID
  pagination and explicit unavailable-channel states.
- New API projection uses bounded plaintext; no email HTML/remote images, sends,
  sync, AI, contact creation or read mutations are initiated by the new page.
- Email API verifies JWT/active profile; reps require verified legacy identity and
  persisted contact ownership. All old management actions require owner/manager.
- Removed old browser email cache/realtime fallback and authenticated its callers.
- No schema/RLS/credential/provider changes; independent reviews and deployment
  evidence are tracked in WP-INBOX-EMAIL-MVP.

---

## 2026-10-13 — Recovery email delivery follow-up

- Owner UAT reached token generation but the email delivery step failed.
- Approved recovery sender configured as `FollOps <no-reply@pickupja.com>`;
  its domain is verified on the stored Resend account. Global senders and keys
  are not changed.
- Recovery delivery now resolves its key env-first with saved-setting fallback
  and has a recovery-only configured sender. Failure categories are sanitized.
- Reset links use a trusted public CRM origin instead of a generated deployment
  hostname that can require Vercel SSO.
- Local verification, independent reviews, deployment, and real email evidence
  are recorded in `WP-EMAIL-RECOVERY-DELIVERY.md`.
- Closeout: PR #4/`8661d7b` production successful; actual CRM mail reported
  delivered with the approved sender/public link; owner completed email-link
  recovery. Temporary account/profile removed and absence verified.

---

## 2026-10-13 — Password recovery repair (implementation branch)

- Public recovery is outside the CRM login/data providers and no longer uses
  the legacy browser Supabase client or auth listener.
- Custom reset links carry a generated one-time recovery hash in the fragment;
  the page removes it from the address bar and consumes it only on submission.
- Server completion verifies recovery OTP in an isolated session, updates the
  password with that session, then clears only the verified active profile.
  Bearer-only flag cleanup is rejected. The modern secret key is required.
- Delivery and completion errors are sanitized. Partial cleanup and uncertain
  network outcomes do not claim full success or an unchanged password.
- Tests exercise actual initiation, completion, public routing, and form
  behavior using a development-only jsdom dependency.
- Local tests: 42/42 PASS; type-check, production build, and independent
  QA/Security reviews PASS.
- No production deployment, real-user reset, test email, credential change, or
  database/RLS mutation performed. Real email and deployed UAT remain release
  gates.

---

## 2026-10-13 — Recovery test isolation and local worktree housekeeping

- Recovery-clear tests now stub configuration before importing the endpoint and
  restore the environment after each test. Removed the premature static import;
  preserved existing authorization and same-user update assertions.
- Ignore the nested `WP-001-whatsapp/` checkout in the parent repository. Its
  documentation remains versioned independently on the WhatsApp branch.
- Production handlers and recovery UI are unchanged. Branch release readiness
  remains subject to type checks, independent review, and live recovery UAT.

---

## 2026-09-06 to 2026-09-07 — Stage 1: Verification, Handler Flip, RLS Lockdown, Secret-Key Path

Step 3 owner-verification executed live via throwaway temp accounts (created
+ deleted via admin API): all unauth users.ts probes 401 (incl. createOwner
with full fake body), sales_rep denied 403 on every management action,
manager allowed, changePassword self-service confirmed. No real users touched.

- `ef1745b` — handler flip: all 9 anon-key API handlers now prefer
  `SUPABASE_SERVICE_ROLE_KEY` (anon chain kept as runtime fallback).
  Smoke-tested incl. synthetic webhook write.
- 2026-09-07 — RLS lockdown applied via direct SQL (session pooler):
  RLS enabled on ALL 38 public tables (16 previously had RLS fully disabled,
  incl. app_settings/user_profiles/whatsapp_messages), all 29 `USING (true)`
  policies dropped. Single transaction; post-state verified 38/38 enabled,
  0 policies. Anon probes: reads empty on 16 tables, INSERT rejected 42501.
  Full 12-path app smoke suite passed incl. synthetic inbound WhatsApp write
  through service-role client. Rollback file:
  `dhd-backups/rollback-rls-lockdown-20260907.sql` (29 CREATE POLICY +
  16 DISABLE, generated from live pre-lock inventory; cross-checked against
  the Sep-3 schema dump — exact 29/29 match).
- `2933dbd` — secret-key compatibility: all 11 privileged DB clients prefer
  `SUPABASE_SECRET_KEY || SUPABASE_SERVICE_ROLE_KEY || <anon fallback>`
  (crm.ts has two clients). No other changes; smoke suite passed.
- Owner created new `sb_secret_...` key, added it to Vercel as
  `SUPABASE_SECRET_KEY` (Production/Preview/Development), redeployed.
  Full smoke suite + anon RLS probes passed on the new deployment;
  credential source confirmed `SUPABASE_SECRET_KEY` (definitive proof
  arrives when legacy key is disabled).
- **DEFERRED P0 (owner decision 2026-09-07): the legacy
  `SUPABASE_SERVICE_ROLE_KEY` (in public git history since 273ea13) remains
  ENABLED as fallback.** Disabling it + old-key invalidation probe is an
  open P0. Supabase credential remediation is NOT complete until then.
- Known upstream issue (unrelated to these changes, classified separately):
  BrightBean `/accounts/` returns HTTP 500 from studio.brightbean.xyz since
  2026-09-07 (key accepted; `/me/` works). YouTube token still needs owner
  reconnect in Studio.

---

## 2026-09-02 to 2026-09-04 — Security Audit + Stage 1 Emergency Containment

A full security/architecture baseline audit found critical exposures (public
repo with service-role key since 2026-06-05; anonymous-readable/writable
production database via `USING (true)` RLS policies; unauthenticated
account-takeover chain in `api/users.ts`; live secrets readable from
`app_settings` with the anon key; fail-open webhooks; dead automation cron).
Stage 1 containment was then executed step by step. Full audit report and the
revised Stage 1 runbook live in the workspace handoff, not in this repo.

### WhatsApp repair (2026-09-02, pre-Stage-1)
- Evolution API server moved to `http://76.13.31.176:8080` (old :32768 dead);
  `.env.production` and `app_settings` updated; instance `dhd-crm-wa` relinked
  to phone 18765202038 via pairing code (QR was WhatsApp-rate-limited).
- Webhook registered correctly (`POST /webhook/set/{instance}`, body wrapped in
  `{"webhook": {...}}`, UPPERCASE event names).
- `482858f` fix: status check used `/instance/{name}/connectionState`; real
  route is `/instance/connectionState/{name}` (404 → "unknown" in UI).
- `11a1e9a` fix: delete action used `DELETE /instance/{name}`; real route is
  `/instance/delete/{name}`. `initiateCall` now returns a clear
  "not supported" error (Baileys cannot place outbound calls).

### Step 1 — Git HEAD secret containment (`6c8b0d7`)
- `.env.production` untracked (tracked since `273ea13` with live service-role,
  Evolution and BrightBean keys); local copy kept, now gitignored.
- `.gitignore`: `.env` + `.env.*` + `!.env.example`; `supabase/.temp/`.
- `EVOLUTION_API_SETUP.md` sanitized (6 live keys → placeholders);
  `docker-compose.yml` secrets → env-var references; `migrate.js/.mjs`
  hardcoded anon key → process.env.
- Git history rewrite still pending (scheduled last); commit `273ea13`
  message itself contains the Evolution key.

### Step 2 — Env-first secret precedence (`f6857da`)
- Resolution flipped to `process.env` → `app_settings` fallback for:
  Evolution API key (URL intentionally stays DB-wins), BrightBean key,
  Resend key (send + reply), and IMAP host/port/user/password/TLS (env
  support newly added). OpenAI was already env-first (untouched).
- Enables future rotation without writing secrets back into `app_settings`.

### Step 3 — Takeover containment (`cc39569`)
- `api/users.ts`: new `authenticate()` verifies the Supabase access token via
  `auth.getUser` and loads role from `user_profiles` (frontend claims never
  trusted). owner/manager required for `list`, `invite`, `update`, `remove`,
  `resetPassword`, `listDevices`, `linkDevice`. `changePassword` is
  self-service (identity from token, body id/email ignored). `createOwner` is
  public only while zero owners exist. `login`/`refresh` remain the only
  public actions. Temp passwords are never returned in API responses.
- New endpoints: `setupStatus` (public boolean), `teamDirectory`
  (authenticated, id+name) for the WhatsApp rep-assignment dropdown.
- Frontend: `src/lib/auth.ts` token helper; AuthContext persists
  `accessToken`; Settings/WhatsApp/Sidebar send `Authorization: Bearer`;
  Login setup check uses `setupStatus`.
- Live-verified: all unauthenticated probes now 401; CRM health unchanged.
- OWNER VERIFICATION PENDING at time of writing: owner login, Settings team
  tab + one management action, Sidebar change-password, rep-denial check.

### Known pre-existing failures (not Stage-1 regressions)
- WooCommerce REST sync 403 (store rejects stored consumer key).
- Outbound Resend email fails (suspected domain verification; unconfirmed).
- Automation cron never ran (CRON_SECRET unset + header mismatch) — fix
  scheduled in Stage 1 Step 14.
- YouTube BrightBean token repeatedly expires (reconnect in Studio).

---

## 2026-09-01

### Social Media Module (BrightBean Studio integration)

Added social media management to the CRM via **BrightBean Studio**
(https://studio.brightbean.xyz) — a free hosted, open-source (AGPL-3.0) social
scheduling platform supporting Instagram, Facebook, TikTok, LinkedIn, YouTube,
Pinterest, Threads, and more. Decision recorded: build-native was rejected
(Meta App Review + weeks of scheduler/inbox work); Mixpost rejected (free tier
lacks Instagram/TikTok); Postiz was the runner-up.

- `api/social.ts` (new) — Vercel serverless handler proxying the BrightBean REST
  API (`{BRIGHTBEAN_API_URL}/api/v1/`). Actions: `status` (workspace + accounts),
  `accounts`, `analytics` (per-account 7/30/90-day metrics). Auth via
  `Authorization: Bearer ${BRIGHTBEAN_API_KEY}`. Returns a soft success with
  `configured: false` when the key is missing so the UI shows setup steps.
- `src/pages/SocialMedia.tsx` (new) — page with a 4-step setup guide when
  unconfigured; when configured shows stat cards, quick links into Studio
  (composer/calendar/inbox), connected-account list with connection-status
  badges, and expandable per-account 30-day analytics (hero metrics + deltas).
- `src/App.tsx` — added `/social` route.
- `src/components/Sidebar.tsx` — added "Social Media" nav item (CRM section,
  Share2 icon, all roles).
- **Key config:** `BRIGHTBEAN_API_KEY` is stored in `app_settings` (password
  type, masked in the Settings UI) with the `BRIGHTBEAN_API_KEY` env var as
  fallback — DB wins over env, same pattern as Evolution API settings. Key was
  inserted via Supabase REST and verified live against the hosted API
  (`/me/` and `/accounts/` return 200; one YouTube account connected).
  `BRIGHTBEAN_API_URL` optional, defaults to the hosted instance.

---

## 2026-06-26

### Companion App — Call Recording + Device Info (v1.1.8)

**Call recording** was already skeletonised; completed the end-to-end flow:
- `CallRecordingService.kt` — added `lastCallStartTimeMs` static so upload worker
  can compute call duration without keeping the service alive.
- `PhoneStateReceiver.kt` — on IDLE, captures file path + start time before sending
  the STOP intent, then enqueues `RecordingUploadWorker` immediately.
- `RecordingUploadWorker.kt` (new) — WorkManager `OneTimeWorkRequest` that POSTs
  the .m4a file to `POST /api/recordings?action=uploadRecording` as multipart
  form-data. Runs only when network is connected. Retries up to 3× with exponential
  back-off. Deletes the local file on success.

**Device info collection** added:
- `SyncWorker.kt` — `device` field now sends `"${Build.MANUFACTURER} ${Build.MODEL}"`
  instead of the literal string `"SyncWorker/Android"`. Also sends `android_version`
  (SDK int as string) and `device_brand` (`Build.MANUFACTURER`).
- `api/whatsapp.ts` `addGSMCall` — destructures `android_version` and `device_brand`
  from the request body and writes them to the `devices` table upsert.
- `supabase/companion-device-info.sql` — migration: adds `android_version` and
  `device_brand` columns to `devices`; documents `rep_phone`, `rep_id`, `rep_name`
  on `cellular_calls` with `ADD COLUMN IF NOT EXISTS`.

**Version bump:** `versionCode 1 → 2`, `versionName "1.0" → "1.1.8"` in
`android/app/build.gradle`.

---

## 2026-06-25

### Tasks Page Runtime Fix
- Root cause identified: `src/lib/supabase.ts` falls back to `{} as any` in browser builds
  because `require('@supabase/supabase-js')` does not work in Vite's browser bundle.
  All pages that call `supabase.from()` directly were silently failing (DataContext wraps
  with `.catch(() => [])`) or crashing with "Ye.from is not a function".
- Created `api/tasks.ts` — serverless function with GET (list + contact/rep name joins),
  POST (create), and PATCH (update / toggle complete) actions.
- Rewrote `src/pages/Tasks.tsx` data layer to use `fetch('/api/tasks')` consistently with
  all other pages. Removed `supabase` import from Tasks.tsx entirely.

### Call Log 24h Filter Fix
- Changed "Today" filter from UTC midnight to a rolling 24-hour window to eliminate Jamaica
  time-zone edge cases.
- Renamed "Today" button label to "Last 24h" in `src/pages/CallLogs.tsx`.
- Added "Yesterday" filter (48h–24h window).
- Fixed misleading empty state that showed companion app install prompt even when the issue
  was a filter returning zero results.

### WooCommerce Automation Rules
- 11 pipeline automation rules inserted into `automation_rules` table.
- Five new trigger types in `api/crm.ts`: `new_phone_lead`, `new_whatsapp_lead`,
  `woo_order_status`, `woo_stale_order`, `multichannel_followup`.
- Smart channel selector (`getNextChannel`) reads 7-day outbound activity history across
  WhatsApp, calls, and email to decide WhatsApp → Call → Email priority.
- Rep assignment (`findLastRep`) uses `cellular_calls.rep_id` to assign tasks to the rep
  who last called the contact.

---

## 2026-06-24

### Call Logging Improvements
- GSM call interaction logging improved: subject field now shows call type + duration.
- Duration formatting uses minutes:seconds.

### Automation Engine Foundation
- `automation_rules` and `automation_runs` tables created in Supabase.
- `api/crm.ts` automation engine with `fireTask()`, `findLastRep()`, and `getNextChannel()`.
- Vercel cron configured for daily 9am automation run (Hobby tier: once/day max).
- Settings page updated with trigger type labels and automation rule management UI.

### Vercel CI/CD Pipeline
- Migrated CI/CD from broken deploy webhook to Vercel CLI direct deployment.
- Removed automated Vercel deployment from GitHub Actions (reduces duplicate deploys).

---

## 2026-06-25 (earlier)

### WhatsApp Navigation Fix
- WhatsApp navigation refactored from URL query parameters to localStorage
  (`dhd_wa_open_contact`) to preserve chat state across page transitions.

### Contact List WhatsApp Button
- Added WhatsApp message button to contact list row.
- Added Status badge column to contact list desktop view.

### WhatsApp Messaging on Contact Profile
- Added WhatsApp messaging button to ContactProfile action bar.
- Opens WhatsApp page pre-loaded with the contact's conversation.

---

## 2026-06-25 (Anthropic AI Integration)

### Multi-Provider AI Support
- Anthropic Claude API added to email analysis pipeline alongside OpenAI.
- Settings page updated with multi-provider API key input and validation.
- API key validation works for both OpenAI and Anthropic endpoints.

---

## 2026-05-xx to 2026-06-23 (Sprint Summary)

### Companion Android App Integration
- `cellular_calls` table — stores GSM calls synced from Android companion app.
- `devices` table — tracks registered companion devices (phone, name, heartbeat).
- `api/whatsapp.ts` extended: `addGSMCall`, `getGSMCalls`, `getDevices`,
  `updateDeviceName`, `addWhatsAppCall` actions.
- `src/pages/CompanionApp.tsx` — setup guide, QR code/download, device list, version check.
- `src/components/CompanionConnect.tsx` — compact device health widget.
- `src/pages/RecordingSettings.tsx` — call recording configuration.
- `src/pages/CallLogs.tsx` fully rewritten — GSM + WhatsApp call history, rep/date/type
  filters, paginated table, stats bar, empty state variants.
- GSM calls bridged to `interactions` table via `addGSMCall` so they appear on
  ContactProfile activity timeline.

### WhatsApp Evolution API
- Evolution API integration via Railway-hosted instance.
- Webhook support for both Green API and Evolution API formats.
- `api/woocommerce-webhook.ts` — dedicated WooCommerce webhook handler.

### Team Page
- Team page rebuilt with real Supabase data (calls per rep, WhatsApp, deals).
- `api/crm.ts` — team statistics endpoint.
- `api/users.ts` — user profile management.

### Contact Enrichment & Fields
- Additional fields: website URL, contact preference, timezone, LinkedIn URL.
- Organization hierarchy: parent company, company grouping.
- Bulk enrichment in LeadImport.
- Duplicate detection before import.

### Coaching Dashboard
- `src/pages/CoachingDashboard.tsx` — skeleton coaching metrics page.

### Call Forwarding Auto-Poll
- Call forwarding status changed from manual 15-minute wait to auto-poll.

---

## 2026-05-11

### Phase 1: Data Foundation — Complete
- `supabase/v2-contact-links.sql` — adds `contact_id` FK to emails, calls,
  whatsapp_messages, leads, deals, quotes, invoices; creates `dismissed_opportunities`.
- `api/contacts.ts` — identity resolution engine (resolve, list, get, migrate).
- `api/email.ts` — IMAP sync resolves sender to Contact, writes to interactions.
- `api/whatsapp.ts` — inbound webhook resolves phone to Contact, writes to interactions.
- `api/woocommerce.ts` — syncOrders resolves customers, updates contact aggregate stats.
- `src/context/DataContext.tsx` — `addCall` resolves contact phone, writes to interactions.

### Email Inbox Fixes
- `cleanBody()` strips raw MIME boundaries and decodes quoted-printable.
- Sort by date descending (newest first).
- Deduplicate by `messageId`.
- Auto-sync throttled to 30-minute intervals.
- Last-synced timestamp and syncing spinner.

---

## 2026-05-09

### AppContext Decomposition
- Split monolithic `AppContext.tsx` into three focused contexts:
  - `AuthContext.tsx` — demo user list, login, logout.
  - `SyncContext.tsx` — synced calls, Supabase connection flag.
  - `DataContext.tsx` — all CRM state, localStorage, Supabase, mutations.
- `AppContext.tsx` is now a thin shell that stacks the three providers.

### Quote → Invoice Workflow
- `Invoice` type added to `src/data/types.ts`.
- `convertQuoteToInvoice(quoteId)` in DataContext.
- `Invoices.tsx` rebuilt with real invoice state, stats, overdue detection, Mark Paid.
- `Quotes.tsx` updated with Approve, Decline, and Convert to Invoice buttons.

---

## 2026-04-23

- AI orchestration workflow setup.
- Guard-rail docs created under `docs/context/`.
- Root `AGENTS.md` added.
- File map with parseable JSON.
- GitNexus and Context7 documented.
- Build verified.


2026-10-16 — Repair email sync saved-credential resolution and certificate validation, remove browser credential payload/automatic import, skip AI in manual sync, count persisted emails truthfully and show durable status. Replace fake IMAP validation with authenticated saved-mailbox read-only login. Existing-contact linking only; no automatic contact creation during import.

## 2026-10-21 — WhatsApp labels/read-state feature (not deployed)

- Added one compact phone-label catalog without duplicating phone definitions.
- Added authenticated per-person CRM unread controls and a prepared additive receipt migration.
- Removed fabricated read receipts from stored-message display; unknown delivery is explicit.
- Full label assignment/filter remains blocked on provider association readback.
- No hosted schema changes, provider writes, migration application or deployment.

## 2026-10-21 — WhatsApp unread identifier follow-up

- Preserve strict validation while filtering unsupported stored identifiers from new unread batches.
- Keep affected conversations visible with unknown unread state; do not send unsupported seen requests.
- Mixed/all-unsupported and quota-preservation regression tests added; no schema/provider change.

## 2026-10-21 — Shared WhatsApp phone-label implementation

- Use existing provider single-chat readback, avoiding Docker/service changes.
- Demand-load bounded phone memberships; explicit checked/unknown filtering and compact chips.
- Prepare fresh-read-verified individual changes behind a default-disabled server flag.
- Preserve existing phone definitions, workflow status, team assignment and unread controls.

## 2026-10-22 — Inbox usability (in review)
- Collapsible accessible desktop sidebar, preserving mobile navigation.
- Clear saved-email refresh versus explicit AI-free latest50 mailbox sync; refresh resets older pagination.
- WhatsApp inbox link replaces unavailable placeholder, compact personal unread help.
- Owner/manager persisted CRM identity corrections with validation, visible errors and duplicate preflight.

## 2026-10-22 — Partial mailbox sync visibility
- Failed imports now retain reported saved counts, refresh saved messages after partial saves, and show uncertain timeout/network results without claiming success or retrying automatically.


## SECURITY-001A — 2026-10-30

Prepared isolated SECURITY-001A settings containment from b3b55c8: fresh active owner/manager authorization, safe secret projection, bounded writes, current-token UI callers, alternate configuration-route protection and two narrow provider-key response/transport corrections. No callback, companion, recording, database or deployment configuration changes. See delivery report for final evidence and release gates.


## Independent SECURITY-001 redaction — 2026-11-01

Isolated future provider-envelope credential and variable log/selected immediate-error redaction from prerequisite-dependent SECURITY-001 enforcement. Preserved001A and existing communication contracts. Legacy public endpoints, recording parser and at-rest transcription-error risks remain explicitly unresolved; no full communications recovery or deployment claim.

November1 closeout: security-001-redaction local verification and independent reviews complete; see delivery report. No publication/deployment/hosted mutation.

## F1 release candidate — 2026-11-02

2026-11-04 screenshot follow-up: contained WhatsApp-only outer scrolling with overflow clipping; message history remains independently scrollable. Controlled baseline native-scroll stress displaced the header 256 px, while F1 preserves zero outer offsets. Final browser checks 26/26 and independent review PASS. Browser access now permits Vercel production verification; conditional release gates remain in force.

2026-11-04 follow-up: download loading preserves lightbox click handling and cancellation; WhatsApp root uses explicit flex growth. Added reusable actual-browser lightbox/dimension assertions and two component regressions. Final evidence: 455 tests, 25 browser checks and independent review PASS. Conditional production release remains blocked by Vercel access and unresolved original layout reproduction. No deployment or hosted change.

Prepared F1 on master 37a7253: corrected direct media helper initialization; added narrow media authentication and validation; improved conversation navigation, bounded search, attachment cards and session isolation. Full local regression: 453 tests, TypeScript and production build PASS. Independent scoped code/security PASS; browser evidence is recorded in the delivery report. Feature-branch Git deployments disabled; no merge, deployment or live customer send.
