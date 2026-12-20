// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {webcrypto,createHash} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {PNG} from 'pngjs';
import ContentPackImport from '../src/components/ContentPackImport';
import PublishingPreview from '../src/components/PublishingPreview';
import {attachAll,attachImportedMedia,indexLocalFiles} from '../src/lib/publishing/client';
vi.mock('../src/lib/auth',()=>({authHeaders:()=>({Authorization:'Bearer synthetic'})}));
const png=(c:number)=>{const p=new PNG({width:20+c,height:20+c});p.data.fill(c);return new Uint8Array(PNG.sync.write(p));};
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const bytes=[png(1),png(2),png(3)];const files=bytes.map((b,i)=>new File([b as unknown as BlobPart],`s${i}.png`,{type:'image/png'}));
const item=(i:number,extra:any={})=>({packId:'pack',postId:`P${i}`,variantId:`P${i}-IG`,draftId:`d${i}`,mediaCount:0,asset:{sha256:bytes[i]?sha(bytes[i]):'',alt:`Alt ${i}`},...extra});
let calls:{action:string;body:any}[],uploadBehaviour:(n:number,body:any)=>any;
const res=(status:number,data:any)=>({ok:status<400,status,json:async()=>data});
beforeEach(()=>{(globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.stubGlobal('crypto',webcrypto);(URL as any).createObjectURL=vi.fn(()=>'blob:x');(URL as any).revokeObjectURL=vi.fn();calls=[];let uploads=0;
  uploadBehaviour=(n,body)=>res(200,{success:true,reused:false,altStatus:'echoed_by_provider',media:{id:`m${n}`,provider_id:`pm${n}`,sha256:body.sha}});
  vi.stubGlobal('fetch',vi.fn(async(url:string,opts:any)=>{const u=new URL(url,'http://x'),action=u.searchParams.get('action')!,body=opts?.body?JSON.parse(opts.body):undefined;calls.push({action,body});
    if(action==='upload'){uploads++;return uploadBehaviour(uploads,body);}
    if(action==='detail')return res(200,{success:true,post:{id:u.searchParams.get('id'),version:3,campaign_id:null,snapshot:{caption:'Cap',firstComment:'FC',accounts:[{id:'acc',platform:'instagram'}],scheduledAt:null,media:[]}}});
    return res(200,{success:true});}));});
afterEach(()=>vi.unstubAllGlobals());
const actions=()=>calls.map(c=>c.action);

it('GUARD client re-hash: a file whose SHA differs from the mapped asset is rejected before any network call',async()=>{
  const r=await attachImportedMedia(item(0),files[1]);expect(r.status).toBe('failed');expect(r.message).toMatch(/checksum differs/);expect(calls).toHaveLength(0);
});
it('uploads through the existing upload action with importRef (no alt/provenance trusted from the client path) then attaches via save as a new revision',async()=>{
  const r=await attachImportedMedia(item(0),files[0]);expect(r.status).toBe('attached');expect(actions()).toEqual(['upload','detail','save']);
  expect(calls[0].body).toMatchObject({importRef:{packId:'pack',postId:'P0',variantId:'P0-IG'},mime:'image/png'});
  expect(calls[2].body).toMatchObject({id:'d0',version:3,caption:'Cap',firstComment:'FC',accountIds:['acc'],mediaIds:['m1'],scheduledAt:null});expect(r).toMatchObject({providerId:'pm1'});
});
it('attach-all is sequential and per-item independent: an uncertain item is not retried and does not stop others; attached/unselected items are skipped',async()=>{
  uploadBehaviour=(n,body)=>n===1?res(502,{success:false,error:'uncertain',uncertain:true}):res(200,{success:true,media:{id:`m${n}`,provider_id:`pm${n}`,sha256:'x'}});
  const map=await indexLocalFiles(files);const items=[item(0),item(1),item(2,{mediaCount:1}),item(3,{asset:{sha256:'f'.repeat(64),alt:''}})];
  const progress:string[]=[];const results=await attachAll(items,map,r=>progress.push(r.status));
  expect(results.map(r=>r.status)).toEqual(['uncertain','attached','skipped','skipped']);expect(progress).toEqual(results.map(r=>r.status));
  expect(actions().filter(a=>a==='upload')).toHaveLength(2);expect(actions().filter(a=>a==='save')).toHaveLength(1);expect(calls.find(c=>c.action==='save')!.body.id).toBe('d1');
  expect(results[0].message).toMatch(/do not retry/);
});
it('component: gate-disabled message with disabled buttons, and honest enabled/attached/uncertain states',async()=>{
  const host=document.createElement('div');document.body.append(host);const root:Root=createRoot(host);const items=[item(0),item(1)];const changed=vi.fn();
  const render=(writes:boolean)=>act(async()=>root.render(<ContentPackImport accounts={[]} items={items.map(i=>({...i,state:'draft',version:1,platform:'instagram'}))} onChanged={changed} onOpenDraft={()=>{}} writesEnabled={writes}/>));
  const reselect=async()=>{const input=host.querySelector('input[aria-label="Reselect pack images"]') as HTMLInputElement;await act(async()=>{Object.defineProperty(input,'files',{value:files.slice(0,2),configurable:true});input.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,60));});};
  const btn=(t:string)=>[...host.querySelectorAll('button')].filter(b=>b.textContent===t);
  await render(false);expect(host.textContent).toContain('Provider writes are disabled');await reselect();expect(btn('Upload and attach image').every(b=>b.disabled)).toBe(true);expect((btn('Attach all')[0] as HTMLButtonElement).disabled).toBe(true);expect(actions()).toHaveLength(0);
  await render(true);await reselect();const one=btn('Upload and attach image')[0];expect(one.disabled).toBe(false);
  uploadBehaviour=()=>res(502,{success:false,error:'uncertain',uncertain:true});
  await act(async()=>{one.click();await new Promise(r=>setTimeout(r,60));});
  expect(host.textContent).toContain('reconcile in Content Studio, do not retry');expect((btn('Upload and attach image')[0] as HTMLButtonElement).disabled).toBe(true);
  await act(async()=>root.unmount());host.remove();
});
it('approval preview shows the actual uploaded mapping (provider media id + sha256), not just the local preview',async()=>{
  vi.stubGlobal('fetch',vi.fn(async()=>res(200,{success:true,media:{id:'provider-1',url:'https://studio.brightbean.xyz/m.png',title:'T'}})));
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  await act(async()=>root.render(<PublishingPreview snapshot={{caption:'c',firstComment:'',accounts:[{platform:'instagram',name:'IG'}],scheduledAt:null,media:[{id:'local',providerId:'provider-1',sha256:'ab'.repeat(32),version:1}]}} version={2} onApprove={()=>{}}/>));
  const mapping=host.querySelector('[data-testid=media-mapping]')!;expect(mapping.textContent).toContain('provider id provider-1');expect(mapping.textContent).toContain('sha256 '+'ab'.repeat(32));
  await act(async()=>root.unmount());host.remove();
});
