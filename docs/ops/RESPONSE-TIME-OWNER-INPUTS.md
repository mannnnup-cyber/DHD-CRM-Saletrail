# Response-time reporting: inputs the owner must answer before the figures are trusted

Status: QUESTIONS AND RECOMMENDATIONS. Prepared 2026-12-26. Nothing below is approved. Every "recommendation, not approved" line is a development default only; it becomes policy only when the owner confirms it in writing. Nothing here authorizes a merge, deploy, migration or flag (OWNER-DECISIONS-2026-12.md D2).

Scope: PR #50 (response time, head 11c27a0) and PR #53 (marketing attribution, head 9a04ce8). Current code behaviour was read with `git show` from those heads (`src/lib/ops/response-time.ts`, `src/lib/ops/response-report.ts`, `src/lib/attribution/*`, work packets WP-OPS-01 and WP-SOCIAL-04). Anything not read is marked "not verified". Both PRs are draft, unmerged, not live-accepted; until the owner answers this list and does live acceptance, their figures must not be presented as the SLA KPI (WP-OPS-01).

How to answer: reply per number (Q1 to Q10) with the value or "accept recommendation". Unanswered items stay "unknown" in reports.

## Q1. DHD business hours per weekday
- **Ask:** For each weekday Monday to Sunday: open, closed, or open with start and end local times. Split shifts or a lunch closure? Does the same schedule apply to WhatsApp and to email/calls?
- **Current code (#50):** No hours are hardcoded. Optional query parameters `tzOffsetMinutes`, `openDays` (0=Sunday to 6=Saturday, comma list), `startMinute`, `endMinute` (local minute of day; end exclusive), all four required together. One start/end pair applies to every open day, so different hours per weekday or split shifts cannot be expressed. When omitted, the report uses wall-clock time only.
- **Recommendation, not approved:** Do not invent hours. Until answered, report wall-clock only and label the business-hours view "not configured". If the owner answers with different hours per weekday, a small code change is needed (not built).

## Q2. Holidays calendar
- **Ask:** Which dates count as closed? The owner confirms the list for 2027 (Jamaican public holidays plus any DHD-specific closures such as stocktake or Christmas break). Is a holiday treated as fully closed, or reduced hours? Are the dates fixed yearly or confirmed each year?
- **Current code (#50):** No holiday support at all. `businessMsBetween` only checks weekday membership in `openDays`. A public holiday on an open weekday is counted as open time.
- **Recommendation, not approved:** Store an owner-confirmed list of dates (date, name, open or closed) as configuration, not a guessed calendar. Until it exists, state in every report that holidays are not excluded. This packet does not list any holiday dates.

## Q3. Timezone
- **Ask:** Confirm the business timezone. America/Jamaica (UTC-05:00, no daylight saving) is assumed from context, not confirmed. Do any staff or customers operate on another timezone for reporting?
- **Current code (#50):** A fixed UTC offset in minutes via `tzOffsetMinutes` (the WP gives Jamaica as -300). No named timezone and no daylight saving rules; the WP states this is wrong for DST zones. Jamaica has no DST, so a fixed -300 matches the assumption, but this is unconfirmed.
- **Recommendation, not approved:** Use America/Jamaica as -300, labelled "assumed, awaiting owner confirmation".

## Q4. Out-of-hours handling
- **Ask:** When a customer writes outside hours, when does the response clock start: at the next opening time, or at the message time? Should an out-of-hours first response be measured at all, excluded, or reported separately? Does an automatic out-of-hours reply count (see Q5)?
- **Current code (#50):** Both clocks are computed when hours are supplied: raw elapsed time and business-hours elapsed time (time outside open windows is not counted, so the effective clock starts at the next opening). The SLA uses the business-hours clock when hours are supplied and wall-clock otherwise. Open (unanswered) waits get both an age and a business age. Messages are not otherwise flagged as out-of-hours.
- **Recommendation, not approved:** Report both clocks; judge the SLA on business hours; show out-of-hours inbound counts separately. Owner confirms.

## Q5. Definition of "first meaningful staff response"
- **Ask:** Which outbound items count as the response that stops the clock, and which do not? Specifically, answer each: auto-replies or greeting bots; message reactions (emoji); internal notes; template or broadcast messages; replies sent from the WhatsApp phone itself rather than from FollOps; a reply that only says "one moment"; messages sent by Evolution automations; outbound sent by staff to a chat before the customer wrote (staff-initiated); delivery/read receipts.
- **Current code (#50):** The wait closes on the next stored row with `direction = 'outbound'` for that chat. The query selects only `chat_id`, `direction`, `created_at` from `whatsapp_messages`, so message type, sender and content are never examined. Consequences read in the WP-OPS-01 limitations: auto-replies and replies typed on the WhatsApp phone are indistinguishable from staff replies, so a bot reply would count; the sender is not stored, so per-responder figures group under `unknown`; staff-initiated outbound with no open wait yields no sample. Whether reactions or internal notes are stored as `whatsapp_messages` rows with `direction='outbound'`: not verified. Internal notes living in another table are not read.
- **Recommendation, not approved:** Count only a human-sent, non-template, non-reaction outbound message as the first meaningful response; exclude auto-replies, reactions, internal notes, receipts. This cannot be enforced by current data: it needs a way to mark automated senders (for example a sender or message-type column, additive migration not written). Until then, state that the figure includes automated and phone-sent replies. A "one moment" holding reply counting or not is the owner's call; the recommendation is to count it as a response but not as resolution.

## Q6. Two-hour target: scope
- **Ask:** The "two hours" target: two business hours or two wall-clock hours? Does it apply to first response only, or every reply? To all inbound chats, or only new enquiries/customers? Which channels: WhatsApp only, or email and calls too? Is the target a goal (rate of conversations at or under 2 hours) with a required percentage, such as 90 percent?
- **Current code (#50):** Optional `slaMinutes` (1 to 10080); a 120-minute value is not preset. SLA is evaluated on first responses only: at or under target is met, over target breached, an unanswered first wait older than target is breached, younger is pending and excluded from the rate. The rate is met / (met + breached). No required-percentage threshold. WhatsApp only (`interactions` for email/call are not included; WP limitation 5).
- **Recommendation, not approved:** First response only, business-hours clock, WhatsApp only to start, `slaMinutes=120`, percentage threshold set by the owner (none assumed here).

## Q7. Refunds and net revenue storage
- **Ask:** How should refunds be stored so attribution revenue is net? Should the refunded amount (full and partial) and date be stored per order, or only the status? Is revenue recognised at order completion or payment date? Which currencies does DHD sell in? Are shipping and tax included in "revenue"?
- **Current code (#53):** Net revenue sums `woo_orders.total_amount` only where `status = 'completed'` with a valid amount and non-empty currency; no cross-currency sum. Status `refunded` is counted as refunded and excluded, cancelled/failed excluded, pending/processing/on-hold counted as unverified. Partial refunds are not stored, so a partly refunded `completed` order is over-stated (WP limitation 3). Shipping/tax treatment: not verified (it uses the stored `total_amount`). No migration written.
- **Recommendation, not approved:** Store refund amounts (and refund date) per order, persisted from the WooCommerce webhook via an additive, idempotent migration, and compute net = total minus refunded. Owner must confirm before any migration is written or applied (checkpoint open decision "refund storage for attribution").

## Q8. Attribution windows
- **Ask:** How long after a campaign touch may an enquiry, quote or order be credited? For example 7, 14, 30 days. Does first-touch or last-touch drive the headline? What counts as a touch (a staff-entered evidence link, a coupon, a UTM, a customer saying "I saw your post")? Should an order after the window stay "unattributed"?
- **Current code (#53):** No lookback window. A touch counts for a record created at or after it, with no maximum gap (`pickTouch` ignores touches later than the record, nothing else). First-touch and last-touch are always reported side by side, with no headline choice. Evidence comes only from manual `social_attributions` rows (campaign, contact, deal, created_at); `woo_orders` has no UTM/source. The `days` parameter (1 to 366, default 90) limits which orders and quotes are read by their `created_at`; the evidence read has no date filter (newest 2000 rows). Unattributed stays unattributed; no guessing by name, text or time.
- **Recommendation, not approved:** Add a window (owner-chosen number of days) and keep both models visible, with last-touch as the headline for sales and first-touch for awareness. No value is proposed here because the right window depends on DHD's sales cycle.

## Q9. Which messages count as customer-initiated
- **Ask:** What opens a response clock? Any inbound message, or only the first of a new conversation after N hours of silence? Do customer-sent reactions, "thanks"/"ok", stickers, media-only messages, voice notes, or messages in groups open a clock? Are messages from staff colleagues' own phones, suppliers or spam excluded? How are returning customers after months of silence treated?
- **Current code (#50):** Any row with `direction = 'inbound'` opens a wait if none is open; later inbound messages do not reset it; the next outbound closes it. No filtering by message type, content, sender, silence gap, group status or contact type (these columns are not selected; group-chat handling in the reporting query: not verified). A closing "thanks" from the customer after the staff reply opens a new wait that may never be answered and then shows as an open wait. Conversations whose inbound predates the window can look staff-initiated.
- **Recommendation, not approved:** Count any customer message of type text, media or voice as opening a clock, excluding reactions and pure acknowledgements and groups, and start a new wait only after a configurable silence gap. This needs message-type data the report does not read today; confirm the rule before building.

## Q10. Related decisions the report touches
- **Assignment tracking:** Is assignment delay (first inbound to first assignment) required? Current code cannot measure it: no assignment timestamp is stored, only the current assignee. An assignment event log (additive migration) would be needed; not created. Recommendation, not approved: owner decides whether it is worth building.
- **Responder identity:** Is per-agent reporting required? Messages store no sender, so it groups under `unknown`. Same data gap as Q5.
- **Reporting window and caps:** Defaults are 30 days (max 90), 20,000 messages (oldest first, `truncated` flag) and 50,000 chats (`chatsTruncated`) for #50; 90 days (max 366) for #53 with caps 2000 evidence, 2000 orders, 1000 quotes, 5000 posts. Is that enough for DHD's volume? Not verified against real volume.
- **Who may see the reports:** both endpoints are owner/manager only. Confirm reps must not see them.

## What happens after the answers
1. Owner replies per question. Agents record the answers in `OWNER-DECISIONS-2026-12.md` and the release ledger.
2. Any answer needing code (per-weekday hours, holidays, sender/message-type flags, attribution window, refund amounts, assignment log) becomes a separate reviewed work item. Migrations stay additive and idempotent per D1.
3. After deploy, live acceptance: a manager calls `responseTimes`; the owner compares 5 to 10 real chats against the WhatsApp phone before the figures are quoted as a KPI.
