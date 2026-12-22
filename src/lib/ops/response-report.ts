// WP-OPS-01 read-only reporting path. Dispatched from api/crm.ts (target=ops,
// action=responseTimes); owner/manager session only; no writes, no provider calls.
import { createClient } from '@supabase/supabase-js';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { buildReport, groupEvents, measureAssignment, measureConversation, validBusinessHours, type AssignmentResult, type BusinessHours, type ConversationEvent } from './response-time.js';

export const DEFAULT_WINDOW_DAYS = 30, MAX_WINDOW_DAYS = 90, PAGE = 1000, MAX_ROWS = 20_000, MAX_CHATS = 50_000;

// Canonical authenticate() pattern from api/users.ts. STACKING: once WP-SEC-01
// (src/lib/api-auth.ts authenticateRequest) is on the base, replace this with it.
async function authenticateManager(req: VercelRequest, res: VercelResponse): Promise<boolean> {
  res.setHeader('Cache-Control', 'private, no-store');
  const header = req.headers?.authorization;
  const token = typeof header === 'string' && header.length <= 8192 && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) { res.status(401).json({ success: false, error: 'Authentication required' }); return false; }
  const url = process.env.SUPABASE_PROJECT_URL || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !secret) { res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' }); return false; }
  try {
    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
    const { data, error } = await createClient(url, anon, options).auth.getUser(token);
    if (error || !data?.user) { res.status(401).json({ success: false, error: 'Invalid or expired session. Please log in again.' }); return false; }
    const { data: profile, error: pe } = await createClient(url, secret, options).from('user_profiles').select('id, role, is_active').eq('id', data.user.id).eq('is_active', true).maybeSingle();
    if (pe) { res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' }); return false; }
    if (!profile || profile.id !== data.user.id) { res.status(403).json({ success: false, error: 'Account not found or inactive' }); return false; }
    if (!['owner', 'manager'].includes(profile.role)) { res.status(403).json({ success: false, error: 'Insufficient permissions' }); return false; }
    return true;
  } catch { res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' }); return false; }
}

const one = (v: unknown) => (Array.isArray(v) ? v[0] : v) as string | undefined;
const int = (v: unknown, lo: number, hi: number): number | null => {
  const s = one(v); if (s === undefined || s === '') return null;
  const n = Number(s); return Number.isInteger(n) && n >= lo && n <= hi ? n : NaN;
};

/** Validate query params. Returns an error string or the parsed options. */
export function parseOptions(q: Record<string, unknown>): { error: string } | { days: number; slaMs: number | null; hours: BusinessHours | null } {
  const days = int(q.days, 1, MAX_WINDOW_DAYS); if (Number.isNaN(days)) return { error: 'days must be 1-90' };
  const sla = int(q.slaMinutes, 1, 10_080); if (Number.isNaN(sla)) return { error: 'slaMinutes must be 1-10080' };
  const names = ['tzOffsetMinutes', 'openDays', 'startMinute', 'endMinute'], given = names.filter(n => one(q[n]) !== undefined);
  let hours: BusinessHours | null = null;
  if (given.length) {
    if (given.length !== names.length) return { error: 'business hours need tzOffsetMinutes, openDays, startMinute and endMinute together' };
    const days_ = String(one(q.openDays)).split(',').map(s => Number(s));
    hours = { utcOffsetMinutes: Number(one(q.tzOffsetMinutes)), openDays: days_, startMinute: Number(one(q.startMinute)), endMinute: Number(one(q.endMinute)) };
    if (!validBusinessHours(hours)) return { error: 'invalid business hours' };
  }
  return { days: days ?? DEFAULT_WINDOW_DAYS, slaMs: sla === null ? null : sla * 60_000, hours };
}

export async function handleResponseTimes(req: VercelRequest, res: VercelResponse, sb: any, now: number = Date.now()) {
  if (req.method !== 'GET') return res.status(405).json({ success: false, error: 'Method not allowed' });
  if (!(await authenticateManager(req, res))) return;
  const opts = parseOptions(req.query as Record<string, unknown>);
  if ('error' in opts) return res.status(400).json({ success: false, error: opts.error });
  const since = new Date(now - opts.days * 86_400_000).toISOString();
  const events: ConversationEvent[] = [];
  let truncated = false;
  // Oldest-first so every conversation keeps its true opening message (newest-first would
  // start waits mid-conversation). The cap therefore drops the NEWEST rows; `truncated`
  // and `coveredUntil` say so. Reads MAX_ROWS+1 at most, to know whether more exist.
  for (let from = 0; ; from += PAGE) {
    const size = Math.min(PAGE, MAX_ROWS + 1 - events.length);
    // Ordered read of stored rows only; id tiebreak keeps paging deterministic.
    const { data, error } = await sb.from('whatsapp_messages').select('chat_id, direction, created_at').gte('created_at', since).order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + size - 1);
    if (error) return res.status(500).json({ success: false, error: 'Could not read stored messages' });
    for (const r of data || []) events.push({ conversationId: r.chat_id, direction: r.direction, at: r.created_at });
    if (events.length > MAX_ROWS) { events.length = MAX_ROWS; truncated = true; break; }
    if (!data || data.length < size) break;
  }
  const coveredUntil = events.length ? String(events[events.length - 1].at) : null;
  // Page the chat read too (a silent 1000-row cap would misclassify chats as unassigned), but bounded:
  // reads at most MAX_CHATS+1 rows. Chats past the cap have UNKNOWN assignment (never counted as unassigned).
  const chats: any[] = [];
  let chatsTruncated = false;
  for (let from = 0; ; from += PAGE) {
    const size = Math.min(PAGE, MAX_CHATS + 1 - chats.length);
    const { data, error } = await sb.from('whatsapp_chats').select('chat_id, assigned_to_user_id').order('chat_id', { ascending: true }).range(from, from + size - 1);
    if (error) return res.status(500).json({ success: false, error: 'Could not read chat assignments' });
    chats.push(...(data || []));
    if (chats.length > MAX_CHATS) { chats.length = MAX_CHATS; chatsTruncated = true; break; }
    if (!data || data.length < size) break;
  }
  const assignee = new Map<string, string | null>(chats.map((c: any) => [c.chat_id, c.assigned_to_user_id || null]));
  const grouped = groupEvents(events);
  const results = [...grouped].map(([id, evs]) => measureConversation(id, evs, { now, hours: opts.hours }));
  // No assignment-timestamp history is stored (whatsapp_chats.updated_at moves on any edit),
  // so delay stays unknown; only current load is reported.
  const assignments = new Map<string, AssignmentResult>();
  const unassigned = new Set<string>();
  for (const r of results) {
    const inbound = (grouped.get(r.conversationId) || []).filter(e => e.direction === 'inbound').map(e => Date.parse(String(e.at))).filter(Number.isFinite);
    assignments.set(r.conversationId, measureAssignment(inbound.length ? Math.min(...inbound) : null, null, assignee.get(r.conversationId) ?? null));
    if (!assignee.get(r.conversationId) && !(chatsTruncated && !assignee.has(r.conversationId))) unassigned.add(r.conversationId);
  }
  const report = buildReport(results, { slaTargetMs: opts.slaMs, hasBusinessHours: !!opts.hours, assignments, unassigned });
  return res.status(200).json({
    success: true, generatedAt: new Date(now).toISOString(), windowDays: opts.days, since,
    source: 'whatsapp_messages + whatsapp_chats', truncated, chatsTruncated, coveredUntil, businessHours: opts.hours, report,
    notes: ['responder identity is not stored on messages, so per-responder figures group under "unknown"', 'assignment delay is unknown: no assignment timestamps are stored', 'open waits are excluded from response distributions', 'business hours use a fixed UTC offset (no DST rules)', ...(chatsTruncated ? [`chat assignments read capped at ${MAX_CHATS}: chats beyond the cap have unknown assignment and are not counted as unassigned`] : []), ...(truncated ? [`truncated at ${MAX_ROWS} rows: newest messages after coveredUntil are not included; narrow days`] : [])],
  });
}
