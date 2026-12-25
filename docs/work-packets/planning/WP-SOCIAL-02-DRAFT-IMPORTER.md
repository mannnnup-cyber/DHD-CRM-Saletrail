# WP-SOCIAL-02 — Draft-only content-pack importer

## Metadata

- **Work Packet ID:** `WP-SOCIAL-02`
- **Title:** Draft-only content-pack importer for Content Studio
- **Status:** `Review` (implemented locally; QA and Security review pending; not pushed, migrated, merged or deployed)
- **Priority:** P2
- **Owner:** DHD owner (release gates) / follops-lead (coordination)
- **Assigned Agent(s):** Backend implementation agent; independent QA and Security reviewers
- **Dependencies:** WP-SOCIAL-01 (`feat/content-studio-refresh` @ `e259598`, draft PR #38, not merged). Follow-on: WP-SOCIAL-02b (media attach), WP-SOCIAL-03 (owner-gated live publication).

## Objective

Let an authorised owner/manager select a local `dhd-content-pack/1` JSON manifest and its image files, inspect the twelve platform-specific draft intents, and import them into Content Studio as unapproved, media-less local drafts. Import never uploads to BrightBean, approves, schedules or publishes.

## Business Background

The pilot pack `content/dhd-social-pilot-2026-10/` (pack SHA recorded by the git commit that staged it; branch based on `e259598`) has six concepts and twelve variants (Instagram + Facebook), AI concept-mockup disclosures and proposed America/Jamaica slots. The pack is not approved and authorises no price, stock, deadline or comparative claim.

## Current State

WP-SOCIAL-01 provides the Studio: `module=publishing` dispatch in `api/social.ts`, service-only SQL functions, approval bound to a revision hash. The hosted database does not yet have its tables; this packet's migration is authored and tested locally only.

## Scope

In scope (all implemented locally):
- [x] Pure validator/preview module `src/lib/publishing/contentPack.ts` (browser and server).
- [x] Additive migration `20261213000100_social_content_pack_import.sql`: `social_import_map`, `social_import_runs`, `social_import_pack`, `social_import_status`, approval-requires-media trigger.
- [x] API actions `import_preview`, `import_commit`, `import_status` inside the existing publishing dispatch (`src/lib/publishing/importer.ts`; no new `api/*.ts` file).
- [x] Client helpers and the "Import pack" panel (`src/components/ContentPackImport.tsx`, tab in `ContentStudio.tsx`).
- [x] Tests (see below) and docs.

Out of scope:
- [x] Upload/Attach to BrightBean (WP-SOCIAL-02b, built behind the existing write gate; see below).
- [ ] Hosted migration, SOCIAL_PUBLISHING_WRITES_ENABLED, approvals, schedules, publication (owner-gated).
- [ ] Brand/campaign import (spec: propose explicit create/link choices; not built; no silent overwrite occurs because nothing touches brand/campaign).
- [ ] ZIP support, URL fetching, GitHub tokens, carousels/video, schedulers.

## Functional Requirements (as built)

1. **Validation** (`validatePack`): schema `dhd-content-pack/1`; manifest <= 256 KiB; <= 25 posts, <= 4 variants/post, <= 50 variants; ids match `^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$` and are unique (post ids; variant ids pack-wide; one variant per platform per post); positive integer versions; platforms `instagram|facebook`; `status=draft_only`, `automatic_publication_allowed=false`, timezone America/Jamaica; times need an explicit offset, are normalised to UTC for storage, flagged `stale` when in the past and never shifted; asset paths are plain relative `.jpg/.jpeg/.png` (traversal, absolute, backslash, `%`, `:` and URL forms rejected); asset objects may only contain the known keys and no external URLs; alt and caption required; manifest `account_id` is ignored with a warning. Images: magic number, complete JPEG marker/EOI or PNG chunk+CRC structure, real SOF/IHDR dimensions, <= 2 MiB, <= 25 MP, <= 10,000 px, Instagram ratio 0.8–1.91, SHA-256 and size/mime/dimensions equal to the manifest. A fatal manifest problem fails the pack; a problem with one image/variant blocks only that variant. Captions are text only (control characters stripped, CRLF normalised, never interpreted as markup).
2. **Fingerprint**: SHA-256 over a fixed canonical array (schema, pack, post, variant, platform, title, caption, first comment, alt, asset sha256, mime, proposed time). Same input gives the same value; any content change changes it. Pack version is deliberately excluded.
3. **Account mapping**: the client maps each platform to an account from readiness metadata. The server resolves every mapped id through `provider.account()` (the allowlisted scope of the BrightBean key) and requires the platform to match, else 403; the SQL function additionally requires the account to be in the persisted workspace accounts for that platform (`account_denied`, blocked per item). A missing mapping blocks only that variant (`Map an accessible <platform> account…`). Caption length is checked against the account `charLimit`. Provider access is GET-only readiness reads.
4. **Import**: one `social_import_pack` call is one transaction. A per-workspace+pack advisory lock serialises same-pack imports; each item uses `INSERT … ON CONFLICT DO NOTHING` on the mapping primary key `(workspace_id, pack_id, post_id, variant_id)` (a speculative draft that loses a race is deleted and the winner's mapping is used), so no list-then-insert. Drafts have empty `media`, `scheduled_at` null, one account, state `draft`, revision 1 with a `social_revisions` row and audit rows; the snapshot shape/digest equals what `social_command save` produces. Per-item results: `created | unchanged | updated | conflict | blocked`. `unchanged` returns the same draft id and version for identical retries and concurrent double submits. The client-supplied `requestId` makes a retried request replay the stored result (`replayed:true`).
5. **Changes**: a changed item is a `conflict` (`update_not_confirmed`) with a server-computed diff until confirmed; confirmation carries `baseVersion` (the revision seen in preview) and the update is a compare-and-swap on that revision (`revision_changed` otherwise). A draft is protected (`draft_edited`) if its version/fingerprint differ from what the importer wrote or it has any approval record. Any state other than `draft` (awaiting_approval, approved, scheduled, publishing, published, failed, cancelled, partial, uncertain) returns `draft_locked` with an actionable reason and is never modified.
6. **Timeout recovery**: `import_status` (GET, read-only) returns every mapping with live draft state/version/edited/media count, recent runs, and, with `requestId`, the stored run results.
7. **Pending media**: image bytes are never persisted or sent. The mapping row stores only a metadata descriptor (`path, mime, bytes, width, height, sha256, alt, provenance`, <= 4 KB enforced by a check). The browser keeps object URLs for the files selected this session; after a refresh the panel shows "Media missing — reselect file." until files whose SHA-256 matches are reselected ("Image selected locally (not uploaded)"). A DB trigger rejects an `approved` decision for any imported draft whose snapshot has no media, so imported drafts cannot be approved (and therefore not scheduled); Instagram scheduling independently requires media (existing rule). The Studio detail view hides Approve for them and explains why.
8. **Alt text**: stored from the pack in the mapping descriptor. It reaches the provider only through the future upload action (`alt_text` form field already exists in the upload command). No claim is made that the provider renders it.

## Security Constraints (as built)

- Reuses `authorizePublishing` (fresh Bearer identity, canonical active owner/manager) + persisted `social_memberships` + SQL `social_require_actor`. Reps: 403. Non-members/other workspace: 403.
- Server revalidates the manifest and file metadata; the client is never trusted for hashes beyond manifest agreement (it cannot be: the server never sees bytes, so SHA/size/dimensions are client-attested and manifest-checked only; see limitations).
- Migration: RLS enabled with no policies; privileges revoked from `public, anon, authenticated`; `SECURITY INVOKER`, `search_path=''`, schema-qualified; service-role only. No legacy-key use. No provider call, secret, env or config change.

## Expected Files

- `src/lib/publishing/contentPack.ts`, `importer.ts`; `store.ts` (error mapping only); `server.ts` (3 actions); `client.ts` (helpers)
- `src/components/ContentPackImport.tsx`; `src/pages/ContentStudio.tsx`
- `supabase/migrations/20261213000100_social_content_pack_import.sql`
- `tests/content-pack.test.ts`, `content-pack-api.test.ts`, `content-pack-not-ready.test.ts`, `content-pack-ui.test.tsx`, `publishing-import-sql.test.ts`

## Testing Requirements and results

See the Implementation Report. Expected pilot outcome: 6 posts / 12 variants / 12 draft intents, 12 stale proposed times flagged, identical re-import 12 (not 24).

## Real multi-connection concurrency proof (native PostgreSQL, local only)

`tests/publishing-import-concurrency.pg.test.ts` runs the REAL migrations on a throwaway native PostgreSQL server. Each call is a separate `psql` process (separate backend; no driver dependency added). A session advisory-lock barrier holds all N workers until N backends are confirmed blocked in `pg_locks`, then releases them together. It is **skipped** unless `FOLLOPS_TEST_PG_URL` is set, so default `npx vitest run` and CI are unaffected. The URL must be a superuser on a disposable server (the test creates and drops its own `follops_imp_*` databases and, if missing, the `anon`/`authenticated`/`service_role` roles).

Run locally (non-root user required for the server; adjust paths):

```
D=$(mktemp -d) && chown postgres "$D" && chmod 755 "$D"
runuser -u postgres -- /usr/lib/postgresql/16/bin/initdb -D "$D/data" -A trust
runuser -u postgres -- /usr/lib/postgresql/16/bin/pg_ctl -D "$D/data" -o "-p 54329 -k $D -c listen_addresses=127.0.0.1" -l "$D/log" -w start
FOLLOPS_TEST_PG_URL=postgres://postgres@127.0.0.1:54329/postgres npx vitest run tests/publishing-import-concurrency.pg.test.ts
runuser -u postgres -- /usr/lib/postgresql/16/bin/pg_ctl -D "$D/data" -m fast stop && rm -rf "$D"
```

Recorded run (2026-12-14, PostgreSQL 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1) on x86_64-pc-linux-gnu): 13/13 pass.
- Case 1 (16 and 8 simultaneous identical imports, distinct request ids): exactly 12 posts, 12 map rows, 12 distinct draft ids shared by all callers, 16 (resp. 8) run rows, 0 orphan posts, 0 errors, exactly one caller reports `created:12` and the rest `unchanged:12`.
- Case 2 (16 and 8 simultaneous, same request id): 12 map rows, 12 draft ids, exactly 1 run row, 0 errors, all callers receive the same result (replay).
- Case 3a (two connections, different changed content, baseVersion 1): one `updated`, the other `conflict/revision_changed`, draft at version 2 with 2 revisions. Case 3b (identical change): one `updated`, one `unchanged`, version bumped once.
- Case 4 (10 rounds, import vs manual edit): never silently overwritten. If the edit commits first the import returns `draft_edited` and the human text stays; if the import commits first the stale edit fails with `social_revision_conflict`. Observed split varied by run (7 edit-first/3 import-first in one run, 10/0 in the next).
- Mutation proofs on in-memory scratch copies (committed SQL untouched), 16 simultaneous callers: removing BOTH the pack advisory lock and the ON CONFLICT cleanup fails with `social_import_map_pkey` unique violations surfaced to callers; removing the pack lock with the SAME request id fails with `social_import_runs_workspace_id_request_id_key` unique violations. The unmutated copy passes.
- Honest limits: removing ONLY the ON CONFLICT clause does not fail (the pack lock already serialises racers, so that cleanup is unreachable defence-in-depth); removing ONLY the pack lock with distinct request ids does not fail (ON CONFLICT cleanup absorbs the race for map rows); removing ONLY the per-draft advisory lock does not fail (`FOR UPDATE` on the draft row already yields one CAS winner). Those are asserted as such in the test. No migration bug was found.
- Not covered: hosted Supabase/PgBouncer behaviour, role/RLS on the hosted project, load beyond 16 connections.

## Acceptance Criteria

1. Preview shows six images and twelve captions with account mapping; no provider write on parse/preview/import/re-import (asserted with the write gate ON).
2. Identical, concurrent and timeout-recovered imports yield exactly twelve drafts.
3. Bad schema, duplicate ids, SHA mismatch, > 2 MiB, truncated/corrupt files, bad ratio, missing file/account, stale times, unsafe paths/URLs are detected.
4. Unauthenticated, rep, cross-workspace and unauthorised-account requests denied.
5. Changed packs diff, protect edits, CAS, and never mutate locked history.
6. Empty-media drafts stay incomplete and cannot be approved/scheduled.
7. Existing publishing suites unchanged and green.

## Rollback

- Not applied to any hosted database, so rollback is branch discard. If later applied: `drop trigger social_import_approval_media on public.social_approvals; drop function public.social_import_require_media, public.social_import_status, public.social_import_pack; drop table public.social_import_map, public.social_import_runs;` (drafts created remain ordinary drafts).

## WP-SOCIAL-02b — Upload/Attach (as built on `feat/content-pack-media`, local only; provider writes NOT enabled, no real provider call made)

Built with no new `api/*.ts` file, no migration and no change to `SOCIAL_PUBLISHING_WRITES_ENABLED` defaults:
1. **Existing gated `upload` action extended** with an optional `importRef {packId,postId,variantId}` (`src/lib/publishing/commands.ts`). After `writeGate()`/permission and image validation, the server reads the import map through `social_import_status` and requires the uploaded bytes' SHA-256, mime, size and dimensions to equal the mapped asset; any mismatch is 409 before any claim or provider call. Unknown reference: 404.
2. **Alt text** is taken from the import map (manifest), never from the browser, and sent as the provider `alt_text` field. The result reports `altStatus`: `echoed_by_provider` only if the provider response echoes the same alt, else `not_confirmed_by_provider` (UI says to verify in BrightBean). Accessibility delivery is NOT claimed.
3. **Provenance/consent**: the manifest `provenance` string (the only such manifest field; there is no structured AI-disclosure flag) is recorded with media id, provider id, sha256, pack/post/variant and reuse flag in a `content_pack_media_uploaded` `social_audit` row (existing columns). No bytes are stored in posts/revisions/audit. A failed audit write does not fail the upload; the response carries `provenanceRecorded:false`.
4. **Checksum reuse**: an existing `social_media` row for the same workspace+sha256 with equal mime/bytes/dimensions is attached with no claim and no provider call and is not rewritten (a different existing alt is kept and reported `existing_alt_kept`); incompatible facts: 409.
5. **Uncertain uploads** use the unchanged claim ledger (`upload-<sha256>` identity): a retry after an uncertain/in-flight claim is refused with 409 and never re-sent until reconciled.
6. **Attach** = the existing `save` flow with the verified `social_media.id` (new revision; state returns to draft; an earlier approval cannot authorize the new revision, and the stale version cannot be approved). The #40 trigger permits approval only once media is attached.
7. **UI** (`ContentPackImport.tsx`, `client.ts`): per-draft "Upload and attach image" and a sequential "Attach all" with per-item independent results (uncertain/failed items are neither retried nor block others). Files must be reselected after a refresh; the client re-hashes before sending; gate-disabled message and disabled buttons when writes are off; uncertain shows "reconcile in Content Studio, do not retry". The approval preview (`PublishingPreview.tsx`) now shows the uploaded provider media id and sha256 next to the provider-verified image.
8. Import/preview/reimport remain provider-write-free (the existing zero-mutation tests are unchanged and pass).

Known limitations: attaching edits the draft, so a later pack re-import of that draft reports `draft_edited` (protected) and must be merged manually; the provider's own alt rendering and media processing are unverified without a real UAT; `attach all` runs in the browser (closing the tab stops it; safe to resume, completed uploads are reused).

Tests: `tests/content-pack-media.test.ts`, `tests/content-pack-media-ui.test.tsx`, plus one PGlite test in `tests/publishing-import-sql.test.ts`. Mutation-checked guards (each mutation made its test fail, then reverted): hash-mismatch check, uncertain no-retry claim branch, checksum-reuse branch, and approval invalidation (SQL `state='draft'` on save).

## Remaining release gates (all owner-gated, none performed)

1. Review/approval of this branch; WP-SOCIAL-01 merge first (this branch contains it).
2. Verified backup, then migration `20261018000100` and `20261213000100` on an isolated project first, hosted role/RLS tests, then hosted.
3. Owner initialises the workspace; pack-specific content/brand review (provisional wordmark, AI concept disclosures, no prices/claims).
4. WP-SOCIAL-02b media upload under the write gate.
5. WP-SOCIAL-03 one owner-authorised live post. Nothing in this packet schedules or publishes.

## Tooling note

GitNexus MCP was unavailable. Callers/tests were mapped with grep before edits. Symbols changed: `rpc` in `store.ts` (adds two error mappings; callers: server.ts, commands.ts, ai.ts, analytics.ts; tests publishing-*.test.ts), `handlePublishing` in `server.ts` (adds three actions; callers: `api/social.ts`; tests publishing-handler/not-ready/readiness), `ContentStudio` (adds tab, one parallel read, approve-hide rule; tests publishing-preview.test.tsx), `client.ts` (append-only). Scope verified with `git diff`/`git status` instead of `gitnexus_detect_changes`.

## Definition of Done

- [x] Build passes, type checks pass, tests pass (see report)
- [ ] QA review complete
- [ ] Security review complete
- [x] CHANGELOG, TASK_BOARD, FILE_MAP, ARCHITECTURE updated

## Migration repeatability (idempotent, verified, additive only)

`supabase/migrations/20261213000100_social_content_pack_import.sql` is safe to apply more than once (it is still UNAPPLIED on hosted). It contains no DROP/TRUNCATE/DELETE/ALTER of anything it did not create and never touches existing rows.
- Prerequisite DO-block: #38 studio tables/columns and `social_require_actor(uuid,uuid,boolean)` must exist, else `social_import_migration_prerequisite_missing` (names the missing object and the studio migration).
- `CREATE TABLE IF NOT EXISTS` for both import tables, then a shape-verification DO-block (column names/types/nullability, PK/unique keys, FKs, check constraints, no RLS policies); mismatch raises `social_import_migration_incompatible`. Extra columns from later additive migrations are tolerated.
- `CREATE OR REPLACE FUNCTION` only after verifying any same-named function is this importer's (plpgsql, security invoker, empty search_path, source marker); otherwise raises. The approval trigger is created only if absent; an existing one must be the enabled BEFORE INSERT row trigger on our function, else raises (no DROP TRIGGER needed).
- RLS enable and grants are re-asserted (compatible partial state is completed). Single transaction: any failure rolls back everything.
- Proof: `tests/publishing-import-migration-idempotency.pg.test.ts` (19 tests, skipped unless `FOLLOPS_TEST_PG_URL`; own throwaway PG 16.15 cluster): clean apply + 3 reapplies with identical catalog fingerprint and unchanged studio/import row hashes; partial state completion; 5 incompatible-object cases plus policy/key/check/FK cases failing with nothing partial; missing prerequisites; RLS/grants/trigger behaviour; 7 mutation proofs (column check, policy check, function ownership check, trigger check, prerequisite check, plain CREATE TABLE, plain CREATE FUNCTION). Importer concurrency suite stays 13/13. Tested against #38's migration as currently written (its own idempotency work is separate).
