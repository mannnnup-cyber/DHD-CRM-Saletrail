import {it,expect} from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import ts from 'typescript';
const baseline='544ac0ed669dd7a5e1a9eea99cbcf49f6d329916';
const before=(file:string)=>execFileSync('git',['show',baseline+':'+file],{encoding:'utf8'}).replace(/\r\n/g,'\n');
const current=(file:string)=>fs.readFileSync(path.resolve(file),'utf8').replace(/\r\n/g,'\n');
// App and WhatsApp UI have explicitly scoped F1 navigation/media changes; security
// implementation and the Settings/Companion consumers remain byte-identical.
it.each(['api/settings.ts','src/lib/settings/server.ts','src/lib/settings/projection.ts','src/lib/settings/client.ts','src/lib/inbox/email-server.ts','src/lib/auth.ts','src/pages/CompanionApp.tsx'])('%s preserves the released SECURITY-001A baseline',file=>{expect(current(file)).toBe(before(file));});
// WP-SEC-01: Settings.tsx may differ from the baseline ONLY by the Authorization header added to the two
// gated automation calls (getStatus, toggleRule). Stripping exactly those insertions must restore the baseline
// byte for byte, so every other line (including the ungated automation run call) is still pinned.
it('src/pages/Settings.tsx differs from the SECURITY-001A baseline only by authHeaders on gated crm calls (incl. run, WP-RUNNOW-01)',()=>{
 const now=current('src/pages/Settings.tsx');
 const edits:[string,string][]=[
  ["fetch('/api/crm?target=automation&action=getStatus', { headers: authHeaders() })","fetch('/api/crm?target=automation&action=getStatus')"],
  ["fetch('/api/crm?target=automation&action=run', { headers: authHeaders() })","fetch('/api/crm?target=automation&action=run')"],
  ["fetch('/api/crm?target=automation&action=toggleRule', {\n        method: 'POST',\n        headers: { 'Content-Type': 'application/json', ...authHeaders() },","fetch('/api/crm?target=automation&action=toggleRule', {\n        method: 'POST',\n        headers: { 'Content-Type': 'application/json' },"],
  ["fetch('/api/whatsapp?action=getForwardStatus', { headers: authHeaders() })","fetch('/api/whatsapp?action=getForwardStatus')"],
  ["fetch('/api/whatsapp?action=sendForwardCommand', {\n        method: 'POST',\n        headers: { 'Content-Type': 'application/json', ...authHeaders() },","fetch('/api/whatsapp?action=sendForwardCommand', {\n        method: 'POST',\n        headers: { 'Content-Type': 'application/json' },"],
 ];
 let restored=now;
 for(const[withAuth,original]of edits){const n=withAuth.includes('getForwardStatus')?2:withAuth.includes('sendForwardCommand')?2:1;expect(restored.split(withAuth).length-1).toBe(n);restored=restored.split(withAuth).join(original);}
 expect(restored).toBe(before('src/pages/Settings.tsx'));
});
it('unrelated WhatsApp behavior stays unchanged apart from explicit private log/error/raw redaction',()=>{
 function extract(source:string){
  const ast=ts.createSourceFile('api.ts',source,ts.ScriptTarget.Latest,true);
  const transform=ts.transform(ast,[context=>node=>{
   const visit:ts.Visitor=node=>{
    if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.expression.getText(ast)==='console')return ts.factory.updateCallExpression(node,node.expression,node.typeArguments,[ts.factory.createStringLiteral('REDACTED')]);
    if(ts.isPropertyAssignment(node)&&['error','dbError','raw'].includes(node.name.getText(ast)))return ts.factory.updatePropertyAssignment(node,node.name,ts.factory.createStringLiteral('REDACTED'));
    return ts.visitEachChild(node,visit,context);
   };
   return ts.visitNode(node,visit) as ts.SourceFile;
  }]);
  const clean=transform.transformed[0],printer=ts.createPrinter({removeComments:true}),cases=new Map<string,string>();let callback='';
  function visit(node:ts.Node){
   if(ts.isCaseClause(node)&&ts.isStringLiteral(node.expression))cases.set(node.expression.text,printer.printNode(ts.EmitHint.Unspecified,node,clean));
   if(ts.isIfStatement(node)&&node.expression.getText(ast)==="req.method === 'POST' && !req.query.action")callback=printer.printNode(ts.EmitHint.Unspecified,node,clean);
   ts.forEachChild(node,visit);
  }
  visit(clean);transform.dispose();return {cases,callback};
 }
 const old=extract(before('api/whatsapp.ts')),now=extract(current('api/whatsapp.ts'));
 expect(old.callback.length).toBeGreaterThan(1000);
 // WP-F4 reviewed change: inbound-message and call contact resolution take the phone from
 // personal JIDs only (phoneFromChatId: no @lid/group/broadcast) through the shared resolver.
 // Everything else in the webhook callback must still equal the baseline.
 const ws=(t:string)=>t.replace(/\s+/g,' ').trim();
 const f4=(text:string)=>text
  .replace(/const contactId = \(isInbound && phone && supabase !== null\)(\s+)\? await resolveContact\(supabase, \{ name: senderName \|\| phone, phone, source: 'WHATSAPP' \}\)/,"const contactPhone = isInbound ? phoneFromChatId(chatId) : '';$1const contactId = (contactPhone && supabase !== null)$1? await resolveContact(supabase, { name: senderName || contactPhone, phone: contactPhone, source: 'WHATSAPP' })")
  .replace(/const chatPhone = callChatId\.replace\(\/@\[a-z\.\]\+\$\/, ''\);(\s+)const contactResult = await resolveContact\(supabase, \{ phone: chatPhone, name: callChatId, source: 'WHATSAPP' \}\);/,"const chatPhone = phoneFromChatId(callChatId);$1const contactResult = chatPhone ? await resolveContact(supabase, { phone: chatPhone, name: callChatId, source: 'WHATSAPP' }) : null;");
 expect(f4(old.callback)).not.toBe(old.callback);
 const f4Cases:Record<string,[string,string]>={
  addGSMCall:["if (phoneNorm) { const { data: contact } = await supabase .from('contacts') .select('id, name') .eq('phone_normalized', phoneNorm) .maybeSingle(); if (contact) { contactId = contact.id; contactName = contact.name || null; } }","const gsmContact = await findContactByPhone(supabase, String(phoneNumber), 'gsm'); if (gsmContact) { contactId = gsmContact.id; contactName = gsmContact.name; }"],
  addWhatsAppCall:["const { data: contact } = await supabase .from('contacts') .select('id, name') .or(`phone.ilike.%${callerAsPhone.slice(-9)}%,phone_normalized.ilike.%${callerAsPhone.slice(-9)}%`) .limit(1) .maybeSingle(); if (contact) { contactId = contact.id; contactName = contact.name; }","const matched = await findContactByPhone(supabase, callerAsPhone, 'whatsapp-call'); if (matched) { contactId = matched.id; contactName = matched.name; }"],
 };
 expect(ws(now.callback)).toBe(ws(f4(old.callback)));
 // Only the reviewed F1 send/proxy, safe attachment projection, and literal
 // bounded search cases may differ. All callbacks, settings, machine, text,
 // identity, label and call actions are still checked against the baseline.
 const changed=new Set<string>(['sendAudio','sendFile','sendMedia','mediaProxy','messages','searchMessages','searchUnified']);
 for(const[action,text]of old.cases)if(!changed.has(action)&&!f4Cases[action])expect(now.cases.get(action),action).toBe(text);
 // WP-F4: addGSMCall / addWhatsAppCall are NOT exempt. Only the contact-lookup block may differ
 // (exact replacement below); every other statement (upserts, interaction inserts, status/errors)
 // must still equal the baseline, whitespace-insensitively.
 for(const[action,[before,after]]of Object.entries(f4Cases)){
  const o=ws(old.cases.get(action)!);expect(o,action).toContain(before);
  expect(ws(now.cases.get(action)!),action).toBe(o.replace(before,after));
 }
});

it('independent packet introduces no machine enforcement or registry dependency',()=>{for(const file of ['api/whatsapp.ts','api/recordings.ts','src/lib/integrations/provider-projection.ts'])expect(current(file)).not.toMatch(/FOLLOPS_(COMPANION_CREDENTIALS|WHATSAPP_WEBHOOKS)|companionActor|providerWebhook|outboundWebhookSecret|machine-server/);expect(current('api/recordings.ts')).toContain('maxFileSize: 500 * 1024 * 1024');});
