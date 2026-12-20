// WP-OPS-01: pure response-time and assignment measurement. No I/O, no clock reads
// (callers pass `now`), so every figure is reproducible from the stored rows alone.
// Rule: unknown stays unknown. A wait that is still open is never turned into a
// number, and a missing assignment timestamp never becomes a guessed delay.

export type Direction = 'inbound' | 'outbound';
export interface ConversationEvent {
  conversationId: string;
  direction: Direction;
  at: string | number | Date;
  /** Staff member who sent an outbound message, when the source records it. */
  userId?: string | null;
}
export interface AssignmentChange { at: string | number | Date; userId: string | null }
export interface BusinessHours {
  /** Minutes east of UTC (Jamaica is -300). */
  utcOffsetMinutes: number;
  /** Open weekdays, 0 = Sunday ... 6 = Saturday, in the local offset above. */
  openDays: number[];
  startMinute: number; // local minute of day, inclusive
  endMinute: number;   // local minute of day, exclusive; must be > startMinute
}
export interface ResponseSample {
  conversationId: string;
  inboundAt: number;
  respondedAt: number;
  elapsedMs: number;
  /** Business-hours elapsed time, or null when no business hours were configured. */
  businessMs: number | null;
  responderId: string | null;
  isFirstResponse: boolean;
}
export interface OpenWait { conversationId: string; waitingSince: number; ageMs: number; businessAgeMs: number | null }
export interface ConversationResult {
  conversationId: string;
  samples: ResponseSample[];
  openWait: OpenWait | null;
  invalidEvents: number;
}

const toMs = (v: string | number | Date): number | null => {
  const n = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Date.parse(v) : NaN;
  return Number.isFinite(n) ? n : null;
};
const MIN = 60_000, DAY = 86_400_000;

export function validBusinessHours(h?: BusinessHours | null): h is BusinessHours {
  return !!h && Number.isFinite(h.utcOffsetMinutes) && Math.abs(h.utcOffsetMinutes) <= 14 * 60
    && Number.isInteger(h.startMinute) && Number.isInteger(h.endMinute)
    && h.startMinute >= 0 && h.endMinute <= 1440 && h.endMinute > h.startMinute
    && Array.isArray(h.openDays) && h.openDays.length > 0 && h.openDays.every(d => Number.isInteger(d) && d >= 0 && d <= 6);
}

/** Milliseconds of [from, to] that fall inside business hours. Negative spans give 0. */
export function businessMsBetween(from: number, to: number, hours: BusinessHours): number {
  if (!(to > from)) return 0;
  const off = hours.utcOffsetMinutes * MIN;
  // Walk local-day by local-day; bounded because callers pass a bounded window.
  let total = 0;
  let dayStart = Math.floor((from + off) / DAY) * DAY - off; // UTC ms of local midnight
  for (; dayStart < to; dayStart += DAY) {
    const weekday = new Date(dayStart + off).getUTCDay();
    if (!hours.openDays.includes(weekday)) continue;
    const open = dayStart + hours.startMinute * MIN, close = dayStart + hours.endMinute * MIN;
    const lo = Math.max(from, open), hi = Math.min(to, close);
    if (hi > lo) total += hi - lo;
  }
  return total;
}

/**
 * Pair inbound messages with the next outbound reply for ONE conversation.
 * An inbound opens a wait only when none is open; further inbound messages keep the
 * original waiting-since. The next outbound closes it. Outbound messages with no open
 * wait (staff-initiated) produce no sample. Events with unparseable times are dropped
 * and counted. Same-timestamp ties order inbound first so a reply is never negative.
 */
