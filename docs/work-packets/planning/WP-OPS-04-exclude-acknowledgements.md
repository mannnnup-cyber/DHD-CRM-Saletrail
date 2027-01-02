# WP-OPS-04: Exclude non-actionable acknowledgements from response-time measurement

## Metadata

- **Work Packet ID:** `WP-OPS-04`
- **Title:** Do not let customer acknowledgements (for example thanks, ok, reactions) open response clocks
- **Status:** `Planned` (draft written 2026-12-31; not approved, nothing started)
- **Priority:** `P3` (never ahead of security releases)
- **Owner:** Principal Architect (scope); follops-lead (orchestration)
- **Assigned Agent(s):** one implementation agent (follops-backend), independent follops-qa, follops-security (required: new owner-writable list, migration)
- **Branch (proposed):** `feat/ops-04-exclude-acks`. One WP = one branch = one implementation agent.
- **Dependencies:** PR #50 `feat/ops-response-time` @11c27a0 must land first, or this branch is based on it. Owner answers to Q9 (and Q5) in `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md`. Serialise with WP-OPS-02 and WP-OPS-03 (shared file `src/lib/ops/response-time.ts`); recommended order OPS-02, OPS-04, OPS-03.

## Objective and problem

In WP-OPS-01 any inbound row opens a wait when none is open. A customer closing a conversation with "thanks", "ok" or an emoji reaction after staff already replied opens a new wait that staff never answer (nothing actionable), so it shows as an open wait, inflates `unanswered`, and, if a later answer happens, yields a misleading sample. This packet classifies inbound messages that need no reply ("acknowledgements") and stops them from opening a clock, and reports how many were excluded. It must not hide real requests, so the classification is deliberately narrow, deterministic, and driven by an owner-approved list. **No phrase list is shipped as a default; the list starts empty.**

## Current behaviour (evidence)

