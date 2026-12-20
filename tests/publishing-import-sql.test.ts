import {beforeAll,afterAll,expect,it} from 'vitest';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
// Executes the REAL migrations in PGlite. PGlite serialises statements on one connection, so the
// Promise.all test proves the transactional result (and the pack lock/ON CONFLICT logic), not OS-level parallelism.
const workspace='0b8f55a0-f110-4504-8e16-c9b6c79c5726',other='0c8f55a0-f110-4504-8e16-c9b6c79c5727',owner='11111111-1111-4111-8111-111111111111',manager='22222222-2222-4222-8222-222222222222',outsider='33333333-3333-4333-8333-333333333333',rep='44444444-4444-4444-8444-444444444444',otherManager='55555555-5555-4555-8555-555555555555',ig='88f30d07-bdfb-43e7-80bd-7a3f47dda382',fb='99999999-9999-4999-8999-999999999999';
let db:PGlite;
const query=async(sql:string,args:any[]=[])=>(await db.query<any>(sql,args)).rows;
const sha=(n:number)=>n.toString(16).padStart(64,'0');
const uuid=()=>crypto.randomUUID();
const item=(i:number,platform:'instagram'|'facebook',extra:any={})=>({postId:`P${i}`,variantId:`P${i}-${platform==='instagram'?'IG':'FB'}`,platform,accountId:platform==='instagram'?ig:fb,caption:`Caption ${i} ${platform}`,firstComment:'',fingerprint:sha(i*2+(platform==='instagram'?0:1)+1),proposedAt:'2026-10-26T17:30:00.000Z',asset:{path:`assets/${i}.jpg`,mime:'image/jpeg',bytes:1000,width:1000,height:1000,sha256:sha(900+i),alt:'Alt text'},...extra});
const twelve=(mut:(i:any)=>any=x=>x)=>[1,2,3,4,5,6].flatMap(i=>[item(i,'instagram'),item(i,'facebook')]).map(mut);
const importPack=async(items:any[],opts:{actor?:string;ws?:string;requestId?:string;pack?:string;version?:number}={})=>(await query('select social_import_pack($1,$2,$3::jsonb) result',[opts.ws||workspace,opts.actor||manager,JSON.stringify({packId:opts.pack||'pack-a',packVersion:opts.version||1,requestId:opts.requestId||uuid(),items})]))[0].result;
const status=async(actor=manager,pack:string|null='pack-a',request:string|null=null,ws=workspace)=>(await query('select social_import_status($1,$2,$3,$4) result',[ws,actor,pack,request]))[0].result;
const command=async(actor:string,action:string,input:any,ws=workspace)=>(await query('select social_command($1,$2,$3,$4::jsonb) result',[ws,actor,action,JSON.stringify(input)]))[0].result;
const count=async(table:string)=>Number((await query(`select count(*) n from ${table}`))[0].n);
const asAdmin=async<T>(fn:()=>Promise<T>)=>{await db.exec('reset role');try{return await fn();}finally{await db.exec('set role service_role');}};
let n=0;const fresh=()=>`pack-${++n}`;
beforeAll(async()=>{db=new PGlite();await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create table user_profiles(id uuid primary key,role text not null check(role in (\'owner\',\'manager\',\'sales_rep\')),is_active boolean);create table contacts(id uuid primary key);create table deals(id uuid primary key);alter table user_profiles enable row level security;grant select on user_profiles,contacts,deals to service_role;alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;');
 await db.exec(readFileSync('supabase/migrations/20261018000100_brightbean_content_studio.sql','utf8'));await db.exec(readFileSync('supabase/migrations/20261213000100_social_content_pack_import.sql','utf8'));
 await query('insert into user_profiles values($1,$2,true),($3,$4,true),($5,$6,true),($7,$8,true),($9,$10,true)',[owner,'owner',manager,'manager',outsider,'owner',rep,'sales_rep',otherManager,'manager']);
 await query("insert into social_workspaces(id,name,accounts) values($1,'Other workspace',$2::jsonb)",[other,JSON.stringify([{id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',platform:'instagram'}])]);await query('insert into social_memberships(workspace_id,actor_id) values($1,$2)',[other,otherManager]);
 await db.exec('set role service_role');await command(owner,'initialize',{accounts:[{id:ig,platform:'instagram'},{id:fb,platform:'facebook'}]});await command(owner,'grant',{actorId:manager});},120000);
afterAll(async()=>{await db?.close();});

it('is additive and hardened: RLS, no browser access, invoker functions with empty search_path',async()=>{
 const tables=await query("select relname,relrowsecurity,has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE') a,has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE') b from pg_class where relnamespace='public'::regnamespace and relname in ('social_import_map','social_import_runs')");
 expect(tables).toHaveLength(2);expect(tables.every(t=>t.relrowsecurity&&!t.a&&!t.b)).toBe(true);
 expect(await query("select 1 from pg_policies where tablename in ('social_import_map','social_import_runs')")).toHaveLength(0);
 const fns=await query("select prosecdef,proconfig,has_function_privilege('anon',oid,'EXECUTE') a,has_function_privilege('authenticated',oid,'EXECUTE') b,has_function_privilege('service_role',oid,'EXECUTE') s,proname from pg_proc where proname in ('social_import_pack','social_import_status','social_import_require_media')");
 expect(fns).toHaveLength(3);expect(fns.every(f=>!f.prosecdef&&f.proconfig.includes('search_path=""')&&!f.a&&!f.b)).toBe(true);expect(fns.filter(f=>f.s).map(f=>f.proname)).toEqual(expect.arrayContaining(['social_import_pack','social_import_status']));
 await db.exec('reset role;set role authenticated');try{await expect(query('select * from social_import_map')).rejects.toThrow();await expect(query("select social_import_pack($1,$2,'{}')",[workspace,manager])).rejects.toThrow('permission');}finally{await db.exec('reset role;set role service_role');}
});
it('imports twelve drafts with no media, no approval, no schedule; identical re-import returns the same twelve',async()=>{
 const pack=fresh(),before=await count('social_posts');const first=await importPack(twelve(),{pack});
 expect(first.counts).toMatchObject({created:12,unchanged:0,conflict:0,blocked:0});expect(await count('social_posts')-before).toBe(12);
 const ids=first.results.map((r:any)=>r.draftId);expect(new Set(ids).size).toBe(12);
 const rows=await query("select p.* from social_posts p join social_import_map m on m.draft_id=p.id where m.pack_id=$1",[pack]);expect(rows).toHaveLength(12);
 expect(rows.every(r=>r.state==='draft'&&r.version===1&&r.scheduled_at===null&&r.snapshot.media.length===0&&r.snapshot.accounts.length===1)).toBe(true);
 expect(await query('select 1 from social_approvals a join social_import_map m on m.draft_id=a.post_id where m.pack_id=$1',[pack])).toHaveLength(0);expect(await query('select 1 from social_operations o join social_import_map m on m.draft_id=o.post_id where m.pack_id=$1',[pack])).toHaveLength(0);
 const second=await importPack(twelve(),{pack});expect(second.counts).toMatchObject({created:0,unchanged:12});expect(second.results.map((r:any)=>r.draftId)).toEqual(ids);expect(second.results.every((r:any)=>r.version===1)).toBe(true);expect(await count('social_posts')-before).toBe(12);
 const map=await query('select asset,proposed_at from social_import_map where pack_id=$1 limit 1',[pack]);expect(map[0].asset.alt).toBe('Alt text');expect(JSON.stringify(map[0].asset)).not.toMatch(/base64/);
 expect(await query('select 1 from social_audit where event=$1 and details->>$2=$3',['content_pack_draft_created','packId',pack])).toHaveLength(12);
});
it('concurrent identical imports (Promise.all) yield exactly twelve drafts and identical ids',async()=>{
 const pack=fresh(),before=await count('social_posts');const [a,b]=await Promise.all([importPack(twelve(),{pack}),importPack(twelve(),{pack})]);
 expect(await count('social_posts')-before).toBe(12);expect(a.results.map((r:any)=>r.draftId)).toEqual(b.results.map((r:any)=>r.draftId));
 expect([a.counts.created,b.counts.created].sort()).toEqual([0,12]);expect(await count('social_revisions')).toBeGreaterThanOrEqual(12);
 expect(await query('select count(*)::int n from social_import_map where pack_id=$1',[pack])).toEqual([{n:12}]);
});
it('replays an identical request id exactly (timeout retry) and rejects its reuse for another pack',async()=>{
 const pack=fresh(),requestId=uuid();const a=await importPack(twelve(),{pack,requestId});const b=await importPack(twelve(),{pack,requestId});expect(b.replayed).toBe(true);expect(b.results).toEqual(a.results);
 await expect(importPack(twelve(),{pack:fresh(),requestId})).rejects.toThrow('identity');
});
it('timeout recovery: import status is read-only and reports mapping state by pack and by request id',async()=>{
 const pack=fresh(),requestId=uuid();await importPack(twelve(),{pack,requestId});
 const tables=['social_posts','social_revisions','social_import_map','social_import_runs','social_audit'];const snapshot=async()=>Promise.all(tables.map(count));const before=await snapshot();
 const s=await status(manager,pack,requestId);expect(await snapshot()).toEqual(before);
 expect(s.items).toHaveLength(12);expect(s.items.every((i:any)=>i.state==='draft'&&i.mediaCount===0&&i.edited===false&&i.asset.sha256)).toBe(true);expect(s.run.counts.created).toBe(12);expect(s.run.results).toHaveLength(12);expect(s.runs[0].packId).toBe(pack);
 expect((await status(manager,pack,uuid())).run).toBeNull();expect((await status(manager,null)).items.length).toBeGreaterThanOrEqual(12);
});
it('changed item: unconfirmed import returns a conflict, confirmed update uses compare-and-swap and a new revision',async()=>{
 const pack=fresh(),first=await importPack(twelve(),{pack}),target=first.results[0];
 const changed=twelve(i=>i.variantId===target.variantId?{...i,caption:'Changed caption',fingerprint:sha(777)}:i);
 const pre=await importPack(changed,{pack});expect(pre.counts).toMatchObject({unchanged:11,conflict:1});expect(pre.results.find((r:any)=>r.variantId===target.variantId)).toMatchObject({status:'conflict',code:'update_not_confirmed',draftId:target.draftId,version:1});
 const stale=await importPack(twelve(i=>i.variantId===target.variantId?{...i,caption:'Changed caption',fingerprint:sha(777),confirmUpdate:true,baseVersion:9}:i),{pack});expect(stale.results.find((r:any)=>r.variantId===target.variantId)).toMatchObject({status:'conflict',code:'revision_changed'});
 const ok=await importPack(twelve(i=>i.variantId===target.variantId?{...i,caption:'Changed caption',fingerprint:sha(777),confirmUpdate:true,baseVersion:1}:i),{pack});
 expect(ok.counts).toMatchObject({updated:1,unchanged:11});expect(ok.results.find((r:any)=>r.variantId===target.variantId)).toMatchObject({status:'updated',draftId:target.draftId,version:2});
 const post=(await query('select * from social_posts where id=$1',[target.draftId]))[0];expect(post.snapshot.caption).toBe('Changed caption');expect(post.state).toBe('draft');expect(await query('select 1 from social_revisions where post_id=$1',[target.draftId])).toHaveLength(2);
 const again=await importPack(twelve(i=>i.variantId===target.variantId?{...i,caption:'Changed caption',fingerprint:sha(777),confirmUpdate:true,baseVersion:2}:i),{pack});expect(again.counts).toMatchObject({unchanged:12});
 expect((await status(manager,pack)).items.find((i:any)=>i.draftId===target.draftId)).toMatchObject({version:2,importedVersion:2,edited:false});
});
it('protects manually edited drafts from a changed pack but still reports identical items as unchanged',async()=>{
 const pack=fresh(),first=await importPack(twelve(),{pack}),target=first.results[1];
 await command(manager,'save',{id:target.draftId,version:1,caption:'Human edit',firstComment:'',accounts:[{id:fb,platform:'facebook'}],mediaIds:[],scheduledAt:null});
 const edited=(await status(manager,pack)).items.find((i:any)=>i.draftId===target.draftId);expect(edited).toMatchObject({edited:true,version:2});
 const r=await importPack(twelve(i=>i.variantId===target.variantId?{...i,caption:'Pack change',fingerprint:sha(555),confirmUpdate:true,baseVersion:2}:i),{pack});
 expect(r.results.find((x:any)=>x.variantId===target.variantId)).toMatchObject({status:'conflict',code:'draft_edited',version:2});expect((await query('select snapshot from social_posts where id=$1',[target.draftId]))[0].snapshot.caption).toBe('Human edit');
 expect((await importPack(twelve(),{pack})).counts).toMatchObject({unchanged:12});
});
it('never changes submitted/approved/scheduled/published/cancelled/partial/uncertain drafts',async()=>{
 const pack=fresh(),first=await importPack(twelve(),{pack});const states=['awaiting_approval','approved','scheduled','publishing','published','cancelled','partial','uncertain','failed'];
 for(const [index,state] of states.entries()){const target=first.results[index];await asAdmin(()=>query('update social_posts set state=$1 where id=$2',[state,target.draftId]));
  const r=await importPack(twelve(i=>i.variantId===target.variantId?{...i,caption:'Locked change '+state,fingerprint:sha(600+index),confirmUpdate:true,baseVersion:1}:i),{pack});
  expect(r.results.find((x:any)=>x.variantId===target.variantId)).toMatchObject({status:'conflict',code:'draft_locked',state});expect(r.results.find((x:any)=>x.variantId===target.variantId).reason).toMatch(/never change/);
  const post=(await query('select * from social_posts where id=$1',[target.draftId]))[0];expect(post).toMatchObject({version:1,state});expect(post.snapshot.caption).not.toContain('Locked change');}
 expect(await count('social_posts')).toBeGreaterThan(0);expect(await query('select 1 from social_import_map where pack_id=$1',[pack])).toHaveLength(12);
 const submitted=await importPack(twelve(),{pack});expect(submitted.counts.unchanged).toBe(12);
});
it('imported drafts cannot be approved without media; submission and rejection remain possible; ordinary drafts are unaffected',async()=>{
 const first=await importPack(twelve(),{pack:fresh()}),target=first.results[0];
 await expect(command(owner,'approve',{id:target.draftId,version:1})).rejects.toThrow('media_required');
 expect((await command(manager,'submit',{id:target.draftId,version:1})).state).toBe('awaiting_approval');await expect(command(owner,'approve',{id:target.draftId,version:1})).rejects.toThrow('media_required');
 expect((await command(owner,'reject',{id:target.draftId,version:1})).state).toBe('draft');
 const plain=await command(manager,'save',{caption:'Ordinary',firstComment:'',accounts:[{id:ig,platform:'instagram'}],mediaIds:[],scheduledAt:null});expect((await command(owner,'approve',{id:plain.id,version:1})).state).toBe('approved');
});
it('denies reps, non-members and cross-workspace use; isolates identical pack ids per workspace',async()=>{
 await expect(importPack(twelve(),{actor:rep})).rejects.toThrow('access');await expect(status(rep)).rejects.toThrow('access');
 await expect(importPack(twelve(),{actor:outsider})).rejects.toThrow('membership');await expect(status(outsider)).rejects.toThrow('membership');
 await expect(importPack(twelve(),{actor:otherManager})).rejects.toThrow('membership');await expect(status(otherManager,'pack-a')).rejects.toThrow('membership');
 await expect(importPack(twelve(),{ws:other,actor:manager})).rejects.toThrow('membership');
 const pack=fresh(),a=await importPack(twelve(),{pack});
 const b=await importPack(twelve(),{pack,ws:other,actor:otherManager});expect(b.counts).toMatchObject({blocked:12,created:0});expect(b.results.every((r:any)=>r.code==='account_denied')).toBe(true);
 const otherItems=[{...item(1,'instagram'),accountId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'}];const c=await importPack(otherItems,{pack,ws:other,actor:otherManager});expect(c.counts.created).toBe(1);expect(c.results[0].draftId).not.toBe(a.results[0].draftId);
 expect((await status(manager,pack)).items).toHaveLength(12);expect((await status(otherManager,pack,null,other)).items).toHaveLength(1);
 expect((await query('select workspace_id from social_posts where id=$1',[c.results[0].draftId]))[0].workspace_id).toBe(other);
});
it('an impossible proposedAt blocks only that item instead of aborting the import',async()=>{
 const pack=fresh(),items=twelve();items[5].proposedAt='2026-99-99T00:00:00.000Z';
 const r=await importPack(items,{pack});expect(r.counts).toMatchObject({created:11,blocked:1});expect(r.results[5]).toMatchObject({status:'blocked',code:'invalid_item'});
});
it('partial imports return independent per-item results (unmapped, foreign account, invalid)',async()=>{
 const pack=fresh(),items=twelve();items[0].accountId=null;items[1].accountId='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';items[2].caption='';items[3].platform='facebook';items[3].accountId=ig;
 const r=await importPack(items,{pack});expect(r.counts).toMatchObject({created:8,blocked:4,conflict:0});
 expect(r.results.slice(0,4).map((x:any)=>x.code)).toEqual(['account_unmapped','account_denied','invalid_item','account_denied']);expect(r.results.slice(4).every((x:any)=>x.status==='created')).toBe(true);
 const fixed=await importPack(twelve(),{pack});expect(fixed.counts).toMatchObject({created:4,unchanged:8});
 expect(await query('select 1 from social_import_map where pack_id=$1',[pack])).toHaveLength(12);
});
it('rejects malformed requests as a whole and bounds item counts',async()=>{
 await expect(query("select social_import_pack($1,$2,'{\"packId\":\"../x\",\"packVersion\":1,\"requestId\":\"x\",\"items\":[]}')",[workspace,manager])).rejects.toThrow('import_invalid');
 await expect(importPack([])).rejects.toThrow('import_invalid');await expect(importPack(Array.from({length:51},(_,i)=>item(i,'facebook')))).rejects.toThrow('import_invalid');
 await expect(importPack(twelve(),{pack:'bad pack!'})).rejects.toThrow('import_invalid');
});
it('WP-SOCIAL-02b: attaching media is a new revision; approval needs media and is invalidated by a later attach',async()=>{
 // Guards: (a) approval-requires-media trigger permits approval once media is attached, (b) a later attach returns the post to draft with a new revision so the earlier approval cannot authorize it.
 const first=await importPack(twelve(),{pack:fresh()}),target=first.results[0];
 const mk=async(n:number)=>(await query("insert into social_media(workspace_id,provider_id,sha256,filename,mime,bytes,width,height,alt) values($1,$2,$3,'a.png','image/png',1000,10,10,'alt') returning id,provider_id,sha256",[workspace,uuid(),sha(9000+n+Date.now()%100000)]))[0];
 const m1=await mk(1),m2=await mk(2);
 const post=async()=>(await query('select * from social_posts where id=$1',[target.draftId]))[0];
 const base=await post();const saveWith=(version:number,mediaId:string)=>command(manager,'save',{id:target.draftId,version,caption:base.snapshot.caption,firstComment:'',accounts:base.snapshot.accounts,mediaIds:[mediaId],scheduledAt:null});
 await expect(command(owner,'approve',{id:target.draftId,version:1})).rejects.toThrow('media_required');
 const attached=await saveWith(1,m1.id);expect(attached).toMatchObject({version:2,state:'draft'});expect(attached.snapshot.media[0]).toMatchObject({id:m1.id,providerId:m1.provider_id,sha256:m1.sha256});
 expect((await command(owner,'approve',{id:target.draftId,version:2})).state).toBe('approved');
 const revisionsBefore=await query('select 1 from social_revisions where post_id=$1',[target.draftId]);
 const replaced=await saveWith(2,m2.id);
 expect(replaced).toMatchObject({version:3,state:'draft'});expect((await post()).state).toBe('draft');
 expect(await query('select 1 from social_revisions where post_id=$1',[target.draftId])).toHaveLength(revisionsBefore.length+1);
 expect(await query('select 1 from social_approvals where post_id=$1 and version=3',[target.draftId])).toHaveLength(0);
 await expect(command(owner,'approve',{id:target.draftId,version:2})).rejects.toThrow('revision_conflict');
 expect((await post()).state).not.toBe('approved');
});
