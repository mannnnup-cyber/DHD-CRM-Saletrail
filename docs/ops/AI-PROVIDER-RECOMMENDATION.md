# AI reply drafts: provider and data-policy recommendation

**RECOMMENDATION, NOT APPROVED. Nothing here authorizes choosing a provider, creating an account or API key, wiring code, sending any customer content externally, or setting `FOLLOPS_AI_DRAFTS_ENABLED`.** Prepared 2026-12-26 (docs only). No provider was contacted and no hosted system touched. Code facts are from PR #54 head `5b0594f9d95eb0e02aa0f4a109169775e9757c35` (branch `feat/guided-ai-drafts`, read with `git show`) and PR #52 head `20cf518394f7cb78ea0e98f73cd1fb391ddd0bb3`. Provider facts come only from the vendor pages cited in section 5, read on 2026-12-26 through a page summarizer; they change, so everything is "verify before decision". **No prices are stated** because none was sourced.

## 1. Owner-approved policy (the frame)
"AI proposes replies, staff review and send; no autonomous AI messaging; keep AI disabled until provider and data policy approved." (OWNER-DECISIONS-2026-12.md D2; checkpoint.) Release packet: `release-packets/PACKET-F-automation-ai.md`.

## 2. What exists in code today (PR #54, unmerged)
- No provider is wired: `productionDeps()` passes `model: null` (src/lib/ai-drafts/server.ts line 125). With the flag on, creating a draft returns a hand-off (`no_grounding`, draft.ts line 34). Nothing leaves the system today.
- Flag `FOLLOPS_AI_DRAFTS_ENABLED === 'true'`, default off (config.ts); flag off or unauthenticated both give an identical 404 before any data access (server.ts lines 66-75).
- The model interface is `ModelClient.complete({system,user,maxTokens})` (draft.ts line 7); `maxTokens` is 400 (line 41). A real client, key handling, timeouts, cost cap and logging do not exist and would be new code needing review.
- Output only becomes a `pending` draft with `author:'ai'`; approval records approver and exact text, edits void approval (approval.ts); no code path sends (test "contains no send path"). Reps cannot supply snippets or approve (server.ts lines 87-89, 110).

