# WP-F4 Contact reconciliation

## Metadata

- **Work Packet ID:** `WP-F4`
- **Title:** Contact identity reconciliation and filter-injection fix
- **Status:** `Review` (local; independent QA and security review pending; not self-approved)
- **Priority:** P1
- **Owner:** follops-lead
- **Assigned Agent(s):** Backend agent (single implementer)
- **Dependencies:** None (donor: `origin/feat/contact-001a-secure-review` 3257ce3)

## Objective

One correct contact per person without silent merges: remove the `.or()` filter injection, make all channels resolve identity through one tested helper, and surface ambiguity instead of guessing.

## Business Background

Attribution, automation and social routing (SOCIAL-04/06, AUTO-01) need a trustworthy contact identity. Wrongly linked orders/messages expose one customer's history to another.

## Current State

Master had four divergent copies of `resolveContact`/`normalizePhone` (`api/contacts.ts`, `api/whatsapp.ts`, `api/email.ts`, Woo persist; Woo already fixed). Three interpolated email into `.or()`. GSM looked up full-digit numbers against last-10 storage (never matched). First match won; a failed lookup created a duplicate.

## Scope

In scope:
- [x] Fix `.or()` interpolation in api/contacts.ts (`resolve`, `search`, `searchOrders`), whatsapp.ts/email.ts resolvers, `addWhatsAppCall`; list the rest.
- [x] Shared `src/lib/contacts/identity.ts` used by WhatsApp, email, Woo, GSM, /api/contacts.
- [x] Ambiguity result; no auto-merge; no global unique.
- [x] Association preservation (Woo re-sync, email contact_id fill-only).
- [x] CONTACT-001A port decisions (below).

Out of scope: auth conversion of `api/contacts.ts`, UI, hosted migrations/RLS, merge execution, review-queue table.

## Functional Requirements

1. Identifiers are matched by parameterised `.ilike/.eq` plus exact in-code verification; `*` emails use `.eq`.
2. Phone identity is country-aware (see Review outcome): full E.164 when provable, Jamaican 7/10/11-digit forms normalised to +1876/+1658; 7-15 digits; `@lid`/group/broadcast ids are not phones.
3. >1 distinct candidate, or email and phone owned by different contacts => `ambiguous` (no write, no create). Lookup/insert failure => `error` (no create).
4. Matched contact: fill empty fields and append source only.

## UX Requirements

- [x] None (no UI change). `POST /api/contacts?action=resolve` returns 409 `{status:'ambiguous', candidateCount}` (no ids/PII on this unauthenticated route); `DataContext` already treats non-OK as "no contact".

## Technical Constraints

- [x] No direct `supabase.from()` in pages; secret-key path unchanged; no new env/credentials.

## Security Constraints

- [x] Auth contract of every route unchanged. No RLS/migration/credential change. No legacy service-role code added.

## Expected Files / Modules

- `src/lib/contacts/identity.ts` (+ tests, `fake-contacts.ts` test util); `api/contacts.ts`, `api/whatsapp.ts`, `api/email.ts`, `src/lib/woocommerce/persist.ts`; tests `api/contacts-identity.test.ts`, `tests/contact-identity-wiring.test.ts`, `src/lib/contacts/identity-preservation.test.ts`, persist tests.

## Testing Requirements / Acceptance Criteria

Hostile inputs (commas, parentheses, dots, `*`, `%`, `_`, quotes, `or(`, backslash) on resolve/search/searchOrders/finder (fake throws on `.or()`); case-insensitive match retained; shared phone, conflicting email/phone, ambiguity, concurrent creation, association preservation, no merge/delete. Old `api/contacts.ts` fails all 31 handler tests; removing the identity lock fails the concurrency test; removing the Woo guard fails the reassignment test (mutation-checked).

## Rollback

Revert the branch commits. No data/schema change.

## Repository Baseline

Branch `feat/f4-contact-reconciliation` from master e0c4c55. Baseline suite: 37 files / 659 tests. GitNexus MCP unavailable: callers mapped by `grep` (resolveContact: whatsapp.ts webhook x2, email.ts lead conversion, contacts.ts resolve/migrate, persist.ts; normalizePhone also in duplicate scoring). Limitation recorded; manual blast radius MEDIUM-HIGH (all contact-linking ingestion).

## Definition of Done / Implementation Report

