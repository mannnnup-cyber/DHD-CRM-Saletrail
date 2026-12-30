# Development roadmap — unified

Updated 2026-12-13 against master `e0c4c55`. Supersedes the Nov 2 `DEVELOPMENT_ROADMAP.md` that exists only on the unmerged `docs/state-reconciliation-2026-11-02` branch; its F1–F6 packets are carried forward below with current status. Evidence and method: `docs/SOCIAL-WACRM-RECONCILIATION-2026-12-13.md`. Inputs: `docs/DHD-Social-Media-Master-Plan.md`, `docs/FollOps-WACRM-Assessment-2026-12-13.md`.

This document authorizes no implementation, merge, deployment, hosted change, credential change or message. Each packet is started by a work packet under `docs/work-packets/` following `AGENTS.md` (one packet, one branch, one implementation agent, independent QA, security review where AGENTS.md requires it). Start every packet from current master and reuse reviewed donors; never reset master to an old feature tree.

> Status note 2026-12-27: this roadmap is dated 2026-12-13 and its packet statuses lag. Draft PRs #37-#56 now exist for most packets (none merged); release order and gates are in `docs/ops/FOLLOPS-MASTER-RELEASE-PLAN.md`. Statuses below are not rewritten here.

## Rules for sequencing

- Three lanes run in parallel only where files do not overlap. Reliability work (Lane A) is never interrupted by feature work.
- `api/whatsapp.ts` is the hot file for Lane A. No packet that edits it starts until the owner marks WhatsApp stable.
- The repo has 12 `api/*.ts` entry points. No document confirms a platform limit; treat 12 as a working constraint (verify the Vercel plan) and dispatch new endpoints inside existing handlers.
- A merge to master auto-deploys. Packets that add tables or routes keep them unreachable, or truthful about readiness, until their hosted migration is separately authorized.
- Every hosted migration, provider write, live message or credential action is a separate owner-authorized step with a verified backup.

## A. Reliability lane (existing; owner-gated; do not interrupt)

| Packet | Status at master `e0c4c55` | What remains |
|---|---|---|
| F1 WhatsApp media and inbox UI | Merged #24 (Nov 4); related fixes #25, #31–33, #35 | Controlled non-customer attachment test; confirm inbound flow after the Dec 10 re-link; audit residual diffs on `fix/communications-access-control` and `fix/whatsapp-inbox-ui` then archive |
| F2 Email freshness | Manual import only | Owner: Gmail app password, Resend domain. Then a bounded collector design |
| F3 Call history and forwarding | SECURITY-001C unmerged on `review/security-001c-forwarding`; Android local | Owner review of 001C; server duplicate-safe call persistence before any Android pilot |
| F4 Contact identity | CONTACT-001A unmerged, 52 behind master | See F4 below |
| F5 WooCommerce | Merged #30, #34, #36; PR #14 stale | Owner: store firewall, webhook secret and activation, controlled first order, approval for historical backfill and automation burst; close PR #14 |
| Security ledger (INC-001, legacy service-role key, Evolution webhook fail-open, `evolution_user`, automation endpoint open when `CRON_SECRET` is unset) | Open (task board; cron finding verified 2026-12-13) | Owner-gated; unchanged by this roadmap |

### F4 Contact identity (existing packet, expanded)

- **Objective:** one correct contact per person without silent merges; prerequisite for attribution, automation and any channel routing.
- **Reuse:** CONTACT-001A (`3257ce3` lineage): secure duplicate review, comparison, keep-separate decisions.
- **Missing:** reconcile with master; the prepared view migration (unapplied); replace the unescaped email filter in `resolveContact` (`api/contacts.ts:27`) with parameterized lookups and exact-match checks, as already done in WooCommerce persist; phone normalization helper shared by WhatsApp, GSM and email.
- **Depends:** none. **Priority:** P1.
- **Scope:** code reconciliation and tests first; hosted migration only after approval. No automatic merge, no global unique phone or email.
- **Acceptance:** filter-injection and wildcard regression tests; duplicate review works for owner, manager, assigned rep; hosted role tests after migration approval.
- **Owner decisions:** approval and backup for the view migration.

## B. Social lane (new)

