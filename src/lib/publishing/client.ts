import {authHeaders} from '../auth';
import {inspectImage,parseManifestText,sha256Hex,type FileMeta} from './contentPack';
export async function studioRequest(action:string,body?:any,query:Record<string,string>={}) {
 const params=new URLSearchParams({module:'publishing',action,...query}),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),45000);
 try{const response=await fetch(`/api/social?${params}`,{method:body===undefined?'GET':'POST',signal:controller.signal,headers:{...authHeaders(),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});const data=await response.json();if(!response.ok||!data.success)throw new Error(data.error||'Content Studio request failed.');return data;}
 catch(error){if(error instanceof Error&&error.name==='AbortError')throw new Error('Request timed out. A provider operation may still be running. Refresh history before submitting anything again.');throw error;}finally{clearTimeout(timer);}
}

// ---- Content-pack import (WP-SOCIAL-02): local file reading only; bytes never leave the browser. ----
export type PackSelection={manifest:any;manifestIssues:{message:string}[];files:FileMeta[];previews:Record<string,string>;shaPreviews:Record<string,string>;missing:string[]};
const bytesOf=(blob:Blob):Promise<Uint8Array>=>typeof blob.arrayBuffer==='function'?blob.arrayBuffer().then(b=>new Uint8Array(b)):new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(new Uint8Array(reader.result as ArrayBuffer));reader.onerror=()=>reject(new Error('The file could not be read.'));reader.readAsArrayBuffer(blob);});
const base=(path:string)=>path.split('/').pop()||path;
/** Read the chosen manifest and match image files by their declared relative path/name. Hashes and decodes locally. */
export async function readPackSelection(manifestFile:File,images:File[]):Promise<PackSelection>{
 const parsed:any=parseManifestText(new TextDecoder().decode(await bytesOf(manifestFile)));
 const files:FileMeta[]=[],previews:Record<string,string>={},shaPreviews:Record<string,string>={},missing:string[]=[];
 const posts=Array.isArray(parsed.manifest?.posts)?parsed.manifest.posts:[];
 for(const post of posts.slice(0,25)){
  const path=post?.asset?.path;if(typeof path!=='string'||files.some(f=>f.path===path))continue;
  const byRelative=images.filter(f=>{const rel=(f as any).webkitRelativePath;return typeof rel==='string'&&rel.endsWith('/'+path);}),byName=images.filter(f=>f.name===base(path));
  const file=byRelative.length===1?byRelative[0]:byName.length===1?byName[0]:undefined;
  if(!file){missing.push(path);continue;}
  const bytes=await bytesOf(file),inspected=inspectImage(bytes),sha=await sha256Hex(bytes);
  files.push({path,name:file.name,bytes:bytes.length,sha256:sha,mime:inspected.mime,width:inspected.width,height:inspected.height,imageIssues:inspected.issues});
  if(inspected.ok&&typeof URL.createObjectURL==='function'){const url=URL.createObjectURL(new Blob([bytes as unknown as BlobPart],{type:inspected.mime||'application/octet-stream'}));previews[path]=url;shaPreviews[sha]=url;}
 }
 return {manifest:parsed.manifest,manifestIssues:parsed.issues,files,previews,shaPreviews,missing};
}
/** Hash reselected files so imported drafts can show their pending image after a page refresh. */
export async function hashLocalImages(images:File[]):Promise<Record<string,string>>{
 const result:Record<string,string>={};
 for(const file of images.slice(0,50)){const bytes=await bytesOf(file);if(!inspectImage(bytes).ok)continue;const sha=await sha256Hex(bytes);if(typeof URL.createObjectURL==='function')result[sha]=URL.createObjectURL(new Blob([bytes as unknown as BlobPart],{type:file.type||'image/jpeg'}));}
 return result;
}
export const importRequest=(action:'import_preview'|'import_commit',body:any)=>studioRequest(action,body);
export const importStatusRequest=(query:Record<string,string>={})=>studioRequest('import_status',undefined,query);
