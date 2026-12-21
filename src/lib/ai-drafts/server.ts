import { createClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { aiDraftsEnabled } from './config.js';
import { generateDraft, type ModelClient } from './draft.js';
import { approveDraft, editDraft, newDraft, rejectDraft, type DraftRecord } from './approval.js';

// Handler for AI reply DRAFT actions. Nothing here sends a message: approval only
// records who approved which exact text. Sending stays a separate staff action.
export const AI_DRAFT_ACTIONS = ['aiDraftCreate', 'aiDraftList', 'aiDraftEdit', 'aiDraftApprove', 'aiDraftReject'];
export const isAiDraftAction = (a: unknown) => AI_DRAFT_ACTIONS.includes(String(a));
const ROLES = ['owner', 'manager', 'rep'];

export interface Caller { id: string; role: string }
export interface DraftStore {
  insert(row: DraftRecord): Promise<void>;
  get(id: string): Promise<DraftRecord | null>;
  update(row: DraftRecord, expectedRevision: number): Promise<boolean>;
  list(conversationRef: string, createdBy: string | null): Promise<DraftRecord[]>;
  knownNames(contactId: string | null, callerId: string): Promise<string[]>;
}
export interface Deps { authenticate: (req: VercelRequest) => Promise<Caller | null>; store: DraftStore | null; model: ModelClient | null; env?: Record<string, string | undefined> }

class E extends Error { constructor(public status: number, m: string) { super(m); } }
const fail = (s: number, m: string): never => { throw new E(s, m); };
const str = (v: unknown, max: number) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : fail(400, 'Invalid request.'));

export async function defaultAuthenticate(req: VercelRequest): Promise<Caller | null> {
  const header = req.headers.authorization;
  if (typeof header !== 'string' || !/^Bearer \S+$/.test(header) || header.length > 8192) return null;
  const url = process.env.SUPABASE_PROJECT_URL || process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !anon || !secret) fail(503, 'AI drafts are unavailable.');
  const o = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
  const { data, error } = await createClient(url!, anon!, o).auth.getUser(header.slice(7));
  if (error || !data?.user) return null;
  const { data: p, error: pe } = await createClient(url!, secret!, o).from('user_profiles').select('id,role,is_active').eq('id', data.user.id).eq('is_active', true).maybeSingle();
  if (pe) fail(503, 'AI drafts are unavailable.');
  return p && p.is_active === true ? { id: p.id, role: p.role } : null;
}

export function supabaseStore(): DraftStore | null {
  const url = process.env.SUPABASE_PROJECT_URL || process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return null;
  const db = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  const t = () => db.from('ai_reply_drafts');
  const ok = (e: any) => { if (e) fail(503, 'Draft storage is unavailable.'); };
  return {
    async insert(r) { ok((await t().insert(r)).error); },
    async get(id) { const { data, error } = await t().select('*').eq('id', id).maybeSingle(); ok(error); return (data as DraftRecord) || null; },
    // Optimistic concurrency: only the row at the revision the caller read may be updated.
    async update(r, expectedRevision) { const { id, created_by, ...rest } = r as any; const { data, error } = await t().update(rest).eq('id', id).eq('revision', expectedRevision).select('id'); ok(error); return Array.isArray(data) && data.length === 1; },
    async list(ref, createdBy) { let q = t().select('*').eq('conversation_ref', ref); if (createdBy) q = q.eq('created_by', createdBy); const { data, error } = await q.order('created_at', { ascending: false }).limit(20); ok(error); return (data as DraftRecord[]) || []; },
    async knownNames(contactId, callerId) {
      const names: string[] = [];
      if (contactId && /^[0-9a-f-]{36}$/i.test(contactId)) { const { data } = await db.from('contacts').select('name').eq('id', contactId).maybeSingle(); if (data?.name) names.push(String(data.name)); }
      const { data: p } = await db.from('user_profiles').select('name').eq('id', callerId).maybeSingle(); if (p?.name) names.push(String(p.name));
      return names;
    },
  };
}

