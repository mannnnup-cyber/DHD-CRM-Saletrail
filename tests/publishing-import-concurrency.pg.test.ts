import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
// Real multi-connection concurrency proof for the WP-SOCIAL-02 importer (social_import_pack).
// Runs ONLY when FOLLOPS_TEST_PG_URL points at a disposable local PostgreSQL superuser connection
// (e.g. postgres://postgres@127.0.0.1:54329/postgres). Skipped otherwise, so default `vitest run` and CI are unaffected.
// Every call is a SEPARATE `psql` OS process = separate backend connection (no pg driver dependency is added).
// A session advisory-lock barrier holds all workers until N are blocked, then releases them at once.
// Throwaway databases are created per scenario group and dropped afterwards; the committed migrations are never modified:
// mutation proofs apply string mutations to an in-memory COPY of the SQL.
const URL_=process.env.FOLLOPS_TEST_PG_URL;
const WS='0b8f55a0-f110-4504-8e16-c9b6c79c5726',OWNER='11111111-1111-4111-8111-111111111111',MANAGER='22222222-2222-4222-8222-222222222222',IG='88f30d07-bdfb-43e7-80bd-7a3f47dda382',FB='99999999-9999-4999-8999-999999999999';
const MIG1=readFileSync('supabase/migrations/20261018000100_brightbean_content_studio.sql','utf8'),MIG2=readFileSync('supabase/migrations/20261213000100_social_content_pack_import.sql','utf8');
const LOCK='perform pg_advisory_xact_lock(hashtextextended(p_workspace::text||\':import:\'||v_pack,0));',CONFLICT=' on conflict(workspace_id,pack_id,post_id,variant_id) do nothing',DRAFTLOCK='perform pg_advisory_xact_lock(hashtextextended(m.draft_id::text,0));';
const mutate=(sql:string,...needles:string[])=>needles.reduce((s,n)=>{if(!s.includes(n))throw new Error('mutation needle not found: '+n.slice(0,40));return s.replace(n,'');},sql);
export const MUTATIONS:Record<string,string>={none:MIG2,noPackLock:mutate(MIG2,LOCK),noOnConflict:mutate(MIG2,CONFLICT),noPackLockNoOnConflict:mutate(MIG2,LOCK,CONFLICT),noDraftLock:mutate(MIG2,DRAFTLOCK)};

const urlFor=(db:string)=>{const u=new URL(URL_!);u.pathname='/'+db;return u.toString();};
type Res={code:number|null;out:string;err:string};
const psql=(url:string,sql:string):Promise<Res>=>new Promise(resolve=>{
 const c=spawn('psql',[url,'-X','-q','-A','-t','-v','ON_ERROR_STOP=1','-f','-']);let out='',err='';
 c.stdout.on('data',d=>out+=d);c.stderr.on('data',d=>err+=d);c.on('close',code=>resolve({code,out,err}));c.stdin.end(sql);
});
const rows=async(db:string,sql:string)=>(await psql(urlFor(db),sql)).out.trim().split('\n').filter(Boolean);
const scalar=async(db:string,sql:string)=>{const r=await psql(urlFor(db),sql);if(r.code!==0)throw new Error(r.err);return r.out.trim();};
const sha=(n:number)=>n.toString(16).padStart(64,'0');
const item=(i:number,platform:'instagram'|'facebook',extra:any={})=>({postId:`P${i}`,variantId:`P${i}-${platform==='instagram'?'IG':'FB'}`,platform,accountId:platform==='instagram'?IG:FB,caption:`Caption ${i} ${platform}`,firstComment:'',fingerprint:sha(i*2+(platform==='instagram'?0:1)+1),proposedAt:'2026-10-26T17:30:00.000Z',asset:{path:`assets/${i}.jpg`,mime:'image/jpeg',bytes:1000,width:1000,height:1000,sha256:sha(900+i),alt:'Alt text'},...extra});
export const twelve=(mut:(i:any)=>any=x=>x)=>[1,2,3,4,5,6].flatMap(i=>[item(i,'instagram'),item(i,'facebook')]).map(mut);
const importSql=(items:any[],pack:string,requestId:string,version=1)=>`select social_import_pack('${WS}','${MANAGER}',$j$${JSON.stringify({packId:pack,packVersion:version,requestId,items})}$j$::jsonb);`;
const saveSql=(id:string,version:number,caption:string)=>`select social_command('${WS}','${MANAGER}','save',$j$${JSON.stringify({id,version,caption,firstComment:'',accounts:[{id:FB,platform:'facebook'}],mediaIds:[],scheduledAt:null})}$j$::jsonb);`;

