# FollOps — WACRM Evaluation and Selective Adoption Plan
**Date:** 2026-12-13  
**External repository:** https://github.com/ArnasDon/wacrm  
**Target:** https://github.com/mannnnup-cyber/DHD-CRM-Saletrail  
**Status:** Research and recommendations; no implementation, provider migration or deployment authorized.

## Executive decision
**Recommendation: selectively adapt ideas, not fork/merge WACRM into FollOps.** WACRM targets Meta's official WhatsApp Cloud API; FollOps operates an Evolution API integration, alongside GSM, IMAP, WooCommerce and other local workflows. Despite the shared Next.js/Supabase/TypeScript technology, the database, provider contracts, role model and routing assumptions differ. Treat WACRM as reference code requiring independent review, adaptation and tests. MIT license permits reuse subject to retaining required copyright/license notices; verify notices in copied files.

## Sources and verification
Reviewed WACRM public README, package.json, docs/public-api.md, docs/mcp.md and directly inspected implementation files including `src/lib/automations/engine.ts`, `src/lib/flows/engine.ts`, `src/lib/ai/auto-reply.ts`, `src/lib/ai/knowledge.ts`, `src/lib/contacts/dedupe.ts`, `src/lib/whatsapp/message-status-sync.ts`, `src/lib/whatsapp/webhook-signature.ts`, `src/app/api/automations/cron/route.ts`, and `src/app/api/flows/cron/route.ts` on public main as of this review. Confirmed FollOps master tree contains Social Inbox but not the October Content Studio feature tree; feature work exists on separate branches. Neither repository's production runtime, actual security posture nor reliability was penetration tested. WACRM documentation may describe functionality that has limitations in real deployment.

## Capability transfer matrix
| WACRM capability | Evidence | FollOps opportunity | Priority / gate |
|---|---|---|---|
| Visual no-code automations | Automations UI, engine, cron, tests | Qualify WhatsApp enquiries, create lead, tag product needs, assign sales, alert when follow-up due; design as channel-neutral event engine | **High — design after current CRM reliability work** |
| Guided conversation flows | Flows UI/engine; persisted node graph, timeout handling, interactive buttons | Guided quote intake for products, print/stitch, quantity, artwork, due date; human handoff to Sales | **High — targeted pilot** |
| AI drafts + knowledge retrieval | `src/lib/ai/*`; keyword/full-text and optional semantic retrieval; handoff logic | DHD FAQ and policies for *draft suggestions*, not autonomous claims on price/capacity | **High for agent assist; defer automatic replies** |
| Team-shared inbox operations | Assignment, statuses, notes, unread and response analytics in README | Audit current FollOps WhatsApp UX; adapt only gaps such as ownership, internal notes, SLA and escalation | Medium; avoid redoing accepted F1 |
| Contact normalization/dedupe | Shared dedupe module, normalized-key unique constraint | Inform F4 duplicate-contact work and channel identity consolidation | **High — F4** |
| Outbound delivery status reconciliation | Pending statuses, monotonic progression, TTL | Better Evolution delivery/read/failure status and late webhook handling | Medium-high; adapt provider-specific identifiers |
| Scoped API keys, public API | `docs/public-api.md`: revocable scopes and key hashing | Safer FollOps automation/tool integrations with project/role scope and audit | Medium; security design prerequisite |
| MCP server read-only defaults | `docs/mcp.md`: read-only by default, writes opt-in | AI can search contacts, threads, pipeline and reports; explicit approval for writes and messaging | Medium, after API auth mature |
| Broadcast templates and per-contact variables | Meta template broadcast routes, tracking | Potential campaign tools, but not reusable unchanged on Evolution; messaging consent/quality constraints | Defer until provider and opt-in policy confirmed |
| Multi-tenant account/team model | Account-scoped data and RLS references | Future FollOps SaaS, not necessary for DHD day-to-day | Defer; do not remodel current tenancy |
| Official Meta Cloud API integration | Meta signature verification, templates, native statuses | Optional future **adapter** alongside Evolution, only after business and compliance analysis | Separate decision; not part of this change |

