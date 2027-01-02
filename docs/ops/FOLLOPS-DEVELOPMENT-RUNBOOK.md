# FollOps development runbook (small chunks)

Each chunk fits in one rate-limit window. Paste the prompt under a chunk into a new message after a reset. Standing rules for every chunk: local development only; no merge, deploy, hosted migration, credential change, live message, live publish or provider write; one implementation agent per packet; independent QA, plus security review for auth, credentials or provider work; record actual test counts; push to the packet's own branch and open a draft PR.

Current state (2026-12-16): draft PRs #37 docs, #38 Content Studio, #39 cron compatibility, #40 importer, #41 contacts (F4), #42 strict cron, #43 media attach. Combined branch `integration/2026-12` passes (919 tests, 13 skipped). Release plan: `docs/RELEASE-ORDER-2026-12.md`.

## Chunk 1 — WP-SEC-01 implementation (security, top priority) — DONE (PR #44, head see PR)
Prompt: "Resume WP-SEC-01 in /home/claude/wt-sec01 (branch fix/api-auth-gating, base 41487b4): gate api/contacts.ts, api/crm.ts (except automation run) and api/tasks.ts with the existing authenticate helper, role checks for toggleRule, mergeContacts, migrate and enrichment, SPA sends authHeaders, table-driven tests that every action rejects anonymous callers with zero DB access. Leave recordings and analyze untouched and documented. Commit, push, report."

## Chunk 2 — WP-SEC-01 reviews and fixes — DONE (security and QA PASS, docs corrections applied)
Prompt: "Run independent security and QA reviews on fix/api-auth-gating at its pushed head (include a check that every SPA call carries a token and that cron automation run still works). Apply any should-fix items, re-verify, push, open a draft PR stacked on #41."

## Chunk 2b — Settings 'Run now' button
Prompt: "Add a session-authenticated owner/manager route for the Settings automation 'Run now' button so it works once CRON_SECRET is enforced; fix `dismissedBy` to come from the session; tests, QA review."

## Chunk 3a — Gate `crm?target=analyze` — DONE (PR #46, security and QA PASS)
Finding (from reading the Companion and CallLogSync repos): neither app references analyze at all, and the web app has no caller, so nobody legitimate calls it. Prompt: "Gate crm?target=analyze (analyzeCall, batchAnalyze, getMetrics) behind the existing authenticateRequest helper with owner/manager for the write actions and scoped reads for getMetrics (no arbitrary user_id/org_id), tests, security and QA review, draft PR stacked on fix/api-auth-gating."

## Chunk 3b — Companion device token (needs an app update)
Finding: the Android companion sends NO credentials on any request. It calls POST /api/recordings?action=uploadRecording (multipart), POST/GET /api/whatsapp?action=addGSMCall, getDeviceCommands and ackCommand, and the call-log sync app posts JSON to the webhook URL. Gating these on the server will break the phones until the app is updated. Prompt: "Design and implement a per-device bearer token (random, stored hashed, constant-time compare, revocable) for api/recordings and the companion endpoints in api/whatsapp (addGSMCall, getDeviceCommands, ackCommand, getForwardStatus if used by the app), with a compatibility window (enforce flag, default off, logging unauthenticated device calls), the Android companion change as a patch in /home/claude/dhd-crm-companion (do not push), tests, security and QA review." Rollout needs you to rebuild and install the updated app on each phone, then switch enforcement on.

## Chunk 4 — SSRF guard for the enrichment scraper — DONE (PR #45, security PASS)
Prompt: "Add an SSRF guard to scrapeWebsite in api/contacts.ts (https only, resolve and block private/link-local/loopback addresses, redirect:'error' or revalidated redirects, size and time limits), tests with hostile URLs, QA and security review."

## Chunk 4b — mediaProxy SSRF — DONE (PR #47, WP-SEC-04, security and QA PASS; one disclosed behaviour change for non-media documents in URL mode)
Prompt: "Implement WP-SEC-03: api/whatsapp.ts mediaProxy URL mode fetches a request-supplied URL for any authenticated user. Restrict to hosts of stored media_url rows and the configured Evolution host, route through src/lib/safe-fetch (add a media variant), keep redirect rules, tests with hostile URLs, security and QA review, draft PR stacked on fix/scrape-ssrf-guard."

## Chunk 5 — WP-OPS-01 response-time measurement
Prompt: "Implement WP-OPS-01 on a new branch from master: response-time and assignment measurement from existing CRM interactions, separate development from live operational acceptance, tests, docs, QA review, draft PR."

## Chunk 6 — WP-WA-01 delivery and read receipts
Prompt: "Implement WP-WA-01: reconcile delivery/read receipts from Evolution MESSAGES_UPDATE events only where the payload shape can be verified from the repo or docs; otherwise document the blocker. Monotonic status updates, tests, security and QA review. Note api/whatsapp.ts is a hot file; re-check tests/settings-scope.test.ts rules."

## Chunk 7 — WP-AUTO-01 automation foundation
Prompt: "Implement WP-AUTO-01: durable claims, duplicate prevention, stop conditions and transactional outbox, with additive migration and real-Postgres concurrency tests (same method as the importer harness). No live sends. QA and security review."

## Chunk 8 — Marketing attribution
Prompt: "Implement attribution linking social campaigns to enquiries, quotations, orders and verified net revenue, reporting only; additive migration if needed; tests; QA and security review."

## Chunk 9 — Guided conversations and AI reply drafts
Prompt: "Implement guided conversation flows and knowledge-grounded AI reply drafts that staff must approve before sending; no autonomous sending; data minimisation and redaction before any model call; QA and security review."

## Chunk 10 — Integration refresh and release-group prep
Prompt: "Refresh integration/2026-12 from current master with all open PRs, run full tests, real-Postgres harness and the browser smoke test, update docs/RELEASE-ORDER-2026-12.md with final results and exact-head review coverage, and report the first release group ready for owner authorisation."

## Owner actions (not developable by me)
1. Set CRON_SECRET in Vercel Production, redeploy, confirm one 09:00 run returns 200, then authorise merging #42.
2. Provide a verified Supabase backup or native Postgres access.
3. Decide the pre-apply items in docs/BRIGHTBEAN-CONTENT-STUDIO-DELIVERY.md and the F4 phone-policy residuals.
4. Authorise each merge, deploy, hosted migration and first live publish separately.
