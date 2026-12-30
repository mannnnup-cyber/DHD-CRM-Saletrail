# WP-OPS-02: Human versus automated replies in response-time reporting

## Metadata

- **Work Packet ID:** `WP-OPS-02`
- **Title:** Distinguish human staff replies from automated and phone-sent replies
- **Status:** `Planned` (draft written 2026-12-30; not approved, nothing started)
- **Priority:** `P3` (reporting accuracy; never ahead of security releases)
- **Owner:** Principal Architect (scope); follops-lead (orchestration)
- **Assigned Agent(s):** one implementation agent (follops-backend), independent follops-qa, follops-security (required: new column written on the send path, staff identity in reports, migration)
- **Branch (proposed):** `feat/ops-02-human-replies`. One WP = one branch = one implementation agent.
- **Dependencies:** PR #50 `feat/ops-response-time` @11c27a0 (WP-OPS-01) must land first, or this branch is based on it. Related: PR #51 `feat/wa-receipts` @b64fa02 (only for migration ordering and the "feature-detect a missing column" pattern). Owner answers to Q5 and Q10 in `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md`.

## Objective and problem

WP-OPS-01 closes a wait on the next stored row with `direction = 'outbound'`. Any outbound row counts: a staff reply from FollOps, a reply typed on the WhatsApp phone, an automation message or an auto-reply. The first-response figure therefore can be flattered by non-human replies, and per-responder figures all group under `unknown`. This packet defines how a reply is classified (human CRM, phone, automated, unknown), makes the report use only the owner-approved classes as "first meaningful staff response", and reports the rest separately. Unknown stays unknown: no row is guessed into a class.

## Current behaviour (evidence)

Read with `git show` at the PR heads and on this branch (master `e0c4c55`):

