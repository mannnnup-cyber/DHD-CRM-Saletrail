# WP-OPS-01 Response-time and assignment measurement

## Metadata
- **Work Packet ID:** WP-OPS-01
- **Status:** Review (development verified; live operational acceptance NOT done)
- **Priority:** P2
- **Branch:** `feat/ops-response-time` (from `origin/master`)
- **Dependencies:** none hard; stacks with WP-SEC-01 (auth helper, below)

## Objective
Measure first-response time, response time and assignment delay from stored CRM rows only, as the prerequisite for the response-SLA KPI (docs/SOCIAL-WACRM-RECONCILIATION-2026-12-13.md).

## Definitions
- **Wait:** opens at the first inbound message with no open wait; later inbound messages do not reset it. The next outbound message closes it and yields one response sample.
- **First response:** the first sample of a conversation. Staff-initiated outbound (no open wait) yields nothing.
- **Open wait:** an inbound never answered. Reported as a count and age, never as a response time.
- **Business hours (optional):** query-supplied UTC offset, open weekdays and start/end minute. No staffing hours are hardcoded; that is an owner decision. When absent, wall-clock only.
- **SLA (optional `slaMinutes`):** first responses at or under target are met; over target are breached; unanswered first waits older than target are breached, younger are pending (excluded from the rate).
- **Assignment delay:** first inbound to first assignment to a person; 0 if already assigned. **Unknown** when no assignment history exists. Reassignment = change between two different people.

## Scope delivered
- `src/lib/ops/response-time.ts` pure library; `src/lib/ops/response-report.ts` read-only handler; one dispatch branch in `api/crm.ts` (`GET /api/crm?target=ops&action=responseTimes[&days=1-90][&slaMinutes=][&tzOffsetMinutes=&openDays=&startMinute=&endMinute=]`).
- Source: `whatsapp_messages(chat_id, direction, created_at)` and `whatsapp_chats.assigned_to_user_id`, 30-day default window, 90 max, 20,000-row cap (`truncated` flag).
- Auth: owner/manager verified session, canonical `authenticate()` pattern (anon-client `getUser` then active `user_profiles` role). `src/lib/api-auth.ts` (WP-SEC-01) is not on master; replace the local helper with `authenticateRequest(req,res,MANAGER_ROLES)` after that branch merges. Other `api/crm.ts` routes are ungated on this base until SEC-01 lands; this route does not rely on that.
- No migration, no UI, no sending, no hosted change.

## Truncation and time-zone rules
- Messages are read oldest-first up to exactly 20,000 rows. If more exist, the NEWEST rows are dropped (bias toward older data, but every conversation keeps its true opening message). The response sets `truncated: true`, `coveredUntil` (time of the last included row) and a note; narrow `days` to cover recent traffic. Chats are paged (1000 per page) with a 50,000-chat cap (reads at most 50,001 rows). Beyond it the response sets `chatsTruncated: true` plus a note; chats past the cap have unknown assignment and are never counted as unassigned.
- Business hours use a fixed UTC offset (`tzOffsetMinutes`, Jamaica -300). There are no DST rules, so this is wrong for DST zones.

## Known limitations (unknown stays unknown)
1. No assignment timestamp is stored, so assignment delay and reassignments are unknown; only current unassigned load (open waits on unassigned chats) is reported. A future additive migration (assignment event log) is needed and was not created.
2. Messages store no sender, so per-responder figures group under `unknown`.
3. Auto-replies and WhatsApp-phone replies are indistinguishable from staff replies; a bot reply would count as a response.
4. Conversations whose inbound predates the window can look staff-initiated.
5. `interactions` (email/call) are not included; the library is channel-agnostic and can take them later.
6. Delivery/read receipts (WP-WA-01) are out of scope; "response" means a stored outbound row.

## Verification
### Development verification (done)
`tests/ops-response-time.test.ts` (22 tests; full suite 681 tests in 38 files passing): pairing, ties, invalid events, night hours, weekend span, SLA states, assignment/reassignment edge cases, handler auth denial (anonymous, rep, non-GET), parameter validation, zero writes. Six mutation checks (SLA boundary; wait reset, SLA inversion, zero-delay branch, tie ordering, empty-history guard) each fail the suite. Synthetic data only.

### Live operational acceptance (NOT done, owner-gated)
Requires, after merge and deploy: a manager session calling the endpoint against production data; owner spot-check of 5-10 real chats against the WhatsApp phone to confirm figures; owner decision on staffing hours and SLA target; confirmation that no auto-replies skew results. Until then these figures must not be presented as the SLA KPI.
