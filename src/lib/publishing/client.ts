import {authHeaders} from '../auth';
import {inspectImage,parseManifestText,sha256Hex,type FileMeta} from './contentPack';
export async function studioRequest(action:string,body?:any,query:Record<string,string>={}) {
 const params=new URLSearchParams({module:'publishing',action,...query}),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),45000);
 try{const response=await fetch(`/api/social?${params}`,{method:body===undefined?'GET':'POST',signal:controller.signal,headers:{...authHeaders(),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json();if(!response.ok||!data.success)throw Object.assign(new Error(data.error||'Content Studio request failed.'),{uncertain:data.uncertain===true,status:response.status});return data;}
 catch(error){if(error instanceof Error&&error.name==='AbortError')throw new Error('Request timed out. A provider operation may still be running. Refresh history before submitting anything again.');throw error;}finally{clearTimeout(timer);}
}

// ---- Content-pack import (WP-SOCIAL-02): local file reading only; bytes never leave the browser. ----
export type PackSelection={manifest:any;manifestIssues:{message:string}[];files:FileMeta[];previews:Record<string,string>;shaPreviews:Record<string,string>;missing:string[];fileBySha?:Record<string,File>};
const bytesOf=(blob:Blob):Promise<Uint8Array>=>typeof blob.arrayBuffer==='function'?blob.arrayBuffer().then(b=>new Uint8Array(b)):new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(new Uint8Array(reader.result as ArrayBuffer));reader.onerror=()=>reject(new Error('The file could not be read.'));reader.readAsArrayBuffer(blob);});
const base=(path:string)=>path.split('/').pop()||path;
/** Read the chosen manifest and match image files by their declared relative path/name. Hashes and decodes locally. */
export async function readPackSelection(manifestFile:File,images:File[]):Promise<PackSelection>{
 const parsed:any=parseManifestText(new TextDecoder().decode(await bytesOf(manifestFile)));
 const fileBySha:Record<string,File>={};const files:FileMeta[]=[],previews:Record<string,string>={},shaPreviews:Record<string,string>={},missing:string[]=[];
 const posts=Array.isArray(parsed.manifest?.posts)?parsed.manifest.posts:[];
 for(const post of posts.slice(0,25)){
  const path=post?.asset?.path;if(typeof path!=='string'||files.some(f=>f.path===path))continue;
  const byRelative=images.filter(f=>{const rel=(f as any).webkitRelativePath;return typeof rel==='string'&&rel.endsWith('/'+path);}),byName=images.filter(f=>f.name===base(path));
  const file=byRelative.length===1?byRelative[0]:byName.length===1?byName[0]:undefined;
  if(!file){missing.push(path);continue;}
  const bytes=await bytesOf(file),inspected=inspectImage(bytes),sha=await sha256Hex(bytes);
  fileBySha[sha]=file;files.push({path,name:file.name,bytes:bytes.length,sha256:sha,mime:inspected.mime,width:inspected.width,height:inspected.height,imageIssues:inspected.issues});
  if(inspected.ok&&typeof URL.createObjectURL==='function'){const url=URL.createObjectURL(new Blob([bytes as unknown as BlobPart],{type:inspected.mime||'application/octet-stream'}));previews[path]=url;shaPreviews[sha]=url;}
 }
 return {manifest:parsed.manifest,manifestIssues:parsed.issues,files,previews,shaPreviews,missing,fileBySha};
}
/** Hash reselected files so imported drafts can show their pending image after a page refresh. */
export async function hashLocalImages(images:File[]):Promise<Record<string,string>>{
 const result:Record<string,string>={};
 for(const file of images.slice(0,50)){const bytes=await bytesOf(file);if(!inspectImage(bytes).ok)continue;const sha=await sha256Hex(bytes);if(typeof URL.createObjectURL==='function')result[sha]=URL.createObjectURL(new Blob([bytes as unknown as BlobPart],{type:file.type||'image/jpeg'}));}
 return result;
}
export const importRequest=(action:'import_preview'|'import_commit',body:any)=>studioRequest(action,body);
export const importStatusRequest=(query:Record<string,string>={})=>studioRequest('import_status',undefined,query);