- `src/lib/ops/response-report.ts` (#50) selects only `chat_id, direction, created_at` from `whatsapp_messages`. Sender, type, body and raw are never read. `measureConversation` in `src/lib/ops/response-time.ts` has an optional `userId` on `ConversationEvent`, but the handler never supplies it, so `byResponder` is always `{ unknown: ... }`.
- WP-OPS-01 limitations 2 and 3 state this: sender not stored; auto-replies and phone replies indistinguishable from staff replies.
- Columns that exist on `whatsapp_messages` (from `supabase/whatsapp_schema.sql`, `supabase/email_schema.sql` and the insert statements in `api/whatsapp.ts`): `id, provider, provider_message_id, chat_id, sender_name, direction, body, message_type (legacy `type`), media_url, raw jsonb, contact_id, created_at`. There is no `user_id`, `sent_by` or origin column. The older `supabase/schema.sql` defines a different `whatsapp_messages` (`from_number, message, status, user_id`); which shape the hosted database actually has is **not verified** (no hosted query was run).
- Outbound rows are created by three code paths in `api/whatsapp.ts`: (a) the CRM text send (insert around line 982; sets `provider, provider_message_id, chat_id, direction, body, contact_id, raw, created_at`, no sender); (b) the CRM media send (insert around line 1035, same: no sender); (c) the Evolution webhook echo of any `fromMe` message (insert around line 324; sets `sender_name` from `pushName`, `message_type`, `raw`). The webhook skips insertion when a row with the same `provider_message_id` already exists (idempotency check around line 285), so a CRM-sent message normally keeps the CRM-path row.
- The only record of WHICH staff user sent a CRM message is `interactions.user_id`, written on the CRM text-send path only when a `contactId` was resolved (about line 994), with `metadata.message_id` equal to the provider message id. The webhook-path interaction insert uses `metadata.whatsapp_message_id` and, in the lines read, sets no `user_id`. So a join `whatsapp_messages.provider_message_id = interactions.metadata->>'message_id'` can identify some CRM text sends and their user. It cannot cover media sends, rows without a resolved contact, or anything sent outside FollOps. Coverage on real data is **not verified**.
- A message sent from the WhatsApp phone itself reaches FollOps only through the webhook echo (`fromMe = true`) and so has no CRM-path row and no matching `interactions` row. An automation or auto-reply sent through the same Evolution instance looks identical to a phone send in the webhook. Whether Evolution's payload carries a field that tells them apart (for example a `source` value inside `raw.data`): **not verified**; it must be established by a read-only sample of stored `raw` before any rule relies on it.
- How automations send WhatsApp messages (branch `feat/automation-foundation` exists): **not read**, not verified whether they write `whatsapp_messages` rows.

## Scope

In scope:
- [ ] Define the reply classes: `human_crm` (sent by a FollOps user, user known), `human_phone_or_unmarked` (outbound with no FollOps origin; cannot be told apart from automation without more data), `automated` (explicitly marked), `unknown`.
- [ ] Additive migration adding nullable origin columns to `whatsapp_messages` (design below) and writing them on the CRM send paths (text and media) only.
- [ ] Reporting change: "first meaningful staff response" uses only the classes the owner approves (Q5); excluded replies are counted and shown, not silently dropped.
- [ ] Read-only join to `interactions` as an evidence source for historical rows, clearly labelled as partial coverage, never written back.
- [ ] Per-responder figures by user id for `human_crm` replies (id only; display names resolved by the existing user list, not stored on messages).
- [ ] Feature detection: the report must keep working, with a note, when the new columns do not exist yet.

Out of scope:
- [ ] Backfilling or rewriting any existing `whatsapp_messages` row (no UPDATE of history).
- [ ] Marking automation sends (needs the automation code paths read first; a follow-up WP once they are known).
- [ ] Business hours (WP-OPS-03), acknowledgements (WP-OPS-04), assignment event log (Q10).
- [ ] Any UI, any change to who may see the report (owner/manager only stays).
- [ ] Delivery or read receipts (WP-WA-01 / #51).

## Design

1. **Origin columns (additive).** On `public.whatsapp_messages`: `sent_by_user_id uuid NULL REFERENCES public.user_profiles(id) ON DELETE SET NULL` and `send_origin text NULL CHECK (send_origin IS NULL OR send_origin IN ('crm_user','automation','system'))`. NULL means "not recorded", which is the state of every existing row and of every row created outside the CRM send path. No default, so no table rewrite. Phone-sent rows stay NULL: the class `human_phone_or_unmarked` is derived as "outbound with NULL origin", which is honest about not knowing.
2. **Write path.** The two CRM send inserts in `api/whatsapp.ts` set `send_origin = 'crm_user'` and `sent_by_user_id` from the already-authenticated user. Nothing else writes the columns in this WP. The change must be wrapped so a missing column (Postgres 42703 / PostgREST schema-cache error) does not break sending: retry the insert without the two columns and log a count/code-only line, the same discipline as `[wa-receipts]` in #51. Sending a message must never fail because of reporting columns.
3. **Classifier (pure).** `classifyReply({ direction, sendOrigin, sentByUserId, interactionUserId })` in a new `src/lib/ops/reply-class.ts`: outbound only; `crm_user` plus user id gives `human_crm`; `automation` or `system` gives `automated`; no origin but a matching `interactions` user gives `human_crm` with source `interactions_join` (reported as lower confidence); no origin and no match gives `unmarked`. No inference from message text, timing or `sender_name`.
4. **Measurement change.** `ConversationEvent` gains `replyClass`. `measureConversation` closes a wait only on classes in an `acceptedClasses` set supplied by the caller. The set comes from owner config, not a code default; until the owner answers Q5 the report keeps the current behaviour (all outbound close the wait) and says so in `notes`. Rejected replies are tallied per class in the report (`excludedReplies: { automated: n, unmarked: n }`). A wait that is only followed by excluded replies stays open and is reported as unanswered by a counted human.
5. **Report shape.** Add, never rename: `report.replyClasses` counts, `report.byResponder` keyed by user id, and notes stating coverage of the classification (share of outbound rows with a known class). The current `notes` strings about responder identity are replaced by coverage-aware ones.
6. **Historical data.** Rows before the migration have NULL origin. The report may use the `interactions` join for them, with `classificationSource` counts (`origin_column`, `interactions_join`, `none`). It must display the share of replies with unknown class so the owner can judge the figure.
7. **Query shape.** Select `chat_id, direction, created_at, send_origin, sent_by_user_id, provider_message_id` only. Never select `body`, `raw`, `sender_name` or contact data. The `interactions` read is limited to `user_id, metadata->>message_id` for the window and capped like the existing reads (flag `truncated`).

## Data and migration impact

- One migration, file name timestamp later than `20261218000000` (the latest in the #51 stack) and allocated by the implementing agent at branch time; do not reuse a timestamp. Hosted history reconciliation (`docs/ops/MIGRATION-HISTORY-RECONCILIATION-20261021.md`) must be finished before it is applied.
- Statements: `ALTER TABLE public.whatsapp_messages ADD COLUMN IF NOT EXISTS ...` for both columns, with the CHECK added inside the same `ADD COLUMN IF NOT EXISTS` as in the #51 migration so a re-run is a no-op. Optional partial index on `(chat_id, created_at) WHERE send_origin IS NOT NULL` only if the real-PG plan test shows a need; do not add speculative indexes.
- Additive, idempotent, no UPDATE, no DROP, no TRUNCATE, no default, no backfill. Re-running is a no-op. Brief ACCESS EXCLUSIVE lock: apply off-peak (same note as the #51 matrix item).
- Ordering: after `20261218000000` if #51 is applied, but independent of it (different columns). The code must feature-detect, so merge order of code and migration is not a correctness requirement; the migration is still owner-gated and NOT authorized by this document.
- Rollback: application rollback leaves the columns in place. Dropping them destroys origin data and is a destructive operation needing separate owner authorization (D1).

## Testing requirements

Unit (vitest):
- [ ] `classifyReply` truth table: every combination of origin, user id and interaction match; inbound rows never classified; unknown stays `unmarked`, never `human_crm`.
- [ ] `measureConversation` with `acceptedClasses`: an automated reply does not close the wait; a later human reply does and the sample is measured from the original inbound; staff-initiated human outbound still yields no sample; excluded replies are counted.
- [ ] `buildReport`: `byResponder` keyed by user id; unmarked replies never attributed to a user; coverage percentage correct including 0 and 100 percent.
- [ ] Handler: missing-column fallback returns 200 with a coverage note; no `body`, `raw` or `sender_name` appears in the select string or the response; auth (anonymous, rep, non-GET) unchanged.
- [ ] Send path: insert includes origin columns; on a simulated 42703 the insert is retried without them and the send still succeeds.

Real-PG (the repo's throwaway PG16 / PGlite harness used for the other migration tests):
- [ ] Migration applies on a copy of the `whatsapp_messages` shape; applying twice is a no-op; existing rows keep NULL and are unchanged (row checksum before and after); CHECK rejects an invalid origin; user deletion sets `sent_by_user_id` to NULL, not a cascade delete.
- [ ] The `interactions` join query returns the expected user for a text send and nothing for a media send or a row without a contact.

Mutation proofs (each applied by hand to the implementation, the suite must fail, results recorded in the Implementation Report): (1) treat NULL origin as `human_crm`; (2) let `automated` close the wait; (3) classify from `sender_name` or body text; (4) drop the CHECK or the NULL-on-delete rule; (5) select `raw` in the report query (privacy test must fail); (6) fail the send when the column is missing; (7) attribute an `interactions_join` match with higher confidence than `origin_column`.

Also: `npx tsc --noEmit`, full vitest, `npm run build`, real-PG suite; counts recorded, not assumed.

## Security and privacy review

Required: follops-security before merge.
- Staff user ids in a report are personal data about employees: report stays owner/manager only; owner confirms per-agent reporting is wanted (Q10) before ids are exposed. If not wanted, ship class counts only.
- The send path is a privileged server operation: confirm the user id comes from the verified session, never from the request body, and that the fallback retry cannot be triggered to bypass a check.
- No message content or raw payload in reports, logs or errors; error messages sanitised (existing convention).
- Migration review: no RLS change, no new grant; the existing `service_role`-only access pattern is unchanged (`REVOKE`/`GRANT` conventions as in `20261021172932_whatsapp_inbox_read_state.sql`).
- Not verified: hosted RLS and grants on `whatsapp_messages` (the repo schema files carry permissive "Allow all access" policies; hosted state unknown).

## Dependencies and sequencing

1. #50 lands (or this branch is stacked on `feat/ops-response-time`). Rebase onto master when #50 merges; no force-push to shared branches.
2. Owner answers Q5 (which replies count) and Q10 (per-agent reporting). Without them the code ships with the neutral default "all outbound count" and loud notes.
3. Serialise with WP-OPS-03 and WP-OPS-04, which also change `src/lib/ops/response-time.ts`: recommended order OPS-02, then OPS-04, then OPS-03 (OPS-03 mostly adds a new module), to avoid three agents editing `measureConversation` at once.
4. Independent of WP-OPS-05 and WP-OPS-06.

## Estimate

**M**: one migration, two send-path edits, one pure module, report changes, real-PG tests. Roughly 1 to 2 implementation days plus independent QA and security review.

## Owner decisions needed

- **Q5:** does a reply typed on the WhatsApp phone count as a staff response? Does an automation or auto-reply? Does a "one moment" holding reply count? (Owner's call; recommendation in the inputs doc is not approved.)
- Is per-agent reporting wanted, and who may see it (Q10)?
- Which sources are acceptable as evidence for historical rows (`interactions` join: partial coverage)? Or report "unknown" for all history?
- Approval to apply the migration on hosted (separate authorization, after history reconciliation).
- Approval of the exact wording shown for excluded replies and coverage in the report.

## Acceptance criteria

1. With the migration absent, the endpoint behaves as WP-OPS-01 plus coverage notes; sending messages is unaffected.
2. With the migration applied, a message sent from FollOps is stored with `send_origin = 'crm_user'` and the sender id; messages from other paths stay NULL.
3. An automated or unmarked reply never closes a wait when excluded by owner config; it is counted in `excludedReplies`.
4. No row is classified `human_crm` without either the origin column or an `interactions` match, and the report states the share classified.
5. No `body`, `raw`, `sender_name`, phone number or contact id in the response or logs.
6. All unit, real-PG, tsc, build checks pass; every listed mutation fails the suite; independent QA and security PASS recorded.
7. Existing 22 WP-OPS-01 tests still pass unchanged.

## Rollback

- Code: revert the PR; the columns remain and are ignored (NULL-tolerant).
- Data: no data is changed except new nullable columns on new sends. Dropping the columns is a destructive owner-authorized step, not part of rollback.

## Release constraint

This packet is reporting accuracy only. It must not delay, block or be bundled with any security release (release groups B1/B2, SEC packets, webhook authentication). If it conflicts with a security branch, the security branch wins and this one rebases. No merge, migration or deploy is authorized by this document.

## Repository Baseline (to be recorded by Lead during mandatory preflight)

- **Authoritative Git Root / origin/master SHA / Worktree / Branch / HEAD / Ahead-Behind / Preflight Verdict:** to be filled at assignment (see `docs/work-packets/TEMPLATE.md`). Planning read: master `e0c4c55`, #50 head `11c27a0`, #51 head `b64fa02`.

## Definition of Done

- [ ] All acceptance criteria met; tsc, build, vitest and real-PG results recorded with counts
- [ ] Mutation proofs recorded
- [ ] Independent QA review PASS; security review PASS
- [ ] `docs/context/` updated (FILE_MAP, CHANGELOG, TASK_BOARD) and `docs/ops/RESPONSE-TIME-OWNER-INPUTS.md` Q5 status
- [ ] Migration safety row added to the migration matrix

## Implementation Report

(To be filled by the implementation agent.)

## QA Review

(To be filled by an independent QA agent.)

## Security Review

(To be filled by the security agent.)