Next packet is **WP-SOCIAL-01**. [SUPERSEDED 2026-12-30: WP-SOCIAL-01 is implemented as draft PR #38; see the status lines under each packet heading and `docs/ops/FOLLOPS-MASTER-RELEASE-PLAN.md`. Owner policies: `docs/ops/OWNER-DECISIONS-2026-12.md` D4.]

### WP-SOCIAL-01 Content Studio refresh onto current master — NEXT

> Status 2026-12-30: implemented as draft PR #38 (47aec2d), reviewed (security and QA PASS), not released. SUPERSEDED 2026-12-30: the "NEXT / not started" status in this heading.
- **Objective:** put the already-built publishing core on master's lineage without enabling it, so later packets can use its tables and code.
- **Reuse:** `feat/brightbean-content-studio` commits BB-01..BB-07 (`d38b7e7`, `6ac7bac`, `ca8d86d`, `40429fc`, `3bbeb8a`, `c38d741`, `7315ec2`). A discarded trial applied them to `e0c4c55` with no source conflicts, `tsc` clean, 692 of 701 tests passing (9 environmental, see reconciliation section 1).
- **Missing:** the port as a reviewable branch; truthful "not initialized" state while tables are absent; docs updates; migration timestamp handling (`20261018000100` sorts before master's `20261021172932`).
- **Depends:** none. **Priority:** P1.
- **Scope:** one branch from master; cherry-pick BB-01..BB-07 source, tests and migration file; do not take BB-08 docs, the feature-branch `vercel.json` guard or pilot content; re-run GitNexus impact on `api/social.ts`, `App.tsx`, `Sidebar.tsx`; keep `SOCIAL_PUBLISHING_WRITES_ENABLED` and `SOCIAL_AI_ENABLED` default off; draft PR, no merge.
- **Acceptance:** type-check, build and the full suite pass in an environment with full git history; publishing SQL tests pass on real PostgreSQL (PGlite); Social Inbox tests unchanged; with no tables the Studio route shows a clear not-ready state and performs no writes; independent QA and security review (credentials, privileged operations and external integration are involved).
- **Risks and decisions:** merge timing (auto-deploy); where the migration sits relative to the WhatsApp read-state migration; none requires the owner until the merge decision.

### WP-SOCIAL-02 Draft-pack importer

> Status 2026-12-30: implemented as draft PR #40 (08acb3b, importer) and #43 (34fe890, media attach), reviewed, not released. SUPERSEDED 2026-12-30: "not implemented".
- **Objective:** import the six-concept pilot (twelve drafts) durably and repeatably, draft-only.
- **Reuse:** Studio tables, revisions, media checksum rules and approval invalidation; `content/dhd-social-pilot-2026-10` assets, manifest and `IMPLEMENTATION-PROMPT.md`.
- **Missing:** the importer itself; validation of hashes, MIME, paths and stale times; account mapping; import wizard.
- **Depends:** WP-SOCIAL-01. **Priority:** P1.
- **Scope:** unique identity workspace + pack + post + variant; version fingerprint and compare-and-swap; no provider call; imports never approve; edited or approved posts are protected on re-import.
- **Acceptance:** plan section 11 phase B: six images and twelve drafts; identical and concurrent re-import still twelve; invalid hash, corrupt file, unsafe path, stale time, missing account and cross-workspace attempts denied; zero provider writes.
- **Risks and decisions:** owner approves brand and logo, re-dated schedule, whether October assets are still valid.

### WP-SOCIAL-03 Hosted staging and one controlled live post
- **Objective:** prove the system against real Supabase and BrightBean once, safely.
- **Reuse:** BB-07 readiness checks, BB-08 plan, plan sections D and E.
- **Missing:** verified backup and native Postgres connection; staged migration; hosted role and RLS tests; one owner-approved Instagram post, then Facebook only if separately approved.
- **Depends:** WP-SOCIAL-01 (02 recommended). **Priority:** P1, owner-gated.
- **Scope:** additive migration on a verified isolated project first; writes gate on only for the approved test, then off.
- **Acceptance:** hosted denials verified; native post id and time recorded; one scheduled post does not duplicate on repeat click; cancellation path tested only with explicit authorization.
- **Risks and decisions:** the BB-08 backup blocker; exact asset, caption, account and Jamaica time; BrightBean plan and permissions; AI provider and data use.

### WP-OPS-01 Assignment and response-time metrics

> Status 2026-12-30: implemented as draft PR #50 (11c27a0), reviewed, not released; business hours and other inputs are still pending the owner. SUPERSEDED 2026-12-30: "planned".
- **Objective:** measure first response and unassigned load, the data the plan's response-SLA KPI needs.
- **Reuse:** `whatsapp_chats.assigned_to_user_id`; WACRM idea of ownership and response analytics (adapt gaps only).
- **Missing:** first-response timestamps per conversation, business-hours definition, dashboard.
- **Depends:** WhatsApp stable (touches `api/whatsapp.ts`). **Priority:** P2.
- **Scope:** read-only metrics from stored messages first; no behavior change to sending.
- **Acceptance:** metric reproducible from stored rows; unknown stays unknown; tests for edge cases (night hours, reassigned chats).
- **Risks and decisions:** staffing hours and SLA target.

### WP-SOCIAL-04 Planning fields, funnel and attribution
- **Objective:** enquiry to quote to paid order evidence per post and campaign, with honest unknowns.
- **Reuse:** `social_attributions`, UTM links, campaigns; WooCommerce order records; contact identity from F4.
- **Missing:** objective, CTA and audience fields if absent; enquiry-to-quote-to-order links; deduplicated, currency-aware net revenue with refunds; funnel dashboard.
- **Depends:** SOCIAL-03, F4, F5, OPS-01. **Priority:** P2.
- **Scope:** additive schema; manual evidence plus tracked reference; never sum currencies without a recorded conversion.
- **Acceptance:** plan section 8 rules; no causal claims from engagement.
- **Risks and decisions:** confirm WooCommerce and payment linkage before automated revenue attribution.

### WP-SOCIAL-06 Social inbox to CRM routing
- **Objective:** inbound social enquiries become contacts and tasks without duplicates.
- **Reuse:** Social Inbox (#10); F4 identity review.
- **Missing:** link social sender to a contact by verified evidence only; task creation; assignment (no BrightBean-to-rep mapping exists).
- **Depends:** F4, SOCIAL-03. **Priority:** P2.
- **Acceptance:** no automatic identity guess; duplicate review path.
- **Risks and decisions:** rep-to-BrightBean mapping, privacy of social message content.

### WP-SOCIAL-05 Read-only status reconciliation schedule
- **Priority:** P3. After live UAT and provider rate limits are known; bounded, resumable, never publishes or retries. **Depends:** SOCIAL-03. Reuse the Studio's manual reconcile command.

## C. CRM foundation lane (WACRM-derived, adapted)

### WP-WA-01 Evolution delivery and read receipts

> Status 2026-12-30: implemented as draft PR #51 (b64fa02), reviewed, not released, flag off. SUPERSEDED 2026-12-30: "planned".
- **Objective:** show true delivered, read and failed states.
- **Reuse:** WACRM monotonic status and parked early-status pattern (`message-status-sync.ts`).
- **Missing:** observed Evolution 2.3.7 `MESSAGES_UPDATE` payload; status columns; handling of late and out-of-order events (`api/whatsapp.ts:277` currently ignores them).
- **Depends:** WhatsApp stable; webhook authentication decision. **Priority:** P2.
- **Scope:** discovery first (read-only log observation), then implementation.
- **Acceptance:** out-of-order, duplicate and early statuses covered; no status regresses.
- **Risks and decisions:** live observation needs owner approval of a controlled test message.

### WP-AUTO-01 Automation foundation

> Status 2026-12-30: implemented as draft PR #52 (20cf518), reviewed, not released, flag off. SUPERSEDED 2026-12-30: "planned".
- **Objective:** safe, auditable follow-up automation beyond the daily cron.
- **Reuse:** `automation_rules` and `automation_runs`, tasks, action list; WACRM claim, stalled-requeue and one-active-run-per-contact ideas.
- **Missing:** event ledger, transactional outbox with a unique key per outbound action, lease claims, stop conditions (reply, opt-out, order fulfilled), human-approved send. First fix cron authentication: `api/crm.ts:649-651` accepts any caller while `CRON_SECRET` is unset and does not read Vercel's `Authorization: Bearer` header. Setting the secret before the header fix would stop the schedule.
- **Depends:** F4 (the cron authentication fix has no dependency and is owner-gated). **Priority:** P2.
- **Scope:** no automatic external sends in the first release; suggestions land as tasks.
- **Acceptance:** duplicate webhook, overlapping invocation, crash after side effect, and cross-project access tests.
- **Risks and decisions:** cron secret; consent and opt-out policy.

### WP-FLOW-01 Guided quote intake with human handoff (pilot)
- **Objective:** capture product, quantity, due date and artwork for quotes, then hand to a rep.
- **Reuse:** WACRM per-run persistence and optimistic-transition design.
- **Missing:** text-menu flow (numbered replies) because Evolution button support is unverified; handoff to a named rep; quote creation link.
- **Depends:** AUTO-01, WA-01. **Priority:** P2.
- **Acceptance:** no price, stock or lead-time promises; restart-safe; duplicate inbound does not advance twice.
- **Risks and decisions:** owner approves menu wording and ownership rules.

### WP-AI-01 Agent-assist reply drafts with knowledge sources

> Status 2026-12-30: first slice implemented as draft PR #54 (5b0594f, guided drafts, no provider wired), reviewed, not released, flag off. SUPERSEDED 2026-12-30: "planned". Knowledge sources not implemented: not verified beyond the PR.
- **Objective:** faster, consistent replies, human-sent. This already appears as planned work on the task board; do not duplicate it.
- **Reuse:** WACRM prompt structure (untrusted-content rule, handoff sentinel), Postgres full-text retrieval.
- **Missing:** DHD FAQ and policy store, source citation in the UI, data minimization, cost cap.
- **Depends:** owner data-policy decision. **Priority:** P2.
- **Acceptance:** every suggestion cites sources; staff edit and send; no automatic send; no customer details to an external model beyond the approved policy.
- **Risks and decisions:** which model and data may be used.

### WP-API-01 Scoped API keys and read-only MCP
- **Priority:** P3, deferred. **Depends:** Stage 2 API authentication redesign. Reuse WACRM key design (hashed high-entropy keys, scopes, read-only default) after security design; SSRF guard and secret-encryption patterns are donors for the open security items.

## D. Rejected or deferred

| Item | Decision | Reason |
|---|---|---|
| Fork or wholesale merge of WACRM | Rejected | Different provider, schema, tenancy and role model |
| Automatic contact merge and global unique phone | Rejected | Contradicts CONTACT-001A; irreversible |
| AI auto-reply without review | Rejected | Pricing and capacity claims; privacy; owner policy |
| In-memory rate limiting for side effects | Rejected | Defeated by serverless scale-out |
| Meta webhook signature code | Rejected as code | Provider mismatch; keep the fail-closed principle |
| Template broadcasts and consent engine | Deferred | Needs Meta provider decision and opt-in policy |
| Multi-tenant account model | Deferred | Not needed for DHD |
| Official Meta Cloud API adapter | Deferred | Separate business and compliance decision |
| Visual automation builder UI | Deferred | After AUTO-01 and one proven recipe |
| Paid advertising, video, carousel, other channels | Deferred | Out of initial scope per the plan |

## E. Sequence

1. **Now (no owner dependency):** WP-SOCIAL-01; F4 code reconciliation in parallel (disjoint files). Owner clears the Lane A items.
2. WP-SOCIAL-02 once 01 is accepted.
3. Owner provides the backup connection, then WP-SOCIAL-03 (staging, then one live post).
4. WP-OPS-01 and WP-WA-01 once WhatsApp is declared stable; WP-AUTO-01 after F4.
5. WP-SOCIAL-04, WP-SOCIAL-06 after live UAT and F4/F5.
6. WP-FLOW-01, WP-AI-01 after AUTO-01 and the data policy.
7. Later: SOCIAL-05, API/MCP, builder UI.

## F. Parallel risk lane (unchanged)

INC-001 credential history, anonymous communications and machine trust boundaries, the deferred legacy service-role key, Evolution webhook authentication and `evolution_user` remain open and owner-gated. No packet here weakens or bypasses them.
