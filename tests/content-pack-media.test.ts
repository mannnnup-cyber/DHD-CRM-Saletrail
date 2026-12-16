import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {createHash} from 'node:crypto';
import {PNG} from 'pngjs';
import {uploadImage} from '../src/lib/publishing/commands';
// WP-SOCIAL-02b server tests: a fake admin/provider in the existing publishing-test style. No real provider is called.
const workspace='0b8f55a0-f110-4504-8e16-c9b6c79c5726',actor='11111111-1111-4111-8111-111111111111',draft='22222222-2222-4222-8222-222222222222',providerMedia='33333333-3333-4333-8333-333333333333';
const png=new PNG({width:10,height:10});png.data.fill(7);const bytes=Buffer.from(PNG.sync.write(png));const sha=createHash('sha256').update(bytes).digest('hex');
const asset=(over:any={})=>({path:'a.png',mime:'image/png',bytes:bytes.length,width:10,height:10,sha256:sha,alt:'Manifest alt text',provenance:'AI concept art; human reviewed',...over});
let ops:Map<string,any>,audit:any[],media:any[],rpcLog:string[],request:any,assetRow:any,providerAlt:string|null;
const ref={packId:'pack-1',postId:'P1',variantId:'P1-IG'};
const body=(over:any={})=>({base64:bytes.toString('base64'),mime:'image/png',filename:'a.png',title:'',alt:'attacker alt',importRef:ref,...over});
function caller(){
  const admin:any={
    rpc:vi.fn(async(name:string,a:any)=>{rpcLog.push(name);
      if(name==='social_import_status')return {data:{items:assetRow?[{packId:'pack-1',postId:'P1',variantId:'P1-IG',draftId:draft,asset:assetRow}]:[]}};
      if(name==='social_claim'){const e=ops.get(a.p_identity);if(e)return {data:{dispatch:false,operation:e}};const op={id:'op-'+ops.size,lease_token:'lease',state:'in_flight'};ops.set(a.p_identity,op);return {data:{dispatch:true,operation:op}};}
      if(name==='social_finish'){for(const o of ops.values())if(o.id===a.p_operation){o.state=a.p_state;o.result=a.p_result;}return {data:{}};}
      return {data:{}};}),
    from:(table:string)=>{
      if(table==='social_audit')return {insert:async(row:any)=>{audit.push(row);return {error:null};}};
      const q:any={f:{},select:()=>q,eq:(k:string,v:any)=>{q.f[k]=v;return q;},maybeSingle:async()=>({data:media.find(m=>m.sha256===q.f.sha256&&m.workspace_id===q.f.workspace_id)||null,error:null}),
        upsert:(row:any)=>{const saved={id:'44444444-4444-4444-8444-444444444444',version:1,...row};media.push(saved);return {select:()=>({single:async()=>({data:saved,error:null})})};}};
      return q;}};
  return {admin,actor,role:'manager'};
}
const provider=()=>({workspace,permission:vi.fn(),request});
beforeEach(()=>{vi.stubEnv('SOCIAL_PUBLISHING_WRITES_ENABLED','true');ops=new Map();audit=[];media=[];rpcLog=[];assetRow=asset();providerAlt=null;
  request=vi.fn(async()=>({id:providerMedia,workspace_id:workspace,filename:'a.png',title:'',alt_text:providerAlt??assetRow?.alt??'',mime_type:'image/png',file_size:bytes.length,width:10,height:10,processing_status:'completed'}));});
afterEach(()=>vi.unstubAllEnvs());