export async function handleAiDrafts(req: VercelRequest, res: VercelResponse, deps: Deps) {
  res.setHeader('Cache-Control', 'no-store');
  // Flag-off and unauthenticated are deliberately indistinguishable (same 404 body),
  // so callers cannot probe whether the feature is enabled.
  const hidden = () => fail(404, 'Not found.');
  try {
    if (req.method !== 'POST') fail(405, 'Unsupported request method.');
    // Flag gate first: with the flag off no data is touched and nothing is processed.
    if (!aiDraftsEnabled(deps.env ?? process.env)) hidden();
    const caller = await deps.authenticate(req);
    if (!caller) hidden();
    if (!ROLES.includes(caller!.role)) fail(403, 'AI drafts require an active owner, manager or rep.');
    if (!deps.store) fail(503, 'AI drafts are unavailable.');
    const store = deps.store!;
    const privileged = caller!.role === 'owner' || caller!.role === 'manager';
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as any;
    const action = String(req.query.action);
    // Reps may only touch drafts they created; owner/manager may touch any.
    const mine = (d: DraftRecord) => privileged || d.created_by === caller!.id;
    if (action === 'aiDraftCreate') {
      const ref = str(b.conversationRef, 200);
      if (!Array.isArray(b.messages) || b.messages.length > 20) fail(400, 'Invalid request.');
      // Grounding is a curated source: only owner/manager may supply snippets.
      const rawSnippets: any[] = Array.isArray(b.snippets) ? b.snippets : [];
      if (rawSnippets.length && !privileged) fail(403, 'Only an owner or manager can supply knowledge snippets.');
      if (rawSnippets.length > 50) fail(400, 'Invalid request.');
      const messages = b.messages.map((m: any) => ({ from: m?.from === 'staff' ? 'staff' : 'customer', text: typeof m?.text === 'string' ? m.text.slice(0, 4000) : '' }));
      const snippets = rawSnippets.filter((s: any) => s && typeof s.id === 'string' && typeof s.title === 'string' && typeof s.body === 'string').map((s: any) => ({ id: s.id.slice(0, 80), title: s.title.slice(0, 200), body: s.body.slice(0, 1000) }));
      // Names to scrub: derived server-side from the contact and caller, plus any supplied (additive only).
      const supplied = Array.isArray(b.knownNames) ? b.knownNames.filter((n: any) => typeof n === 'string').slice(0, 10) : [];
      const derived = await store.knownNames(typeof b.contactId === 'string' ? b.contactId : null, caller!.id).catch(() => []);
      const knownNames = [...derived, ...supplied];
      const out = await generateDraft({ messages, snippets, knownNames }, deps.model, deps.env ?? process.env);
      if (out.status !== 'pending') return res.json({ success: true, handoff: true, reason: out.status === 'handoff' ? out.reason : out.status });
      const draft = newDraft(randomUUID(), ref, out.text, out.sources, caller!.id);
      await store.insert(draft);
      return res.json({ success: true, draft });
    }
    if (action === 'aiDraftList') return res.json({ success: true, drafts: (await store.list(str(b.conversationRef, 200), privileged ? null : caller!.id)).filter(mine) });
    const d = await store.get(str(b.id, 64));
    if (!d || !mine(d)) fail(404, 'Draft not found.');
    const conflict = () => fail(409, 'Draft changed. Refresh and review the latest text.');
    if (action === 'aiDraftEdit') { const n = editDraft(d!, caller!.id, str(b.text, 1500)); if (!(await store.update(n, d!.revision))) conflict(); return res.json({ success: true, draft: n }); }
    // Approval and rejection are a decision: owner/manager only.
    if (action === 'aiDraftApprove' || action === 'aiDraftReject') {
      if (!privileged) fail(403, 'Only an owner or manager can approve or reject drafts.');
      const n = action === 'aiDraftApprove' ? approveDraft(d!, caller!.id, str(b.text, 1500)) : rejectDraft(d!, caller!.id);
      if (!(await store.update(n, d!.revision))) conflict();
      return res.json(action === 'aiDraftApprove' ? { success: true, draft: n, sent: false } : { success: true, draft: n });
    }
    fail(400, 'Unknown action.');
  } catch (err) {
    if (err instanceof E) return res.status(err.status).json({ error: err.message });
    // Domain errors from the pure approval library are safe, fixed strings.
    if (err instanceof Error && /^(A logged-in|Only pending|Text changed|Draft was|Invalid draft)/.test(err.message)) return res.status(409).json({ error: err.message });
    return res.status(500).json({ error: 'AI draft request failed.' });
  }
}

// No real model provider is wired. Enabling one is an owner-gated external integration.
export const productionDeps = (): Deps => ({ authenticate: defaultAuthenticate, store: supabaseStore(), model: null });