export function measureConversation(
  conversationId: string,
  events: ConversationEvent[],
  opts: { now: number; hours?: BusinessHours | null },
): ConversationResult {
  const hours = validBusinessHours(opts.hours) ? opts.hours : null;
  let invalid = 0;
  const rows: { at: number; direction: Direction; userId: string | null }[] = [];
  for (const e of events) {
    const at = toMs(e.at);
    if (at === null || (e.direction !== 'inbound' && e.direction !== 'outbound')) { invalid++; continue; }
    rows.push({ at, direction: e.direction, userId: e.userId || null });
  }
  rows.sort((a, b) => a.at - b.at || (a.direction === b.direction ? 0 : a.direction === 'inbound' ? -1 : 1));
  const samples: ResponseSample[] = [];
  let waiting: number | null = null;
  for (const r of rows) {
    if (r.direction === 'inbound') { if (waiting === null) waiting = r.at; continue; }
    if (waiting === null) continue;
    samples.push({
      conversationId, inboundAt: waiting, respondedAt: r.at, elapsedMs: r.at - waiting,
      businessMs: hours ? businessMsBetween(waiting, r.at, hours) : null,
      responderId: r.userId, isFirstResponse: samples.length === 0,
    });
    waiting = null;
  }
  const openWait: OpenWait | null = waiting === null ? null : {
    conversationId, waitingSince: waiting, ageMs: Math.max(0, opts.now - waiting),
    businessAgeMs: hours ? businessMsBetween(waiting, opts.now, hours) : null,
  };
  return { conversationId, samples, openWait, invalidEvents: invalid };
}

export interface AssignmentResult {
  status: 'measured' | 'unknown';
  /** Unknown reasons: no_assignment_history, never_assigned, no_inbound. */
  reason?: string;
  delayMs?: number;
  reassignments: number;
  currentAssigneeId: string | null;
}

/**
 * Assignment delay = first inbound -> first assignment to a person. Assigned before the
 * first inbound counts as 0. Without a recorded history the delay is unknown; the
 * current assignee alone is never used to invent a timestamp. Reassignments count
 * changes between two different people (unassign then assign the same person is not one).
 */
export function measureAssignment(
  firstInboundAt: string | number | Date | null | undefined,
  history: AssignmentChange[] | null | undefined,
  currentAssigneeId: string | null = null,
): AssignmentResult {
  const inbound = firstInboundAt == null ? null : toMs(firstInboundAt);
  if (inbound === null) return { status: 'unknown', reason: 'no_inbound', reassignments: 0, currentAssigneeId };
  if (!history || history.length === 0) return { status: 'unknown', reason: 'no_assignment_history', reassignments: 0, currentAssigneeId };
  const changes = history.map(h => ({ at: toMs(h.at), userId: h.userId || null })).filter((h): h is { at: number; userId: string | null } => h.at !== null).sort((a, b) => a.at - b.at);
  let reassignments = 0, last: string | null = null;
  for (const c of changes) { if (c.userId) { if (last && last !== c.userId) reassignments++; last = c.userId; } }
  const before = [...changes].reverse().find(c => c.at <= inbound);
  if (before?.userId) return { status: 'measured', delayMs: 0, reassignments, currentAssigneeId };
  const first = changes.find(c => c.at > inbound && c.userId);
  if (!first) return { status: 'unknown', reason: 'never_assigned', reassignments, currentAssigneeId };
  return { status: 'measured', delayMs: first.at - inbound, reassignments, currentAssigneeId };
}

export interface Distribution { count: number; medianMs: number | null; p90Ms: number | null; maxMs: number | null }
/** Nearest-rank percentile on a copy; empty input is unknown (null), never 0. */
export function percentile(values: number[], p: number): number | null {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return null;
  return v[Math.min(v.length - 1, Math.max(0, Math.ceil((p / 100) * v.length) - 1))];
}
export function distribution(values: number[]): Distribution {
  const v = values.filter(Number.isFinite);
  return { count: v.length, medianMs: percentile(v, 50), p90Ms: percentile(v, 90), maxMs: v.length ? Math.max(...v) : null };
}

