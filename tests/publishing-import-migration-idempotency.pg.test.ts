import {afterAll,describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
// WP-SOCIAL-02 migration repeatability proof. Runs ONLY when FOLLOPS_TEST_PG_URL points at a disposable local
// PostgreSQL superuser connection (same convention as publishing-import-concurrency.pg.test.ts); skipped otherwise.
// Each scenario uses its own throwaway database. Mutation proofs run string-mutated COPIES of the SQL in memory.
const URL_=process.env.FOLLOPS_TEST_PG_URL;
const WS='0b8f55a0-f110-4504-8e16-c9b6c79c5726',OWNER='11111111-1111-4111-8111-111111111111',MANAGER='22222222-2222-4222-8222-222222222222',IG='88f30d07-bdfb-43e7-80bd-7a3f47dda382',FB='99999999-9999-4999-8999-999999999999';
const MIG1=readFileSync('supabase/migrations/20261018000100_brightbean_content_studio.sql','utf8'),MIG2=readFileSync('supabase/migrations/20261213000100_social_content_pack_import.sql','utf8');
const urlFor=(db:string)=>{const u=new URL(URL_!);u.pathname='/'+db;return u.toString();};
type Res={code:number|null;out:string;err:string};
const psql=(url:string,sql:string):Promise<Res>=>new Promise(resolve=>{
 const c=spawn('psql',[url,'-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-f','-']);let out='',err='';
 c.stdout.on('data',d=>out+=d);c.stderr.on('data',d=>err+=d);c.on('close',code=>resolve({code,out,err}));c.stdin.end(sql);
});
const run=(db:string,sql:string)=>psql(urlFor(db),sql);
const ok=async(db:string,sql:string)=>{const r=await run(db,sql);if(r.code!==0)throw new Error(r.err);return r.out.trim();};
const BOOT=`do $$ declare r text; begin foreach r in array array['anon','authenticated'] loop if not exists(select from pg_roles where rolname=r) then execute format('create role %I',r); end if; end loop;
 if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; end if; end $$;
 create table user_profiles(id uuid primary key,role text not null check(role in ('owner','manager','sales_rep')),is_active boolean);create table contacts(id uuid primary key);create table deals(id uuid primary key);
 alter table user_profiles enable row level security;grant select on user_profiles,contacts,deals to service_role;
 alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;
const SEED=`insert into user_profiles values('${OWNER}','owner',true),('${MANAGER}','manager',true);set role service_role;
 select social_command('${WS}','${OWNER}','initialize','{"accounts":[{"id":"${IG}","platform":"instagram"},{"id":"${FB}","platform":"facebook"}]}'::jsonb);
 select social_command('${WS}','${OWNER}','grant','{"actorId":"${MANAGER}"}'::jsonb);reset role;`;
const sha=(n:number)=>n.toString(16).padStart(64,'0');
const item=(i:number,platform:'instagram'|'facebook')=>({postId:`P${i}`,variantId:`P${i}-${platform}`,platform,accountId:platform==='instagram'?IG:FB,caption:`Caption ${i}`,firstComment:'',fingerprint:sha(i*2+(platform==='instagram'?0:1)+1),proposedAt:'2026-10-26T17:30:00.000Z',asset:{path:`a/${i}.jpg`,sha256:sha(900+i),alt:'x'}});
const importSql=(n:number)=>`set role service_role;select social_import_pack('${WS}','${MANAGER}',$j$${JSON.stringify({packId:'pk',packVersion:1,requestId:crypto.randomUUID(),items:[1,2,3].slice(0,n).flatMap(i=>[item(i,'instagram'),item(i,'facebook')])})}$j$::jsonb);`;
let seq=0;const dbs:string[]=[];
async function createDb(opts:{studio?:boolean;migration?:string|null;seed?:boolean}={}){
 const {studio=true,migration=MIG2,seed=true}=opts;const name=`follops_idem_${process.pid}_${Date.now()}_${++seq}`;dbs.push(name);
 await ok('postgres',`create database ${name}`);
 const parts=[BOOT];if(studio){parts.push(MIG1);if(seed)parts.push(SEED);}if(migration)parts.push(migration);
 await ok(name,parts.join('\n'));return name;
}
const fingerprint=(db:string)=>ok(db,`select md5(string_agg(x,'|' order by x)) from (
 select 'col:'||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||a.attnotnull||coalesce(pg_get_expr(d.adbin,d.adrelid),'') x from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum where c.relname in ('social_import_runs','social_import_map')
 union all select 'con:'||conrelid::regclass||pg_get_constraintdef(oid) from pg_constraint where conrelid in ('public.social_import_runs'::regclass,'public.social_import_map'::regclass)
 union all select 'rel:'||relname||relrowsecurity||relforcerowsecurity||coalesce(relacl::text,'') from pg_class where relname in ('social_import_runs','social_import_map')
 union all select 'idx:'||indexdef from pg_indexes where tablename in ('social_import_runs','social_import_map')
 union all select 'fn:'||p.oid::regprocedure||md5(prosrc)||prosecdef||coalesce(proacl::text,'')||coalesce(proconfig::text,'') from pg_proc p where proname like 'social_import%'
 union all select 'trg:'||tgname||tgenabled::text||pg_get_triggerdef(oid) from pg_trigger where tgname='social_import_approval_media'
 union all select 'pol:'||polname from pg_policy where polrelid in ('public.social_import_runs'::regclass,'public.social_import_map'::regclass)) s`);
const dataHash=(db:string)=>ok(db,`select md5(concat_ws('|',
 (select string_agg(t::text,',' order by t::text) from social_posts t),(select string_agg(t::text,',' order by t::text) from social_revisions t),(select string_agg(t::text,',' order by t::text) from social_audit t),
 (select string_agg(t::text,',' order by t::text) from social_import_runs t),(select string_agg(t::text,',' order by t::text) from social_import_map t),(select string_agg(t::text,',' order by t::text) from social_workspaces t)))`);
const importObjects=(db:string)=>ok(db,`select (select count(*) from pg_class where relname in ('social_import_runs','social_import_map'))||'/'||(select count(*) from pg_proc where proname like 'social_import%')||'/'||(select count(*) from pg_trigger where tgname='social_import_approval_media')`);
const mutate=(sql:string,from:string,to:string)=>{if(!sql.includes(from))throw new Error('mutation needle not found: '+from.slice(0,50));return sql.replace(from,to);};

describe.skipIf(!URL_)('WP-SOCIAL-02 migration is safely repeatable (FOLLOPS_TEST_PG_URL)',()=>{
 afterAll(async()=>{for(const d of dbs)await run('postgres',`drop database if exists ${d} with (force)`);},120000);

 it('clean DB: studio then import applies; 3 reapplies leave the catalog identical and the data untouched',async()=>{
  const db=await createDb();const f0=await fingerprint(db);expect(await importObjects(db)).toBe('2/3/1');
  await ok(db,importSql(2));const d0=await dataHash(db);expect(await ok(db,'select count(*) from social_import_map')).toBe('4');
  for(let i=0;i<3;i++){await ok(db,MIG2);expect(await fingerprint(db)).toBe(f0);expect(await dataHash(db)).toBe(d0);}
  // the reapplied functions still work and are idempotent over existing mappings
  const again=await ok(db,importSql(2));expect(again).toContain('"unchanged": 4');
  expect(await ok(db,'select count(*) from social_import_map')).toBe('4');
 },120000);

 it('behaviour after reapply: RLS on, no policies, browser roles denied, service_role allowed, approval trigger blocks media-less approval',async()=>{
  const db=await createDb();await ok(db,MIG2);
  expect(await ok(db,`select relrowsecurity from pg_class where relname='social_import_map'`)).toBe('t');
  expect(await ok(db,`select count(*) from pg_policy where polrelid in ('public.social_import_runs'::regclass,'public.social_import_map'::regclass)`)).toBe('0');
  for(const role of ['anon','authenticated']){
   expect((await run(db,`set role ${role};select * from social_import_map`)).err).toContain('permission denied');
   expect((await run(db,`set role ${role};select social_import_status('${WS}','${MANAGER}')`)).err).toContain('permission denied');
  }
  expect(await ok(db,`set role service_role;select count(*) from social_import_map`)).toBe('0');
  const imp=JSON.parse((await ok(db,importSql(1))).split('\n').pop()!);const id=imp.results[0].draftId;
  const r=await run(db,`insert into social_approvals(post_id,version,fingerprint,actor_id,decision) select id,version,fingerprint,'${OWNER}','approved' from social_posts where id='${id}'`);
  expect(r.err).toContain('social_media_required');
  expect(await ok(db,`select social_import_status('${WS}','${MANAGER}')`.replace('select','set role service_role;select'))).toContain('items');
 },120000);

 it('compatible partial state is completed: functions/trigger/RLS/grants removed -> restored; empty tables removed -> recreated; rows kept',async()=>{
  const db=await createDb();const f0=await fingerprint(db);await ok(db,importSql(1));const d0=await dataHash(db);
  await ok(db,`drop trigger social_import_approval_media on social_approvals;drop function social_import_pack(uuid,uuid,jsonb);drop function social_import_status(uuid,uuid,text,uuid);drop function social_import_require_media();
   alter table social_import_map disable row level security;grant all on social_import_runs to anon,authenticated;`);
  await ok(db,MIG2);expect(await fingerprint(db)).toBe(f0);expect(await dataHash(db)).toBe(d0);
  // tables-only partial state (earlier run died before functions): fresh DB with only the two tables
  const db2=await createDb({migration:null});
  const tables=MIG2.slice(MIG2.indexOf('create table if not exists public.social_import_runs'),MIG2.indexOf('-- Shape verification'));
  await ok(db2,tables);expect(await importObjects(db2)).toBe('2/0/0');await ok(db2,MIG2);expect(await importObjects(db2)).toBe('2/3/1');
  const db3=await createDb();await ok(db3,'drop table social_import_map;drop table social_import_runs');await ok(db3,MIG2);expect(await importObjects(db3)).toBe('2/3/1');
 },120000);

 describe('incompatible pre-existing objects fail clearly and leave nothing partial',()=>{
  const cases:Array<[string,string,string]>=[
   ['runs table with a wrong column type',`create table social_import_runs(id uuid primary key,workspace_id uuid,request_id text,pack_id text,pack_version integer,actor_id uuid,counts jsonb,results jsonb,created_at timestamptz)`,'missing or different columns'],
   ['runs table lacking a column',`create table social_import_runs(id uuid primary key)`,'missing or different columns'],
   ['map name taken by a view',`create view social_import_map as select 1 a`,'not an ordinary table'],
   ['function name taken by a foreign function',`create function social_import_status(uuid,uuid,text,uuid) returns jsonb language sql as $$select '{}'::jsonb$$`,'not the content-pack importer function'],
   ['foreign trigger with our name',`create function pg_temp_x() returns trigger language plpgsql as $$ begin return new; end $$;create trigger social_import_approval_media before insert on social_approvals for each row execute function pg_temp_x()`,'social_import_approval_media already exists'],
  ];
  for(const [name,pre,msg] of cases)it(name,async()=>{
   const db=await createDb({migration:null});await ok(db,pre);
   const r=await run(db,MIG2);expect(r.code).not.toBe(0);expect(r.err).toContain('social_import_migration_incompatible');expect(r.err).toContain(msg);
   // single transaction: none of the objects this migration would have created exist
   expect(await ok(db,`select count(*) from pg_proc where proname in ('social_import_pack','social_import_require_media')`)).toBe('0');
   // a bad runs table stays as it was (not altered); the map table is never created by the failed attempt
   if(!name.startsWith('map'))expect(await ok(db,`select count(*) from pg_class where relkind='r' and relname='social_import_map'`)).toBe('0');
  },120000);
  it('map table with RLS policy / missing unique key / missing check / missing FK',async()=>{
   for(const [alter,msg] of [
    [`create policy p on social_import_map for select using(true)`,'has RLS policies'],
    [`alter table social_import_map drop constraint social_import_map_draft_id_key`,'unique constraint on (draft_id)'],
    [`alter table social_import_map drop constraint social_import_map_platform_check`,'lacks the expected check constraint (facebook)'],
    [`alter table social_import_map drop constraint social_import_map_draft_id_fkey`,'foreign key to public.social_posts'],
   ]){
    const db=await createDb();await ok(db,alter);const r=await run(db,MIG2);
    expect(r.code).not.toBe(0);expect(r.err).toContain('social_import_migration_incompatible');expect(r.err).toContain(msg);
   }
  },120000);
  it('rows in a compatible table are never touched even when the migration then fails elsewhere',async()=>{
   const db=await createDb();await ok(db,importSql(2));const d0=await dataHash(db);
   await ok(db,`drop function social_import_status(uuid,uuid,text,uuid);create function social_import_status(uuid,uuid,text,uuid) returns jsonb language sql as $$select '{}'::jsonb$$`);
   expect((await run(db,MIG2)).code).not.toBe(0);expect(await dataHash(db)).toBe(d0);
   expect(await ok(db,`select count(*) from pg_proc where proname='social_import_status' and prosrc like '%social_import_runs%'`)).toBe('0'); // foreign function not replaced
  },120000);
 });

 describe('missing prerequisites',()=>{
  it('no studio tables at all',async()=>{
   const db=await createDb({studio:false,migration:null});const r=await run(db,MIG2);
   expect(r.code).not.toBe(0);expect(r.err).toContain('social_import_migration_prerequisite_missing');expect(r.err).toContain('public.social_workspaces');expect(r.err).toContain('20261018000100_brightbean_content_studio.sql');
   expect(await importObjects(db)).toBe('0/0/0');
  },60000);
  it('studio table present but missing column / function',async()=>{
   let db=await createDb({migration:null});await ok(db,'alter table social_posts drop column fingerprint cascade');
   let r=await run(db,MIG2);expect(r.err).toContain('prerequisite_missing: column public.social_posts.fingerprint');expect(await importObjects(db)).toBe('0/0/0');
   db=await createDb({migration:null});await ok(db,'drop function social_require_actor(uuid,uuid,boolean) cascade');
   r=await run(db,MIG2);expect(r.err).toContain('prerequisite_missing: function public.social_require_actor');
  },60000);
 });

 describe('mutation proofs: each weakening is detected by a scenario above (mutant lets the bad state through)',()=>{
  const badRuns=`create table social_import_runs(id uuid primary key,workspace_id uuid,request_id text,pack_id text,pack_version integer,actor_id uuid,counts jsonb,results jsonb,created_at timestamptz)`;
  const foreignFn=`create function social_import_status(uuid,uuid,text,uuid) returns jsonb language sql as $$select '{}'::jsonb$$`;
  const control=async(pre:string,msg:string,studio=true)=>{const db=await createDb({migration:null,studio});if(pre)await ok(db,pre);const r=await run(db,MIG2);expect(r.code).not.toBe(0);expect(r.err).toContain(msg);};
  it('M1 no column verification: wrong-typed table is silently accepted',async()=>{
   await control(badRuns,'missing or different columns');
   const db=await createDb({migration:null});await ok(db,badRuns);const r=await run(db,mutate(MIG2,'cardinality(missing)>0','false'));
   expect(r.err).not.toContain('missing or different columns');expect(r.code).not.toBe(0); // fails later on key/check, but not at the column check
  },60000);
  it('M2 no policy check: a permissive policy on an existing table is accepted',async()=>{
   const pre=`create policy p on social_import_map for select using(true)`;const db=await createDb();await ok(db,pre);
   expect((await run(db,MIG2)).err).toContain('has RLS policies');
   expect((await run(db,mutate(MIG2,'exists(select 1 from pg_policy where polrelid=oid_)','false'))).code).toBe(0);
  },60000);
  it('M3 no function ownership check: a foreign same-named function is replaced',async()=>{
   await control(foreignFn,'not the content-pack importer function');
   const db=await createDb({migration:null});await ok(db,foreignFn);
   expect((await run(db,mutate(MIG2,"if f.lanname<>'plpgsql' or f.prosecdef or f.rt<>r.ret or position(r.marker in f.prosrc)=0 or f.proconfig is distinct from array['search_path=\"\"'] then","if false then"))).code).toBe(0);
   expect(await ok(db,`select count(*) from pg_proc where proname='social_import_status' and prosrc like '%social_import_runs%'`)).toBe('1'); // foreign function overwritten
  },60000);
  it('M4 no trigger verification: a foreign trigger with our name is accepted',async()=>{
   const pre=cases4();const db=await createDb({migration:null});await ok(db,pre);
   expect((await run(db,MIG2)).err).toContain('social_import_approval_media already exists');
   expect((await run(db,mutate(MIG2,"elsif tg.fn<>'public.social_import_require_media'","elsif false and tg.fn<>'public.social_import_require_media'"))).code).toBe(0);
  },60000);
  it('M5 no prerequisite check: the clear error is lost',async()=>{
   const db=await createDb({studio:false,migration:null});
   expect((await run(db,MIG2)).err).toContain('prerequisite_missing');
   const r=await run(db,mutate(MIG2,"if to_regclass('public.'||t) is null then","if false then"));
   expect(r.code).not.toBe(0);expect(r.err).not.toContain('apply 20261018000100');
  },60000);
  it('M6 plain CREATE TABLE instead of IF NOT EXISTS: reapply fails (not repeatable)',async()=>{
   const db=await createDb();expect((await run(db,MIG2)).code).toBe(0);
   const r=await run(db,mutate(MIG2,'create table if not exists public.social_import_runs','create table public.social_import_runs'));
   expect(r.code).not.toBe(0);expect(r.err).toContain('already exists');
  },60000);
  it('M7 plain CREATE FUNCTION instead of OR REPLACE: reapply fails',async()=>{
   const db=await createDb();const r=await run(db,mutate(MIG2,'create or replace function public.social_import_require_media()','create function public.social_import_require_media()'));
   expect(r.code).not.toBe(0);expect(r.err).toContain('already exists');
  },60000);
 });
});
function cases4(){return `create function pg_temp_x() returns trigger language plpgsql as $$ begin return new; end $$;create trigger social_import_approval_media before insert on social_approvals for each row execute function pg_temp_x()`;}