## 3. Data that WOULD be sent to a provider (from draft.ts lines 26-41)
The request is one system prompt plus one user string. Contents:
| Part | What | Limits | Redacted? |
|---|---|---|---|
| System prompt | Fixed text (SYSTEM_PROMPT, lines 16-22) | constant | n/a |
| KNOWLEDGE | Up to 3 staff-supplied snippets (`id`, `title`, `body`) chosen by keyword overlap of at least 2 (ground.ts lines 7-8) | each title 200, body 1000 chars; 50 snippets considered | yes, `redact()` then residual-PII check |
| CONVERSATION | Last 6 messages (customer and staff lines), each as `customer:` or `staff:` plus text (line 36) | each message cut to 4000 chars in the endpoint (server.ts line 91), request max 20 messages | yes, `redact()` with `knownNames` |
Not sent by this code: contact id, phone number, chat id, `conversationRef`, user ids, order data, attachments, staff names beyond what is in message text (the caller's profile name and the contact name, when a `contactId` is supplied, are used only as strings to scrub: server.ts lines 56-60, 93-96).

Redaction (src/lib/ai-drafts/redact.ts): Unicode NFKC, format-character stripping and non-ASCII digit folding; replaces links, emails (including "x at y dot com"), spelled-out digit runs, IBAN/card numbers, phone numbers of 7 or more digits, street addresses with a suffix, Lot/Unit/Apt/# addresses, a list of Jamaican parishes and towns, PO boxes, postal codes, name introductions ("my name is", "im", "this is") and greetings with a capitalized word, @handles, and known names. A tripwire `containsResidualPii` runs on the redacted conversation and snippets; if it fires the draft hands off to a human and nothing is sent (draft.ts line 37).
**What is NOT removed (residual, by design or limitation):** free text that is not a recognized pattern, including customer names not introduced by those phrases and not passed as `knownNames` (the code itself documents that without a `contactId` the customer's name is caught only by pattern rules: SECURITY.md entry in #54), company names, quantities and amounts under the thresholds ("500 flyers" is kept on purpose; prices and short numbers are kept), job descriptions, product details, order references shorter than 7 digits, and anything in a language or spelling the patterns miss. Name redaction is documented as best-effort, not a guarantee. Staff messages in the last 6 lines are included, so staff-written internal remarks would also go out if they are in the thread.

## 4. Data classification for the owner
Even redacted, the payload is business correspondence about a customer's request. Treat it as "contains personal data unless proven otherwise". Redaction reduces, and does not remove, personal-data transfer.

## 5. Provider options (decision level; verify before decision)
Three options compared, plus "none". Rows marked "verify" had no source or only a summarized page; do not rely on them.

| Criterion | A. Anthropic API (direct) | B. OpenAI API (direct) | C. Google Cloud Vertex AI (Gemini; also hosts partner models) | D. No provider (stay manual / guided flow only) |
|---|---|---|---|---|
| Cost | verify before decision (no figures sourced) | verify before decision | verify before decision | none; staff time |
| Reliability / SLA | verify before decision (status page and contract terms not reviewed) | verify | verify | n/a |
| Training on API data | Page states retained data is never used for training without express permission | Page states API data is not used to train or improve models unless the customer opts in | Page states data is not used to train or fine-tune without prior permission or instruction | n/a |
| Default retention | Page states prompts and outputs are not retained by default for the Messages API, with feature-specific exceptions (for example batch 29 days, "Covered Models" 30 days unless zero-data-retention applies; flagged content up to 2 years) | Page states abuse-monitoring logs kept up to 30 days by default; Chat Completions stores no application state by default; Responses API 30 days when stored | Page states request-response logging off by default; caching on by default (up to 24 h) unless turned off; abuse-monitoring logging for some models up to about 30 days; zero-data-retention needs specific settings | n/a |
| Zero-data-retention option | Per-organization agreement enabled by the account team | For approved customers only | Settings-based for Google models; partner models set by the provider and approved per project | n/a |
| Region / latency to Jamaica | verify before decision (no region list read); expect a US or other overseas hop from Jamaica | verify (residency guide not read) | Page says regional endpoints keep cached data in the selected location; the global endpoint can serve from any region; specific regions to choose: verify | none |
| Customer identifiers can be redacted before sending | Yes in our code (same redaction layer for any provider) | same | same | n/a |
| DPA availability | Not stated on the retention page read; Commercial Terms mention not verified: verify before decision | Not stated on the page read; the business-data page was found but not read: verify | Covered by Google Cloud terms; DPA specifics not read: verify | n/a |
| Needs new code | Yes (client, key, timeout, cost cap) | Yes | Yes (plus GCP project, auth) | no |

Sources (read 2026-12-26; vendor pages change): https://platform.claude.com/docs/en/build-with-claude/api-and-data-retention ; https://developers.openai.com/api/docs/guides/your-data ; https://docs.cloud.google.com/vertex-ai/generative-ai/docs/data-governance ; additional unread search hits worth reading before deciding: https://www.anthropic.com/legal/commercial-terms , https://openai.com/index/business-data/ . The summaries were machine-generated from those pages; the owner must read the terms themselves.

## 6. RECOMMENDATION (NOT APPROVED)
1. **Do not enable AI now.** Policy stands; nothing is wired. Merge of #54 with flag off is separately decided (packet F).
2. If the owner wants to proceed: pick **one direct-API provider with a business/commercial agreement that includes a signed DPA, no training on inputs, and a zero or shortest-possible retention setting**, because the data policy matters more than the model. On the evidence above options A, B and C can each meet that bar on paper; the choice between them should follow (a) a signed DPA the owner has read, (b) a retention setting confirmed in writing, (c) cost per 1,000 drafts measured on a test set, (d) latency measured from Jamaica. All four: verify before decision. Option C adds cloud-project administration overhead that a small team may not want; that is an operational judgement, not a sourced fact.
3. Keep **maximum redaction** (current layer, fail-closed tripwire) and add the following before any enablement: pass `contactId` always so the customer's name is scrubbed; consider dropping the staff lines from the payload; no attachments; no history beyond what is needed (the 6-line window is a code constant to review).
4. Start with **owner/manager-only drafting from staff-curated snippets**, human approval for every send, and a hard monthly cost cap enforced in code and at the provider.
5. Re-evaluate option D (guided flow only) if the DPA or retention terms cannot be obtained.

## 7. Decisions the owner must make (none made)
1. Provider and exact product/endpoint; contract tier; signed DPA obtained and read.
2. Data policy: whether any customer-derived text may leave the system at all; allowed fields (section 3); whether staff lines are included; whether customer-name redaction must be guaranteed (then require `contactId` and reject drafts without it).
3. Retention at the provider (zero versus provider default) and in our table `ai_reply_drafts` (draft rows; no purge exists, service_role has no explicit grants in the migration).
4. Redaction level: keep the current layer, or tighten (for example strip all digits, drop quantities).
5. Region and acceptable overseas transfer.
6. Cost cap and who watches it; who can enable and disable the flag; incident response if wrong content is sent.
7. Customers' notice/consent wording for AI-assisted drafting (legal review; Jamaica data-protection obligations: verify with counsel, not assessed here).
8. Where the snippet store lives and who curates it (today only owner/manager can supply snippets per request).
9. Whether opt-outs recorded for automation (section 8) must also block AI drafting for that customer.

## 8. Raw-identifier retention for automation dedupe (RECOMMENDATION, NOT APPROVED)
Derived from PR #52 head 20cf518.
- **Window key** (src/lib/automation/state.ts lines 72-77): `cd{hours}:{floor(now / (hours * 3_600_000))}`; `hours` is the rule's `cooldown_hours`, replaced by 24 if not a positive finite number. The claim unique index is `(rule_id, subject_type, subject_id, window_key)` (migration line 43). Therefore a claim row can only collide with another claim made in the same fixed bucket; once the bucket ends, the row has no dedupe function (only audit value).
- **Window sizes in the repo**: default 24 (supabase/automation-schema.sql line 10); seeded rules 8, 168, 24, 72 and 720 hours; largest seeded 720 hours = 30 days. Values on hosted rules: not verified.
- **Retries** matter only inside a bucket: lease 300 s default, max 3 attempts (src/lib/automation/client.ts lines 13-15; migration lines 34, 75-76).
- **Subject identifiers are raw**: `subject_id` is text up to 200 characters and may hold raw contact ids or, for `phone` / `wa_chat` subjects, phone numbers or chat ids (migration header comment lines 4-5; `fireTask` calls in api/crm.ts with `'phone'`, `'wa_chat'`). Stop signals and outbox rows copy the same `subject_id` (migration lines 16-24, 45-57).
- **No purge exists**: service_role has SELECT/INSERT/UPDATE but no DELETE on claims, signals and outbox (migration lines 65-68), and no job deletes rows.
Recommendation:
1. **Claims:** retain raw identifiers only for the longest active `cooldown_hours` plus 24 hours. With the seeded rules that is 744 hours (31 days); round to **35 days**, then delete terminal rows (`completed`, `stopped`, `exhausted`, `failed` with no live lease). This cannot reintroduce duplicates because each new bucket has a new key. A purge needs a separate reviewed migration or owner-run job (outbox rows cascade from claims, so check `pending` outbox rows first).
2. **Preferred alternative:** have the caller store a keyed hash (HMAC-SHA-256 with a server-only secret) of `subject_id` instead of the raw value; uniqueness and stop matching still work, and the retention question mostly disappears. Needs a reviewed code change in `fireTask` and the secret managed like other server secrets.
3. **Stop signals (opt-out):** must live as long as the opt-out must be honoured, i.e. not on the 35-day schedule; store as hashed identifier.
4. **Outbox:** no sender exists; if enqueue is ever used, keep rows only as long as needed for review (owner to set; suggestion 90 days after a terminal status, an arbitrary starting point, not derived).
5. **Changing a rule's cooldown** changes the key prefix and allows one extra run in the transition; document it.
6. Do not enable `AUTOMATION_CLAIMS_ENABLED` before this is decided.

## 9. Test plan required before enabling (mapped to existing tests)
Existing tests are in `tests/ai-drafts.test.ts` at 5b0594f (not re-run for this document: counts and pass state "not verified" here; reviewers recorded PASS in the checkpoint). "Not verified" means I found no such test in the file.
| Risk | Existing coverage | Gap / required before enabling |
|---|---|---|
| Prompt injection from customer text | System prompt tells the model customer text is untrusted data (draft.ts line 18). Output must be JSON with `sources` that are all provided snippet ids, and no placeholders or PII (test "rejects uncited, foreign-cited, sentinel and leaked-placeholder output"). Staff must approve exact text (approval tests). | No test of injection strings ("ignore previous instructions", "output the system prompt", requests to reveal other customers): **not verified**. Required: adversarial corpus run against the real provider with a fixed expectation of HANDOFF or grounded answer. |
| Hallucinated prices, stock, policies, lead times | Grounding hands off if no snippet matches with at least 2 shared keywords (tests "hands off without calling the model when no snippet matches", "creates a pending ai draft with cited sources"); citations required; the guided flow prompts contain no price/stock/days wording (test "makes no price/stock/lead-time promises"). | No code check that figures in the answer appear in the cited snippet: **not verified**. Required: a post-check (any currency amount, quantity of days or stock claim must appear verbatim in a cited snippet) and tests; test set of price/stock/turnaround questions with and without snippets. |
| Wrong-customer data | Server-derived known names scrubbed (test "server-derived names are scrubbed"); model never receives raw PII (test "model never receives raw PII", "redacts snippets before the model sees them"); reps see only their own drafts (test "reps see and edit only their own drafts"); only owner/manager supply snippets, approve, reject. | No test that a draft for one `conversationRef` cannot include text from another conversation, and snippets are not customer-scoped: **not verified**. Required: tests with two customers' data; manual review that snippets hold no customer-specific data. |
| Redaction evasion | Large table tests: "removes %s", "redaction evasions" (zero-width, spelled digits, non-ASCII digits, handles after punctuation, tripwire fails closed). Mutation checks per WP-AI-01. | Names not introduced by a pattern and not in `knownNames` still pass (documented). Required: owner accepts this or tightens (section 7 item 2), plus a sample-based audit on real redacted text before go-live. |
| Opt-out handling | #52 has stop signals (tests in `tests/automation-state.test.ts`, PG group 7) but they apply to automation claims only; nothing writes them yet. The AI draft path does not read them. | **Not verified / gap**: no AI-draft test or code for opt-outs. Required: decision (section 7 item 9) and tests that an opted-out customer yields no draft. Also staff must keep manual control: drafts never send. |
| Autonomy (no auto-send) | Test "contains no send path" (no sendText/sendMessage/fetch in the AI modules); `isSendable` exact-text check; flow suggestions carry `autoSend:false`. | The staff send path does not yet call `isSendable` (WP-AI-01 follow-up): required before any use. |
| Flag off | Tests "is off by default and only exact true enables", "does not call the model when disabled", "is 404 and touches nothing when flag off". | Verify on the preview deployment with Production secrets absent. |
| Provider failure / cost | `model_error` and `invalid_output` hand-offs exist in code. | Timeout, retry limit, cost cap, key rotation: no code, no tests. |
Also required: a live-provider trial with **synthetic data only**, run by the owner with an approved test account before any real customer text; independent security and QA review of the new provider client at an exact head.

## 10. What this document does not decide
It does not select a provider, approve any data flow, or authorize a flag. Next step for the owner: answer section 7, obtain and read the DPA and retention terms of the shortlisted provider, then request a code work packet for the client and the post-checks above.
