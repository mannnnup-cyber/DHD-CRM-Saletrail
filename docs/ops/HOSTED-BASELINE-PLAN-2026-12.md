# Hosted baseline and restricted recovery copy plan (Phase A4)

Status: PLAN ONLY. No agent has queried or changed hosted. Owner policy in force: Supabase full-backup requirement temporarily waived (testing), existing settings, integration configuration, customer records and history preserved, destructive migrations not authorized. Free plan: no verified recoverable backup exists, so this baseline is the only safety net before any hosted migration.

## 1. Read-only schema and count baseline (owner runs in SQL editor; save raw output OUTSIDE the repo)
```sql
-- B1 migration history
select version, name from supabase_migrations.schema_migrations order by version;
-- B2 tables with exact-ish row counts (counts only, never rows)
select relname, n_live_tup from pg_stat_user_tables where schemaname='public' order by relname;
-- B3 structural fingerprint per table (compare before/after any migration)
select table_name, md5(string_agg(column_name||':'||data_type||':'||is_nullable, ',' order by ordinal_position)) as cols
from information_schema.columns where table_schema='public' group by table_name order by table_name;
-- B4 constraints / indexes / policies / functions / triggers fingerprints
select conrelid::regclass::text t, md5(string_agg(pg_get_constraintdef(oid), '|' order by conname)) from pg_constraint where connamespace='public'::regnamespace group by 1 order by 1;
select tablename, md5(string_agg(indexdef, '|' order by indexname)) from pg_indexes where schemaname='public' group by 1 order by 1;
select tablename, count(*) policies from pg_policies where schemaname='public' group by 1 order by 1;
select p.oid::regprocedure::text, md5(pg_get_functiondef(p.oid)) from pg_proc p where pronamespace='public'::regnamespace order by 1;
select c.relname, c.relrowsecurity from pg_class c where relnamespace='public'::regnamespace and relkind='r' order by 1;
-- B5 does any migration-created object already exist hosted? (decides idempotence relevance)
select n, to_regclass('public.'||n) is not null as exists_hosted from unnest(array[
 'social_brands','social_posts','social_import_map','device_tokens','whatsapp_inbox_receipts','automation_outbox','ai_reply_drafts']) n;
```
After any approved migration run B2-B4 again; only the intended tables/objects may differ and pre-existing counts must be equal or higher.

## 2. Configuration to preserve (names/keys only in any document; never values)
Tables referenced by the application that hold configuration or identity: `app_settings`, `settings`, `recording_settings`, `devices`, `automation_rules`, `email_templates`, `user_profiles` (roles), `contact_organizations`. Integration configuration (Evolution API, WooCommerce, BrightBean, Resend, IMAP) lives in these tables and/or Vercel environment variables (names only; values never copied into git or chat).
Config key inventory query (key names, no values): `select key from public.app_settings order by key;` (adjust to actual column names after B3).

## 3. Restricted recovery copy (owner action, off-repo)
1. Supabase dashboard: Database, Backups: record whether any backup/PITR exists (expected none on Free). 
2. Owner exports data-only dumps of the configuration tables in section 2 and of `contacts`, `interactions`, `whatsapp_chats`, `whatsapp_messages`, `user_profiles` to an encrypted, access-restricted location (not git, not a shared chat, not an artifact). Command shape: `pg_dump --data-only --table=public.<name> "$DATABASE_URL" > file` run by the owner locally; the URL stays in the owner's shell.
3. Vercel: owner records the NAMES of production environment variables and exports them with Vercel's own mechanism to the same restricted location. Values are never read by agents.
4. Record the date, who, what, where in the owner decision register (location description only).

## 4. Irreversible or weakly reversible actions (must be named in each release packet)
- Merge to master may auto-trigger a Vercel production deployment; app rollback (redeploy previous build) does NOT undo database changes. A production application rollback is not a database restore.
- Applying a migration is additive here but cannot be undone without a manual reverse script; the only recovery for data damage is the section 3 copy (Free plan: no PITR).
- `migration repair` edits only the history table but changes what the CLI will run next.
- Enabling DEVICE_TOKEN_ENFORCE makes unenrolled/old companion phones fail with 401 immediately.
- #55 breaks old companion builds on four endpoints even with enforcement off.
- Strict cron (#42): a missing/wrong CRON_SECRET makes the scheduled automation run return 401 (no automation) until fixed.
- Real sends (WhatsApp/email), real social publishes, and external AI calls cannot be recalled.

## 5. Not done / needs owner
Everything in sections 1 and 3 is owner-run. Agents may run section 1 only if the owner explicitly authorizes read-only hosted inspection for that session; none is assumed.
