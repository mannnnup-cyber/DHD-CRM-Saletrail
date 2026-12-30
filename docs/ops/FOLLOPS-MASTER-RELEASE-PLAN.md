# FollOps master release plan (December 2026 set, PRs #37 to #56)

Status: PLAN AND LEDGER ONLY. Written 2026-12-27 on the docs branch (PR #37) from the repo docs under `docs/` and `docs/ops/`, plus read-only GitHub REST reads of PR heads and bases on 2026-12-27. No hosted system (Vercel, Supabase, Evolution, BrightBean, any AI provider) was queried. Anything not in those sources is marked "not verified".

**Nothing in this document is an owner authorization.** Nothing has been merged, deployed, migrated, enabled or sent. Master is still `e0c4c550cc4f33248f2ccd9cf492a0356deff13c`. Every PR in section 2 is an open draft. The release ledger (section 6) has zero executed entries.

Detail lives in the per-group packets under `docs/ops/release-packets/`. Where an older document disagrees with a packet or with this plan, this plan and the packets win (see section 7, stale documents).

---

## 1. Purpose and hard rules

### 1.1 Purpose
One place that shows (a) the exact state of every PR, (b) the order in which the groups should be released, with prerequisites and owner gates, (c) every action only the owner can take, (d) every open owner decision, and (e) a ledger to be filled in at execution time, so that a usage-limit cutoff or a new session never loses the release state.

### 1.2 Authorization boundaries (verbatim)
The following each need separate explicit owner authorization. Development agents never do any of them on their own.

- merging to master or another production branch
- production deployment or rollback
- applying hosted migrations
- changing credentials or hosted configuration
- enabling production feature flags
- sending real customer messages
- publishing real social posts
- sending real customer information to external AI providers
- real phone forwarding tests
- advertising spend or paid-service commitments

Additional rules, verbatim:

- GitHub merges may automatically trigger Vercel deployments - before requesting merge approval, state whether the merge will trigger a production deployment and obtain authorization covering both consequences.
- Never interpret approval to prepare a release as approval to execute it.
- A production application rollback is not a database restore.

### 1.3 Standing owner policy actually recorded
`docs/ops/OWNER-DECISIONS-2026-12.md` (owner instruction in chat, recorded 2026-12-21) records exactly these approved items, and no release authorization:

- D1: the full-backup requirement before migrations is temporarily waived (testing phase). Conditions that stay mandatory: existing settings, integration configuration, customer records and historical associations are preserved; destructive migrations are not authorized (no DROP of data-holding objects, no TRUNCATE, no DELETE or UPDATE that rewrites existing rows, no lossy type change, no reassigning or merging of customer records); only additive, idempotent migrations are in scope, each applied only after separate owner authorization. The waiver is not a rollback guarantee and ends when FollOps holds real production customer data in daily use or when the owner withdraws it.
- D2: standing policies unchanged: each of the boundaries in 1.2 needs separate explicit authorization; autonomous AI messaging stays disabled and AI output is drafted for staff approval only; new code uses `SUPABASE_SECRET_KEY`, never the legacy service-role key, and no secrets go in commits.
- D3: D1/D2 do not approve any migration, any merge, setting `CRON_SECRET`, enabling `DEVICE_TOKEN_ENFORCE` or any flag, or choosing the AI provider and data policy.

Nothing else in the docs is recorded as an owner approval. In particular, the "owner dev/test defaults" in the checkpoint (2026-12-24) and the "owner-approved policy: staff prepare social content, approved content may be scheduled, no unapproved auto-publishing" quoted in PACKET-E are not recorded in OWNER-DECISIONS-2026-12.md; treat them as PENDING confirmation until the owner records them (section 4).

---

## 2. Current state of every PR (GitHub REST, 2026-12-27)

All 20 PRs: state open, draft, not merged. Master `e0c4c55`. "Evidence" cites the exact-head reviews in `docs/ops/`. Review means an independent security or QA agent at the stated head, never the implementer; it is code review plus tests, not live acceptance. No PR has any live (deployed) verification.

| PR | Head | Base | Status | Evidence at head | Group |
|---|---|---|---|---|---|
| #37 docs (this branch) | moves with every docs push (`e1d8921` when read) | master | open draft | docs only; recorded claim "no runtime effect", file list not re-diffed (PACKET-B1 s1). It also carries `content/dhd-social-pilot-2026-10/*` per INTEGRATION-CANDIDATE-2026-12d | B1 |
| #38 Content Studio | `47aec2d` | master | open draft | security PASS @960c060, A2 migration review PASS; QA PASS @960c060, A2 QA PASS @47aec2d; vitest 730; real-PG 24/24 | E |
| #39 cron lenient | `62ed97b` | master | open draft | security PASS, QA PASS @62ed97b | B1 |
| #40 content-pack importer | `08acb3b` | #38 branch | open draft | security PASS @6aaea3e + A2 PASS; QA A2 PASS @08acb3b; vitest 804; real-PG 19/19 + importer 13/13 | E |
| #41 F4 contacts | `41487b4` | master | open draft | security+QA PASS @2e0e1c8; delta is one docs file | B2 |
| #42 cron strict (superseded) | `e4a2cd1` | #39 branch | open draft | PASS @e4a2cd1; conflicts with #49 gate. SUPERSEDED by #56. Do not merge | none |
| #43 media attach | `34fe890` | #40 branch | open draft | security PASS @cede0ec; E-43-sec PASS @34fe890 (`reports/E-43-sec.md`, LOW: provider.permission owner/manager mapping not separately traced); QA PASS @cede0ec, A2 QA run @34fe890 (vitest 819) | E |
| #44 API session gating | `e5d7b91` | #41 branch | open draft | security+QA PASS | B2 |
| #45 scraper SSRF | `667327b` | #44 branch | open draft | security PASS (delta), QA PASS (delta). Not carried by #47 and above | B2 |
| #46 analyze gate | `cac83ed` | #44 branch | open draft | security+QA PASS; vitest 1065. NOT an ancestor of #47-#49, #55 | B2 |
| #47 media proxy SSRF | `a7c7db6` | #45 branch | open draft | security PASS @ae4843a, QA PASS @ae4843a with disclosed regression "R1" (description not in docs on this branch: not verified) | B2 |
| #48 device tokens | `d5455a7` | #47 branch | open draft | security PASS + delta PASS (`A2-sec-delta.md`), QA PASS (`A2-qa.md`); vitest 1223; real-PG 25/25 | B2 |
| #49 run-now session auth | `d3edf8f` | #48 branch | open draft | security+QA PASS @ad277dc; B2-sec PASS at d3edf8f; vitest 1233 | B2 |
| #50 response time | `11c27a0` | master | open draft | security+QA PASS; 22 tests per WP | D |
| #51 WhatsApp receipts | `b64fa02` | master | open draft | security+QA delta PASS | D |
| #52 automation foundation | `20cf518` | master | open draft | security+QA PASS; real-PG 29/29 | F |
| #53 attribution | `9a04ce8` | master | open draft | security+QA PASS | D |
| #54 guided AI drafts | `5b0594f` | master | open draft | security delta PASS (merge with flag off), QA delta PASS | F |
| #55 device endpoints | `cd21b95` | #49 branch | open draft | security PASS @203bf47, B2-sec PASS at cd21b95; QA PASS @203bf47 (13 mutants), B2-qa green at cd21b95 (vitest 1277) | B2 (separate step) |
| #56 strict cron | `c265d26` | #49 branch | open draft | security PASS + QA PASS @ca48f18; MEDIUM test gap and a duplicate FILE_MAP line fixed in c265d26 (1241 tests). A separate re-review at c265d26 is not recorded: not verified | B3 |

Combined-candidate evidence (development only, never merged): `integration/2026-12d` head `10d17fe` (master + #43 34fe890 carrying #38 and #40, #55 cd21b95 carrying #41, #44, #47-#49 (and #45), #46, #39, #50, #51, #52, #53, #54 and docs #37; #42 and #56 excluded; per INTEGRATION-CANDIDATE-2026-12d.md): tsc clean, vitest 1590 passed and 110 real-PG skipped, build ok, 12 non-test `api/*.ts`, real-PG 110/110 (at 6c6671a), combined crm gate security PASS and QA PASS, mocked browser smoke functional PASS (script flagged two benign items as FAIL, see ACCEPTANCE-MATRIX A13). INTEGRATION-CANDIDATE-2026-12d lists the social stack (#43 34fe890) as included, while PACKET-E says it could not tell whether 12d includes the social stack at current heads: treat the combined social-plus-B2 run as stated by 12d but not re-confirmed. Each group on master alone was not run as its own integration: not verified.

Never verified by anyone: live Supabase and RLS behaviour, any hosted migration, Vercel runtime behaviour, Evolution 2.3.7 payloads, Android builds (patched companion apps have never been compiled or run on a device), any live BrightBean write, any real AI provider call, real phone forwarding.

Heads must be re-read from GitHub immediately before any authorization is requested. Stacked PRs retarget to master only if the base branch is deleted on merge (GitHub setting: owner to confirm), otherwise by hand.

---

## 3. Recommended release order

Principle: security first, smallest reversible steps, each step independently authorized, each followed by verification and a ledger entry before the next. Every merge to master must be treated as a production deployment (working position recorded in HOSTED-BASELINE-PLAN s4 and every packet; Vercel project settings are not verifiable from the repo: owner to confirm production branch, auto-deploy, any dashboard Ignored Build Step, Preview versus Production env scoping, and the current production deployment ID as the rollback target).

### Gate 0: before anything (owner, none done)
- Re-read heads; record the current production deployment ID and the NAMES (never values) of production env vars; confirm Vercel settings above.
- Decide stack landing method (separate master merges versus landing a whole stack into one branch and merging once).
- Reconcile the hosted migration history (section 3.8) before ANY hosted migration. It does not block code-only merges.

### Group B1: transitional cron (PR #37 docs, #39) - packet `PACKET-B1-transitional-cron.md`
- Prerequisites: owner decides what happens to #42 (close or keep draft) before #39 merges (cron trap: #42 is stacked on #39 and may look mergeable after retarget); skim the #37 file list; confirm Vercel settings.
- Gate: merge authorization that states the production-deployment consequence for both PRs. No migration, no flag.
- Honest scope: #39 is lenient. With `CRON_SECRET` unset the automation run route stays open exactly as today. It is a compatibility step, not a security fix.
- Not verified: whether #39 merged first and #49 later produces a textual conflict on the real PR branches (only the integration branch was merged).
- Recommendation in packet: GO, conditional.

### Group B2: security core - packet `PACKET-B2-security-core.md`
Order (mandatory, bottom-up): #41, #44, #45, #46, #47, #48, #49. #55 is a separate, later step.
- **#46 must merge before or with #47** (otherwise `crm?target=analyze` stays anonymous at the #55 tip). **#45 is merged separately**; it is not carried by #47 and above. Never authorize "#44 to #49" as a block without #45 and #46 in it.
- Prerequisites: owner decides the F4 residuals that block #41 and therefore everything above it (7-digit input treated as Jamaican; legacy contacts without raw `phone` go to review until an owner-approved backfill); decides `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION` (only if Evolution is on a private address); has a rep and a manager login ready for post-deploy checks; accepts that #44 returns 401/403 to anonymous callers, including any companion call to `crm?target=analyze`.
- Hosted migration inside B2: only `20261217000100_device_tokens.sql` (#48). Code merge does not need it; behaviour of the code before the table exists is not verified. With `DEVICE_TOKEN_ENFORCE` unset the code is log-only.
- **#55 (separate authorization):** breaks old companion builds on four endpoints even with enforcement off (`sendForwardCommand`, `getForwardStatus` without phone, `getGSMCalls`, gated `getInsights`). Do not release #55 before the companion decision below.
- **Companion rollout before `DEVICE_TOKEN_ENFORCE`:** per `COMPANION-ROLLOUT-2026-12.md`: apply the device-tokens migration (after reconciliation and baseline), merge #48 (log-only), issue per-phone tokens (owner only), build and test the patched companion on a phone (never compiled so far), install on every phone, confirm the `[device-auth] unauthenticated device call` log lines stop, and only then separately authorize `DEVICE_TOKEN_ENFORCE=true`. The companion repo commits a signing keystore and signs and publishes on push to master: never merge the patched companion branches without authorization; key rotation is an owner item.
- Recommendation in packet: GO conditional for the stack on reviewed heads with all flags off; NO-GO for #55 until the companion decision; NO-GO for applying 20261217000100 until history reconciliation and baseline. Reasonable split: #41 and #44 to #49 first, #55 later with the companion.

### Group B3: strict cron - #56 (superseded #42)
- Prerequisites, all owner-gated and in this order: (1) `CRON_SECRET` generated and added to Vercel Production only (value never in chat or git), (2) redeploy (env changes apply only to new deployments), (3) one scheduled run verified returning 200 (the schedule is `0 9 * * *` UTC, which is 04:00 Jamaica time, not 09:00 local), (4) #49 already on the base, (5) separate merge authorization naming the deploy consequence.
- Hazard if skipped: with `CRON_SECRET` unset or wrong, the scheduled automation run returns 401 and automation silently stops until fixed ("Run now" with an owner or manager session still works). #56 is stacked on #49 and may look mergeable the moment #49 merges: keep it draft until the above is verified.
- After merge: verify an unauthenticated call returns 401 and the next scheduled run still returns 200. `?secret=` query form is still accepted (leakage risk); dropping it is a later change.
- A dedicated B3 packet is not present on this branch; the evidence is `reports/B3-prep.md`, `B3-sec.md`, `B3-qa.md` and the queue row (B3 status OWNER). Not verified: a fresh security review at c265d26.

### Group D: operations - packet `PACKET-D-operations.md` (#50, #51, #53)
- After B1 and B2. Read-only #50 and #53 are low risk; their figures must not be reported as an SLA KPI until the owner answers `RESPONSE-TIME-OWNER-INPUTS.md` and live acceptance is done. #53 is inert (`available:false`) until the #38 studio migration is applied.
- #51 code merge with `WA_RECEIPTS_ENABLED` unset: GO conditional. Applying `20261218000000` and enabling the flag are separate later steps (history reconciliation, webhook-authentication decision, one controlled Evolution 2.3.7 test message first).
- #50 and #53 add owner/manager GET routes that are live as soon as deployed.

### Group E: social - packet `PACKET-E-social.md` (#38, #40, #43)
- Bottom-up #38, #40, #43. Merging code is inert and fails closed (503) until the migrations are applied. Both flags stay off: `SOCIAL_PUBLISHING_WRITES_ENABLED`, `SOCIAL_AI_ENABLED`.
- Hosted migrations: `20261018000100` alone, then `20261213000100` alone, each after baseline and reconciliation, baseline queries re-run before and after each. Owner decision before applying: the `user_profiles` foreign keys (NO ACTION) can block deleting a user who owns studio rows; options in the packet.
- Packet verdict: GO conditional (code only, flags unset); NO-GO for hosted migrations until reconciliation and baseline. PACKET-E could not confirm a combined run of the current social heads with the B2 stack (12d lists #43 as included; not re-confirmed).
- No real post until a separately authorized controlled live post (exact image, caption, account, Jamaica date and time). BrightBean plan, permissions, accounts and contract must be re-checked first; the October read-only checks are two months old. FollOps approval does not stop direct publishing inside BrightBean Studio.

### Group F: automation and AI - packet `PACKET-F-automation-ai.md` (#52, #54)
- Last. Both inert with flags unset (`AUTOMATION_CLAIMS_ENABLED`, `FOLLOPS_AI_DRAFTS_ENABLED`, each read as `=== 'true'`). #54 has no model provider wired; even with the flag on it returns hand-offs only. Packet recommends deferring both merges until B2 has landed and been verified.
- Migrations `20261219000100` (#52) and `20261220000000` (#54) are NO-GO until reconciliation and baseline; the #54 migration is not needed until a provider is approved and the `service_role` privilege check on `ai_reply_drafts` is done (the file has no explicit GRANT; hosted defaults not verified).
- AI provider, data policy, retention and cost cap are NOT approved (`AI-PROVIDER-RECOMMENDATION.md` is a recommendation only). Sending real customer information to an external AI provider needs its own authorization.

### 3.7 Summary sequence
1. Gate 0. 2. B1 (#37, #39). 3. B2 (#41, #44, #45, #46, #47, #48, #49). 4. Reconciliation, baseline and recovery copy (owner), then device_tokens migration individually. 5. Companion build, test and install. 6. #55. 7. `CRON_SECRET` set and verified, then B3 (#56). 8. `DEVICE_TOKEN_ENFORCE=true` only after every phone runs the patched app. 9. D (#50, #53, #51). 10. E (#38, #40, #43). 11. F (#52, #54). Flags, hosted migrations for D/E/F and any live actions come afterwards, each separately. The packets recommend sequencing and conditions; none of this is approved. The owner may reorder.

### 3.8 Hosted-migration blockers and apply order
Blockers (all owner-run, none done):
1. **History reconciliation of `20261021`.** Hosted history lists the inbox read-state migration as `20261021203508`; master has `20261021172932_whatsapp_inbox_read_state.sql`. That file is not repeatable. Never rerun it, never `db push` blindly, never `db reset`. Owner runs the SELECT-only queries in `MIGRATION-HISTORY-RECONCILIATION-20261021.md` and reports; the decision tree there decides; any history repair is itself an owner-approved step.
2. **Baseline and restricted recovery copy** (`HOSTED-BASELINE-PLAN-2026-12.md`): Supabase is on the Free plan and no recoverable backup has been verified; the D1 waiver is not a rollback guarantee. Owner runs the read-only baseline, takes off-repo data-only exports of configuration and customer tables, records env var names. Re-run baseline queries before and after each migration; only intended objects may differ.
3. Per-migration owner decisions (section 4).

Application order (each migration applied individually, by explicit statement, after its own owner authorization, never by CLI auto-order, never batched):
1. `20261018000100` brightbean_content_studio (#38)
2. `20261021172932` whatsapp_inbox_read_state (already on master; hosted history shows `20261021203508`; NEVER rerun; reconcile only)
3. `20261213000100` social_content_pack_import (#40)
4. `20261217000100` device_tokens (#48)
5. `20261218000000` whatsapp_delivery_status (#51)
6. `20261219000100` automation_foundation (#52)
7. `20261220000000` ai_reply_drafts (#54)

Notes: the matrix records items 4 to 7 as independent of items 1 and 3, so the release groups above may apply 4 before 1 and 3; a migration is applied only when its group's code is the one being activated, and #40's migration needs #38's applied first (it raises a prerequisite error and changes nothing otherwise). Migration 6 depends on `automation_rules` from the loose file `supabase/automation-schema.sql` (hosted presence unknown). The 2026-12-23 matrix text calling migrations 1, 3 and 4 "NOT idempotent" is superseded by A2 (repeatable at #38 47aec2d, #40 08acb3b, #48 d5455a7; QA PASS); the LOW caveats are in section 8. Migration rollback means manual reverse scripts that destroy data created since (documented per packet); an application rollback does not undo any of them.

---

## 4. Owner action list and owner decision register

### 4.1 Consolidated OWNER ACTION LIST (every item: NOT DONE)
1. [NOT DONE] Re-read all PR heads on GitHub; record the current production deployment ID (rollback target) and the production env var NAMES.
2. [NOT DONE] Confirm Vercel settings: production branch is master, Git auto-deploy on, any dashboard Ignored Build Step, Preview deployments do not use Production secrets, which scope each variable is in.
3. [NOT DONE] Confirm GitHub setting: whether stacked PRs retarget to master when the base branch is deleted; choose the stack landing method and a low-traffic window.
4. [NOT DONE] Decide what happens to PR #42 (close as superseded by #56, or keep draft) before #39 merges.
5. [NOT DONE] Skim the #37 file list before authorizing its merge (docs, roadmap, `docs/ops/*`, pilot content files).
6. [NOT DONE] Run the read-only 20261021 history reconciliation queries and report the results (`MIGRATION-HISTORY-RECONCILIATION-20261021.md`).
7. [NOT DONE] Run the read-only hosted baseline queries and keep the output off-repo (`HOSTED-BASELINE-PLAN-2026-12.md` s1).
8. [NOT DONE] Take the off-repo restricted recovery copy (data-only exports, env var names) and record date, who, what, where (location description only).
9. [NOT DONE] Confirm `SUPABASE_SECRET_KEY` is present in Production (new code requires it).
10. [NOT DONE] Decide the F4 phone-policy residuals (needed before #41).
11. [NOT DONE] Decide whether Evolution runs on a private address (`WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION`).
12. [NOT DONE] Generate `CRON_SECRET`, add it to Vercel Production only, redeploy, verify one scheduled run returns 200 (gates #56).
13. [NOT DONE] Build the patched companion apps, test on a phone, install on every phone, keep the device inventory (last 4 digits only).
14. [NOT DONE] Issue per-phone device tokens (owner only; after migration 20261217000100 and #48), deliver them through a private channel.
15. [NOT DONE] Plan removal and rotation of the signing keystore committed in the companion repo; decide who may merge or build companion branches.
16. [NOT DONE] Answer `RESPONSE-TIME-OWNER-INPUTS.md` Q1 to Q10 (hours, holidays, timezone, out-of-hours, first meaningful response, SLA scope, refund storage, attribution windows).
17. [NOT DONE] Decide the pre-apply item for the studio migrations (user-deletion foreign keys) and whether the marketing assignee (rep) needs Studio access.
18. [NOT DONE] Decide automation retention of raw `subject_id`, stop-signal source and kill-switch owner before `AUTOMATION_CLAIMS_ENABLED`.
19. [NOT DONE] Decide the AI provider, region, data policy, retention, redaction level, cost cap and test plan before `FOLLOPS_AI_DRAFTS_ENABLED`.
20. [NOT DONE] Decide webhook authentication (WhatsApp, WooCommerce) and run one controlled Evolution 2.3.7 test message before `WA_RECEIPTS_ENABLED`.
21. [NOT DONE] Re-check BrightBean plan, permissions, account connections and contract; decide who holds BrightBean access; define the exact controlled live post (image, caption, account, Jamaica date and time).
22. [NOT DONE] Approve or reject the draft staff SOPs (`STAFF-SOPS-DRAFT-2026-12.md`); until approved they are not in force.
23. [NOT DONE] For each release step, give a written authorization using the template wording in the matching packet (merge plus deploy consequence in one sentence; each hosted migration, each flag and each live action separately).

### 4.2 OWNER DECISION REGISTER
Note 2026-12-30: policies recorded in `OWNER-DECISIONS-2026-12.md` section D4 are shown as `APPROVED (policy)` below where they apply. They are not release authorizations, and the remaining parts of each row stay PENDING. The sentence in 1.3 that the social policy and dev defaults are unrecorded is SUPERSEDED 2026-12-30 for the policies listed in D4.

Rule: a decision is APPROVED only if `OWNER-DECISIONS-2026-12.md` records an actual owner approval. That file recorded exactly three items until 2026-12-30 (D1-D3; D4 added 14 policies on 2026-12-30, see note above): D1 (temporary backup waiver with its conditions), D2 (standing policies including AI-drafts-for-staff-approval only, no autonomous AI messaging, `SUPABASE_SECRET_KEY`) and D3 (what the decision does not decide). They are listed first. Everything else is PENDING.

| # | Decision | Status | Recommendation (not approved) | Detail |
|---|---|---|---|---|
| R1 | D1 limited backup exception while testing | APPROVED (recorded 2026-12-21; re-confirmed 2026-12-30, D4 P14) | Waiver is not a rollback guarantee; ends with real production data in daily use | OWNER-DECISIONS-2026-12.md |
| R2 | D2 standing policies (separate authorization per boundary; AI drafts for staff approval only; `SUPABASE_SECRET_KEY`) | APPROVED (recorded 2026-12-21) | none | OWNER-DECISIONS-2026-12.md |
| R3 | Which release group to authorize first, and the order | PENDING (policy 'security fixes first, then controlled functional releases' APPROVED, OWNER-DECISIONS D4 P1; the specific first group and its authorization are still PENDING) | B1, then B2 (#55 later), B3 after `CRON_SECRET`, then D, E, F | this plan s3; SECURITY-RELEASE-CANDIDATE-1.md |
| R4 | Fate of #42 | PENDING | Treat as superseded by #56; close or keep draft before #39 merges | PACKET-B1 s9 |
| R5 | Stack landing method (separate merges versus one) | PENDING | Not evidence-backed; owner choice. Fewer merges means fewer production deploys | PACKET-B2 s2, PACKET-E s2 |
| R6 | Accept lenient cron (#39) as transitional | PENDING | Only as transitional; it gives no protection until `CRON_SECRET` is set and #56 ships | PACKET-B1 s10-11 |
| R7 | `CRON_SECRET` set in Production and the strict-cron cutover | PENDING | Set, redeploy, verify a scheduled 200, then #56 | reports/B3-prep.md, B3-sec.md, B3-qa.md |
| R8 | F4 phone-policy residuals (7-digit input treated as Jamaican; backfill of legacy contacts without raw `phone`) | APPROVED (policy) for country-aware matching, unqualified seven-digit numbers treated as Jamaican, ambiguous matches to manual review, no destructive merge (D4 P2-P5); backfill of legacy contacts PENDING | Decide before #41; backfill needs its own approval | PACKET-B2 s9; WP-F4-CONTACT-RECONCILIATION.md (on the #41 branch) |
| R9 | Evolution address (`WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION`) | PENDING | Keep unset unless Evolution is on a private address | PACKET-B2 s5; RELEASE-ORDER-2026-12.md |
| R10 | Accept the A2 repeatable migrations (#38, #40, #48) and their LOW caveats | APPROVED (policy) that migrations are individual, ordered, additive, idempotent (D4 P13); acceptance of the LOW caveats PENDING | Accept after reading the LOW list (section 8) | MIGRATION-SAFETY-MATRIX-2026-12.md; reports/A2-qa.md, A2-sec-delta.md |
| R11 | Hosted migration history path for 20261021 (identical, differs, missing) | PENDING (needs owner query results) | Follow the decision tree; never rerun; any `migration repair` is owner-approved only | MIGRATION-HISTORY-RECONCILIATION-20261021.md |
| R12 | Recovery copy and baseline, given the Free plan | PENDING (the temporary full-backup exception is re-confirmed as policy, D4 P14) | Run baseline and take the copy even under the waiver | HOSTED-BASELINE-PLAN-2026-12.md |
| R13 | Studio user-deletion foreign keys (accept deactivate-not-delete, or a reviewed ON DELETE SET NULL variant) | APPROVED (policy) deactivate staff rather than delete historical records (D4 P6); the foreign-key choice itself PENDING | Decide before applying `20261018000100` | PACKET-E s4; MIGRATION-SAFETY-MATRIX item 1 |
| R14 | Who may use Content Studio (rep as marketing assignee), who holds BrightBean access, whether FollOps approval is the only publishing path | PENDING | Keep manager and owner only until a delegation policy is approved | PACKET-E s7, s11 |
| R15 | Social policy "staff prepare, approved may be scheduled, no unapproved auto-publishing" | APPROVED (policy) (recorded 2026-12-30, OWNER-DECISIONS D4 P7; not a publishing authorization) | none; live posting and the flag stay separate (R16) | PACKET-E s11 |
| R16 | Controlled first live post; `SOCIAL_PUBLISHING_WRITES_ENABLED` | PENDING | Off; one post with exact details, off again afterwards | PACKET-E s6 |
| R17 | `SOCIAL_AI_ENABLED` and AI provider/data policy for Studio | PENDING | Off until provider and data policy are decided | PACKET-E s6; AI-PROVIDER-RECOMMENDATION.md |
| R18 | Companion rollout path: when #55 lands, build/test/install timing, accept broken forwarding on unpatched phones | PENDING | Release #55 with the companion, not before | COMPANION-ROLLOUT-2026-12.md; PACKET-B2 s6 |
| R19 | `DEVICE_TOKEN_ENFORCE=true` | PENDING (precondition APPROVED as policy: update and test every companion phone first, D4 P12; enforcement itself not authorized) | Only after every phone runs the patched app | PACKET-B2 s6 |
| R20 | Premium-rate and international forwarding targets; who may issue forwarding commands | PENDING | Block premium-rate, restrict international to approved destinations (development default, not approved); no denylist invented | FOLLOPS-CHECKPOINT.md; PACKET-B2 s9-10 |
| R21 | Companion keystore removal and key rotation | PENDING | Plan rotation; agents did not touch it | FOLLOPS-CHECKPOINT.md (2026-12-26) |
| R22 | Response-time inputs Q1-Q10 (hours, holidays, timezone, out-of-hours, first meaningful response, SLA scope) and refund storage | PENDING (two-hour target during defined business hours APPROVED as policy, D4 P11; the business hours themselves and every other input remain PENDING) | Do not invent hours; use America/Jamaica as assumed, unconfirmed | RESPONSE-TIME-OWNER-INPUTS.md; PACKET-D s8 |
| R23 | `WA_RECEIPTS_ENABLED=1`; webhook signature verification; `provider_message_id` uniqueness | PENDING | Off until migration applied, authentication decided and a controlled 2.3.7 message observed | PACKET-D s8 |
| R24 | Automation retention of raw `subject_id` (about 35 days or keyed hash), stop-signal source, kill-switch owner; `AUTOMATION_CLAIMS_ENABLED` | PENDING (precondition APPROVED as policy: verified duplicate-send prevention, opt-out handling and security, D4 P10) | Recommendation in AI-PROVIDER-RECOMMENDATION s8; not approved | PACKET-F s5, s9 |
| R25 | AI provider, data policy, retention, redaction level, cost cap; `FOLLOPS_AI_DRAFTS_ENABLED`; sending customer information externally | PENDING (policy APPROVED: AI prepares drafts, staff review and send, no automatic AI sending initially, D4 P8-P9; provider and data policy not decided) | Provider recommendation exists; nothing approved | AI-PROVIDER-RECOMMENDATION.md; PACKET-F s9 |
| R26 | Legacy `SUPABASE_SERVICE_ROLE_KEY` fallback in `api/crm.ts` | PENDING | Owner decision recorded as open (new code must not use it per D2) | RELEASE-ORDER-2026-12.md; PACKET-B2 s5 |
| R27 | Staff SOPs and acceptance wording | PENDING | SOPs are DRAFT, not in force | STAFF-SOPS-DRAFT-2026-12.md; ACCEPTANCE-MATRIX-2026-12.md |
| R28 | Housekeeping: close PR #14; fate of `docs/state-reconciliation-2026-11-02` | PENDING | See task board | docs/context/TASK_BOARD.md |
| R29 | Acceptance of each open LOW/MEDIUM finding in section 8 | PENDING | Accept explicitly or require a fix with delta review | section 8 |

---

## 5. Post-deploy verification (per group, run with synthetic data only)
The command-level checks (expected 401/403/200, log lines to watch) are in `SECURITY-RELEASE-CANDIDATE-1.md` section 5 (note: its PR heads for #45, #48, #49, #55 are older than section 2 of this plan; this plan's heads win) and in each packet. Minimum after any production deploy: record the deployed commit SHA and compare it to the authorized head; unauthenticated call to a gated route returns 401/403; an owner session and a manager session still work in the SPA; the next scheduled cron run result is read from the logs; no secrets appear in logs. Record each result in the ledger.

Rollback order (application): set any enabled flag off and redeploy; Vercel promote or instant rollback to the recorded previous production deployment, or git revert top of stack first. Never revert a base while a dependent is merged. Reverting #44 re-opens contacts/crm/tasks to anonymous callers; reverting #55 re-opens the four device endpoints. Anything already queued at BrightBean, sent to a customer or sent to an AI provider cannot be recalled by rollback. **A production application rollback is not a database restore.**

---

## 6. RELEASE LEDGER

Rule: one row per executed release step, filled in at execution time, never in advance, never backfilled from memory. "Authorization quote ref" points to where the owner's exact written authorization is stored (do not paste secrets). Executed entries so far: **0**.

| # | Date (Jamaica time) | Group | PR heads (full SHA) | Authorization quote ref | Merge SHA | Deployed commit verified (Y/N, how) | Migrations applied | Flags set | Post-deploy checks (result) | Rollback taken (Y/N) |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | | | | | | | | |
| 2 | | | | | | | | | | |
| 3 | | | | | | | | | | |
| 4 | | | | | | | | | | |
| 5 | | | | | | | | | | |
| 6 | | | | | | | | | | |
| 7 | | | | | | | | | | |
| 8 | | | | | | | | | | |
| 9 | | | | | | | | | | |
| 10 | | | | | | | | | | |

Separate sub-ledgers to fill at execution (none executed): hosted migrations (one row each: file, authorized by, applied by, before and after baseline compared Y/N); feature flags (flag, value, who set, redeploy done, date); live actions (post, message, forwarding test, AI call).

---

## 7. Stale or inconsistent documents on this branch (reported, not recreated)
- `docs/RELEASE-ORDER-2026-12.md` describes the 2026-12-16 trial and an 2026-12-20 update (integration/2026-12b). Its own text says the copy on the #37 branch is not updated for later trials (12c, 12d). It still lists #42 as the strict-cron step (superseded by #56), a looser merge order that omits the mandatory #46-before-#47 and separate #45 rule, "apply status to be confirmed" for 20261021172932, and "09:00" cron time (it is 09:00 UTC, 04:00 Jamaica). This plan and the packets supersede it.
- `docs/ops/FOLLOPS-CHECKPOINT.md` top-level FINAL STATE (2026-12-23) calls migrations 1, 3 and 4 non-idempotent; superseded by the A2 entries lower in the same file. `docs/ops/MIGRATION-SAFETY-MATRIX-2026-12.md` carries the same superseded text.
- `docs/ops/REVIEW-EVIDENCE-2026-12.md` lists older heads for #38, #40, #43, #45, #48, #49, #50, #52, #54; the packets' exact heads (section 2) win.
- `docs/context/TASK_BOARD.md` (top section dated 2026-12-13) still lists WP-SOCIAL-01/02, WP-OPS-01, WP-WA-01, WP-AUTO-01, WP-AI-01 as "Planned" although draft PRs exist; `docs/context/DEVELOPMENT_ROADMAP.md` (updated 2026-12-13) has the same lag; `docs/context/CHANGELOG.md` had no entry after 2026-12-15; `docs/context/FILE_MAP.md` listed no `docs/ops/*` files. The M2 sync only adds pointer entries (see CHANGELOG 2026-12-27); it does not rewrite those sections. Their status columns remain stale on this branch and should be refreshed when the PRs actually merge. `docs/context/MILESTONES.md` and `SECURITY.md` were not touched or reviewed here: not verified.
- Branch PR heads recorded in packets B1 and others for #37 are not fixed; #37's head moves with every docs push.

## 8. Known risks and open LOW/MEDIUM findings (acceptance of each is PENDING, R29)
Risks:
- Every merge to master probably deploys to production; partial landings deploy too. Env var changes apply only to new deployments.
- No verified backup, no point-in-time recovery (Free plan). Data-affecting mistakes are not recoverable; destructive operations stay prohibited (D1).
- #44 is behaviour-changing for anonymous callers; #55 breaks unpatched companion builds on four endpoints even with enforcement off; `DEVICE_TOKEN_ENFORCE` breaks them completely.
- Cron trap (#56 or #42 before `CRON_SECRET` is verified silently stops automation). `?secret=` query form still accepted.
- Webhook authentication gaps (WhatsApp, WooCommerce) are not part of B2; #51 receipts could be forged by an unauthenticated webhook caller (cannot downgrade) while the flag is off.
- Patched companion apps never compiled or tested; companion repo commits a signing keystore and auto-publishes on push to master.
- Each group on master alone was not run as its own integration; only combined development candidates exist.

Open LOW/MEDIUM findings recorded in the docs:
- Carried MEDIUM (A5-qa): lenient cron with `CRON_SECRET` unset leaves `automation&action=run` callable without credentials (transitional only).
- #48 LOW (A2-qa): `token_hash` UNIQUE constraint became a same-named unique index on clean install; four surviving verifier mutants (device_phone format check, label length check, guard `prosecdef`, guard `prosrc LIKE`).
- #48/#38/#40 LOW (A2-sec-delta and checkpoint): marker-string function check is best-effort; differently named triggers or rules on a pre-existing table are adopted; check-constraint verification is substring-based; #38 `CREATE OR REPLACE` function ownership check weaker than #40.
- #55 (checkpoint): no test for an invalid target on the device-token path (defence in depth exists); `Cache-Control: no-store` not covered by a mutant. Fresh independent QA at cd21b95 is covered by B2-qa; security by B2-sec.
- #47 disclosed regression R1 (description not in the docs on this branch: not verified).
- #43 (E-43-sec): `provider.permission` owner/manager mapping not separately traced.
- #56: a security-gap test and FILE_MAP duplicate were fixed in c265d26; re-review not recorded.
- #50: responder identity unknown, auto-replies counted as responses, fixed UTC offset, no holidays. #51: Evolution 2.3.7 payload never observed; `provider_message_id` uniqueness unknown. #53: partial refunds over-state revenue; no tracked-source attribution.
- #52: task insert and claim finish are two calls (one extra task possible after lease expiry); outbox DELETE/TRUNCATE and owner-role SQL bypass the guard (acceptable while no sender); `subject_id` privacy and retention open. #54: name redaction best-effort; no provider, no UI, no send integration; `ai_reply_drafts` has no explicit `service_role` GRANT (hosted defaults not verified).
- #38 operational LOWs (PACKET-E s10): per-instance in-memory throttle, image-only manual status verification, 25-megapixel memory use unverified, `user_profiles` foreign keys block profile deletion once studio rows exist.
- Mocked browser smoke script reported two benign FAIL lines (aborted font fetch, intentional mocked 503s); the Studio UI and accessibility were not browser-tested at current heads.

---

## 9. Source documents (all under `docs/`)
`RELEASE-ORDER-2026-12.md`; `ops/OWNER-DECISIONS-2026-12.md`, `FOLLOPS-WORK-QUEUE.md`, `FOLLOPS-CHECKPOINT.md`, `REVIEW-EVIDENCE-2026-12.md`, `SECURITY-RELEASE-CANDIDATE-1.md`, `INTEGRATION-CANDIDATE-2026-12d.md`, `MIGRATION-SAFETY-MATRIX-2026-12.md`, `MIGRATION-HISTORY-RECONCILIATION-20261021.md`, `HOSTED-BASELINE-PLAN-2026-12.md`, `COMPANION-ROLLOUT-2026-12.md`, `RESPONSE-TIME-OWNER-INPUTS.md`, `AI-PROVIDER-RECOMMENDATION.md`, `ACCEPTANCE-MATRIX-2026-12.md`, `STAFF-SOPS-DRAFT-2026-12.md`, `release-packets/PACKET-B1`, `B2`, `D`, `E`, `F`, `reports/*` (A2, A5, B2, B3, E-43).