/** Index reselected files by SHA-256 so an upload can only use bytes that provably equal the mapped pack image. */
export async function indexLocalFiles(images:File[]):Promise<Record<string,File>>{
 const result:Record<string,File>={};
 for(const file of images.slice(0,50)){const bytes=await bytesOf(file);if(!inspectImage(bytes).ok)continue;result[await sha256Hex(bytes)]=file;}
 return result;
}
export type AttachResult={draftId:string;variantId:string;status:'attached'|'already_attached'|'failed'|'uncertain'|'skipped';message:string;mediaId?:string;providerId?:string;sha256?:string;reused?:boolean;altStatus?:string;provenanceRecorded?:boolean};
/**
 * Explicit Upload/Attach for one imported draft: re-hash locally, send bytes only to the existing gated `upload`
 * action, then attach the verified media id through the normal `save` revision flow (invalidating any earlier review).
 */
export async function attachImportedMedia(item:any,file:File):Promise<AttachResult>{
 const base:AttachResult={draftId:item.draftId,variantId:item.variantId,status:'failed',message:''};
 const bytes=await bytesOf(file),inspected=inspectImage(bytes),sha=await sha256Hex(bytes);
 if(sha!==item.asset?.sha256)return {...base,status:'failed',message:'The selected file does not match this draft\'s pack image (checksum differs). Nothing was uploaded.'};
 if(!inspected.ok||!inspected.mime)return {...base,message:'The selected file is not a valid JPEG/PNG. Nothing was uploaded.'};
 let raw='';for(let i=0;i<bytes.length;i+=32768)raw+=String.fromCharCode(...bytes.subarray(i,i+32768));
 let uploaded:any;
 try{uploaded=await studioRequest('upload',{filename:file.name,mime:inspected.mime,base64:btoa(raw),title:'',alt:item.asset?.alt||'',importRef:{packId:item.packId,postId:item.postId,variantId:item.variantId}});}
 catch(e:any){return e?.uncertain?{...base,status:'uncertain',message:'Upload outcome is uncertain. Reconcile in Content Studio; do not retry.'}:{...base,message:e instanceof Error?e.message:'Upload failed.'};}
 const media=uploaded.media,done={...base,mediaId:media.id,providerId:media.provider_id,sha256:media.sha256,reused:uploaded.reused===true,altStatus:uploaded.altStatus,provenanceRecorded:uploaded.provenanceRecorded};
 try{
  const post=(await studioRequest('detail',undefined,{id:item.draftId})).post;
  if(post.snapshot?.media?.[0]?.id===media.id)return {...done,status:'already_attached',message:'Media was already attached to this draft.'};
  await studioRequest('save',{id:post.id,version:post.version,caption:post.snapshot.caption,firstComment:post.snapshot.firstComment||'',accountIds:post.snapshot.accounts.map((a:any)=>a.id),mediaIds:[media.id],scheduledAt:post.snapshot.scheduledAt||null,campaignId:post.campaign_id||null});
  return {...done,status:'attached',message:'Image uploaded and attached as a new revision. Any earlier review is invalid; submit again for approval.'+(done.provenanceRecorded===false?' Warning: the provenance audit record could not be saved; record the image provenance manually.':'')};
 }catch(e:any){return {...done,status:'failed',message:`Image is uploaded but not attached: ${e instanceof Error?e.message:'save failed'}. Press Attach again; the upload is not repeated.`};}
}
/** Sequential, per-item independent. An uncertain or failed item never blocks (or is retried within) the others. */
export async function attachAll(items:any[],files:Record<string,File>,onProgress?:(r:AttachResult)=>void):Promise<AttachResult[]>{
 const out:AttachResult[]=[];
 for(const item of items){
  const file=item.mediaCount?undefined:files[item.asset?.sha256];
  let r:AttachResult;
  if(item.mediaCount)r={draftId:item.draftId,variantId:item.variantId,status:'skipped',message:'Media is already attached.'};
  else if(!file)r={draftId:item.draftId,variantId:item.variantId,status:'skipped',message:'Local file not selected (reselect pack images).'};
  else r=await attachImportedMedia(item,file);
  out.push(r);onProgress?.(r);
 }
 return out;
}