## Code-level observations and caveats
1. WACRM's flow engine documents incoming-message idempotency and optimistic node preconditions; its cron sweeps abandoned active runs. This is valuable because a restarted or duplicated webhook must not double-advance an enquiry. Adapt the transaction/uniqueness design, not the provider-specific Meta message IDs.
2. WACRM's automation cron documents its claim as **best-effort** and its rate limiting is documented as **in-memory/per-process**; these are not strong distributed guarantees for Vercel-scale or sensitive side effects. FollOps should use database-backed claims with leases/unique keys, transactional outbox, and explicit uncertain-result handling.
3. The AI auto-reply implementation supports bot pause/takeover, message count cap, handoff summary and optional semantic knowledge retrieval. Start with human-approved agent suggestions and cite the underlying knowledge snippets; only automate after guardrails and live accuracy testing.
4. WACRM's webhook signing covers Meta Cloud API. It is not a drop-in solution for Evolution API webhook authenticity or historic credential exposure. Do not transplant webhook code without matching the actual provider's signing/auth model.
5. WACRM's sending, broadcasts and templates assume Meta Cloud API rules and accounts; copying their endpoints would risk duplicate messages or misconfiguration. Continue to use FollOps provider-specific dispatch with idempotency and opt-in controls.
6. Contact dedupe keys use phone normalization. FollOps also has WhatsApp/GSM/email identities; do not merge people solely by shared, recycled or uncertain phone number. Require audit, potential duplicate review and reversibility.
7. MIT is permissive, but preserving license/copyright and verifying dependencies is required. Don't replace FollOps production tree with a fork, migrate hosted data or install new libraries merely to imitate UI.

## Recommended DHD workflows
**A. Qualified inbound WhatsApp lead:** New inbound → normalize identity, record evidence → optional buttons/menu for service type (embroidery/DTF/screen print/other) → gather quantity, material, due date and artwork link → assign sales rep → human-approved quote handoff. Never promise a price, 24-hour turnaround or stock automatically.

**B. Quote follow-up:** Quote created → wait for approved business-hours period → if no response or payment, queue a *human-approved* follow-up suggestion → record user action and attribution. Stop on reply, opt-out, cancelled order or fulfilled order. Do not indiscriminately send reminders.

**C. AI-assisted staff replies:** Agent opens conversation → AI suggests answer based on DHD FAQ, latest operating policies and supported order data → cite sources and show confidence → staff edits/sends. Sensitive customer/order data cannot be transmitted to an outside model without approved data policy.

**D. Service-level dashboard:** Show first-response time, unassigned conversations, overdue follow-ups, quote-to-order funnel and duplicate-contact warnings. Tie outcome to FollOps CRM state, not WhatsApp engagement alone.

## Suggested implementation sequence
1. **Discovery-only gap audit:** map FollOps current modules/branch status against each WACRM idea; verify API, RLS, project boundaries, source license; produce a decision matrix.
2. **F4 contacts groundwork:** shared normalized identities and reversible duplicate-review workflow; separate confidence for GSM, WhatsApp and email.
3. **FollOps automation foundation:** server event ledger and guarded, idempotent actions; visual builder can follow a simple approved recipe pilot.
4. **Guided quote + human handoff pilot:** ship one provider-neutral flow in an isolated branch, browser and concurrency tests; no automatic external send initially.
5. **AI-assisted reply drafts and knowledge base:** human-first, restricted data sources, role/tenant scope, cost limits and accuracy tests.
6. **Later:** scoped public API/MCP, consented broadcast, official Meta provider adapter as independent workstreams only if value justifies risk.

## Implementation guardrails
No merge/deploy, live sending, database migration or production configuration changes under this research document. Independent QA/security review of copied ideas; keep F1 functionality unchanged. Tests must cover duplicate webhooks, out-of-order statuses, overlapping cron invocations, opt-out, unauthorized cross-project access, human takeover, failure/unknown provider outcomes and rollback. Record upstream commit and license attribution for any actual code copied.
