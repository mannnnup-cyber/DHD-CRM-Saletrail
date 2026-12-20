// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {webcrypto,createHash} from 'node:crypto';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {PNG} from 'pngjs';
import ContentStudio from '../src/pages/ContentStudio';
import {inspectImage,validatePack} from '../src/lib/publishing/contentPack';
vi.mock('../src/context/AppContext',()=>({useApp:()=>({state:{user:{role:'owner'}}})}));
vi.mock('../src/lib/auth',()=>({authHeaders:()=>({Authorization:'Bearer synthetic'})}));
// Complete local flow with synthetic data: select -> map -> preview -> import -> repeat -> open draft -> missing-media status.
const ig='88f30d07-bdfb-43e7-80bd-7a3f47dda382',fb='99999999-9999-4999-8999-999999999999';
const png=(c:number)=>{const p=new PNG({width:40+c,height:40+c});p.data.fill(c);return new Uint8Array(PNG.sync.write(p));};
const images=[png(1),png(2)],sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
const manifest={schema_version:'dhd-content-pack/1',pack_id:'synthetic-ui-pack',pack_version:1,status:'draft_only',automatic_publication_allowed:false,timezone:'America/Jamaica',posts:images.map((b,i)=>({id:`S${i+1}`,version:1,title:`Concept ${i+1}`,format:'single_image',asset:{path:`assets/s${i+1}.png`,mime:'image/png',alt:`Alt ${i+1}`,provenance:'synthetic',sha256:sha(b),width:inspectImage(b).width,height:inspectImage(b).height,bytes:b.length},variants:[{id:`S${i+1}-IG`,platform:'instagram',caption:`Full IG caption ${i+1}\n<b>not markup</b>`,suggested_at:'2026-10-26T12:30:00-05:00'},{id:`S${i+1}-FB`,platform:'facebook',caption:`Full FB caption ${i+1}`,suggested_at:'2026-10-26T18:30:00-05:00'}]}))};
const file=(bytes:BlobPart,name:string,type:string)=>new File([bytes],name,{type});
let host:HTMLDivElement,root:Root,drafts:Map<string,any>,calls:string[],fetchMock:any;
const ok=(data:any)=>({ok:true,status:200,json:async()=>({success:true,...data})});
beforeEach(()=>{
 (globalThis as any).IS_REACT_ACT_ENVIRONMENT=true;vi.stubGlobal('crypto',webcrypto);let n=0;(URL as any).createObjectURL=vi.fn(()=>`blob:synthetic-${++n}`);(URL as any).revokeObjectURL=vi.fn();
 drafts=new Map();calls=[];host=document.createElement('div');document.body.append(host);root=createRoot(host);
 const imported=()=>[...drafts.values()].map(d=>({packId:'synthetic-ui-pack',postId:d.postId,variantId:d.variantId,platform:d.platform,draftId:d.draftId,version:1,state:'draft',edited:false,mediaCount:0,asset:d.asset,proposedAt:d.proposedAt,fingerprint:d.fingerprint,accountId:d.accountId}));
 fetchMock=vi.fn(async(url:string,opts:any)=>{const action=new URL(url,'http://x').searchParams.get('action')!;calls.push(action);const body=opts?.body?JSON.parse(opts.body):{};
  if(action==='readiness')return ok({workspace:{name:'DHD',timezone:'America/Jamaica'},accounts:[{id:ig,platform:'instagram',name:'Synthetic IG',connection:'connected'},{id:fb,platform:'facebook',name:'Synthetic FB',connection:'connected'}],permissions:[]});
  if(action==='store')return ok({posts:[],total:0,offset:0,media:[],campaigns:[]});
  if(action==='import_status')return ok({items:imported(),runs:[],run:null});
  if(action==='import_preview'||action==='import_commit'){
   const v=await validatePack(body.manifest,body.files),map=body.accountMap||{};
   const rows=v.items.map(item=>{const account=map[item.platform];const blocked=item.blocked||!account;const exists=drafts.get(item.key);return {...item,blocked,reason:blocked?'Map an account.':'',account:account?{id:account,platform:item.platform,name:account===ig?'Synthetic IG':'Synthetic FB'}:null,outcome:blocked?'blocked':exists?'unchanged':'new',diff:[],existing:exists?{draftId:exists.draftId,version:1,state:'draft',edited:false,mediaCount:0}:null};});
   if(action==='import_preview')return ok({packId:v.packId,packVersion:1,issues:v.issues,items:rows,summary:{total:rows.length,ready:rows.filter(r=>!r.blocked).length,blocked:rows.filter(r=>r.blocked).length,stale:rows.filter(r=>r.stale).length},notice:'Preview only.'});
   const results=rows.map(r=>{if(r.blocked)return {postId:r.postId,variantId:r.variantId,status:'blocked',reason:r.reason};const e=drafts.get(r.key);if(e)return {postId:r.postId,variantId:r.variantId,status:'unchanged',draftId:e.draftId,version:1};const d={...r,draftId:crypto.randomUUID(),accountId:r.account.id,asset:{...r.asset,alt:r.alt}};drafts.set(r.key,d);return {postId:r.postId,variantId:r.variantId,status:'created',draftId:d.draftId,version:1};});
   const counts:any={created:0,unchanged:0,updated:0,conflict:0,blocked:0};results.forEach(r=>counts[r.status]++);return ok({packId:v.packId,counts,results,replayed:false});}
  if(action==='detail'){const d=[...drafts.values()].find(x=>x.draftId===new URL(url,'http://x').searchParams.get('id'))!;return ok({post:{id:d.draftId,version:1,state:'draft',snapshot:{caption:d.caption,firstComment:'',accounts:[{id:d.accountId,platform:d.platform}],media:[],scheduledAt:null}},operations:[],deliveries:[],approvals:[]});}
  return ok({});});
 vi.stubGlobal('fetch',fetchMock);
});
afterEach(async()=>{await act(async()=>root.unmount());host.remove();vi.unstubAllGlobals();});
const find=(text:string,tag='button')=>[...host.querySelectorAll(tag)].find(n=>n.textContent?.startsWith(text)) as HTMLElement;
const click=async(text:string)=>{await act(async()=>{find(text).click();await settle();});};
const settle=()=>new Promise(r=>setTimeout(r,30));
async function pick(label:string,files:File[]){const input=host.querySelector(`input[aria-label="${label}"]`) as HTMLInputElement;await act(async()=>{Object.defineProperty(input,'files',{value:files,configurable:true});input.dispatchEvent(new Event('change',{bubbles:true}));await settle();});}
async function choose(label:string,value:string){const select=[...host.querySelectorAll('select')].find(s=>s.parentElement?.textContent?.toLowerCase().startsWith(label))!;await act(async()=>{Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value')!.set!.call(select,value);select.dispatchEvent(new Event('change',{bubbles:true}));});}
const mount=async()=>{await act(async()=>root.render(<ContentStudio/>));await click('Import pack');};
const packFiles=()=>[file(JSON.stringify(manifest),'content-pack.json','application/json')];
const imageFiles=()=>images.map((b,i)=>file(b as unknown as BlobPart,`s${i+1}.png`,'image/png'));

it('select -> map -> preview -> import -> repeat -> open draft -> missing-media after refresh',async()=>{
 await mount();expect(host.textContent).toContain('No content-pack drafts have been imported.');expect(host.textContent).toContain('does not upload to BrightBean, approve, schedule or publish');
 await pick('Content pack manifest',packFiles());await pick('Pack images',imageFiles());expect(host.textContent).toContain('2 image file(s) matched');
 await choose('instagram',ig);await choose('facebook',fb);
 await click('Preview import');const rows=host.querySelectorAll('[data-testid=pack-row]');expect(rows).toHaveLength(4);
 expect(host.textContent).toContain('Full IG caption 1\n<b>not markup</b>');expect(host.querySelector('b')).toBeNull();expect(host.textContent).toContain('Alt text: Alt 1');expect(host.textContent).toContain('Synthetic IG');expect(host.textContent).toContain('proposed — not scheduled');expect(host.textContent).toContain('Time has passed');
 expect(rows[0].querySelector('img')!.getAttribute('src')).toMatch(/^blob:synthetic/);expect(calls).not.toContain('import_commit');
 await click('Import 4 draft');expect(host.textContent).toContain('4 created, 0 unchanged');expect(drafts.size).toBe(4);
 expect(host.querySelectorAll('[data-testid=imported-row]')).toHaveLength(4);expect(host.textContent).toContain('No media attached — this draft cannot be approved or scheduled yet.');expect(host.textContent).toContain('Image selected locally (not uploaded).');
 await click('Preview import');await click('Import 0 draft').catch(()=>{});expect(find('Import 0 draft').hasAttribute('disabled')).toBe(true);expect(host.textContent).toContain('Already imported');
 expect(drafts.size).toBe(4);const commits=calls.filter(a=>a==='import_commit').length;expect(commits).toBe(1);
 await click('Open draft');expect(calls).toContain('detail');expect(host.textContent).toContain('cannot be approved or scheduled until verified media is attached');expect(host.textContent).not.toContain('Approve this exact revision');
 for(const forbidden of ['upload','approve','schedule','save'])expect(calls).not.toContain(forbidden);
 // Simulated page refresh: remount; local object URLs are gone, so the panel must ask for the files again.
 await act(async()=>root.unmount());root=createRoot(host);await mount();
 expect(host.querySelectorAll('[data-testid=imported-row]')).toHaveLength(4);expect(host.textContent).toContain('Media missing — reselect file.');expect(host.textContent).not.toContain('Image selected locally');
 await pick('Reselect pack images',imageFiles());expect(host.textContent).toContain('Image selected locally (not uploaded).');expect(host.textContent).not.toContain('Media missing');
});
it('blocks a variant whose account is not mapped and shows the reason; wrong SHA is reported',async()=>{
 await mount();await pick('Content pack manifest',packFiles());await pick('Pack images',[imageFiles()[0],file(png(9) as unknown as BlobPart,'s2.png','image/png')]);await choose('facebook',fb);
 await click('Preview import');expect(host.textContent).toContain('Blocked: Map an account.');expect(host.textContent).toContain('SHA-256');
 await click('Import 1 draft');expect(drafts.size).toBe(1);
});