Final counts: 41 files / 748 tests pass; `tsc --noEmit` clean; `npm run build` pass; `git diff --check` clean; secret scan of the diff found only a synthetic test key literal.

### `.or(` / interpolation inventory (api/, src/lib)
Fixed: contacts.ts resolve, search, searchOrders; whatsapp.ts resolver, `addWhatsAppCall` last-9 match; email.ts resolver. Reviewed safe, left: whatsapp.ts search (JSON-quoted `literalSearchPattern`, 2 sites; guarded by a count test); `inbox/email-server.ts` cursor (strict uuid/timestamp regex). Minor, left: `edit-server.ts` collision check uses `ilike` with `*` unescaped (only produces false 409s, owner/manager only). `devicePhoneArray` in `getGSMCalls` is digit-stripped.

### Audit of edits to existing tests
- `tests/inbox-runtime.test.ts`, `tests/provider-redaction-runtime.test.ts`: add `src/lib/contacts/identity.ts` to the files transpiled into the native-ESM sandbox. Needed because `api/email.ts`/`api/whatsapp.ts` now import it; these tests are exactly the guard that caught the missing module. No assertion changed; coverage of the new import is added.
- `tests/settings-scope.test.ts` (baseline-equality guard for unrelated WhatsApp behaviour): the webhook-callback equality now applies two exact, reviewed substitutions to the baseline text (message and call contact lookup) and still requires `not.toBe` (substitution actually matched) and equality of everything else. `addGSMCall`/`addWhatsAppCall` are NOT exempted (an earlier draft exempted them, which weakened the check; reverted): each must equal the baseline except one exact lookup-block replacement. Whitespace-insensitive comparison applies to those assertions only; the redacted-log/error normalisation is unchanged. No security assertion was removed.

### CONTACT-001A port decisions
- Ported (policy and ideas, rewritten on master): no-auto-merge, no global unique, ambiguity-as-review-result, literal-pattern escaping (incl. `*`), LID not equal to phone, rep-privacy preserved in email inbox (fill-only contact_id).
- Not ported: authenticated rewrite of `api/contacts.ts` (+ ContactProfile/Contacts/LeadImport/DataContext header changes): 47-file UI-coupled change, would convert the auth contract of a public-by-default route and needs Security review plus owner decision. Duplicate comparison UI/`compare` endpoint, signed shared-review tokens and `interactions`-row audit: depend on the authenticated rewrite; the audit abuses `interactions` and is unreviewed on master. Disabling `mergeContacts`/enrichment: changes live UI behaviour, owner decision. `security_invoker` view migration (20261023205637): hosted-only, needs backup/approval and hosted schema evidence; a file in `supabase/migrations` risks accidental apply, so not carried (take from the donor at release time).
- Not authored: duplicate-review queue table (new schema + RLS, owner approval). Ambiguity is logged by count only.

### Findings for Security/owner
1. `api/contacts.ts` list/get/update/migrate/linkOrder/addNote/findDuplicates/mergeContacts/enrich* are unauthenticated with `Access-Control-Allow-Origin: *` (pre-existing). `mergeContacts` is explicit (never automatic) and does not delete, but overwrites primary fields.
2. Cross-instance concurrency cannot be prevented without a DB constraint (rejected by policy). The in-process lock only serialises within a warm instance; resulting duplicates surface as `ambiguous`. Not provable without a real DB.

## QA Review
Pending (independent).

## Security Review
Pending (independent).

## Review outcome and owner decisions (2026-12-14)

Independent QA and security reviews of `f3cbb2c`: PASS, no blocker.