- `src/lib/ops/response-time.ts` (#50) `measureConversation`: `if (r.direction === 'inbound') { if (waiting === null) waiting = r.at; continue; }`. Direction is the only attribute used. `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md` Q9 states that a closing "thanks" after the staff reply opens a new wait that may never be answered and shows as an open wait.
- `src/lib/ops/response-report.ts` (#50) selects only `chat_id, direction, created_at`: no message type or body is read.
- What is stored to classify with (verified in `api/whatsapp.ts` webhook path, lines about 224 to 333): `message_type` is set from Evolution `body.data.messageType` (default `'conversation'`), `body` from the message text (`conversation`, `extendedTextMessage.text`, captions) and, when there is no text, the literal `[<messageType>]`. So a non-text message such as a sticker or reaction is stored with body `[stickerMessage]` or `[reactionMessage]` if Evolution delivers it with that `messageType`. `media_url` is set for image, video, audio, ptt, document and sticker. Whether Evolution delivers reactions as `messages.upsert` with `messageType = reactionMessage` on the live server (2.3.7): **not verified**; it must be confirmed by a read-only distinct count of stored `message_type` values before the type rule is trusted. The exact spelling of types per Evolution version is also not verified.
- Group chats and contact types are not in the query (#50); group handling: not verified.

## Scope

In scope:
- [ ] A deterministic acknowledgement classifier for inbound rows: rule 1 by stored message type (owner-approved list of types, for example reaction), rule 2 by exact normalised text match against an owner-approved phrase list.
- [ ] An owner-managed configuration list (types and phrases), append-only history, owner approval recorded.
- [ ] Measurement change: an acknowledgement never opens a wait. It does not close one either (inbound never closes a wait).
- [ ] Reporting: `excludedAcknowledgements` count (and by rule), plus a sensitivity view: the same figures with exclusion turned off, so the owner can see the effect.
- [ ] Optional context rule (owner choice): exclude only when the chat already has a staff reply earlier in the data window.

Out of scope:
- [ ] Machine-learning or fuzzy or keyword-contains matching (rejected: see false-positive risk).
- [ ] Language detection, translation, emoji-to-meaning interpretation beyond the exact approved list.
- [ ] Outbound "one moment" holding replies (owner call, Q5, handled in WP-OPS-02).
- [ ] Silence-gap rules for a new conversation (Q9 second half; separate decision, could be a later WP).
- [ ] Any change to what customers or staff see in the inbox.

## Design

1. **Normalisation (pure).** `normalizeAck(text)`: Unicode NFKC, lower-case, trim, collapse whitespace, strip leading and trailing punctuation and emoji variation selectors. No stemming, no spelling correction. Length cap (for example 40 characters, cap value decided by the owner along with the list) so long messages are never candidates.
2. **Classifier (pure).** `classifyInbound({ messageType, body, mediaUrl }, config)` returns `{ kind: 'actionable' | 'acknowledgement', rule?: 'type' | 'phrase' }`. Rules, in order: (a) a message with media (`media_url` set), a question mark, or a digit is always `actionable`; (b) `message_type` in the approved type list gives `acknowledgement (type)`; (c) normalised body exactly equals an approved phrase gives `acknowledgement (phrase)`; (d) otherwise `actionable`. Exact equality only, never "contains". An empty approved list classifies everything as `actionable`, reproducing #50 behaviour exactly.
3. **Measurement.** `ConversationEvent` gains an optional `ack: boolean`. In `measureConversation`, an inbound with `ack` is skipped when no wait is open, and is also skipped (not extending anything) when a wait is open. It is counted in `excludedAcks` on the result. Context rule, if the owner chooses it: an acknowledgement is excluded only if an outbound exists earlier in the same conversation's data; an "ok" as the first message of a chat counts as actionable. Because the read is oldest-first within the window, a conversation whose opening predates the window is ambiguous; in that case the ack is treated as actionable and counted under `acksKeptForContext`.
4. **Report.** Add `report.acknowledgements = { excluded, byRule, keptForContext }` and `report.sensitivity = { withoutExclusion: { unanswered, firstResponse, sla } }`, computed by running the same events with an empty config. Notes state that exclusion is configuration-dependent and which list version was used.
5. **Configuration storage.** New tables `ops_ack_config_versions` (`id uuid pk`, `created_at`, `created_by uuid NULL REFERENCES public.user_profiles(id) ON DELETE SET NULL`, `approved_by_note text NOT NULL` recording the owner's approval reference, `context_rule boolean NOT NULL default false`, `max_length smallint NOT NULL CHECK (max_length BETWEEN 1 AND 100)`) and `ops_ack_config_items` (`version_id uuid NOT NULL REFERENCES ops_ack_config_versions(id) ON DELETE CASCADE`, `kind text NOT NULL CHECK (kind IN ('type','phrase'))`, `value text NOT NULL CHECK (char_length(value) BETWEEN 1 AND 100)`, `PRIMARY KEY (version_id, kind, value)`). The active list is the newest version; history is never updated. Phrases are stored already normalised. No rows are inserted by the migration. Same RLS/`REVOKE`/`GRANT service_role` convention as `20261021172932_whatsapp_inbox_read_state.sql`.
6. **Endpoints** in the existing `api/crm.ts` `target=ops` dispatch (no new `api/*.ts` file): `GET action=ackConfig` (owner/manager) and `POST action=setAckConfig` (owner only), strict validation, item cap (for example 200 items), body size cap.
7. **Query shape.** The report additionally selects `message_type`, `body` (inbound rows only) and `media_url IS NOT NULL` as a boolean, never `raw`. `body` is used only inside the server function for classification and is never returned or logged. Prefer doing the comparison in SQL (`lower(btrim(body)) = ANY(...)`) to avoid transporting message text into the function at all; the implementation agent picks one and documents it, with SQL preferred for privacy.

## False-positive and false-negative risk (must be accepted by the owner)

- **False positive (real request excluded):** "ok" replying to a staff question such as "Should I send the quote?" is an answer the customer expects to be acted on. Excluding it makes the SLA look better and the unanswered list shorter than reality. This is the main risk; mitigations: exact-match only, short length cap, media and questions never excluded, optional context rule, the sensitivity view, and the excluded count always visible. The owner may decide that only reactions (type rule) are excluded and no phrases at all.
- **False negative (ack kept as actionable):** misspellings, local phrasing, other languages, stickers stored under an unlisted type. These remain counted as waits, which overstates unanswered work but is the safe direction.
- Unknown stays unknown: a message whose type or body is null or unparsable is `actionable`, never excluded.
- Any candidate phrase must come from the owner. This packet proposes no wording, no languages and no emoji; examples in the brief (such as "ok", "thanks", a reaction) are illustrations of the category, not approved entries.

## Data and migration impact

- One migration: two new tables, `CREATE TABLE IF NOT EXISTS`, constraints inside the definitions, `CREATE INDEX IF NOT EXISTS (version_id, created_at)`-style indexes only where a real-PG plan test shows a need, RLS enabled and `REVOKE`/`GRANT`. No existing table altered, no seed rows, no DML. Idempotent, additive, no destructive statement.
- Ordered: timestamp later than all migrations in the integration stack (latest known `20261218000000`), allocated at branch time; independent of the OPS-02 and OPS-03 migrations.
- Hosted application owner-gated and NOT authorized here. Code feature-detects missing tables (42P01 / PGRST205) and then behaves exactly as #50 (empty list) with a note.
- Rollback: code revert leaves inert tables; dropping them deletes the owner's approved list history and is a separate destructive authorization.

## Testing requirements

Unit:
- [ ] `normalizeAck`: case, whitespace, punctuation, trailing emoji variation selectors, NFKC forms, empty and whitespace-only input, over-length input.
- [ ] Classifier: empty config equals #50 behaviour for every input; type rule; phrase rule exact match only ("ok thanks for the price list, and the delivery?" stays actionable; "ok?" stays actionable; "okay" not in list stays actionable); media never excluded; null type and null body actionable.
- [ ] `measureConversation`: ack after staff reply opens no wait; ack while a wait is open changes nothing; real message after an ack opens the wait at the real message time; ack-only conversation yields no wait and is counted; context rule on and off; window-start ambiguity (no earlier outbound in data) keeps the ack as actionable.
- [ ] Report: sensitivity view equals a run with an empty config; counts by rule; SLA rate and unanswered differ as expected on a fixture.
- [ ] Handler: auth unchanged (anonymous, rep, non-GET); `body` never appears in the response or logs; owner-only write; oversize and over-cap payloads rejected; missing tables fall back with a note.

Real-PG: migration applied twice; CHECKs reject empty or over-length values and bad `kind`; cascade delete of items with a version; `service_role` only; the SQL-side normalised comparison returns the same classification as the TypeScript classifier on a shared fixture set (parity test), including accents and emoji.

Mutation proofs (suite must fail, each recorded): (1) change exact equality to `contains`; (2) drop the media exclusion; (3) drop the question-mark guard; (4) let an ack close a wait; (5) ship a default phrase in code; (6) treat null body as an acknowledgement; (7) drop the length cap; (8) compute the sensitivity view with the active config; (9) select `raw` or return `body` in the report.

Also tsc, full vitest, build, real-PG with counts.

## Security and privacy review

Required: follops-security.
- The classifier reads message bodies (customer personal data). Minimise: compare in SQL where possible, never return or log content, select only the boolean outcome.
- Owner-only writes, server-verified, no mass assignment; item count and length caps prevent oversize or regex-like abuse (no regular expressions from configuration: exact strings only, so no ReDoS).
- Normalisation must not throw on any Unicode input.
- Migration review as in OPS-03 (RLS, grants). Not verified: hosted default privileges on new tables.

## Dependencies and sequencing

#50 landed or stacked; OPS-02 before this one (shares `ConversationEvent`); owner answers to Q9 needed before a non-empty list is entered but not before code is built and merged with an empty list; independent of OPS-05 and OPS-06.

## Estimate

**M**: pure classifier and measurement change are small; storage, endpoints, SQL parity tests and the sensitivity view make it medium. About 2 implementation days plus QA and security review.

## Owner decisions needed

- Q9: does an acknowledgement, reaction, sticker, media-only message, voice note or group message open a clock? Which of them are approved as non-actionable?
- The approved message-type list and phrase list (languages and local phrasing included), the maximum length, and whether the context rule is used.
- Whether the sensitivity view is shown to managers or only to the owner.
- Approval to apply the migration on hosted and, separately, to enter the approved list.

## Acceptance criteria

1. With an empty list the report equals WP-OPS-01 output on the existing fixtures.
2. With an approved list, acknowledgements never open a wait; messages with media, a question mark, or any text beyond an exact listed phrase still do.
3. Excluded acknowledgements are counted and the report shows the figures with and without exclusion.
4. No message text or raw payload is returned or logged; list changes are owner-only and versioned.
5. All checks pass, every mutation fails the suite, QA and security PASS recorded.

## Rollback

Revert the PR (behaviour returns to counting every inbound message); tables remain inert.

## Release constraint

Reporting accuracy only. It must not delay, block or be bundled with any security release; the security branch wins any conflict. No merge, migration, deploy or list entry is authorized by this document.

## Repository Baseline (to be recorded by Lead during mandatory preflight)

To be filled at assignment per `docs/work-packets/TEMPLATE.md`. Planning read: master `e0c4c55`, #50 head `11c27a0`.

## Definition of Done

- [ ] Acceptance criteria met; counts recorded; mutation proofs recorded
- [ ] Independent QA PASS; security PASS
- [ ] `docs/context/` updated; migration matrix row added; inputs doc Q9 status updated with the owner's recorded answer

## Implementation Report

(To be filled by the implementation agent.)

## QA Review

(To be filled by an independent QA agent.)

## Security Review

(To be filled by the security agent.)