it('GUARD hash-mismatch: bytes whose SHA-256 differs from the import map are rejected with 409 before any claim or provider call',async()=>{
  assetRow=asset({sha256:'a'.repeat(64)});
  await expect(uploadImage(caller(),provider(),body())).rejects.toMatchObject({status:409,message:expect.stringMatching(/checksum differs/)});
  expect(request).not.toHaveBeenCalled();expect(rpcLog).not.toContain('social_claim');expect(media).toHaveLength(0);
});
it('GUARD facts-mismatch: dimensions/size/type that differ from the pack asset are rejected with nothing uploaded',async()=>{
  for(const over of [{width:11},{height:11},{bytes:bytes.length+1},{mime:'image/jpeg'}]){assetRow=asset(over);await expect(uploadImage(caller(),provider(),body())).rejects.toMatchObject({status:409});}
  expect(request).not.toHaveBeenCalled();expect(rpcLog).not.toContain('social_claim');
});
it('GUARD unknown import reference: no mapped draft means 404 and no provider call',async()=>{
  assetRow=null;await expect(uploadImage(caller(),provider(),body())).rejects.toMatchObject({status:404});expect(request).not.toHaveBeenCalled();
  assetRow=asset();await expect(uploadImage(caller(),provider(),body({importRef:{packId:'../x',postId:'P1',variantId:'v'}}))).rejects.toMatchObject({status:400});expect(request).not.toHaveBeenCalled();
});
it('uploads once using the MANIFEST alt (not client alt), records provenance on the audit without bytes, and reports alt delivery honestly',async()=>{
  const result:any=await uploadImage(caller(),provider(),body());
  expect(request).toHaveBeenCalledTimes(1);const form=request.mock.calls[0][2] as FormData;expect(form.get('alt_text')).toBe('Manifest alt text');
  expect(result).toMatchObject({success:true,reused:false,altStatus:'echoed_by_provider',provenanceRecorded:true,media:{sha256:sha,alt:'Manifest alt text'}});
  expect(audit).toHaveLength(1);expect(audit[0]).toMatchObject({workspace_id:workspace,post_id:draft,actor_id:actor,event:'content_pack_media_uploaded',details:{packId:'pack-1',sha256:sha,provenance:'AI concept art; human reviewed',providerId:providerMedia,reused:false}});
  expect(JSON.stringify(audit)).not.toContain(bytes.toString('base64').slice(0,40));
  // Provider that does not echo alt text: no claim of accessibility delivery.
  ops=new Map();media=[];audit=[];providerAlt='';const second:any=await uploadImage(caller(),provider(),body());expect(second.altStatus).toBe('not_confirmed_by_provider');
});
it('GUARD map-sourced metadata: browser title and filename are ignored on the import path',async()=>{
  await uploadImage(caller(),provider(),body({title:'attacker title',filename:'evil name.png'}));
  const form=request.mock.calls[0][2] as FormData;expect(form.get('title')).toBe('');
  expect((form.get('file') as File).name).not.toMatch(/evil/);expect(form.get('alt_text')).toBe('Manifest alt text');
});
it('reports provenanceRecorded:false when the audit insert fails (upload still succeeds, flag lets the UI warn)',async()=>{
  const c=caller();const from=c.admin.from;c.admin.from=(t:string)=>t==='social_audit'?{insert:async()=>({error:{message:'denied'}})}:from(t);
  const r:any=await uploadImage(c,provider(),body());expect(r).toMatchObject({success:true,provenanceRecorded:false});
});
it('GUARD checksum reuse: an existing workspace+sha256 mapping attaches without any provider call or claim; incompatible metadata is refused',async()=>{
  media=[{id:'55555555-5555-4555-8555-555555555555',workspace_id:workspace,provider_id:providerMedia,sha256:sha,mime:'image/png',bytes:bytes.length,width:10,height:10,alt:'older alt'}];
  const result:any=await uploadImage(caller(),provider(),body());
  expect(request).not.toHaveBeenCalled();expect(rpcLog).not.toContain('social_claim');expect(result).toMatchObject({reused:true,altStatus:'existing_alt_kept',media:{id:'55555555-5555-4555-8555-555555555555'}});expect(audit[0].details.reused).toBe(true);
  media[0].width=99;await expect(uploadImage(caller(),provider(),body())).rejects.toMatchObject({status:409});expect(request).not.toHaveBeenCalled();
});
it('GUARD uncertain no-retry: a timed-out upload is never re-sent; retry is refused (409) until reconciled; the provider is called exactly once',async()=>{
  request=vi.fn(async()=>{throw new Error('socket timeout');});
  await expect(uploadImage(caller(),provider(),body())).rejects.toMatchObject({uncertain:true});
  expect(request).toHaveBeenCalledTimes(1);expect([...ops.values()][0].state).toBe('uncertain');
  await expect(uploadImage(caller(),provider(),body())).rejects.toMatchObject({status:409});
  await expect(uploadImage(caller(),provider(),body())).rejects.toMatchObject({status:409});
  expect(request).toHaveBeenCalledTimes(1);expect(media).toHaveLength(0);
});
it('GUARD write gate: with writes disabled upload returns the gate error and touches nothing',async()=>{
  vi.stubEnv('SOCIAL_PUBLISHING_WRITES_ENABLED','false');const c=caller();
  await expect(uploadImage(c,provider(),body())).rejects.toMatchObject({status:503,message:expect.stringMatching(/disabled/)});
  expect(request).not.toHaveBeenCalled();expect(c.admin.rpc).not.toHaveBeenCalled();expect(audit).toHaveLength(0);expect(media).toHaveLength(0);
});