- **Phone identity is now country-aware (implemented; replaces last-10 matching, per owner/architect direction):**
  - `parsePhone` in `src/lib/contacts/identity.ts` derives the full E.164 digits only when the country is provable: explicit international form (`+`, `00`, and WhatsApp JIDs, which `phoneFromChatId` now returns as `+digits`); Jamaican home-market forms: 7-digit local => +1876, 10-digit 876/658 => +1, 11-digit 1876/1658 => as is. NANP rule used: 876 and 658 are the Jamaican area codes; a 7-digit local number is taken as 876 only (658 requires 10-digit dialling). Nothing else is inferred: a bare 10-digit number outside 876/658 and an 11-digit 1xxx number outside 876/658 (could be a Chinese mobile) have an UNKNOWN country.
  - (a) Same full number matches automatically. (b) All Jamaican forms match each other, including legacy rows storing the 7-digit local number (queried via the extra 7-digit key). (c) Same last 10 but different full number (for example +1 876 555 0100 vs +44 876 555 0100 or +91 8765550100) => `ambiguous` with `phoneReview: 'country_mismatch'`; nothing written, linked or created. If another contact matches the exact full number, a last-10-only collision with a proven different country is dropped as a coincidence (the exact owner matches). Email-matched contacts whose stored phone collides with a different country are also review.
  - (d) Legacy rows: `contacts.phone_normalized` alone cannot prove the country (an Indian mobile can end in 876xxxxxxx). Decision: match only when the raw `contacts.phone` text proves the same country; raw phone missing, empty, or contradicting `phone_normalized` => `ambiguous` with `phoneReview: 'country_unverified'`. Both-unknown (for example two bare `212...` numbers) match only if the raw digits are identical.
  - Storage is unchanged (`phone_normalized` stays last-10, raw `phone` is stored as received; WhatsApp contacts now store `+digits`). No migration. `edit-server.ts` collision check still compares `phone_normalized`, so it can only over-block.
  - Residual limits: (1) legacy contacts without a raw phone (or with a phone in a form that does not prove the country) stop auto-linking and show as review until the raw phone is corrected or a backfill is approved (a backfill is an owner-approved data change, not done here); (2) non-Jamaican countries are only matched on explicit international form or identical raw digits, there is no per-country dialling table; (3) `api/contacts.ts` duplicate scoring and `normalizePhone` users still use last-10 for display/scoring only (they never link records). Existing tests were updated only by adding the raw `phone` to seeded rows (legacy rows now need it to match); assertions were not weakened and mismatch, legacy and short-number cases are added in `identity-country.test.ts` (mutation-checked: three guards).
- **Pre-existing, out of scope (security should-fix):** `api/contacts.ts` actions (resolve, orders, search, mergeContacts, update, linkOrder, enrichment) are unauthenticated with CORS `*`, and orders/search return customer PII. Needs its own authentication packet with security review (see Stage 2 note on `api/crm.ts`).
- **Low:** `api/whatsapp.ts:1277/1309` quote search patterns inline with `JSON.stringify`; a shared helper would be sturdier. `edit-server.ts` collision check leaves `*` unescaped (false 409 only).
- **Concurrency:** the identity lock is per-process; cross-instance races can create duplicates that later surface as `ambiguous`. A database constraint is rejected by policy.

## Review outcome at 2e0e1c8 and residual risks (2026-12-15)

Independent QA (809 tests, tsc, build verified) and security reviews: PASS, no blocker. Residual risks to be aware of before release:

- **7-digit input is always treated as Jamaican (+1876)** (`identity.ts:76`, legacy 7-digit key at `:80`). Acceptable for DHD's Jamaica-centred customer base, but a non-Jamaican contact entered as a bare 7-digit local number can auto-match, link to and fill a Jamaican contact with the same last 7 digits. Mitigation option if this is unacceptable: route 7-digit input to review unless the source is known to be Jamaican.
- **Bare 11-digit `1876xxxxxxx` is read as Jamaican**, although `187…` is also a valid Chinese mobile prefix.
- `+8765550100` (no leading 1) mismatches `18765550100`: over-blocks only, safe.
- GSM and whatsapp-call callers pass bare digits, so non-Jamaican callers stay unlinked for review (conservative).
- **One-time review spike:** legacy contacts without a raw `phone` become `country_unverified` and go to review instead of auto-linking. A backfill needs owner authorisation.
- Unknown-country contacts with identical bare digits count as the same (documented convention).
- Read-side last-10 uses remain, none of which link or create records: `api/contacts.ts` `searchOrders` (:126), duplicate scoring (:257), enrichment conflict check (:365), `edit-server.ts:21`, `getInsights` on `cellular_calls` (`api/whatsapp.ts:2495`).
- Pre-existing: `api/contacts.ts:586` stores `phone_normalized` as the full digit string (such rows never match the new keys); `api/whatsapp.ts:1186` queries `phone_normalized` with full JID digits (inbox display only).
- Reviewer follow-up to verify before release: `api/whatsapp.ts:277,383` receive `+digits` from `phoneFromChatId`; confirm they only pass it through `parsePhone`/`resolveContactId` and never store it raw as `phone_normalized`.
