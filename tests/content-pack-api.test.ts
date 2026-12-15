import {beforeAll,afterAll,beforeEach,afterEach,expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {inspectImage,sha256Hex} from '../src/lib/publishing/contentPack';
// The real handler runs against the real migrations in PGlite; only Supabase transport and the provider are stubbed.
const h=vi.hoisted(()=>({db:null as any,tokens:{} as Record<string,string>}));
vi.mock('@supabase/supabase-js',()=>({createClient:(_u:string,key:string)=>key==='anon'?{auth:{getUser:async(token:string)=>h.tokens[token]?{data:{user:{id:h.tokens[token]}},error:null}:{data:{user:null},error:{message:'bad'}}}}:{
 async rpc(name:string,args:any){const keys=Object.keys(args);const cast:any={p_input:'jsonb',p_workspace:'uuid',p_actor:'uuid',p_request:'uuid',p_pack:'text'};try{const r=await h.db.query(`select ${name}(${keys.map((k,i)=>`${k} => $${i+1}::${cast[k]||'text'}`).join(',')}) result`,keys.map(k=>k==='p_input'?JSON.stringify(args[k]):args[k]));return {data:r.rows[0].result,error:null};}catch(e:any){return {data:null,error:{message:e.message}};}},
 from(table:string){const f:[string,any][]=[];const chain:any={select:()=>chain,eq:(c:string,v:any)=>{f.push([c,v]);return chain;},maybeSingle:async()=>{if(!['user_profiles','social_memberships'].includes(table))return {data:null,error:{message:'unexpected table '+table}};const r=await h.db.query(`select * from ${table} where ${f.map(([c],i)=>`${c}=$${i+1}`).join(' and ')} limit 1`,f.map(x=>x[1]));return {data:r.rows[0]||null,error:null};}};return chain;}}}));
const ws='0b8f55a0-f110-4504-8e16-c9b6c79c5726',owner='11111111-1111-4111-8111-111111111111',manager='22222222-2222-4222-8222-222222222222',rep='33333333-3333-4333-8333-333333333333',stranger='44444444-4444-4444-8444-444444444444',ig='88f30d07-bdfb-43e7-80bd-7a3f47dda382',fb='99999999-9999-4999-8999-999999999999',foreign='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const dir='content/dhd-social-pilot-2026-10/',pack=JSON.parse(readFileSync(dir+'content-pack.json','utf8'));
let files:any[],handler:any,upstream:any;
const q=async(sql:string,a:any[]=[])=>(await h.db.query(sql,a)).rows;
const count=async(t:string)=>Number((await q(`select count(*) n from ${t}`))[0].n);
async function call(action:string,body?:any,query:any={},token='owner',method=body?'POST':'GET'){const res:any={code:200,headers:{},setHeader(k:string,v:any){this.headers[k]=v},status(c:number){this.code=c;return this},json(p:any){this.payload=p;return this}};await handler({method,query:{module:'publishing',action,...query},headers:{...(token?{authorization:'Bearer '+token}:{}),...(body?{'content-type':'application/json'}:{})},body},res);return res;}
const base=(over:any={})=>({manifest:pack,files,accountMap:{instagram:ig,facebook:fb},requestId:crypto.randomUUID(),...over});
const mutating=()=>upstream.mock.calls.filter((c:any)=>(c[1]?.method??'GET')!=='GET');
beforeAll(async()=>{
 files=[];for(const post of pack.posts){const bytes=new Uint8Array(readFileSync(dir+post.asset.path)),i=inspectImage(bytes);files.push({path:post.asset.path,name:post.asset.path.split('/').pop(),bytes:bytes.length,sha256:await sha256Hex(bytes),mime:i.mime,width:i.width,height:i.height,imageIssues:i.issues});}
 const db=new PGlite();h.db=db;await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create table user_profiles(id uuid primary key,role text not null,is_active boolean);create table contacts(id uuid primary key);create table deals(id uuid primary key);alter table user_profiles enable row level security;grant select on user_profiles,contacts,deals to service_role;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;');
 for(const f of ['20261018000100_brightbean_content_studio','20261213000100_social_content_pack_import'])await db.exec(readFileSync(`supabase/migrations/${f}.sql`,'utf8'));
 await db.query('insert into user_profiles values($1,$2,true),($3,$4,true),($5,$6,true),($7,$8,true)',[owner,'owner',manager,'manager',rep,'sales_rep',stranger,'manager']);
 await db.exec('set role service_role');await db.query("select social_command($1,$2,'initialize',$3::jsonb)",[ws,owner,JSON.stringify({accounts:[{id:ig,platform:'instagram'},{id:fb,platform:'facebook'}]})]);await db.query("select social_command($1,$2,'grant',$3::jsonb)",[ws,owner,JSON.stringify({actorId:manager})]);},120000);
afterAll(async()=>{await h.db?.close();});
beforeEach(async()=>{vi.resetModules();h.tokens={owner,manager,rep,stranger};
 for(const [k,v] of Object.entries({SUPABASE_PROJECT_URL:'https://synthetic.supabase.co',SUPABASE_ANON_KEY:'anon',SUPABASE_SECRET_KEY:'modern',BRIGHTBEAN_API_KEY:'synthetic',SOCIAL_PUBLISHING_WRITES_ENABLED:'true',SOCIAL_AI_ENABLED:'false'}))vi.stubEnv(k,v);
 const scope={workspace_id:ws,permissions:['create_posts','upload_media','publish_directly'],allowlisted_accounts:[{id:ig},{id:fb},{id:foreign}]};
 upstream=vi.fn(async(url:string)=>new Response(JSON.stringify(url.endsWith('/me/')?scope:url.endsWith('/accounts/')?{accounts:[{id:ig,platform:'instagram',account_name:'DHD IG',char_limit:2200,connection_status:'connected',requires_media:true},{id:fb,platform:'facebook',account_name:'DHD FB',char_limit:10000,connection_status:'connected'},{id:foreign,platform:'instagram',account_name:'Other IG',char_limit:2200,connection_status:'connected'}]}:{}),{status:200}));vi.stubGlobal('fetch',upstream);handler=(await import('../api/social')).default;});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});

