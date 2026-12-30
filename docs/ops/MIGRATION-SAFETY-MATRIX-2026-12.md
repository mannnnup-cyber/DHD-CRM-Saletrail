# Migration safety matrix (December 2026 set)

Status: analysis only. Nothing here authorizes applying any migration. Read from `integration/2026-12c` at `cf275325d6da4db77bec7a9058beddd5061b6c0f`, `supabase/migrations/*`. No hosted system was queried; every statement about hosted state is "unknown" unless the owner supplied it.

**Status note 2026-12-30:** every statement below that calls migrations 20261018000100, 20261213000100 or 20261217000100 "NOT idempotent" or "NOT rerunnable" is SUPERSEDED 2026-12-26 by A2 (repeatable at #38 47aec2d, #40 08acb3b, #48 d5455a7; reports/A2-qa.md, A2-sec-delta.md). Those three are now repeatable (three-times apply left data and schema hashes unchanged; QA PASS). The old text is kept for history and marked inline. `20261021172932` is still not re-runnable.

Policy in force: `OWNER-DECISIONS-2026-12.md` D1 (backup waived while testing; preserve settings, integrations, customer records, associations; destructive migrations NOT authorized; additive and idempotent only; each apply separately authorized).

## Scope and history facts

- Repo `supabase/migrations/` holds exactly 7 files. Master (`e0c4c55`) carries only `20261021172932_whatsapp_inbox_read_state.sql`; the other six arrive with PRs (#38, #40, #48, #51, #52, #54). There are no older numbered migrations; older schema lives in loose files `supabase/*.sql` (schema.sql, whatsapp_schema.sql, automation-schema.sql, ...) whose hosted application is unknown.
- Hosted history records the inbox read-state migration as `20261021203508`; the repo file is `20261021172932`. See `MIGRATION-HISTORY-RECONCILIATION-20261021.md`.
- Free plan, no verified backup: a mistake that changes or deletes data is not recoverable. No migration below runs UPDATE/DELETE/DROP/TRUNCATE against existing rows at migration time (verified by grep and reading, details per row).

## Summary

| # | Migration (PR) | Verdict |
|---|---|---|
| 1 | 20261018000100 brightbean_content_studio (#38) | NEEDS-OWNER-DECISION |
| 2 | 20261021172932 whatsapp_inbox_read_state (master) | BLOCKED (history mismatch) |
| 3 | 20261213000100 social_content_pack_import (#40) | NEEDS-OWNER-DECISION (inherits #1) |
| 4 | 20261217000100 device_tokens (#48) | ADDITIVE-SAFE, repeatable at d5455a7. [SUPERSEDED 2026-12-26: earlier text said "ADDITIVE-SAFE content, but NOT idempotent: needs owner acceptance of the D1.3 deviation"] |
| 5 | 20261218000000 whatsapp_delivery_status (#51) | ADDITIVE-SAFE (alters one existing table) |
| 6 | 20261219000100 automation_foundation (#52) | ADDITIVE-SAFE (prerequisite unverified) |
| 7 | 20261220000000 ai_reply_drafts (#54) | ADDITIVE-SAFE |

**[SUPERSEDED 2026-12-26 by A2; kept for history. Migrations 1, 3, 4 are now repeatable at #38 47aec2d, #40 08acb3b, #48 d5455a7; no deviation to accept. Acceptance of their LOW caveats is still pending, release plan R10.]** **Idempotence note (owner decision D1.3):** the owner policy allows only additive, idempotent migrations. Migrations 1, 3 and 4 (20261018000100, 20261213000100, 20261217000100) are additive but NOT rerunnable (plain CREATE TABLE/FUNCTION/TRIGGER). They are transactional, so a failed run leaves nothing behind, but a second run fails loudly. Applying them requires either explicit owner acceptance of this deviation, or a follow-up change making them idempotent (IF NOT EXISTS / OR REPLACE / DROP TRIGGER IF EXISTS on their own objects) followed by delta review of the affected PRs (#38, #40, #48). Migrations 5, 6 and 7 are idempotent.

Proposed apply order (explicit, never CLI auto-order): 1, 3, 4, 5, 6, 7; item 2 only after reconciliation. Items 4-7 do not depend on 1 or 3.

## Detail

### 1. 20261018000100 brightbean_content_studio (#38) - NEEDS-OWNER-DECISION
- Creates (13 tables): social_workspaces, social_memberships, social_brands, social_campaigns, social_media, social_posts, social_revisions, social_approvals, social_operations, social_deliveries, social_audit (identity seq), social_attributions, social_ai_suggestions; indexes social_posts_calendar, social_one_create_per_target; functions social_require_actor, social_command, social_claim, social_finish, social_recover, social_report; RLS enabled on all, privileges revoked from public/anon/authenticated, granted to service_role.
- Existing tables touched: none altered. Foreign keys REFERENCE `public.user_profiles` (many columns), `public.contacts` and `public.deals` (social_attributions only).
- Existing config/settings: none read. No WhatsApp/Woo/email/app-settings dependency. BrightBean provider access is code-side behind `SOCIAL_PUBLISHING_WRITES_ENABLED`.
- Existing rows read/updated/deleted: none. It INSERTs seed rows: workspace `0b8f55a0-f110-4504-8e16-c9b6c79c5726` and its brand profile (plain INSERT, no ON CONFLICT).
- Destructive ops at migration time: none. Function bodies contain runtime UPDATE/DELETE on the new tables only (e.g. `delete from public.social_memberships`, line 118; UPDATEs on social_posts/operations); they run only when the studio is used.
- Cascade/FK: `social_attributions.contact_id` and `deal_id` use ON DELETE SET NULL (deleting a contact/deal is not blocked; attribution evidence kept). All `user_profiles` FKs are default NO ACTION.
- **Not purely additive in effect (honest flag):** once studio rows exist, deleting a `user_profiles` row that owns any of them (memberships, posts, revisions, approvals, operations, audit, campaigns, media, attributions, ai suggestions) is refused by the database. `api/users.ts` action `remove` deactivates the profile and then calls `auth.admin.deleteUser(id)`. Whether that cascades to `user_profiles` is UNKNOWN (the user_profiles DDL is not in the repo). If it does, removing a user who has studio rows would fail after the profile was already set inactive. Owner decision needed (pre-apply item in `docs/BRIGHTBEAN-CONTENT-STUDIO-DELIVERY.md`): accept (deactivate instead of delete users), or add a reviewed `ON DELETE SET NULL` variant (requires nullable columns; not in this file).
- [SUPERSEDED 2026-12-26 by A2 at #38 47aec2d: now repeatable] Idempotent: NO. Plain CREATE TABLE/FUNCTION and a seed INSERT; second run errors on the first object (wrapped in BEGIN/COMMIT, so a failed run leaves nothing).
- Prerequisites: `user_profiles`, `contacts`, `deals` exist on hosted (unknown, expected). `gen_random_uuid()` built in on PostgreSQL 13+; no CREATE EXTENSION anywhere in the set.
- After apply with flags off: studio can store drafts/campaigns for owner/manager members; provider writes stay off. Without the migration the studio fails closed (503, proven by `tests/publishing-not-ready.test.ts`).
- Rollback limits: dropping the 13 tables and 6 functions (all created by this file) removes the feature but destroys any studio content created since; nothing outside the studio is affected. Not undoable without backup: studio content once entered.

### 2. 20261021172932 whatsapp_inbox_read_state (master) - BLOCKED
- Creates: table whatsapp_inbox_receipts (PK actor_id+message_id), index whatsapp_inbox_receipts_message_idx, functions wa_inbox_unread, wa_inbox_seen (read `user_profiles`, `whatsapp_messages`); RLS on, service_role grants.
- Existing tables touched: FKs to user_profiles and whatsapp_messages, both ON DELETE CASCADE (this cascade only deletes the new receipts rows when a parent row is deleted; it never deletes parent rows).
- Settings/integrations: reads WhatsApp messages (provider = 'evolution'); no config rows. Writes only to its own table.
- Destructive ops: none. Idempotent: NO (plain CREATE). [Still correct for 20261021172932: NOT re-runnable. Not affected by A2.]
- Status issue: hosted history already lists the same logical change as `20261021203508`. Whether the objects exist and match is UNKNOWN. Re-running would fail on the first CREATE if they exist; do not apply. Verdict BLOCKED until reconciliation completes.
- Rollback: drop the two functions and the table (loses read state only).

### 3. 20261213000100 social_content_pack_import (#40) - NEEDS-OWNER-DECISION
- Creates: tables social_import_runs, social_import_map; functions social_import_pack, social_import_status, social_import_require_media; trigger social_import_approval_media BEFORE INSERT on social_approvals (an existing table only if migration 1 is applied); RLS/grants as above.
- Existing tables touched: adds a trigger to social_approvals (a migration-1 table); FKs to social_workspaces, social_posts, user_profiles (NO ACTION), no cascades.
- Settings/integrations: none. Pure draft import; no provider call.
- Existing rows: none read/changed at migration time. Runtime function `social_import_pack` deletes only a speculative draft it just inserted when it loses an insert race (line 90) and updates its own mapping rows.
- Destructive ops at migration time: none. Idempotent: NO. [SUPERSEDED 2026-12-26 by A2 at #40 08acb3b: 20261213000100 is now repeatable]
- Prerequisite: migration 1 applied first (hard dependency). Same user_profiles-deletion caveat as migration 1 (imported_by, actor_id).
- After apply with flags off: import creates drafts only; imported drafts cannot be approved without media (trigger).
- Rollback limits: drop trigger, 3 functions, 2 tables. Loses the import mapping; the drafts stay in social_posts and a later re-import would duplicate them.

### 4. 20261217000100 device_tokens (#48) - ADDITIVE-SAFE
- Creates: table device_tokens (stores SHA-256 hash + 8-char prefix only), function device_tokens_guard, trigger device_tokens_guard (BEFORE UPDATE, on its own table); RLS on, no policies, service_role SELECT/INSERT/UPDATE (no DELETE).
- Existing tables touched: FK created_by -> user_profiles ON DELETE SET NULL (never blocks user removal).
- Settings/integrations: none read. Used later by the Android companion; with `DEVICE_TOKEN_ENFORCE` unset it is log-only.
- Destructive ops: none. Idempotent: NO (plain CREATE TABLE/FUNCTION/TRIGGER). Transactional. [SUPERSEDED 2026-12-26 by A2 at #48 d5455a7: now repeatable]
- Prerequisite: none beyond user_profiles. Behaviour of the code before the table exists: not verified here.
- Flags off: nothing changes for existing users; tokens exist only after an owner issues them.
- Rollback: drop trigger, function, table. Loses issued tokens (devices must be re-issued; if enforcement was on, companion gets 401 until then). Nothing else.

### 5. 20261218000000 whatsapp_delivery_status (#51) - ADDITIVE-SAFE
- Alters existing `whatsapp_messages`: ADD COLUMN IF NOT EXISTS delivery_status (text, CHECK in pending/sent/delivered/read/failed or NULL) and delivery_status_at (timestamptz). No default, nullable; no UPDATE of rows. Expect no table rewrite on PostgreSQL 11+ (hosted version unknown) but ALTER takes a brief ACCESS EXCLUSIVE lock; apply off-peak.
- Settings/integrations: touches the WhatsApp/Evolution message table structure only; no config rows.
- Destructive ops: none. Idempotent: YES (IF NOT EXISTS; the CHECK is part of the column, so a rerun is a no-op). No BEGIN/COMMIT (single statement is atomic).
- Prerequisite: whatsapp_messages exists (it does if WhatsApp works). Flag `WA_RECEIPTS_ENABLED` must stay off until applied.
- Flags off: column stays NULL.
- Rollback: `drop column` removes the column and any receipt data written after the flag was enabled (lost, no backup). Existing message data unaffected.

### 6. 20261219000100 automation_foundation (#52) - ADDITIVE-SAFE (prerequisite unverified)
- Creates: tables automation_controls (seed row id=true, kill_switch=false, ON CONFLICT DO NOTHING), automation_stop_signals, automation_run_claims, automation_outbox; unique indexes; functions automation_claim_run, automation_finish_run, automation_enqueue, automation_outbox_guard; trigger automation_outbox_guard on its own table (DROP TRIGGER IF EXISTS on its own trigger only); RLS on, service_role only.
- Existing tables touched: FKs to `automation_rules(id)` ON DELETE CASCADE (from new tables: deleting a rule deletes its claims/outbox rows; the rules table is not altered or read at migration time).
- Settings: depends on `automation_rules` from loose file `supabase/automation-schema.sql`; hosted presence UNKNOWN. If missing, the migration fails atomically (BEGIN/COMMIT).
- Destructive ops: none at migration time; function-body UPDATEs touch only claims rows. Idempotent: YES (IF NOT EXISTS / OR REPLACE / own-trigger drop-if-exists; tested apply-3x per checkpoint).
- Privacy note: subject_id may hold raw contact/chat ids; retention is an open owner decision before enabling `AUTOMATION_CLAIMS_ENABLED`.
- Flags off: nothing is written; no sender exists.
- Rollback: drop trigger, 4 functions, 4 tables; loses claim history only.

### 7. 20261220000000 ai_reply_drafts (#54) - ADDITIVE-SAFE
- Creates: table ai_reply_drafts (no foreign keys), function ai_reply_drafts_guard, trigger on its own table; RLS on, no policies, privileges revoked.
- Existing tables/settings/rows: none touched. (Note: no explicit service_role GRANT in the file; relies on service_role defaults. Not verified on hosted.)
- Destructive ops: none (DROP TRIGGER IF EXISTS on its own trigger). Idempotent: YES.
- Flags off (`FOLLOPS_AI_DRAFTS_ENABLED`): nothing is written. Model provider/data policy is an open owner decision.
- Rollback: drop trigger, function, table; loses drafts only.

## Destructive-operation grep result (all 7 files)
DROP: only `DROP TRIGGER IF EXISTS` on triggers the same file creates (1219 line 175, 1220 line 32). TRUNCATE: none. ALTER ... TYPE / DROP COLUMN: none. Migration-time UPDATE/DELETE: none (all hits are inside function bodies on new tables). CASCADE: 1021 (receipts), 1219 (claims/outbox), all deleting only new-table rows. SET NULL: 1018 attributions, 1217 created_by.

## Unknowns
Hosted PostgreSQL version; whether user_profiles cascades from auth.users; whether automation_rules, whatsapp_messages, contacts, deals exist exactly as the repo files describe; which of the seven are already on hosted other than the history entry for the inbox read state; hosted RLS/role behaviour.