let dbSeq=0;
async function createDb(mutation:string){
 const name=`follops_imp_${process.pid}_${Date.now()}_${++dbSeq}`;
 const admin=urlFor('postgres');let r=await psql(admin,`create database ${name}`);if(r.code!==0)throw new Error(r.err);
 const boot=`do $$ declare r text; begin foreach r in array array['anon','authenticated'] loop if not exists(select from pg_roles where rolname=r) then execute format('create role %I',r); end if; end loop;
  if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; end if; end $$;
  create table user_profiles(id uuid primary key,role text not null check(role in ('owner','manager','sales_rep')),is_active boolean);create table contacts(id uuid primary key);create table deals(id uuid primary key);
  alter table user_profiles enable row level security;grant select on user_profiles,contacts,deals to service_role;
  alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;`;
 const seed=`insert into user_profiles values('${OWNER}','owner',true),('${MANAGER}','manager',true);set role service_role;
  select social_command('${WS}','${OWNER}','initialize',$j$${JSON.stringify({accounts:[{id:IG,platform:'instagram'},{id:FB,platform:'facebook'}]})}$j$::jsonb);
  select social_command('${WS}','${OWNER}','grant','{"actorId":"${MANAGER}"}'::jsonb);`;
 r=await psql(urlFor(name),[boot,MIG1,MUTATIONS[mutation],seed].join('\n'));if(r.code!==0)throw new Error('setup failed: '+r.err);
 return name;
}
const dropDb=(name:string)=>psql(urlFor('postgres'),`drop database if exists ${name} with (force)`);

type Call={ok:boolean;json?:any;err?:string};
/** Runs each SQL in its own psql process/connection; all are released together by an advisory-lock barrier. */
async function concurrently(db:string,calls:string[]):Promise<Call[]>{
 const cls=1000+Math.floor(Math.random()*1e6);
 const ctl=spawn('psql',[urlFor(db),'-X','-q','-A','-t']);let ctlOut='';ctl.stdout.on('data',d=>ctlOut+=d);
 ctl.stdin.write(`select pg_advisory_lock(${cls},1);select 'LOCKED';\n`);
 for(let i=0;i<200&&!ctlOut.includes('LOCKED');i++)await new Promise(r=>setTimeout(r,25));
 expect(ctlOut).toContain('LOCKED');
 const pending=calls.map(sql=>psql(urlFor(db),`begin;set local role service_role;select pg_advisory_xact_lock_shared(${cls},1);\n${sql}\ncommit;`));
 let waiting=0;
 for(let i=0;i<400&&waiting<calls.length;i++){await new Promise(r=>setTimeout(r,25));waiting=Number(await scalar(db,`select count(*) from pg_locks where locktype='advisory' and classid=${cls} and not granted`));}
 expect(waiting).toBe(calls.length); // every worker is a distinct backend, all blocked on the barrier right before the call
 ctl.stdin.end(`select pg_advisory_unlock(${cls},1);\n`);
 return (await Promise.all(pending)).map(r=>{
  if(r.code!==0)return {ok:false,err:r.err.trim()};
  const last=r.out.trim().split('\n').filter(Boolean).pop()!;try{return {ok:true,json:JSON.parse(last)};}catch{return {ok:true,json:last};}
 });
}
const serial=async(db:string,sql:string)=>{const r=await psql(urlFor(db),`set role service_role;\n${sql}`);if(r.code!==0)throw new Error(r.err);return JSON.parse(r.out.trim().split('\n').filter(Boolean).pop()!);};
const uuid=()=>crypto.randomUUID();
const q=(db:string,sql:string)=>scalar(db,sql);

