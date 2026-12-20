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
  insert(row: DraftRecord & { created_by: string }): Promise<void>;
  get(id: string): Promise<DraftRecord | null>;
  update(row: DraftRecord): Promise<void>;
  list(conversationRef: string): Promise<DraftRecord[]>;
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
  const ok = (e: any) => { if (e) fail(503, 'Draft storage is unavailable. The reviewed migration may be pending.'); };
  return {
    async insert(r) { ok((await t().insert(r)).error); },
    async get(id) { const { data, error } = await t().select('*').eq('id', id).maybeSingle(); ok(error); return (data as DraftRecord) || null; },
    async update(r) { const { id, created_by, ...rest } = r as any; ok((await t().update(rest).eq('id', id)).error); },
    async list(ref) { const { data, error } = await t().select('*').eq('conversation_ref', ref).order('created_at', { ascending: false }).limit(20); ok(error); return (data as DraftRecord[]) || []; },
  };
}

export async function handleAiDrafts(req: VercelRequest, res: VercelResponse, deps: Deps) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (req.method !== 'POST') fail(405, 'Unsupported request method.');
    // Flag gate first: with the flag off no data is touched and nothing is processed.
    if (!aiDraftsEnabled(deps.env ?? process.env)) fail(404, 'AI drafting is not enabled.');
    const caller = await deps.authenticate(req);
    if (!caller) fail(401, 'Authentication required.');
    if (!ROLES.includes(caller!.role)) fail(403, 'AI drafts require an active owner, manager or rep.');
    if (!deps.store) fail(503, 'AI drafts are unavailable.');
    const store = deps.store!;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as any;
    const action = String(req.query.action);
    if (action === 'aiDraftCreate') {
      const ref = str(b.conversationRef, 200);
      if (!Array.isArray(b.messages) || b.messages.length > 20 || !Array.isArray(b.snippets) || b.snippets.length > 100) fail(400, 'Invalid request.');
      const messages = b.messages.map((m: any) => ({ from: m?.from === 'staff' ? 'staff' : 'customer', text: typeof m?.text === 'string' ? m.text.slice(0, 4000) : '' }));
      const snippets = b.snippets.filter((s: any) => s && typeof s.id === 'string' && typeof s.title === 'string' && typeof s.body === 'string').map((s: any) => ({ id: s.id.slice(0, 80), title: s.title.slice(0, 200), body: s.body.slice(0, 2000) }));
      const knownNames = Array.isArray(b.knownNames) ? b.knownNames.filter((n: any) => typeof n === 'string').slice(0, 10) : [];
      const out = await generateDraft({ messages, snippets, knownNames }, deps.model, deps.env ?? process.env);
      if (out.status !== 'pending') return res.json({ success: true, handoff: true, reason: out.status === 'handoff' ? out.reason : out.status });
      const draft = newDraft(randomUUID(), ref, out.text, out.sources);
      await store.insert({ ...draft, created_by: caller!.id });
      return res.json({ success: true, draft });
    }
    if (action === 'aiDraftList') return res.json({ success: true, drafts: await store.list(str(b.conversationRef, 200)) });
    const d = await store.get(str(b.id, 64));
    if (!d) fail(404, 'Draft not found.');
    if (action === 'aiDraftEdit') { const n = editDraft(d!, caller!.id, str(b.text, 1500)); await store.update(n); return res.json({ success: true, draft: n }); }
    if (action === 'aiDraftApprove') { const n = approveDraft(d!, caller!.id, str(b.text, 1500)); await store.update(n); return res.json({ success: true, draft: n, sent: false }); }
    if (action === 'aiDraftReject') { const n = rejectDraft(d!, caller!.id); await store.update(n); return res.json({ success: true, draft: n }); }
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