it('denies unauthenticated, rep, non-member callers and wrong methods before any storage write',async()=>{
 const before=await count('social_import_map');
 expect((await call('import_commit',base(),{},'')).code).toBe(401);expect((await call('import_preview',base(),{},'bad-token')).code).toBe(401);
 expect((await call('import_commit',base(),{},'rep')).code).toBe(403);expect((await call('import_status',undefined,{},'rep')).code).toBe(403);
 const nonMember=await call('import_commit',base(),{},'stranger');expect(nonMember.code).toBe(403);expect(nonMember.payload.error).toMatch(/initialize|access/);
 expect((await call('import_commit',undefined,{},'owner','GET')).code).toBe(405);expect((await call('import_status',base(),{},'owner','POST')).code).toBe(405);
 expect(await count('social_import_map')).toBe(before);expect(mutating()).toEqual([]);
});
it('preview revalidates server-side and persists nothing: 12 rows, stale flagged, no provider mutation',async()=>{
 const posts=await count('social_posts'),r=await call('import_preview',base());expect(r.code).toBe(200);
 expect(r.payload.summary).toMatchObject({total:12,ready:12,blocked:0,stale:12});expect(r.payload.items.every((i:any)=>i.outcome==='new'&&i.account.id&&i.fingerprint&&i.caption&&i.alt)).toBe(true);expect(r.payload.items[0].proposedAt).toBe('2026-10-26T17:30:00.000Z');
 expect(await count('social_posts')).toBe(posts);expect(await count('social_import_map')).toBe(0);expect(await count('social_import_runs')).toBe(0);expect(mutating()).toEqual([]);expect(JSON.stringify(r.payload)).not.toMatch(/base64|lease_token/);
});
it('preview rejects forged client metadata: wrong SHA blocks only that post, unsafe manifest path blocks',async()=>{
 const bad=files.map((f,i)=>i===0?{...f,sha256:'0'.repeat(64)}:f);const r=await call('import_preview',base({files:bad}));expect(r.payload.summary).toMatchObject({ready:10,blocked:2});expect(r.payload.items.filter((i:any)=>i.blocked).every((i:any)=>/SHA-256/.test(i.reason))).toBe(true);
 const m=structuredClone(pack);m.posts[1].asset.path='../../etc/passwd.png';expect((await call('import_preview',base({manifest:m}))).payload.summary.blocked).toBe(2);
 const bad2=structuredClone(pack);bad2.schema_version='x';expect((await call('import_preview',base({manifest:bad2}))).code).toBe(400);
 const dup=structuredClone(pack);dup.posts[1].variants[0].id=dup.posts[0].variants[0].id;expect((await call('import_preview',base({manifest:dup}))).code).toBe(400);
});
it('commit creates twelve incomplete drafts; re-import and replays return the same twelve; zero provider mutation with writes enabled',async()=>{
 const first=await call('import_commit',base());expect(first.code).toBe(200);expect(first.payload.counts).toMatchObject({created:12,blocked:0});
 const ids=first.payload.results.map((x:any)=>x.draftId),posts=await count('social_posts');expect(new Set(ids).size).toBe(12);
 const drafts=await q('select p.* from social_posts p join social_import_map m on m.draft_id=p.id');expect(drafts).toHaveLength(12);expect(drafts.every((d:any)=>d.state==='draft'&&d.scheduled_at===null&&d.snapshot.media.length===0)).toBe(true);
 expect(drafts.some((d:any)=>d.snapshot.caption.includes('Your team should look like your team'))).toBe(true);expect((await q("select asset from social_import_map where variant_id='DHD-PILOT-001-IG'"))[0].asset.alt).toMatch(/Concept mockup/);
 const again=await call('import_commit',base());expect(again.payload.counts).toMatchObject({unchanged:12,created:0});expect(again.payload.results.map((x:any)=>x.draftId)).toEqual(ids);
 const requestId=crypto.randomUUID();const [x,y]=await Promise.all([call('import_commit',base({requestId})),call('import_commit',base({requestId}))]);expect(x.payload.results.map((r:any)=>r.draftId)).toEqual(ids);expect(y.payload.results.map((r:any)=>r.draftId)).toEqual(ids);expect(await count('social_posts')).toBe(posts);
 expect(mutating()).toEqual([]);expect(await count('social_approvals')).toBe(0);expect(await count('social_operations')).toBe(0);
 const status=await call('import_status',undefined,{packId:pack.pack_id});expect(status.code).toBe(200);expect(status.payload.items).toHaveLength(12);expect(status.payload.items.every((i:any)=>i.mediaCount===0&&i.state==='draft')).toBe(true);
 const manager12=await call('import_status',undefined,{packId:pack.pack_id},'manager');expect(manager12.payload.items).toHaveLength(12);
 expect((await call('import_status',undefined,{packId:'../x'})).code).toBe(400);
});
it('status by request id resolves a timed-out commit without a second write',async()=>{
 const requestId=crypto.randomUUID();const m=structuredClone(pack);m.pack_id='timeout-pack';const committed=await call('import_commit',base({manifest:m,requestId}));expect(committed.payload.counts.created).toBe(12);
 const s=await call('import_status',undefined,{packId:'timeout-pack',requestId});expect(s.payload.run.counts.created).toBe(12);expect(s.payload.run.results).toHaveLength(12);expect(s.payload.items).toHaveLength(12);
});
it('missing account mapping blocks that variant with a clear reason; other variants still import',async()=>{
 const m=structuredClone(pack);m.pack_id='partial-pack';const r=await call('import_commit',base({manifest:m,accountMap:{facebook:fb}}));expect(r.payload.counts).toMatchObject({created:6,blocked:6});
 const blocked=r.payload.results.filter((x:any)=>x.status==='blocked');expect(blocked.every((x:any)=>/Map an accessible instagram account/.test(x.reason))).toBe(true);
 const p=await call('import_preview',base({manifest:m,accountMap:{facebook:fb}}));expect(p.payload.items.filter((i:any)=>i.outcome==='unchanged')).toHaveLength(6);expect(p.payload.items.filter((i:any)=>i.outcome==='blocked')).toHaveLength(6);
});
it('rejects unauthorised or wrong-platform accounts and accounts outside the workspace',async()=>{
 const m=structuredClone(pack);m.pack_id='denied-pack';const before=await count('social_import_map');
 expect((await call('import_commit',base({manifest:m,accountMap:{instagram:'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',facebook:fb}}))).code).toBe(403);
 expect((await call('import_commit',base({manifest:m,accountMap:{instagram:fb,facebook:fb}}))).code).toBe(403);expect((await call('import_preview',base({manifest:m,accountMap:{instagram:'nope'}}))).code).toBe(400);
 const outside=await call('import_commit',base({manifest:m,accountMap:{instagram:foreign,facebook:fb}}));expect(outside.payload.counts).toMatchObject({created:6,blocked:6});expect(outside.payload.results.find((x:any)=>x.status==='blocked').code).toBe('account_denied');
 expect(await count('social_import_map')).toBe(before+6);expect(mutating()).toEqual([]);
});
it('changed pack: preview shows a diff, commit needs confirmation and the revision from the preview (CAS)',async()=>{
 const m=structuredClone(pack);m.pack_id='diff-pack';await call('import_commit',base({manifest:m}));
 const v2=structuredClone(m);v2.pack_version=2;v2.posts[0].variants[0].caption='Revised caption v2';
 const p=await call('import_preview',base({manifest:v2}));const changed=p.payload.items.filter((i:any)=>i.outcome==='changed');expect(changed).toHaveLength(1);expect(changed[0].diff).toEqual([{field:'caption',before:expect.stringContaining('Your team'),after:'Revised caption v2'}]);expect(changed[0].existing.version).toBe(1);
 const none=await call('import_commit',base({manifest:v2}));expect(none.payload.counts).toMatchObject({conflict:1,unchanged:11});expect(none.payload.results.find((r:any)=>r.status==='conflict').code).toBe('update_not_confirmed');
 const key=changed[0].key,ok=await call('import_commit',base({manifest:v2,confirm:{[key]:1}}));expect(ok.payload.counts).toMatchObject({updated:1,unchanged:11});expect(ok.payload.results.find((r:any)=>r.status==='updated').version).toBe(2);
 const again=await call('import_commit',base({manifest:v2,confirm:{[key]:1}}));expect(again.payload.counts).toMatchObject({unchanged:12});
});
it('imported drafts cannot be approved while media is empty, through the real command path',async()=>{
 const m=structuredClone(pack);m.pack_id='approve-pack';const r=await call('import_commit',base({manifest:m}));const draft=r.payload.results[0];
 const approve=await call('approve',{id:draft.draftId,version:1});expect(approve.code).toBe(409);expect(approve.payload.error).toMatch(/Attach verified media/);expect(await count('social_approvals')).toBe(0);expect(mutating()).toEqual([]);
});