export type Metrics={errors:string[];posts:number;maps:number;runs:number;distinctDraftIds:number;callersAgree:boolean;orphanPosts:number;callerCounts:string[]};
/** Scenario 1/2: N simultaneous identical 12-variant imports. */
export async function identicalImports(db:string,n:number,sameRequest:boolean,pack:string):Promise<Metrics>{
 const rid=uuid(),res=await concurrently(db,Array.from({length:n},()=>importSql(twelve(),pack,sameRequest?rid:uuid())));
 const okJson=res.filter(r=>r.ok&&typeof r.json==='object').map(r=>r.json);
 const idSets=okJson.map(j=>j.results.map((x:any)=>x.draftId).join(','));
 return {errors:res.filter(r=>!r.ok).map(r=>r.err!),posts:Number(await q(db,'select count(*) from social_posts')),maps:Number(await q(db,`select count(*) from social_import_map where pack_id='${pack}'`)),
  runs:Number(await q(db,`select count(*) from social_import_runs where pack_id='${pack}'`)),distinctDraftIds:new Set(idSets.flatMap(s=>s.split(','))).size,callersAgree:new Set(idSets).size===1&&okJson.length===n,
  orphanPosts:Number(await q(db,'select count(*) from social_posts p where not exists(select 1 from social_import_map m where m.draft_id=p.id)')),callerCounts:okJson.map(j=>JSON.stringify(j.counts))};
}

