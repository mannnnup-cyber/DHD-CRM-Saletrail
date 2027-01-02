# Migration history reconciliation: 20261021203508 (hosted) vs 20261021172932 (repo)

Status: READ-ONLY strategy. Nothing here authorizes running a migration, a history repair or any write. The queries below only SELECT. They are for the owner to run in the Supabase SQL editor; no agent has queried hosted.

## Situation
- Repo: `supabase/migrations/20261021172932_whatsapp_inbox_read_state.sql` (on master, same content on `integration/2026-12c`).
- Hosted history (reported by the independent audit): the same logical migration is recorded as version `20261021203508`. Most likely it was applied through a tool that stamps its own timestamp (for example a dashboard or MCP apply) rather than the repo version.
- Consequence: the Supabase CLI sees `20261021172932` as not applied and `20261021203508` as missing locally. A blind `db push` would try to re-run plain `CREATE TABLE` / `CREATE FUNCTION` (the file is not idempotent) and fail, or worse if objects differ. Never rerun it blindly.
- Unknown: whether the hosted objects really match the repo file; whether `20261021203508` holds the same statements; whether other hosted-only versions exist.

## Objects the repo file creates (read from the file)
- Table `public.whatsapp_inbox_receipts`: `actor_id uuid NOT NULL` FK user_profiles(id) ON DELETE CASCADE; `message_id uuid NOT NULL` FK whatsapp_messages(id) ON DELETE CASCADE; `seen_at timestamptz NOT NULL DEFAULT now()`; PRIMARY KEY (actor_id, message_id). RLS enabled; privileges revoked from PUBLIC/anon/authenticated; `GRANT SELECT, INSERT, DELETE` to service_role.
- Index `whatsapp_inbox_receipts_message_idx` on (message_id).
- Function `public.wa_inbox_unread(p_actor uuid, p_chats text[])` returns table(chat_id text, unread_count bigint), plpgsql, SECURITY INVOKER, `search_path = ''`; EXECUTE only to service_role.
- Function `public.wa_inbox_seen(p_actor uuid, p_chat text, p_messages uuid[])` returns void, same attributes; EXECUTE only to service_role.

## Read-only queries (run in order, save the output)

```sql
-- Q1. What does hosted history say? (all rows near the date, plus count)
select version, name from supabase_migrations.schema_migrations
where version between '20261001000000' and '20261231235959' order by version;
-- If a "statements" column exists, view it for 20261021203508 only (SELECT only):
select version, name, statements from supabase_migrations.schema_migrations
where version in ('20261021203508','20261021172932');

-- Q2. Does the table exist and what is its shape?
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema='public' and table_name='whatsapp_inbox_receipts' order by ordinal_position;

-- Q3. Constraints, FKs and delete rules
select conname, contype, pg_get_constraintdef(oid) from pg_constraint
where conrelid = to_regclass('public.whatsapp_inbox_receipts') order by conname;

-- Q4. RLS, index, grants
select relrowsecurity, relforcerowsecurity from pg_class where oid = to_regclass('public.whatsapp_inbox_receipts');
select indexname, indexdef from pg_indexes where schemaname='public' and tablename='whatsapp_inbox_receipts';
select grantee, privilege_type from information_schema.role_table_grants
where table_schema='public' and table_name='whatsapp_inbox_receipts' order by grantee, privilege_type;

-- Q5. Functions: full hosted definitions (compare text to the repo file)
select p.oid::regprocedure as signature, p.prosecdef as security_definer, p.proconfig, pg_get_functiondef(p.oid) as definition
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where n.nspname='public' and p.proname in ('wa_inbox_unread','wa_inbox_seen');

-- Q6. Function execute privileges
select p.oid::regprocedure as signature, r.rolname, has_function_privilege(r.oid, p.oid, 'EXECUTE') as can_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
cross join (select oid, rolname from pg_roles where rolname in ('anon','authenticated','service_role')) r
where n.nspname='public' and p.proname in ('wa_inbox_unread','wa_inbox_seen') order by 1,2;

-- Q7. Is any row in use (informational, counts only)?
select count(*) as receipts from public.whatsapp_inbox_receipts;

-- Q8. Any other hosted-only history versions that the repo lacks? (compare with `ls supabase/migrations`)
select version, name from supabase_migrations.schema_migrations order by version;
```

Comparison: diff the Q5 definitions against the two `CREATE FUNCTION` bodies in the repo file (whitespace and the `CREATE OR REPLACE` prefix excepted). Compare Q2/Q3/Q4/Q6 against the object list above.

## Decision tree
1. Q1 shows `20261021203508` AND Q2-Q6 match the repo file in shape, constraints, RLS, grants and function bodies: objects are IDENTICAL. Do NOT apply the repo file. Record the equivalence in the release docs. Align history only after owner approval, either by documentation only (keep the mismatch and tell the CLI user to skip that file) or via Supabase CLI `migration repair` (marks `20261021172932` applied / `20261021203508` reverted, changes only the history table). Both are owner-approved steps, not agent steps.
2. Objects exist but differ (different function body, missing FK/cascade, wrong grants, missing RLS): STOP. Draft an ADDITIVE reconcile migration proposal (new timestamp; `CREATE OR REPLACE FUNCTION`, `ADD CONSTRAINT`/`CREATE INDEX IF NOT EXISTS`, `ENABLE ROW LEVEL SECURITY`, targeted GRANT/REVOKE) with no DROP of the table, reviewed by security and QA, applied only on separate owner authorization. Receipts rows are preserved.
3. Objects missing entirely although history says applied (Q1 has the version, Q2 returns no rows): history is wrong. Treat as unknown. Stop and report; the repo file could then be applied once on owner authorization, after confirming `user_profiles` and `whatsapp_messages` exist, and the history entry is then reconciled per the owner.
4. Q1 shows neither version, objects missing: the migration was never applied; it is a normal pending migration (apply once, explicit order, owner authorization). This contradicts the audit finding, so re-verify first.
5. Anything else (partial objects, only some functions, unexpected extra versions in Q8, query errors on `supabase_migrations`): UNKNOWN. Stop and escalate.

## What NOT to do
- No `supabase db reset`, no `db push`, no re-running the repo file, no `migration repair` without owner approval, no `DROP TABLE whatsapp_inbox_receipts` (it holds per-user read state), no editing the history table by hand, no Supabase MCP/Vercel/hosted tool use by development agents.
- Do not rename the repo file to the hosted version as a shortcut; renaming changes history semantics for every other environment. Decide this with the owner after step 1.

## What to record
Date/time and who ran the queries; Q1, Q8 raw rows; pass/fail of each comparison (Q2-Q6); receipts count (Q7); the branch taken in the decision tree; the owner decision and any later repair command, with before/after rows of `schema_migrations`; update the migration matrix row 2 verdict and the checkpoint.
