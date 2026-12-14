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
2. Phone identity = last 10 digits of a 7-15 digit number; `@lid`/group/broadcast ids are not phones.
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

- **Owner decision — phone key collisions across country codes (QA medium):** identity uses the last 10 digits of a 7–15 digit number (inherited CONTACT-001A convention). Two numbers with different country codes and the same last 10 digits (for example +1 555… and +44 555…) share a key. If only one such contact exists the record is linked to it silently; if two exist the result is `ambiguous` and nothing is written. Options: keep (current), or store/compare the country code when both sides have one. Not changed here because it alters the stored identity policy.
- **Pre-existing, out of scope (security should-fix):** `api/contacts.ts` actions (resolve, orders, search, mergeContacts, update, linkOrder, enrichment) are unauthenticated with CORS `*`, and orders/search return customer PII. Needs its own authentication packet with security review (see Stage 2 note on `api/crm.ts`).
- **Low:** `api/whatsapp.ts:1277/1309` quote search patterns inline with `JSON.stringify`; a shared helper would be sturdier. `edit-server.ts` collision check leaves `*` unescaped (false 409 only).
- **Concurrency:** the identity lock is per-process; cross-instance races can create duplicates that later surface as `ambiguous`. A database constraint is rejected by policy.
