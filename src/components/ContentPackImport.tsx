import React,{useEffect,useRef,useState} from 'react';
import {importRequest,importStatusRequest,readPackSelection,hashLocalImages,indexLocalFiles,attachImportedMedia,attachAll,type PackSelection,type AttachResult} from '../lib/publishing/client';
import {jamaicaDisplay} from '../lib/publishing/calendar';

const button='rounded-lg bg-amber-500 px-3 py-2 text-black font-semibold disabled:opacity-40';
const inputClass='w-full rounded-lg border border-gray-700 bg-gray-900 p-2 text-white';
const label:Record<string,string>={new:'New draft',unchanged:'Already imported',changed:'Changed in pack',locked:'Locked — cannot import',edited:'Edited — protected',blocked:'Blocked',created:'Created',updated:'Updated',conflict:'Conflict'};

/**
 * Draft-only content-pack importer. Everything is rendered as text. The browser hashes and previews the
 * selected files locally; only the manifest and file metadata/hashes are sent. Nothing is uploaded to
 * BrightBean, approved, scheduled or published from this panel.
 */
export default function ContentPackImport({accounts,items,onChanged,onOpenDraft,writesEnabled=false}:{accounts:any[];items:any[];onChanged:()=>Promise<void>|void;onOpenDraft:(draftId:string)=>void;writesEnabled?:boolean}){
  const [selection,setSelection]=useState<PackSelection|null>(null),[map,setMap]=useState<Record<string,string>>({}),[preview,setPreview]=useState<any>(null),[result,setResult]=useState<any>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[confirm,setConfirm]=useState<Record<string,boolean>>({}),[local,setLocal]=useState<Record<string,string>>({});
  const [pendingId,setPendingId]=useState<string|null>(null),[fileMap,setFileMap]=useState<Record<string,File>>({}),[attach,setAttach]=useState<Record<string,AttachResult>>({});const manifestFile=useRef<File|null>(null),images=useRef<File[]>([]);
  const urls=useRef<string[]>([]);urls.current=[...Object.values(selection?.shaPreviews||{}),...Object.values(local)];
  useEffect(()=>()=>{new Set(urls.current).forEach(url=>{try{URL.revokeObjectURL(url);}catch{/* not available */}});},[]);
  async function guarded(task:()=>Promise<void>){if(busy)return;setBusy(true);setError('');setNotice('');try{await task();}catch(e){setError(e instanceof Error?e.message:'Request failed.');}finally{setBusy(false);}}
  const byPlatform=(platform:string)=>accounts.filter(a=>a.platform===platform);
  async function load(){if(!manifestFile.current)return;const next=await readPackSelection(manifestFile.current,images.current);setSelection(next);setPreview(null);setResult(null);setConfirm({});setPendingId(null);setLocal(prev=>({...prev,...next.shaPreviews}));setFileMap(prev=>({...prev,...(next.fileBySha||{})}));}
  const accountMap=()=>Object.fromEntries(Object.entries(map).filter(([,value])=>value));
  const request=()=>({manifest:selection!.manifest,files:selection!.files,accountMap:accountMap()});
  const rows:any[]=preview?.items||[];
  const packId=preview?.packId||selection?.manifest?.pack_id;
  const importable=rows.filter(r=>!r.blocked&&(r.outcome==='new'||(r.outcome==='changed'&&confirm[r.key])));
  return <div className="space-y-5">
    <h2 className="text-xl">Import content pack (drafts only)</h2>
    <p className="text-sm border border-amber-700 rounded-lg p-3 text-amber-200">Importing creates unapproved local drafts with no image attached. It does not upload to BrightBean, approve, schedule or publish anything. An image is uploaded only when you explicitly press Upload and attach image on an imported draft below. Proposed times are suggestions only and are never shifted.</p>
    {error&&<p role="alert" className="p-3 rounded-lg bg-red-950 text-red-200">{error}</p>}{notice&&<p role="status" className="p-3 bg-green-950 rounded-lg">{notice}</p>}{busy&&<p role="status">Working…</p>}
    <div className="grid md:grid-cols-2 gap-4">
      <label className="block">Content pack manifest (JSON)<input aria-label="Content pack manifest" type="file" accept="application/json,.json" className={inputClass} disabled={busy} onChange={e=>{const file=e.target.files?.[0];if(file){manifestFile.current=file;void guarded(load);}}}/></label>
      <label className="block">Pack images (JPEG/PNG)<input aria-label="Pack images" type="file" multiple accept="image/png,image/jpeg" className={inputClass} disabled={busy} onChange={e=>{images.current=Array.from(e.target.files||[]);if(manifestFile.current)void guarded(load);}}/></label>
    </div>
    {selection&&<div className="space-y-2">
      <p>Pack <strong>{String(selection.manifest?.pack_id??'unknown')}</strong> version {String(selection.manifest?.pack_version??'?')} • {selection.files.length} image file(s) matched{selection.missing.length?` • missing: ${selection.missing.join(', ')}`:''}</p>
      {selection.manifestIssues.map((i,n)=><p key={n} role="alert" className="text-red-300">{i.message}</p>)}
      <fieldset className="space-y-2"><legend>Destination accounts (choose explicitly)</legend>
        {['instagram','facebook'].map(platform=><label key={platform} className="block capitalize">{platform}<select className={inputClass} value={map[platform]||''} onChange={e=>{setMap({...map,[platform]:e.target.value});setPreview(null);}}><option value="">Not mapped — these variants are blocked</option>{byPlatform(platform).map(a=><option key={a.id} value={a.id}>{a.name} ({a.connection})</option>)}</select></label>)}
      </fieldset>
      <button className={button} disabled={busy||!selection.manifest} onClick={()=>void guarded(async()=>{const data=await importRequest('import_preview',request());setPreview(data);setResult(null);setConfirm({});})}>Preview import</button>
    </div>}
    {preview&&<div className="space-y-3">
      <p>{preview.summary.total} draft intents • {preview.summary.ready} ready • {preview.summary.blocked} blocked • {preview.summary.stale} with passed proposed times. {preview.notice}</p>
      {preview.issues.filter((i:any)=>i.severity==='error'&&!i.variantId).map((i:any,n:number)=><p key={n} role="alert" className="text-red-300">{i.message}</p>)}
      {rows.map(row=><article key={row.key} className="border border-gray-700 rounded-xl p-4 grid md:grid-cols-[160px_1fr] gap-4" data-testid="pack-row">
        {selection?.previews[row.asset.path]?<img src={selection.previews[row.asset.path]} alt={row.alt} className="h-40 w-40 object-contain"/>:<p className="text-sm text-gray-400">No local image preview</p>}
        <div className="space-y-2"><div className="flex justify-between gap-2"><strong>{row.platform} • {row.title||row.postId} • {row.variantId}</strong><span>{label[row.outcome]||row.outcome}</span></div>
          <p className="whitespace-pre-wrap">{row.caption}</p>{row.firstComment&&<p className="whitespace-pre-wrap text-sm">First comment: {row.firstComment}</p>}
          <p className="text-sm text-gray-300">Alt text: {row.alt}</p><p className="text-sm">Destination: {row.account?`${row.account.platform} — ${row.account.name}`:'not mapped'}</p>
          <p className="text-sm">{row.proposedAt?`${jamaicaDisplay(row.proposedAt)} Jamaica`:'No proposed time'} — proposed — not scheduled{row.stale&&<strong className="text-amber-300"> • Time has passed: choose a new time deliberately before approval</strong>}</p>
          {row.blocked&&<p role="alert" className="text-red-300">Blocked: {row.reason}</p>}
          {row.outcome==='changed'&&<div className="text-sm border border-amber-700 rounded p-2"><p>Pack change for existing draft (revision {row.existing.version}):</p>{row.diff.map((d:any)=><p key={d.field} className="whitespace-pre-wrap">{d.field}: “{d.before}” → “{d.after}”</p>)}<label><input type="checkbox" checked={!!confirm[row.key]} onChange={e=>setConfirm({...confirm,[row.key]:e.target.checked})}/> Update this draft to the new pack content</label></div>}
          {(row.outcome==='locked'||row.outcome==='edited')&&<p className="text-sm text-amber-300">{row.outcome==='locked'?`Draft is ${row.existing.state}; imports never change it.`:'Draft was edited after import; it is protected.'}</p>}
        </div></article>)}
      <button className={button} disabled={busy||!importable.length} onClick={()=>void guarded(async()=>{
        const requestId=pendingId||crypto.randomUUID();setPendingId(requestId);
        const confirmMap=Object.fromEntries(rows.filter(r=>r.outcome==='changed'&&confirm[r.key]).map(r=>[r.key,r.existing.version]));
        const data=await importRequest('import_commit',{...request(),requestId,confirm:confirmMap});setPendingId(null);setResult(data);await onChanged();setNotice(`Import finished: ${data.counts.created} created, ${data.counts.unchanged} unchanged, ${data.counts.updated} updated, ${data.counts.conflict} conflicts, ${data.counts.blocked} blocked. No media uploaded, nothing approved or scheduled.`);})}>Import {importable.length} draft(s)</button>
      {pendingId&&packId&&<button className={button} disabled={busy} onClick={()=>void guarded(async()=>{const data=await importStatusRequest({packId,requestId:pendingId});if(data.run){setPendingId(null);setResult({...data.run,results:data.run.results});await onChanged();setNotice('The earlier request had completed. Its results are shown below; nothing was imported twice.');}else{setNotice('No result recorded for the earlier request. It is safe to press Import again.');}})}>Check earlier import request</button>}
    </div>}
    {result&&<div className="space-y-1" aria-label="Import results">{result.results.map((r:any)=><p key={`${r.postId}/${r.variantId}`}>{r.variantId}: <strong>{label[r.status]||r.status}</strong>{r.draftId&&<> • <button className="underline" onClick={()=>onOpenDraft(r.draftId)}>Open draft</button> (revision {r.version})</>}{r.reason&&` — ${r.reason}`}</p>)}</div>}
    <div className="space-y-2"><h3 className="text-lg">Imported content-pack drafts</h3>
      <label className="block">Reselect pack images to show pending media<input aria-label="Reselect pack images" type="file" multiple accept="image/png,image/jpeg" className={inputClass} disabled={busy} onChange={e=>{const files=Array.from(e.target.files||[]);void guarded(async()=>{const hashes=await hashLocalImages(files),indexed=await indexLocalFiles(files);setLocal(prev=>({...prev,...hashes}));setFileMap(prev=>({...prev,...indexed}));});}}/></label>
      {items.length>0&&<button className={button} disabled={busy||!writesEnabled||!items.some(i=>!i.mediaCount&&fileMap[i.asset?.sha256])} onClick={()=>void guarded(async()=>{const results=await attachAll(items,fileMap,r=>setAttach(prev=>({...prev,[r.draftId]:r})));const n=(s:string)=>results.filter(r=>r.status===s).length;await onChanged();setNotice(`Attach all finished sequentially: ${n('attached')+n('already_attached')} attached, ${n('uncertain')} uncertain (reconcile, do not retry), ${n('failed')} failed, ${n('skipped')} skipped. Each draft was processed independently.`);})}>Attach all</button>}
      {!items.length&&<p className="text-gray-400">No content-pack drafts have been imported.</p>}
      {items.map(item=>{const preview=local[item.asset?.sha256];return <div key={`${item.packId}/${item.postId}/${item.variantId}`} className="border border-gray-700 rounded-lg p-3 flex gap-3" data-testid="imported-row">
        {preview&&<img src={preview} alt={item.asset?.alt||''} className="h-16 w-16 object-contain"/>}
        <div className="space-y-1"><p>{item.variantId} • {item.platform} • draft revision {item.version} • {item.state.replaceAll('_',' ')}{item.edited?' • edited after import':''} <button className="underline" onClick={()=>onOpenDraft(item.draftId)}>Open draft</button></p>
          <p className="text-sm">{item.mediaCount?'Media attached.':'No media attached — this draft cannot be approved or scheduled yet.'} {item.mediaCount?'':preview?'Image selected locally (not uploaded).':'Media missing — reselect file. (Files must be selected again after any page refresh.)'}</p>
          {!item.mediaCount&&<button className={button} disabled={busy||!writesEnabled||!fileMap[item.asset?.sha256]||attach[item.draftId]?.status==='uncertain'} onClick={()=>void guarded(async()=>{const r=await attachImportedMedia(item,fileMap[item.asset.sha256]);setAttach(prev=>({...prev,[item.draftId]:r}));await onChanged();})}>Upload and attach image</button>}
          {!item.mediaCount&&!writesEnabled&&<p className="text-sm text-amber-300">Provider writes are disabled until owner-authorized UAT. Nothing can be uploaded or attached.</p>}
          {attach[item.draftId]&&<p className={`text-sm ${attach[item.draftId].status==='attached'||attach[item.draftId].status==='already_attached'?'text-green-300':'text-red-300'}`} role="status">{attach[item.draftId].status==='uncertain'?'Upload outcome uncertain: reconcile in Content Studio, do not retry.':attach[item.draftId].message}{attach[item.draftId].providerId&&` Provider media ${attach[item.draftId].providerId} • sha256 ${attach[item.draftId].sha256}${attach[item.draftId].reused?' • reused existing upload':''}.`}{attach[item.draftId].altStatus&&attach[item.draftId].altStatus!=='echoed_by_provider'&&attach[item.draftId].altStatus!=='matches_existing'&&' Alt text delivery is not confirmed by the provider; verify it in BrightBean.'}</p>}
          <p className="text-sm text-gray-400">Proposed {item.proposedAt?`${jamaicaDisplay(item.proposedAt)} Jamaica`:'time: none'} — proposed — not scheduled</p></div></div>;})}
    </div>
  </div>;
}