const SCENARIOS=[16,8];
describe.skipIf(!URL_)('importer under real multi-connection concurrency (FOLLOPS_TEST_PG_URL)',()=>{
 const dbs:string[]=[];let db:string;
 beforeAll(async()=>{db=await createDb('none');dbs.push(db);},120000);
 afterAll(async()=>{for(const d of dbs)await dropDb(d);},120000);

 for(const n of SCENARIOS){
  it(`(1) ${n} simultaneous identical imports, distinct request ids -> exactly 12 posts/12 map rows, same draft ids, no errors`,async()=>{
   const m=await identicalImports(db,n,false,`c1-${n}`);console.log('case1',n,JSON.stringify(m));
   expect(m.errors).toEqual([]);expect(m.maps).toBe(12);expect(m.distinctDraftIds).toBe(12);expect(m.callersAgree).toBe(true);expect(m.runs).toBe(n);expect(m.orphanPosts).toBe(0);
   expect(Number(await q(db,`select count(*) from social_posts p join social_import_map m on m.draft_id=p.id where m.pack_id='c1-${n}'`))).toBe(12);
   const created=m.callerCounts.filter(c=>JSON.parse(c).created===12).length;expect(created).toBe(1); // exactly one caller created; all others saw unchanged
  },120000);
  it(`(2) ${n} simultaneous identical imports, SAME request id -> one run, replays for the rest`,async()=>{
   const m=await identicalImports(db,n,true,`c2-${n}`);console.log('case2',n,JSON.stringify(m));
   expect(m.errors).toEqual([]);expect(m.maps).toBe(12);expect(m.distinctDraftIds).toBe(12);expect(m.callersAgree).toBe(true);expect(m.runs).toBe(1);expect(m.orphanPosts).toBe(0);
  },120000);
 }

 it('(3a) two connections apply DIFFERENT changed content with CAS baseVersion 1 -> exactly one wins, loser gets revision_changed',async()=>{
  const pack='c3a',first=await serial(db,importSql(twelve(),pack,uuid()));const target=first.results[0];
  const change=(c:string,fp:number)=>twelve(i=>i.postId==='P1'&&i.platform==='instagram'?{...i,caption:c,fingerprint:sha(fp),confirmUpdate:true,baseVersion:1}:i);
  const res=await concurrently(db,[importSql(change('Change A',7001),pack,uuid(),2),importSql(change('Change B',7002),pack,uuid(),2)]);
  console.log('case3a',JSON.stringify(res.map(r=>r.ok?r.json.results[0]:r.err)));
  expect(res.every(r=>r.ok)).toBe(true);const st=res.map(r=>r.json.results.find((x:any)=>x.postId==='P1'&&x.variantId==='P1-IG').status).sort();
  expect(st).toEqual(['conflict','updated']);
  const loser=res.map(r=>r.json.results[0]).find(x=>x.status==='conflict');expect(loser.code).toBe('revision_changed');
  expect(await q(db,`select version from social_posts where id='${target.draftId}'`)).toBe('2');expect(await q(db,`select count(*) from social_revisions where post_id='${target.draftId}'`)).toBe('2');
 },120000);
 it('(3b) two connections apply the IDENTICAL change -> one updated, the other unchanged, version bumped once',async()=>{
  const pack='c3b',first=await serial(db,importSql(twelve(),pack,uuid()));const target=first.results[0];
  const change=twelve(i=>i.postId==='P1'&&i.platform==='instagram'?{...i,caption:'Same change',fingerprint:sha(7100),confirmUpdate:true,baseVersion:1}:i);
  const res=await concurrently(db,[importSql(change,pack,uuid(),2),importSql(change,pack,uuid(),2)]);
  expect(res.every(r=>r.ok)).toBe(true);const st=res.map(r=>r.json.results.find((x:any)=>x.postId==='P1'&&x.variantId==='P1-IG').status).sort();
  expect(st).toEqual(['unchanged','updated']);expect(await q(db,`select version from social_posts where id='${target.draftId}'`)).toBe('2');
 },120000);

 it('(4) import vs manual edit of the same draft -> a human edit is never silently overwritten (10 rounds)',async()=>{
  const outcomes={editFirst:0,importFirst:0};
  for(let r=0;r<10;r++){
   const pack=`c4-${r}`,one=[item(1,'facebook')],first=await serial(db,importSql(one,pack,uuid())),id=first.results[0].draftId;
   const imp=importSql([{...one[0],caption:'Pack change',fingerprint:sha(8000+r),confirmUpdate:true,baseVersion:1}],pack,uuid(),2);
   const res=await concurrently(db,[imp,saveSql(id,1,'Human edit')]);
   const [i,e]=res;const caption=await q(db,`select snapshot->>'caption' from social_posts where id='${id}'`);const ver=await q(db,`select version from social_posts where id='${id}'`);
   if(e.ok){ // the edit committed: it must be the visible content and the import must have been refused
    expect(i.ok).toBe(true);expect(i.json.results[0].status).toBe('conflict');expect(i.json.results[0].code).toBe('draft_edited');expect(caption).toBe('Human edit');expect(ver).toBe('2');outcomes.editFirst++;
   }else{ // import committed first: the stale human edit is rejected loudly, never merged silently
    expect(e.err).toContain('social_revision_conflict');expect(i.ok).toBe(true);expect(i.json.results[0].status).toBe('updated');expect(caption).toBe('Pack change');expect(ver).toBe('2');outcomes.importFirst++;
   }
   expect(await q(db,`select count(*) from social_revisions where post_id='${id}'`)).toBe('2');
  }
  console.log('case4',JSON.stringify(outcomes));
 },180000);

 describe('mutation proofs (scratch copies of the SQL, committed migration untouched)',()=>{
  const failing=(m:Metrics)=>m.errors.length>0||m.posts!==12||m.maps!==12||m.runs!==16||m.orphanPosts>0||!m.callersAgree;
  const run=async(mut:string,sameRequest:boolean)=>{const d=await createDb(mut);dbs.push(d);const m=await identicalImports(d,16,sameRequest,'mut');console.log('mutation',mut,sameRequest?'same-request':'distinct-requests',JSON.stringify({...m,errors:m.errors.map(e=>e.split('\n')[0].slice(0,140))}));return m;};
  it('control: unmutated copy passes the same scenario',async()=>{expect(failing(await run('none',false))).toBe(false);},120000);
  it('removing BOTH the pack advisory lock and the ON CONFLICT cleanup is detected (distinct request ids)',async()=>{expect(failing(await run('noPackLockNoOnConflict',false))).toBe(true);},120000);
  it('removing the pack advisory lock is detected with the same request id (run unique violation / duplicate work)',async()=>{const m=await run('noPackLock',true);expect(m.errors.length>0||m.runs!==1).toBe(true);},120000);
  it('removing ONLY ON CONFLICT is NOT detectable: the pack lock serialises racers, so that cleanup is unreachable defence-in-depth',async()=>{expect(failing(await run('noOnConflict',false))).toBe(false);},120000);
  it('removing ONLY the pack lock (distinct request ids) is absorbed by ON CONFLICT cleanup for map rows; both guards must be removed to break it',async()=>{expect(failing(await run('noPackLock',false))).toBe(false);},120000);
  it('removing ONLY the per-draft advisory lock is NOT detectable: row lock FOR UPDATE on the draft still gives exactly one CAS winner',async()=>{
   const d=await createDb('noDraftLock');dbs.push(d);const pack='x',first=await serial(d,importSql([item(1,'facebook')],pack,uuid())),id=first.results[0].draftId;
   const res=await concurrently(d,[importSql([{...item(1,'facebook'),caption:'A',fingerprint:sha(7001),confirmUpdate:true,baseVersion:1}],pack,uuid(),2),importSql([{...item(1,'facebook'),caption:'B',fingerprint:sha(7002),confirmUpdate:true,baseVersion:1}],pack,uuid(),2)]);
   expect(res.map(r=>r.ok?r.json.results[0].status:r.err).sort()).toEqual(['conflict','updated']);expect(await q(d,`select version from social_posts where id='${id}'`)).toBe('2');
  },120000);
 });
});
