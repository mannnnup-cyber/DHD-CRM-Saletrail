# Social media and WACRM reconciliation — 2026-12-13

Status: assessment only. No application code, hosted configuration, database, provider, deployment or message was changed. Companion to `docs/DHD-Social-Media-Master-Plan.md` and `docs/FollOps-WACRM-Assessment-2026-12-13.md` (both PR #37); the unified plan is `docs/context/DEVELOPMENT_ROADMAP.md`.

## 1. Method and evidence limits

- Baseline: master `e0c4c55` (PR #36 merged). All branches and PRs compared against it through the GitHub API; 17 branches carry commits not on master.
- Read directly in this review: both PR #37 documents; `AGENTS.md`; `docs/context/*`; the Content Studio, CONTACT-001A and Nov 2 state-reconciliation documents (read from their branches); master source for contacts, WhatsApp ack handling, cron and API entry points; WACRM `183b310` (MIT, 2026-12-12) source for the files listed in section 5.
- **Trial (discarded):** BB-01..BB-07 of `feat/brightbean-content-studio` were cherry-picked onto master in a scratch worktree, then removed. Source applied with no conflicts. Conflicts were confined to five `docs/context/*.md` files and `vercel.json`. `tsc --noEmit` passed. 692 of 701 tests passed (the branch's own reports give 244 tests in total and 54 in the BB-08 focused run; the 70 quoted below is the publishing and social subset of this trial). The 9 failures are all in `tests/settings-scope.test.ts`, which runs `git show <baseline>` and cannot work in a shallow clone; the same 9 fail on pristine master here. Treat the trial as evidence of low integration risk, not as a release test.
- **Not re-verified here:** anything hosted or live — Vercel/Supabase/Evolution/BrightBean state, whether production runs `e0c4c55`, whether WhatsApp currently receives messages, the Content Studio database objects (last read-only catalog check 2026-11-02: 0 of 13 tables, 0 of 6 functions), and the Companion Android repo. Those rows below say so.
- State vocabulary follows the Nov 2 reconciliation: implemented, tested, pushed, merged, deployed, production-verified are separate stages; none implies the next.

## 2. Current development status

| Area | On master (merged) | Unmerged / open | Gaps and blockers | Live evidence |
|---|---|---|---|---|
| WhatsApp / Evolution | F1 media + inbox UI (#24), labels/unread (#16–19), QR/pairing reconnect (#31–33), phone re-link (#35, Dec 10), settings containment and provider redaction (#22, #23), webhook/cron hardening (#26) | Residual diffs on `fix/communications-access-control`, `fix/whatsapp-inbox-ui` not audited against #24 | Delivery/read receipts are ignored (`api/whatsapp.ts:277`, although `MESSAGES_UPDATE` is subscribed at `:552`). Evolution webhook authenticity checks still fail open (task board). Repeated "connected but silent" sessions (Dec 1–10 changelog). No response-time or first-reply metric; only `whatsapp_chats.assigned_to_user_id` exists. | Pairing code and re-link never confirmed end to end on the live phone (changelog). Current inbound flow not verified in this review. |
| Email | Saved inbox, manual AI-free latest-50 import, partial-sync refresh (#7–9, #12–13, #20–21) | — | No automatic collector. Gmail app password needs owner action. Resend outbound broken (domain verification suspected, unconfirmed). | Historical acceptance only. |
| GSM / Android | Server actions `addGSMCall`, `getGSMCalls`, devices; bridged to interactions | `review/security-001c-forwarding` (forwarding auth, unmerged); Android reliability branch is local to the Companion repo and unpublished | Server duplicate-safe call persistence and receipts not built; Gradle/carrier acceptance blocked (Nov 2). | None current. |
| Contact identity | `resolveContact` in `api/contacts.ts` (email OR phone, first match, auto-link) | `feat/contact-001a-secure-review` (7 commits, 52 behind master; view-security SQL unapplied) | `api/contacts.ts:27` interpolates the email unescaped into a PostgREST `.or()` filter; the same pattern was found and fixed in WooCommerce persist after review (wildcard and filter-injection class). Not exploit-tested here. CONTACT-001A policy: no automatic merge, no global unique phone/email. | Hosted views lack `security_invoker` until the prepared migration is approved and applied. |
| WooCommerce | Connector (#30), webhook auth (#34), stored-order view (#36) | PR #14 (draft, conflicting, 18 files) | Live REST blocked by store firewall (Dec 6 note). Webhook secret and activation pending. First real sync can create a burst of stale-order tasks (changelog warning). `woo_orders.status` CHECK too narrow. | Authenticated store read not verified. |
| BrightBean Social Inbox | Owner/manager history, drafts, explicit send (#10, #11) | — | No fresh inbound or live reply test; YouTube token expired; reps denied by design. | Historical only. |
| Content Studio (publishing) | Not on master | `feat/brightbean-content-studio` BB-01..BB-08 (no PR to master); PR #15 stacks pilot content on it | Hosted migration never applied (backup safeguard blocked: native Postgres connection for the project not available, BB-08). No live publishing ever exercised. Studio is 65 commits behind master. | None. |
| Content importer | Not on master | Specification only (`content/dhd-social-pilot-2026-10/IMPLEMENTATION-PROMPT.md`) | Not implemented. | — |
| Marketing attribution | Nothing | Studio has `social_attributions`, manual CRM evidence and UTM links | No automatic conversion tracking, no funnel or net-revenue view, no enquiry-to-order link. | — |
| Automation and AI | automation rules stored as `automation_rules` rows (11 per MILESTONES, not independently counted), run by `api/crm.ts`, one daily cron (`0 9 * * *`), task and action list, email analysis and lead enrichment (OpenAI/Anthropic) | — | **Cron authentication (`api/crm.ts:649-651`):** the run endpoint reads only `x-cron-secret` or `?secret=` and **accepts any caller when `CRON_SECRET` is unset**; Vercel cron sends `Authorization: Bearer`, so setting the secret would make the scheduled call fail unless the header check is fixed. PR #26 did not touch `api/crm.ts`. Whether `CRON_SECRET` is set in production is unverified. No event ledger, outbox, lease claims or stop conditions. AI reply drafting is planned, not built. No knowledge base, guided flows or human handoff. | Unverified. |

### Branch and PR disposition (recommendations, nothing was changed)

| Item | Recommendation |
|---|---|
| PR #14 `fix/woocommerce-sync` | Superseded in intent by #30, #34, #36. Close after the owner confirms the resumable `woo_sync_state` design is not wanted. |
| PR #15 pilot content | Keep as content donor. Its base is the Studio branch, so it cannot go to master alone; take the content files after WP-SOCIAL-01. October dates are expired. |
| `feat/brightbean-content-studio` | Source donor for WP-SOCIAL-01. Do not merge as is (65 behind, docs conflicts, feature-branch deployment guard in `vercel.json`). |
| `feat/contact-001a-secure-review` | F4 donor; reconcile with master before any release. |
| `review/security-001c-forwarding` | F3 authorization slice; owner review. |
| `fix/whatsapp-inbox-ui`, `fix/communications-access-control`, `fix/whatsapp-media-initialization` | F1 donors, mostly absorbed by #24. Diff against master, then archive. |
| `feat/f1-whatsapp-media-inbox` | F1 merged via #24. Archive the branch; master's `vercel.json` still carries a deployment guard naming it, to remove in a later housekeeping packet. |
| `docs/state-reconciliation-2026-11-02` | Its `DEVELOPMENT_ROADMAP.md` is superseded by this PR. `INTEGRATION_STATUS.md`, `SECURITY_RELEASE_LEDGER.md` and `CODE_STATE_INVENTORY.json` exist only there and are dated Nov 2: owner decides whether to merge them selectively or archive. |
| Old `WP-*`, `planning/*`, `chore/*` branches | Reference only. |

## 3. Social media gaps against the master plan

The plan's section 9 register, corrected with evidence:

| Capability | Plan says | Evidence | Remaining work |
|---|---|---|---|
| Content Studio core | Implemented on branch; reconcile | Applies to current master cleanly; type-checks; 70 publishing/social tests pass including real PostgreSQL (PGlite) SQL tests | Port as one isolated branch (WP-SOCIAL-01). Studio migration timestamp `20261018000100` sorts before master's `20261021172932`: apply by approved explicit SQL, not CLI auto-ordering. |
| Approval, idempotency, revision invalidation, per-destination claims | Preserve | All present on the branch (database-computed snapshot hash, lease-token fencing, independent IG/FB outcomes, uncertain results never auto-retried) | Preserve unchanged; do not weaken for the importer. |
| Draft pack importer | Implement if absent | Absent | WP-SOCIAL-02. Needs the Studio tables, so it cannot start before WP-SOCIAL-01. |
| Brand / campaign / calendar | Verify, add brief fields if missing | Present. Objective, CTA, audience and tracking-reference fields not confirmed | Field audit inside WP-SOCIAL-02/04, additive only. |
| Media library | Verify local preview, checksum, rights | Single JPEG/PNG up to 2 MiB, checksum bound into the approved snapshot | Add rights/consent metadata (plan section 4). |
| Publishing | Verify independent IG/FB | Implemented and unit/SQL tested; never run against hosted | Hosted staging and one controlled live post (WP-SOCIAL-03, owner-gated). |
| Status refresh | Periodic read-only reconciliation later | Manual bounded reconciliation exists | WP-SOCIAL-05 after UAT. |
| Analytics / funnel | Add funnel and order linkage if missing | Manual attribution evidence and UTM links only | WP-SOCIAL-04, depends on contact identity (F4) and verified order data (F5). |
| Social inbox routing to CRM | Verify inbound; no duplicate contacts | Inbox reads and drafts exist; no contact linking by design; reps not mapped to BrightBean | WP-SOCIAL-06, depends on F4. |
| Hosted migration and live UAT | Separate release | Blocked at backup safeguard since Oct 20 | Owner action: secure native Postgres connection and verified backup. |
| Response SLA KPI | 90% within 2 business hours | No first-response measurement exists in any channel | WP-OPS-01 is a prerequisite for that KPI. |

Operational constraints found: the repo has 12 `api/*.ts` entry points and the Studio delivery doc notes the project has twelve API entry points; no repo document states a platform limit, so treat 12 as a working constraint and verify the Vercel plan, so new endpoints must dispatch inside existing handlers (the Studio does this with `module=publishing` in `api/social.ts`). A merge to master auto-deploys (AGENTS.md rule 5): a Studio merge before its hosted migration would expose a route over absent tables, so the packet must keep the route truthful about readiness or stay unmerged until staging.

## 4. Corrections to earlier statements

- My 2026-12-11 summary said the CRM has "no publishing or scheduling". That was true of master only. A complete publishing implementation exists on `feat/brightbean-content-studio`, unmerged and never applied to a hosted database.
- `docs/context/INTEGRATIONS.md` still lists BrightBean `/accounts/` as HTTP 500; the task board and the Social Inbox work packet record it as returning 200. Corrected in this PR.
- The WACRM assessment says WACRM's cron claim is "best-effort". The claim is an atomic conditional update (`update … where id = ? and status = 'pending'`), which is race-safe for a single row. The real weakness is different, see section 5.

## 5. WACRM evaluation (independent)

Reviewed: `contacts/dedupe.ts`, `whatsapp/message-status-sync.ts`, `whatsapp/webhook-signature.ts`, `automations/engine.ts`, `flows/engine.ts`, `ai/auto-reply.ts`, `ai/knowledge.ts`, `ai/defaults.ts`, `ai/context.ts`, `app/api/automations/cron/route.ts`, `rate-limit.ts`, `api-keys/keys.ts`, `webhooks/ssrf.ts` and `pinned-fetch.ts`, `whatsapp/encryption.ts`, `docs/mcp.md`, migration `022_contact_phone_dedup.sql`. WACRM is MIT, copyright 2026 Arnas Donauskas.

| Capability | Finding | Reuse for FollOps |
|---|---|---|
| Outbound status reconciliation | Monotonic status progression; a status that arrives before its message is parked in `pending_message_statuses` and applied later; 24-hour TTL; keyed on the provider message id | **Adopt the pattern.** Re-implement against Evolution message ids and payloads (unverified: Evolution 2.3.7 `MESSAGES_UPDATE` shape must be observed first). |
| Contact dedupe | Digits-only normalized phone, unique index on `(account_id, phone_normalized)`, and a one-time, re-runnable `SECURITY DEFINER` function that re-points child rows and then **deletes the duplicate contact** (WACRM states no data loss; the migration has no undo path) | **Reject the constraint and the merge.** It contradicts CONTACT-001A (no automatic merge, no global unique phone, shared numbers retained deliberately) and deletes rows without an undo path. Adapt only phone normalization and CSV pre-import de-duplication. |
| Automation engine | Pending-execution rows claimed by conditional update; stalled claims requeued after 15 minutes; one active flow run per contact via a partial unique index | **Adapt** the claim, unique-run and stop-condition ideas. Gap to fix: requeue after a crash can repeat a side effect that already happened (no outbox or per-step idempotency key). FollOps needs a transactional outbox with a unique key per outbound action. |
| Guided flows | Node graph persisted per run, optimistic update on `current_node_key`, idempotent inbound handling, timeout sweep | **Adapt** the persistence and concurrency design. The interactive buttons and lists are Meta Cloud API features; whether Evolution 2.3.7 delivers them reliably is unverified, so design the pilot around plain-text numbered replies. |
| AI auto-reply | Sends the model's text to the customer with no human review of each reply (it stands down when a human is assigned to the thread); last messages go to the model unredacted; prompt-level injection defense only; per-conversation reply cap with atomic slot claim; handoff sentinel; throttle is in-memory | **Reject auto-send.** Adopt as agent-assist only: draft, show sources, staff sends. Reusable: untrusted-content system prompt, handoff sentinel, atomic reply-slot idea, hybrid retrieval shape. |
| Knowledge retrieval | Chunking plus optional embeddings (pgvector) plus Postgres full-text fallback | **Adapt**, full-text only at first (no new vector extension or external embedding provider without a data-policy decision). |
| Webhook signing | Meta HMAC-SHA256 on the raw body; fails closed when the secret is unset; constant-time compare | **Concept only.** Not applicable to Evolution. FollOps' open item (fail-open Evolution webhook) needs its own design; the fail-closed contract is the transferable part. |
| Rate limiting | In-memory per process; WACRM itself documents that scaling out defeats it | **Reject** for anything that protects a side effect. FollOps already notes the same limit in Studio; use database-backed limits. |
| API keys / MCP | Keys shown once, stored as SHA-256 of a high-entropy secret, scoped, prefixed; MCP read-only unless opted in | **Defer, then adapt** after the Stage 2 API authentication redesign. The key and scope design is sound. |
| SSRF guard | Outbound webhook delivery resolves DNS, rejects private/reserved addresses, pins the connection, refuses redirects | **Donor** for any future outbound call to user-supplied URLs; relevant to the open SSRF remediation item. |
| Secret encryption | AES-256-GCM with a versioned keyring and legacy key id | **Donor** for the undecided "encrypted secret storage" decision (Stage 2). Needs security review before use. |
| Broadcast templates and consent | Meta template rules; per-recipient delivery lease and resume | **Defer.** Different provider rules; no opt-in policy exists. |
| Multi-tenant accounts and RLS | Account-scoped model throughout | **Defer.** Not needed for DHD; would remodel tenancy. |
| Visual builder UI | Depends on the engine above | **Defer until** a working engine and one proven recipe exist; build the UI last. |

Licensing: any copied file must keep the MIT notice and record the WACRM commit; prefer re-implementation from the pattern. No dependency or code was taken in this review.

## 6. Decisions needed from the owner

1. Approve WP-SOCIAL-01 as the next packet (section B of the roadmap), keeping it unmerged until staging is authorized.
2. Provide a secure native Postgres connection for the FollOps Supabase project (or confirm a verified backup) so hosted staging can proceed; this has blocked the Studio since Oct 20.
3. Close PR #14, or confirm the resumable-sync design is still wanted.
4. Decide whether the Nov 2 docs branch is merged selectively or archived.
5. Confirm who owns marketing, the response SLA, and any delegated approval (plan section 12); confirm the Vercel plan and the 12-function ceiling.
6. Data policy for AI: which customer data, if any, may reach an external model; whether to approve AI reply drafts at all before an agent-assist pilot.
7. Confirm current state of items this review could not see: WhatsApp inbound flow, production commit, `CRON_SECRET`, Evolution webhook authentication.
