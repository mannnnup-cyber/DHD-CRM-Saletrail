# Staff SOPs (2026-12)

> **DRAFT. NOT APPROVED. NOT IN FORCE.** These are working drafts for owner review. No one is required to follow them and none is a company policy until the owner approves it in writing. Nothing here authorizes a merge, deploy, migration, feature flag, live customer message or live post (OWNER-DECISIONS-2026-12.md D2).

## Ground rules for this draft

- Steps come only from behaviour documented in the repo docs (COMPANION-ROLLOUT-2026-12.md, release packets, RESPONSE-TIME-OWNER-INPUTS.md, WP-F4, OWNER-DECISIONS-2026-12.md). Where a step or fact is not documented it says **not verified**. Where the owner has not decided, it says **owner decision pending**. No retention periods, response targets or policies are invented here.
- **Nothing is deployed.** Most capabilities below exist only on unmerged draft PRs (see ACCEPTANCE-MATRIX-2026-12.md). Each SOP states what must be live first. Until then the SOP cannot be followed in production.
- Roles in the docs: owner, manager, rep. Which of your staff holds which role: not documented here.

---

## SOP 1. Enroll a phone / device token (OWNER ONLY)

**Applies when:** the token feature (#48, #55) and migration `20261217000100` are deployed under separate owner authorizations. Not true today.
**Who:** owner only. Managers get 403 and the panel renders nothing for them.

1. Sign in to the CRM as owner. Open Call Logs, then Companion connect, then Phone access tokens.
2. Enter a Label (required, 1 to 80 characters) and the Phone the app uses (digits are extracted, 7 to 15 digits; Create stays disabled under 7). The token is bound to exactly those digits. The app's device phone must equal them or calls get 403.
3. Click Create. The full token (`dht_...`) is shown once. Copy it immediately; it cannot be retrieved later (only a hash and an 8-character prefix are stored).
4. Do not paste the token into chat, email, tickets or screenshots. How to deliver it to the phone: the owner chooses a private channel; not specified in the docs.
5. On the phone, paste it: companion app, Settings, "Device token" field, Save (banner "Device token set"); calllogsync app, Settings, "Device Token" field, Save (format `dht_...`, 20 to 128 characters). These patched apps have **never been compiled or tested on a device (not verified)**.
6. In the panel the row shows label, prefix, phone and "Never used" until the first call, then "Last used <time>".
7. Record the phone in the device inventory with the **last 4 digits only**. Never record the token, full number or hash.
8. Limit: 200 active tokens (revoke unused ones first).

Notes: while `DEVICE_TOKEN_ENFORCE` is unset, patched apps still work without a token, so phones can be enrolled one at a time. Turning enforcement on is a separate owner authorization after every phone is patched and enrolled.

## SOP 2. Revoke a device token (OWNER ONLY)

**Use when:** a phone is lost, suspect, or retired.

1. Owner signs in. Call Logs, Companion connect, Phone access tokens, click Revoke on the row.
2. Effect is immediate. The phone's next call gets 401; the app marks the token rejected, shows "Device token rejected", and stops sending (no retry loop). Recordings stay on the device.
3. Revocation never deletes call logs or recordings.
4. To re-enroll the phone, follow SOP 1 with a new token; saving a new token clears the rejected state.
5. Update the device inventory (last 4 digits only).

## SOP 3. Respond to a WhatsApp inbound within the response-time target

**Status of the target: owner inputs pending.** The "two hours" figure is referred to in the docs as a development default only. Whether it means two business hours or two wall-clock hours, which chats and channels it covers, and the required percentage are all **owner decision pending** (RESPONSE-TIME-OWNER-INPUTS.md Q1 to Q10). Business hours, holidays and timezone are also unconfirmed.

Until the owner answers, staff steps:
1. Treat the target value as **TBD by owner**. Do not quote a target to customers or staff.
2. Reply to the customer from FollOps. The response report closes a wait on the next stored outbound message in that chat, so a reply typed on the WhatsApp phone itself or an automatic reply is indistinguishable from a staff reply and also counts (documented limitation).
3. Do not send a holding reply only to stop the clock. Whether a "one moment" reply counts as a meaningful response is **owner decision pending** (Q5).
4. Chat assignment and the inbox workflow for reps and managers: **not verified** in the docs read; follow the current practice until the owner documents it.
5. The response-time report (#50) is owner/manager only and is not live. Its figures must not be presented as the SLA KPI until live acceptance and the owner inputs are done.

## SOP 4. Prepare and approve social content

**Applies when:** the Content Studio (#38, #40, #43) is deployed and its migrations applied by separate owner authorizations. Not true today. Content Studio access is owner/manager only; whether reps may prepare content: **not verified** (the docs read describe studio access as owner/manager only).

Policy (owner approved, per PACKET-E): **staff prepare content; approved content may be scheduled; there is NO unapproved auto-publishing.**

1. Prepare a draft in the Studio. Imported content-pack items arrive as unapproved, media-less, unscheduled drafts only.
2. Attach media. One JPEG or PNG per post, at most 2 MiB and 25 megapixels. For imported drafts, the uploaded file must match the mapped asset (checksum, type, size, dimensions) or the server refuses (409) before any provider call. Alt text comes from the manifest.
3. Submit for approval. An owner approval is bound to the content hash. **Any edit creates a new revision and clears the approval**; re-approve after editing. A database rule rejects approval of an imported draft that has no media.
4. Only an approved revision may be scheduled, and every provider write (upload, schedule, cancel) needs the write gate (`SOCIAL_PUBLISHING_WRITES_ENABLED`, off by default) plus an owner action. No cron, webhook or scheduler publishes on its own.
5. If a publication result is uncertain, do not retry or re-post. Uncertain results are never retried automatically; check manually and report to the owner.
6. Cancelling is not a recall: a post already published stays published. Cancelling queued posts at BrightBean needs explicit owner authorization.
7. AI suggestions in the Studio (`SOCIAL_AI_ENABLED`) are off; sending content to an AI provider needs owner approval.
8. Review checklist of what to look for in copy, brand rules and claims: **not documented here; owner to supply**.

## SOP 5. Review an AI-suggested reply

**Current state: DISABLED.** `FOLLOPS_AI_DRAFTS_ENABLED` is off, no AI provider is wired, there is no UI, and no send integration exists. With the flag off the endpoints return 404. Staff have no AI drafts to review today. Autonomous AI messaging stays disabled (OWNER-DECISIONS D2).

If the owner later approves a provider, data policy and the flag, the documented design is:
1. AI output is a draft for staff only; it is never sent automatically.
2. A staff member (owner, manager or rep) reads the draft, edits if needed, then approves or rejects. Rejected is final. An approval records the approver and the approved text with its hash.
3. Staff send the reply themselves from the normal inbox. A future send path must check that the draft is sendable; no such path exists yet.
4. A hand-off result (`no_grounding`) means the system had nothing to ground a draft on: write the reply yourself.
5. Name redaction is best-effort and not guaranteed. Do not paste extra customer details into prompts or edits; what staff may type is **owner decision pending**.
6. Reps cannot supply grounding snippets yet, so they will mostly see hand-offs (documented limitation).

## SOP 6. Handle an ambiguous contact match

**Applies when:** the F4 reconciliation (#41) is deployed. Not true today.

What the system does when it cannot decide: more than one candidate, or an email and a phone owned by different contacts, or the same last 10 digits with a different country, or a legacy contact whose country cannot be proved, returns `ambiguous`. In that case it writes nothing, links nothing and creates nothing, and only a count of ambiguities is logged. **There is no review queue table or review screen** (not built; out of scope in WP-F4).

Staff steps:
1. Do not create a duplicate contact by hand to get past an ambiguous result, and do not guess which contact is right.
2. Compare the candidate contacts manually (name, phone, email, history). Escalate to a manager or the owner if still unclear. How candidates are listed to staff: **not verified**.
3. **No destructive automatic merge or delete.** Merging contacts is an explicit manual action, never automatic. The WP-F4 notes record that the existing `mergeContacts` action does not delete but overwrites primary fields, so check before using it. Deleting contacts is not part of this SOP.
4. Do not edit phone numbers in bulk to clear ambiguity. A backfill of legacy contacts is an owner-approved data change and is **owner decision pending** (F4 phone-policy residuals).
5. Staff who have history in the system: **deactivate, do not delete.** Studio and import records reference staff profiles with NO ACTION, so the database refuses deleting a profile that owns studio rows once those exist. The `remove` action deactivates the profile and then attempts to delete the auth user; whether that cascades is **not verified**. Until the owner decides (accept deactivate-only, or a reviewed variant), deactivate and never delete a staff member who has history. The exact screen to deactivate from: not verified.

## SOP 7. Handle an opt-out

**The opt-out policy is not approved and no process is documented end to end.** What the docs establish:
- The automation foundation (#52) has stop-signal tables for opt-out and human-reply, but **nothing writes them yet**. Who or what records an opt-out is **owner decision pending**.
- No automated sender exists, so the system will not message a customer on its own. Outbox rows can only be `pending`.
- Recording an opt-out as consent evidence must last as long as it needs to be honoured; any retention period is **owner decision pending** (no period is set here).
- Rolling back or dropping the automation tables would destroy recorded opt-outs, and re-collecting consent is a business problem, not a technical one.

Interim staff step until the owner approves a process: if a customer asks to stop messages, stop sending them any marketing or automated messages yourself and tell the owner or manager the same day. Where the opt-out is recorded today: **not verified**.

## SOP 8. Incident: automation or an AI feature misbehaves

**Principle:** an application rollback is not a database restore. The Supabase Free plan has no verified backup and no point-in-time recovery. Destructive database steps are not authorized (OWNER-DECISIONS D1) and every step below that changes production needs the owner.

1. **Stop and tell the owner.** Changing environment variables, redeploying and rolling back are owner actions.
2. **Turn flags off.** Unset (or set to anything other than the enabling value) `AUTOMATION_CLAIMS_ENABLED`, `FOLLOPS_AI_DRAFTS_ENABLED`, `WA_RECEIPTS_ENABLED`, `SOCIAL_PUBLISHING_WRITES_ENABLED`, `SOCIAL_AI_ENABLED` as relevant, then **redeploy**: env changes apply to new deployments only. Flag-off for automation stops new claims but deletes no claims, stop signals or outbox rows; a pending outbox row stays pending and nothing can send it.
3. **Device enforcement problems** (phones locked out): unset `DEVICE_TOKEN_ENFORCE` and redeploy; tokenless device calls are allowed again in log-only mode. To cut off one phone instead, revoke its token (SOP 2).
4. **Automation kill switch:** the automation foundation has a kill switch (`automation_controls.kill_switch`) that makes the hook skip tasks. There is no UI and the exact owner procedure to flip it is **not verified**; do not edit database rows without owner authorization.
5. **Application rollback:** Vercel promote / instant rollback to the previous production deployment (record that deployment ID before every merge), or revert in git. Revert top of stack first; never revert a base while a dependent is merged. Reverting the device endpoints re-opens the anonymous companion endpoints, and reverting API gating re-opens contacts/crm/tasks: the owner decides.
6. **Database:** do not drop tables or run any restore. Dropping device-token or automation tables destroys issued tokens, claim history and opt-outs and cannot be undone. Emergency drops are owner-approved only.
7. **Social:** do not retry or re-post an uncertain publication. Cancel queued posts at BrightBean only with explicit owner authorization; cancelling is not a recall.
8. **AI:** data already sent to an external provider can never be recalled by a rollback (none is sent today because no provider is wired).
9. Record what happened, times, and which flags were changed. Incident severity levels, contact list and customer notification rules: **not documented; owner to supply**.
