# WP-AI-01 / WP-FLOW-01 Guided flows and AI reply drafts

- **Status:** Review (local). **Priority:** P2. **Branch:** feat/guided-ai-drafts. **Depends:** owner data-policy decision.

## Objective
Faster, consistent replies that a human reviews and sends. Deterministic guided quote-intake suggestions. No autonomous sending or messaging.

## Delivered
- `src/lib/guided/flow.ts`: pure state machine; idempotent on inbound id; suggestions carry `autoSend: false`; no price/stock/lead-time text.
- `src/lib/ai-drafts/`: `redact` (email, phone, card/IBAN, address, name, links; tripwire), `ground` (top 3 snippets, min 2 keyword overlap), `draft` (flag, injected `ModelClient`, citations required, handoff sentinel, output PII/placeholder guard), `approval` (pending/author ai; approver and exact text recorded; edit voids approval; `isSendable` exact-text check), `server` (actions in `api/whatsapp.ts`).
- Auth: session JWT, active profile, role owner/manager/rep. Flag checked first (404 when off).
- Migration `supabase/migrations/20261220000000_ai_reply_drafts.sql`: additive, NOT applied.

## Hardening (security review round 1)
See CHANGELOG 2026-12-20 hardening. Reps cannot supply snippets, so until a server-side snippet store exists reps get hand-offs; managers/owners create drafts. Approve/reject are owner/manager only. Unauthenticated and flag-off both return 404 {error:'Not found.'}.

Owner data-policy decision must accept that name redaction is best-effort (pattern plus server-derived known names), not guaranteed.

## Not delivered / owner-gated
No model provider wired (client is null; create returns hand-off). No UI. No send integration: the existing staff send path should call `isSendable` before sending a draft (follow-up). Provider, data policy, cost cap, snippet store and migration apply need owner approval.

## Verification
tests/ai-drafts.test.ts (33 tests). Mutation checks run, each caught: redaction removed, conversation redaction removed, approval text-check bypass, flag default flipped, grounding bypass, flag gate removed, flow idempotency removed.
