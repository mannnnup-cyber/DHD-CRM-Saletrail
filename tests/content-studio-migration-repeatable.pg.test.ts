import {afterAll,describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {execFileSync,spawn} from 'node:child_process';
// Real PostgreSQL proof that supabase/migrations/20261018000100_brightbean_content_studio.sql is safely repeatable.
// Runs ONLY when FOLLOPS_TEST_PG_URL points at a disposable local PostgreSQL superuser connection
// (e.g. postgres://postgres@127.0.0.1:54329/postgres). Skipped otherwise. Each scenario uses its own throwaway
// database (dropped afterwards); mutation proofs mutate an in-memory COPY of the SQL, never the file.
const URL_=process.env.FOLLOPS_TEST_PG_URL;
const FILE='supabase/migrations/20261018000100_brightbean_content_studio.sql';
const MIG=readFileSync(FILE,'utf8');
const WS='0b8f55a0-f110-4504-8e16-c9b6c79c5726',OWNER='11111111-1111-4111-8111-111111111111';
const TABLES=['social_workspaces','social_memberships','social_brands','social_campaigns','social_media','social_posts','social_revisions','social_approvals','social_operations','social_deliveries','social_audit','social_attributions','social_ai_suggestions'];
const urlFor=(db:string)=>{const u=new URL(URL_!);u.pathname='/'+db;return u.toString();};
type Res={code:number|null;out:string;err:string};
const psql=(url:string,sql:string):Promise<Res>=>new Promise(resolve=>{
 const c=spawn('psql',[url,'-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-f','-']);let out='',err='';
 c.stdout.on('data',d=>out+=d);c.stderr.on('data',d=>err+=d);c.on('close',code=>resolve({code,out,err}));c.stdin.end(sql);
});
const dbs:string[]=[];let seq=0;
const BOOT=`do $$ declare r text; begin foreach r in array array['anon','authenticated'] loop if not exists(select from pg_roles where rolname=r) then execute format('create role %I',r); end if; end loop;
 if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; end if; end $$;
 create table user_profiles(id uuid primary key,role text not null check(role in ('owner','manager','sales_rep')),is_active boolean);create table contacts(id uuid primary key);create table deals(id uuid primary key);
 alter table user_profiles enable row level security;grant select on user_profiles,contacts,deals to service_role;
 alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
 insert into user_profiles values('${OWNER}','owner',true);`;
async function createDb(){
 const name=`follops_mig_${process.pid}_${Date.now()}_${++seq}`;
 let r=await psql(urlFor('postgres'),`create database ${name}`);if(r.code!==0)throw new Error(r.err);dbs.push(name);
 r=await psql(urlFor(name),BOOT);if(r.code!==0)throw new Error(r.err);return name;
}
const run=(db:string,sql=MIG)=>psql(urlFor(db),sql);
const ok=async(db:string,sql:string)=>{const r=await run(db,sql);if(r.code!==0)throw new Error(r.err);return r.out.trim();};
// Stable fingerprint of every catalog property the migration defines.
const SIG=`select md5(string_agg(x,E'\\n' order by x)) from (
 select 'col '||c.table_name||'.'||c.column_name||' '||c.data_type||' '||c.is_nullable||' '||coalesce(c.column_default,'')||' '||c.is_identity x from information_schema.columns c where c.table_schema='public' and c.table_name like 'social\\_%'
 union all select 'con '||conrelid::regclass||' '||conname||' '||pg_get_constraintdef(oid) from pg_constraint where connamespace='public'::regnamespace and conrelid::regclass::text like 'social\\_%'
 union all select 'idx '||indexdef from pg_indexes where schemaname='public' and tablename like 'social\\_%'
 union all select 'fn '||pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'') from pg_proc p where pronamespace='public'::regnamespace and proname like 'social\\_%'
 union all select 'rel '||relname||' '||relrowsecurity||' '||coalesce(relacl::text,'') from pg_class where relnamespace='public'::regnamespace and relname like 'social\\_%' and relkind in ('r','S')
 union all select 'pol '||policyname from pg_policies where schemaname='public'
 union all select 'tmpfn '||proname from pg_proc where proname='social_verify') s;`;
const dataSig=`select md5(string_agg(t,E'\\n' order by t)) from (${TABLES.map(t=>`select '${t}:'||x::text t from public.${t} x`).join(' union all ')}) d;`;
const count=(db:string,sql:string)=>ok(db,sql);
const without=(sql:string,needle:string,repl='')=>{if(!sql.includes(needle))throw new Error('mutation needle not found: '+needle.slice(0,50));return sql.replace(needle,repl);};
const ORIGINAL=URL_?execFileSync('git',['show','960c060:'+FILE],{encoding:'utf8'}):'';

describe.skipIf(!URL_)('Content Studio migration is safely repeatable on real PostgreSQL',()=>{
 afterAll(async()=>{for(const d of dbs)await psql(urlFor('postgres'),`drop database if exists ${d} with (force)`);});

 it('clean install: 13 RLS tables, 6 functions, seeds, no leftover helper, browser roles closed',async()=>{
  const db=await createDb();await ok(db,MIG);
  expect(await count(db,"select count(*) from pg_class where relnamespace='public'::regnamespace and relname like 'social\\_%' and relkind='r' and relrowsecurity")).toBe('13');
  expect(await count(db,"select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'social\\_%' and not prosecdef")).toBe('6');
  expect(await count(db,'select (select count(*) from social_workspaces)::text||(select count(*) from social_brands)::text')).toBe('11');
  expect(await count(db,"select count(*) from pg_proc where proname='social_verify'")).toBe('0');
  expect(await count(db,`select count(*) from pg_class where relname like 'social\\_%' and relkind='r' and (has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE')or has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE'))`)).toBe('0');
  expect(await count(db,"select has_function_privilege('authenticated','public.social_report(uuid,uuid)','EXECUTE')::text||has_function_privilege('service_role','public.social_report(uuid,uuid)','EXECUTE')::text")).toBe('falsetrue');
 },120000);

 it('clean-install schema is identical to the previously reviewed non-repeatable migration',async()=>{
  const a=await createDb(),b=await createDb();await ok(a,ORIGINAL);await ok(b,MIG);
  expect(await ok(b,SIG)).toBe(await ok(a,SIG));const seeds='select (select row(id,name,timezone,accounts) from social_workspaces)::text||(select row(workspace_id,profile,version) from social_brands)::text';expect(await ok(b,seeds)).toBe(await ok(a,seeds));
 },120000);

 it('applying 2 and 3 times succeeds and changes neither schema nor data',async()=>{
  const db=await createDb();await ok(db,MIG);const s=await ok(db,SIG),d=await ok(db,dataSig);
  await ok(db,MIG);expect(await ok(db,SIG)).toBe(s);expect(await ok(db,dataSig)).toBe(d);
  await ok(db,MIG);expect(await ok(db,SIG)).toBe(s);expect(await ok(db,dataSig)).toBe(d);
 },120000);

 it('completes a compatible partially existing state (missing indexes, function, RLS, grants)',async()=>{
  const db=await createDb();await ok(db,MIG);const s=await ok(db,SIG);
  await ok(db,`drop index social_posts_calendar;drop index social_one_create_per_target;drop function social_report(uuid,uuid);alter table social_audit disable row level security;grant select on social_posts to anon;grant execute on function social_command(uuid,uuid,text,jsonb) to authenticated;`);
  expect(await ok(db,SIG)).not.toBe(s);
  await ok(db,MIG);expect(await ok(db,SIG)).toBe(s);
 },120000);

 it('completes when only some tables exist (compatible subset pre-created by an earlier partial run)',async()=>{
  const db=await createDb();await ok(db,MIG);const s=await ok(db,SIG);
  await ok(db,'drop function social_report(uuid,uuid);drop function social_require_actor(uuid,uuid,boolean) cascade;drop function social_claim(uuid,uuid,text,text,text,uuid,integer,uuid);drop function social_finish(uuid,uuid,uuid,uuid,text,uuid,jsonb,text) cascade;drop function social_recover(uuid,uuid,uuid,jsonb);drop function social_command(uuid,uuid,text,jsonb);drop table social_ai_suggestions,social_attributions,social_audit,social_deliveries;');
  await ok(db,MIG);expect(await ok(db,SIG)).toBe(s);
 },120000);

 it('preserves existing rows, customised brand/workspace settings and unrelated tables on reapply',async()=>{
  const db=await createDb();await ok(db,MIG);
  await ok(db,`create table public.settings_like(k text primary key,v text);insert into settings_like values('integration','keep-me');insert into contacts values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
   update social_workspaces set name='Renamed',accounts='[{"id":"88f30d07-bdfb-43e7-80bd-7a3f47dda382","platform":"instagram"}]' where id='${WS}';
   update social_brands set profile='{"name":"Customised"}',version=7 where workspace_id='${WS}';
   insert into social_memberships(workspace_id,actor_id) values('${WS}','${OWNER}');
   insert into social_campaigns(workspace_id,name,created_by) values('${WS}','Keep campaign','${OWNER}');
   insert into social_audit(workspace_id,actor_id,event) values('${WS}','${OWNER}','x'),('${WS}','${OWNER}','y');`);
  const d=await ok(db,dataSig),other=await ok(db,'select md5(string_agg(x::text,\',\')) from (select k||v x from settings_like union all select id::text from contacts) q');
  await ok(db,MIG);await ok(db,MIG);
  expect(await ok(db,dataSig)).toBe(d);expect(await ok(db,'select md5(string_agg(x::text,\',\')) from (select k||v x from settings_like union all select id::text from contacts) q')).toBe(other);
  expect(await ok(db,`select name||(select version from social_brands) from social_workspaces`)).toBe('Renamed7');
  expect(await ok(db,'select count(*) from social_audit')).toBe('2');
  // identity sequence continues rather than restarting
  expect(await ok(db,`insert into social_audit(workspace_id,actor_id,event) values('${WS}','${OWNER}','z') returning id`).then(s=>s.split('\n')[0])).toBe('3');
 },120000);

 const incompatible:Array<[string,string,RegExp]>=[
  ['column with wrong type','create table public.social_workspaces(id uuid primary key,name text not null,timezone text not null default \'America/Jamaica\' check(timezone=\'America/Jamaica\'),accounts text not null default \'x\',created_at timestamptz not null default now());insert into social_workspaces(id,name) values(gen_random_uuid(),\'Mine\');',/social_workspaces is incompatible: column accounts has type text \(expected jsonb\)/],
  ['missing column','create table public.social_workspaces(id uuid primary key,name text not null);',/missing column timezone/],
  ['missing check constraint','create table public.social_workspaces(id uuid primary key,name text not null,timezone text not null default \'America/Jamaica\',accounts jsonb not null default \'[]\',created_at timestamptz not null default now());',/missing check constraint containing "America\/Jamaica"/],
  ['missing primary key','create table public.social_workspaces(id uuid not null,name text not null,timezone text not null default \'America/Jamaica\' check(timezone=\'America/Jamaica\'),accounts jsonb not null default \'[]\',created_at timestamptz not null default now());',/missing primary key constraint on \(id\)/],
  ['extra required column without default','create table public.social_workspaces(id uuid primary key,name text not null,timezone text not null default \'America/Jamaica\' check(timezone=\'America/Jamaica\'),accounts jsonb not null default \'[]\',created_at timestamptz not null default now(),secret text not null);',/unexpected required column secret/],
  ['wrong nullability','create table public.social_workspaces(id uuid primary key,name text,timezone text not null default \'America/Jamaica\' check(timezone=\'America/Jamaica\'),accounts jsonb not null default \'[]\',created_at timestamptz not null default now());',/column name nullability differs/],
  ['a view with the table name','create view public.social_workspaces as select 1 id;',/not an ordinary table|already exists|is not a table/],
 ];
 for(const [label,setup,msg] of incompatible)it(`rejects an incompatible existing table (${label}) with a clear error and changes nothing`,async()=>{
  const db=await createDb();await ok(db,setup);
  const before=await ok(db,"select md5(string_agg(c.relname||c.relkind::text,',' order by c.relname)) from pg_class c where relnamespace='public'::regnamespace");
  const r=await run(db);expect(r.code).not.toBe(0);expect(r.err).toMatch(msg);
  expect(await ok(db,"select md5(string_agg(c.relname||c.relkind::text,',' order by c.relname)) from pg_class c where relnamespace='public'::regnamespace")).toBe(before);
  expect(await ok(db,"select count(*) from pg_proc where pronamespace='public'::regnamespace and proname like 'social\\_%'")).toBe('0');
  if(label==='column with wrong type')expect(await ok(db,"select name||accounts from social_workspaces")).toBe('Minex');
 },120000);

 it('rolls everything back when a LATER table is incompatible (no partial objects) and leaves existing rows alone',async()=>{
  const db=await createDb();
  await ok(db,"create table public.social_media(id uuid primary key,workspace_id uuid,bytes bigint);insert into social_media(id,bytes) values(gen_random_uuid(),5);");
  const r=await run(db);expect(r.code).not.toBe(0);expect(r.err).toMatch(/social_media is incompatible/);
  expect(await ok(db,"select string_agg(relname,',' order by relname) from pg_class where relnamespace='public'::regnamespace and relname like 'social\\_%' and relkind in ('r','S','i')")).toMatch(/^social_media(,social_media_pkey)?$/);
  expect(await ok(db,'select count(*) from social_media')).toBe('1');
 },120000);

 it('rolls back a mid-migration failure with no partial objects, seeds or functions',async()=>{
  const db=await createDb();const r=await run(db,without(MIG,'drop function if exists pg_temp.social_verify','select 1/0;drop function if exists pg_temp.social_verify'));
  expect(r.code).not.toBe(0);expect(r.err).toMatch(/division by zero/);
  expect(await ok(db,"select count(*) from pg_class where relname like 'social\\_%'")).toBe('0');
  expect(await ok(db,"select count(*) from pg_proc where proname like 'social\\_%'")).toBe('0');
 },120000);

 it('rejects an existing incompatible index, a SECURITY DEFINER function and any pre-existing policy',async()=>{
  let db=await createDb();await ok(db,MIG);
  await ok(db,'drop index social_posts_calendar;create index social_posts_calendar on social_posts(created_at);');
  expect((await run(db)).err).toMatch(/index public.social_posts_calendar is incompatible/);
  db=await createDb();await ok(db,MIG);
  await ok(db,'drop index social_one_create_per_target;create unique index social_one_create_per_target on social_operations(post_id,version,account_id);');
  expect((await run(db)).err).toMatch(/social_one_create_per_target is incompatible/);
  db=await createDb();await ok(db,MIG);
  await ok(db,"create or replace function public.social_report(p_workspace uuid,p_actor uuid) returns jsonb language sql security definer as $$select '{}'::jsonb$$;");
  expect((await run(db)).err).toMatch(/function public.social_report\(uuid,uuid\) is incompatible/);
  db=await createDb();await ok(db,MIG);
  await ok(db,'create policy open_read on social_posts for select to anon using (true);');
  const before=await ok(db,SIG);const r=await run(db);expect(r.err).toMatch(/unexpected RLS policy open_read on public.social_posts/);expect(await ok(db,SIG)).toBe(before);
 },120000);

 it('keeps the constraints, defaults, RLS and privileges behaving after repeated apply',async()=>{
  const db=await createDb();await ok(db,MIG);await ok(db,MIG);
  const bad=async(sql:string)=>expect((await run(db,sql)).code).not.toBe(0);
  await bad(`insert into social_workspaces(id,name,timezone) values(gen_random_uuid(),'x','UTC');`);
  await bad(`insert into social_media(workspace_id,provider_id,sha256,filename,mime,bytes,width,height) values('${WS}',gen_random_uuid(),'zz','f','image/png',1,1,1);`);
  await bad(`insert into social_media(workspace_id,provider_id,sha256,filename,mime,bytes,width,height) values('${WS}',gen_random_uuid(),repeat('a',64),'f','image/gif',1,1,1);`);
  await bad(`insert into social_campaigns(workspace_id,name,starts_on,ends_on) values('${WS}','c','2026-02-02','2026-01-01');`);
  await bad(`insert into social_posts(workspace_id,created_by,snapshot,fingerprint,state) values('${WS}','${OWNER}','{}','f','bogus');`);
  await bad(`insert into social_workspaces(id,name) values('${WS}','dup');`);
  const op=`insert into social_posts(id,workspace_id,created_by,snapshot,fingerprint) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','${WS}','${OWNER}','{}','f') on conflict do nothing;`;
  await ok(db,`insert into user_profiles values('22222222-2222-4222-8222-222222222222','manager',true) on conflict do nothing;${op}insert into social_operations(workspace_id,post_id,version,account_id,kind,identity,request_fingerprint,actor_id) values('${WS}','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,'cccccccc-cccc-4ccc-8ccc-cccccccccccc','create_schedule','i1','f','${OWNER}');`);
  await bad(`insert into social_operations(workspace_id,post_id,version,account_id,kind,identity,request_fingerprint,actor_id) values('${WS}','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,'cccccccc-cccc-4ccc-8ccc-cccccccccccc','create_schedule','i2','f','${OWNER}');`);
  await bad(`set role authenticated;select count(*) from social_posts;`);
  await bad(`set role anon;select social_report('${WS}','${OWNER}');`);
  await bad(`set role authenticated;select nextval('social_audit_id_seq');`);
  await ok(db,`insert into social_memberships values('${WS}','${OWNER}') on conflict do nothing;set role service_role;select count(*) from social_posts;select social_report('${WS}','${OWNER}');`);
 },120000);

 describe('mutation proofs (each weakened copy of the SQL must be caught)',()=>{
  it('M1 plain CREATE TABLE (no IF NOT EXISTS) fails on re-apply',async()=>{
   const m=without(MIG,'create table if not exists public.social_campaigns','create table public.social_campaigns');
   const db=await createDb();await ok(db,m);const r=await run(db,m);expect(r.code).not.toBe(0);expect(r.err).toMatch(/already exists/);
  },120000);
  it('M2 seed without ON CONFLICT fails on re-apply',async()=>{
   const m=without(MIG,"'Dirty Hand Designs') on conflict do nothing;","'Dirty Hand Designs');");
   const db=await createDb();await ok(db,m);expect((await run(db,m)).err).toMatch(/duplicate key/);
  },120000);
  it('M3 disabling the column-type verifier lets an incompatible table through silently',async()=>{
   const m=without(MIG,'if v_type<>parts[2] then raise','if false then raise');
   const setup="create table public.social_workspaces(id uuid primary key,name text not null,timezone text not null default 'America/Jamaica' check(timezone='America/Jamaica'),accounts text not null default 'x',created_at timestamptz not null default now());";
   let db=await createDb();await ok(db,setup);expect((await run(db,MIG)).err).toMatch(/column accounts has type text/);
   db=await createDb();await ok(db,setup);
   // the mutant "succeeds" and then fails later or installs on top of the wrong column: either way the clear error is gone
   expect((await run(db,m)).err).not.toMatch(/column accounts has type text/);
  },120000);
  it('M4 plain CREATE FUNCTION fails on re-apply',async()=>{
   const m=without(MIG,'create or replace function public.social_report','create function public.social_report');
   const db=await createDb();await ok(db,m);expect((await run(db,m)).err).toMatch(/already exists/);
  },120000);
  it('M5 removing the revoke from anon is detected by the privilege assertions',async()=>{
   const m=without(MIG,'revoke all on public.%I from public, anon, authenticated','revoke all on public.%I from public');
   const db=await createDb();await ok(db,m);
   expect(await count(db,`select count(*) from pg_class where relname like 'social\\_%' and relkind='r' and has_table_privilege('anon',oid,'SELECT')`)).toBe('13');
  },120000);
  it('M6 removing the policy guard lets a permissive policy survive',async()=>{
   const m=without(MIG,"if found then raise exception 'social migration: unexpected RLS policy","if false then raise exception 'social migration: unexpected RLS policy");
   const db=await createDb();await ok(db,MIG);await ok(db,'create policy open_read on social_posts for select to anon using (true);');
   expect((await run(db,MIG)).code).not.toBe(0);expect((await run(db,m)).code).toBe(0);
  },120000);
  it('M7 dropping the index IF NOT EXISTS fails on re-apply',async()=>{
   const m=without(MIG,'create index if not exists social_posts_calendar','create index social_posts_calendar');
   const db=await createDb();await ok(db,m);expect((await run(db,m)).err).toMatch(/already exists/);
  },120000);
 });
});