export interface SlaSummary {
  targetMs: number;
  met: number;
  breached: number;
  /** Open waits younger than the target: undecided, excluded from the rate. */
  pending: number;
  /** met / (met + breached); null when nothing is decided. */
  rate: number | null;
}
export interface ResponseReport {
  conversations: number;
  conversationsWithInbound: number;
  invalidEvents: number;
  firstResponse: Distribution;
  response: Distribution;
  firstResponseBusiness: Distribution | null;
  unanswered: { count: number; oldestAgeMs: number | null };
  sla: SlaSummary | null;
  byResponder: Record<string, Distribution>;
  assignment: {
    measured: number; unknown: number; delay: Distribution; reassigned: number;
    unassignedWithOpenWait: number;
  };
}

/**
 * Aggregate many conversations. SLA counts the chosen clock (business hours when
 * configured, else wall clock) of FIRST responses; an open first wait older than the
 * target is a breach, a younger one is pending. `assignments` maps conversation -> result.
 */
export function buildReport(
  results: ConversationResult[],
  opts: { slaTargetMs?: number | null; hasBusinessHours?: boolean; assignments?: Map<string, AssignmentResult> | null; unassigned?: Set<string> | null },
): ResponseReport {
  const clock = (s: { elapsedMs: number; businessMs: number | null }) => opts.hasBusinessHours && s.businessMs !== null ? s.businessMs : s.elapsedMs;
  const all = results.flatMap(r => r.samples);
  const firsts = all.filter(s => s.isFirstResponse);
  const byResp: Record<string, number[]> = {};
  for (const s of all) (byResp[s.responderId ?? 'unknown'] ||= []).push(clock(s));
  const open = results.map(r => r.openWait).filter((w): w is OpenWait => !!w);
  let sla: SlaSummary | null = null;
  const target = opts.slaTargetMs;
  if (typeof target === 'number' && Number.isFinite(target) && target > 0) {
    let met = 0, breached = 0, pending = 0;
    for (const s of firsts) clock(s) <= target ? met++ : breached++;
    for (const r of results) {
      // Only a conversation never answered has an open FIRST wait.
      if (!r.openWait || r.samples.length) continue;
      const age = opts.hasBusinessHours && r.openWait.businessAgeMs !== null ? r.openWait.businessAgeMs : r.openWait.ageMs;
      age > target ? breached++ : pending++;
    }
    sla = { targetMs: target, met, breached, pending, rate: met + breached ? met / (met + breached) : null };
  }
  const asg = [...(opts.assignments?.values() ?? [])];
  const measured = asg.filter(a => a.status === 'measured');
  return {
    conversations: results.length,
    conversationsWithInbound: results.filter(r => r.samples.length || r.openWait).length,
    invalidEvents: results.reduce((n, r) => n + r.invalidEvents, 0),
    firstResponse: distribution(firsts.map(clock)),
    response: distribution(all.map(clock)),
    firstResponseBusiness: opts.hasBusinessHours ? distribution(firsts.map(s => s.businessMs ?? NaN)) : null,
    unanswered: { count: open.length, oldestAgeMs: open.length ? Math.max(...open.map(w => w.ageMs)) : null },
    sla,
    byResponder: Object.fromEntries(Object.entries(byResp).map(([k, v]) => [k, distribution(v)])),
    assignment: {
      measured: measured.length, unknown: asg.length - measured.length,
      delay: distribution(measured.map(a => a.delayMs as number)),
      reassigned: asg.filter(a => a.reassignments > 0).length,
      unassignedWithOpenWait: opts.unassigned ? results.filter(r => r.openWait && opts.unassigned!.has(r.conversationId)).length : 0,
    },
  };
}

/** Group a flat event list by conversation (insertion order of first appearance). */
export function groupEvents(events: ConversationEvent[]): Map<string, ConversationEvent[]> {
  const m = new Map<string, ConversationEvent[]>();
  for (const e of events) { const k = String(e.conversationId); const a = m.get(k); a ? a.push(e) : m.set(k, [e]); }
  return m;
}
