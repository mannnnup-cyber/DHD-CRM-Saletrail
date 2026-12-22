import { describe, expect, it, vi, beforeEach } from 'vitest';
import { buildReport, businessMsBetween, distribution, measureAssignment, measureConversation, percentile, type BusinessHours, type ConversationEvent } from '../src/lib/ops/response-time';

const t = (s: string) => Date.parse(s);
const ev = (direction: 'inbound' | 'outbound', at: string, userId?: string): ConversationEvent => ({ conversationId: 'c1', direction, at, userId });
// Jamaica (UTC-5, no DST), Mon-Fri 09:00-17:00.
const hrs: BusinessHours = { utcOffsetMinutes: -300, openDays: [1, 2, 3, 4, 5], startMinute: 540, endMinute: 1020 };
const NOW = t('2026-12-18T12:00:00Z');

describe('measureConversation', () => {
  it('measures first response and later responses', () => {
    const r = measureConversation('c1', [ev('inbound', '2026-12-14T15:00:00Z'), ev('outbound', '2026-12-14T15:10:00Z', 'u1'), ev('inbound', '2026-12-14T16:00:00Z'), ev('outbound', '2026-12-14T16:02:00Z', 'u2')], { now: NOW });
    expect(r.samples.map(s => [s.elapsedMs, s.isFirstResponse, s.responderId])).toEqual([[600_000, true, 'u1'], [120_000, false, 'u2']]);
    expect(r.openWait).toBeNull();
  });
  it('keeps the original wait when the customer sends several messages', () => {
    const r = measureConversation('c1', [ev('inbound', '2026-12-14T15:00:00Z'), ev('inbound', '2026-12-14T15:30:00Z'), ev('outbound', '2026-12-14T16:00:00Z')], { now: NOW });
    expect(r.samples[0].elapsedMs).toBe(3_600_000);
  });
  it('ignores staff-initiated outbound and leaves an unanswered inbound open, not numeric', () => {
    const r = measureConversation('c1', [ev('outbound', '2026-12-14T14:00:00Z'), ev('inbound', '2026-12-18T10:00:00Z')], { now: NOW });
    expect(r.samples).toEqual([]);
    expect(r.openWait).toMatchObject({ waitingSince: t('2026-12-18T10:00:00Z'), ageMs: 7_200_000 });
  });
  it('sorts unordered input, ties inbound first, drops invalid events and counts them', () => {
    const r = measureConversation('c1', [ev('outbound', '2026-12-14T15:00:00Z'), ev('inbound', '2026-12-14T15:00:00Z'), { conversationId: 'c1', direction: 'inbound', at: 'garbage' }, { conversationId: 'c1', direction: 'sideways' as any, at: '2026-12-14T15:00:00Z' }], { now: NOW });
    expect(r.samples[0].elapsedMs).toBe(0);
    expect(r.invalidEvents).toBe(2);
  });
  it('night hours: a 22:00 enquiry answered 09:30 next morning counts only business minutes', () => {
    // 2026-12-14 is a Monday. 22:00 local = 03:00Z next day; 09:30 local Tue = 14:30Z.
    const r = measureConversation('c1', [ev('inbound', '2026-12-15T03:00:00Z'), ev('outbound', '2026-12-15T14:30:00Z')], { now: NOW, hours: hrs });
    expect(r.samples[0].elapsedMs).toBe(11.5 * 3_600_000);
    expect(r.samples[0].businessMs).toBe(30 * 60_000);
  });
  it('weekend wait spanning Friday evening to Monday morning', () => {
    // Fri 2026-12-18 16:30 local = 21:30Z; Mon 2026-12-21 09:15 local = 14:15Z.
    expect(businessMsBetween(t('2026-12-18T21:30:00Z'), t('2026-12-21T14:15:00Z'), hrs)).toBe(30 * 60_000 + 15 * 60_000);
  });
  it('business-hours is null when unconfigured or invalid', () => {
    const a = measureConversation('c1', [ev('inbound', '2026-12-14T15:00:00Z'), ev('outbound', '2026-12-14T15:10:00Z')], { now: NOW });
    const b = measureConversation('c1', [ev('inbound', '2026-12-14T15:00:00Z'), ev('outbound', '2026-12-14T15:10:00Z')], { now: NOW, hours: { ...hrs, endMinute: 100 } });
    expect(a.samples[0].businessMs).toBeNull(); expect(b.samples[0].businessMs).toBeNull();
  });
});

describe('measureAssignment', () => {
  const inbound = '2026-12-14T15:00:00Z';
  it('unknown without history: never invents a delay from the current assignee', () => {
    expect(measureAssignment(inbound, [], 'u1')).toMatchObject({ status: 'unknown', reason: 'no_assignment_history', currentAssigneeId: 'u1' });
    expect(measureAssignment(inbound, null)).toMatchObject({ status: 'unknown' });
  });
  it('measures delay to first assignment and zero when already assigned', () => {
    expect(measureAssignment(inbound, [{ at: '2026-12-14T15:20:00Z', userId: 'u1' }])).toMatchObject({ status: 'measured', delayMs: 1_200_000 });
    expect(measureAssignment(inbound, [{ at: '2026-12-14T14:00:00Z', userId: 'u1' }])).toMatchObject({ status: 'measured', delayMs: 0 });
  });
  it('counts reassignments between different people only; unassign-reassign same person is not one', () => {
    const h = [{ at: '2026-12-14T15:05:00Z', userId: 'u1' }, { at: '2026-12-14T15:10:00Z', userId: null }, { at: '2026-12-14T15:15:00Z', userId: 'u1' }, { at: '2026-12-14T15:30:00Z', userId: 'u2' }];
    const r = measureAssignment(inbound, h, 'u2');
    expect(r.reassignments).toBe(1); expect(r.delayMs).toBe(300_000);
  });
  it('first assignment is the first non-null one even if history is unsorted; only unassignments is unknown', () => {
    expect(measureAssignment(inbound, [{ at: '2026-12-14T16:00:00Z', userId: 'u2' }, { at: '2026-12-14T15:10:00Z', userId: 'u1' }]).delayMs).toBe(600_000);
    expect(measureAssignment(inbound, [{ at: '2026-12-14T15:10:00Z', userId: null }])).toMatchObject({ status: 'unknown', reason: 'never_assigned' });
    expect(measureAssignment(null, [{ at: inbound, userId: 'u1' }])).toMatchObject({ reason: 'no_inbound' });
  });
});

describe('percentiles and report', () => {
  it('nearest-rank percentiles; empty is null not zero', () => {
    expect(percentile([10, 20, 30, 40, 50, 60, 70, 80, 90, 100], 90)).toBe(90);
    expect(percentile([5, 1, 3], 50)).toBe(3);
    expect(distribution([])).toEqual({ count: 0, medianMs: null, p90Ms: null, maxMs: null });
  });
  const conv = (id: string, evs: ConversationEvent[], hours?: BusinessHours) => measureConversation(id, evs.map(e => ({ ...e, conversationId: id })), { now: NOW, hours });
  it('SLA: met, breached, breached unanswered, pending unanswered', () => {
    const results = [
      conv('a', [ev('inbound', '2026-12-14T15:00:00Z'), ev('outbound', '2026-12-14T15:30:00Z')]), // 30m met
      conv('b', [ev('inbound', '2026-12-14T15:00:00Z'), ev('outbound', '2026-12-14T18:00:00Z')]), // 3h breach
      conv('c', [ev('inbound', '2026-12-17T12:00:00Z')]), // unanswered 24h breach
      conv('d', [ev('inbound', '2026-12-18T11:30:00Z')]), // unanswered 30m pending
    ];
    const rep = buildReport(results, { slaTargetMs: 3_600_000 });
    expect(rep.sla).toEqual({ targetMs: 3_600_000, met: 1, breached: 2, pending: 1, rate: 1 / 3 });
    expect(rep.firstResponse.count).toBe(2);
    expect(rep.unanswered.count).toBe(2);
    expect(rep.unanswered.oldestAgeMs).toBe(24 * 3_600_000);
  });
  it('an open later wait in an already-answered conversation does not count against first-response SLA', () => {
    const rep = buildReport([conv('a', [ev('inbound', '2026-12-14T15:00:00Z'), ev('outbound', '2026-12-14T15:05:00Z'), ev('inbound', '2026-12-14T16:00:00Z')])], { slaTargetMs: 3_600_000 });
    expect(rep.sla).toMatchObject({ met: 1, breached: 0, pending: 0 }); expect(rep.unanswered.count).toBe(1);
  });
  it('SLA boundary: reply exactly at target is met, one ms over is breached', () => {
    const a = conv('a', [ev('inbound', '2026-12-14T15:00:00.000Z'), ev('outbound', '2026-12-14T16:00:00.000Z')]);
    const b = conv('b', [ev('inbound', '2026-12-14T15:00:00.000Z'), ev('outbound', '2026-12-14T16:00:00.001Z')]);
    expect(buildReport([a], { slaTargetMs: 3_600_000 }).sla).toMatchObject({ met: 1, breached: 0 });
    expect(buildReport([b], { slaTargetMs: 3_600_000 }).sla).toMatchObject({ met: 0, breached: 1 });
  });
  it('uses business-hours clock for SLA when configured and groups unknown responders', () => {
    // wall 11.5h but business 30m -> met at 1h target
    const r = conv('a', [ev('inbound', '2026-12-15T03:00:00Z'), ev('outbound', '2026-12-15T14:30:00Z')], hrs);
    expect(buildReport([r], { slaTargetMs: 3_600_000, hasBusinessHours: true }).sla?.met).toBe(1);
    expect(buildReport([r], { slaTargetMs: 3_600_000, hasBusinessHours: false }).sla?.breached).toBe(1);
    expect(Object.keys(buildReport([r], {}).byResponder)).toEqual(['unknown']);
  });
  it('assignment summary keeps unknown separate and counts unassigned load', () => {
    const results = [conv('a', [ev('inbound', '2026-12-18T11:00:00Z')]), conv('b', [ev('inbound', '2026-12-18T11:00:00Z')])];
    const assignments = new Map([['a', measureAssignment('2026-12-18T11:00:00Z', [{ at: '2026-12-18T11:10:00Z', userId: 'u1' }])], ['b', measureAssignment('2026-12-18T11:00:00Z', null)]]);
    const rep = buildReport(results, { assignments, unassigned: new Set(['b']) });
    expect(rep.assignment).toMatchObject({ measured: 1, unknown: 1, unassignedWithOpenWait: 1 });
    expect(rep.assignment.delay.medianMs).toBe(600_000);
  });
});

// Actual handler: auth gate, read-only, bounded.
const m = vi.hoisted(() => ({ createClient: vi.fn(), getUser: vi.fn(), role: 'owner', writes: [] as string[] }));
vi.mock('@supabase/supabase-js', () => ({ createClient: m.createClient }));
function sbFake(messages: any[], chats: any[]) {
  return { from(table: string) {
    const rows = table === 'whatsapp_messages' ? messages : chats; const q: any = {};
    for (const k of ['select', 'gte', 'order']) q[k] = () => q;
    q.range = async (a: number, b: number) => ({ data: rows.slice(a, b + 1), error: null });
    for (const k of ['insert', 'update', 'upsert', 'delete']) q[k] = () => { m.writes.push(table + '.' + k); return q; };
    return q;
  } };
}
async function call(query: any = {}, { method = 'GET', headers = { authorization: 'Bearer x' }, messages = [] as any[], chats = [] as any[] } = {}) {
  const { handleResponseTimes } = await import('../src/lib/ops/response-report');
  const res: any = { code: 200, payload: null, headers: {}, setHeader(k: string, v: any) { this.headers[k] = v; }, status(c: number) { this.code = c; return this; }, json(p: any) { this.payload = p; return this; } };
  await handleResponseTimes({ method, query, headers } as any, res, sbFake(messages, chats), NOW); return res;
}
describe('handleResponseTimes', () => {
  beforeEach(() => {
    vi.resetModules(); m.writes = []; m.role = 'owner';
    vi.stubEnv('SUPABASE_PROJECT_URL', 'https://s.supabase.co'); vi.stubEnv('SUPABASE_ANON_KEY', 'anon'); vi.stubEnv('SUPABASE_SECRET_KEY', 'secret');
    m.getUser.mockResolvedValue({ data: { user: { id: 'u' } }, error: null });
    m.createClient.mockImplementation((_u: string, k: string) => k === 'anon' ? { auth: { getUser: m.getUser } } : { from: () => { const c: any = { select: () => c, eq: () => c, maybeSingle: async () => ({ data: { id: 'u', role: m.role, is_active: true }, error: null }) }; return c; } });
  });
  it('denies anonymous, reps and non-GET before reading any data', async () => {
    expect((await call({}, { headers: {} as any })).code).toBe(401);
    m.role = 'rep'; expect((await call()).code).toBe(403);
    m.role = 'owner'; expect((await call({}, { method: 'POST' })).code).toBe(405);
  });
  it('validates parameters', async () => {
    for (const q of [{ days: '0' }, { days: '91' }, { slaMinutes: 'x' }, { tzOffsetMinutes: '-300' }, { tzOffsetMinutes: '-300', openDays: '1,9', startMinute: '540', endMinute: '1020' }]) expect((await call(q)).code, JSON.stringify(q)).toBe(400);
  });
  it('pages chats beyond 1000 so assigned chats are not misclassified as unassigned', async () => {
    const chats = Array.from({ length: 1500 }, (_, i) => ({ chat_id: 'c' + i, assigned_to_user_id: 'u1' }));
    const messages = [{ chat_id: 'c1400', direction: 'inbound', created_at: '2026-12-18T11:00:00Z' }];
    const r = await call({}, { messages, chats });
    expect(r.payload.report.assignment.unassignedWithOpenWait).toBe(0);
  });
  it('caps at exactly 20000 rows, keeps the oldest, and flags truncation with coveredUntil', async () => {
    const messages = Array.from({ length: 20_001 }, (_, i) => ({ chat_id: 'c' + (i % 50), direction: 'inbound', created_at: new Date(t('2026-12-01T00:00:00Z') + i * 1000).toISOString() }));
    const r = await call({}, { messages });
    expect(r.payload.truncated).toBe(true);
    expect(r.payload.coveredUntil).toBe(new Date(t('2026-12-01T00:00:00Z') + 19_999 * 1000).toISOString());
    const exact = await call({}, { messages: messages.slice(0, 20_000) });
    expect(exact.payload.truncated).toBe(false);
  });
  it('caps the chat read at 50000 (reads MAX+1), flags chatsTruncated, never counts unread chats as unassigned', async () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => ({ chat_id: 'c' + String(i).padStart(6, '0'), assigned_to_user_id: null }));
    const messages = [{ chat_id: 'c049999', direction: 'inbound', created_at: '2026-12-18T11:00:00Z' }, { chat_id: 'zzz-beyond', direction: 'inbound', created_at: '2026-12-18T11:00:00Z' }];
    const over = await call({}, { messages, chats: mk(50_001) });
    expect(over.payload.chatsTruncated).toBe(true);
    expect(over.payload.report.assignment.unassignedWithOpenWait).toBe(1); // in-cap chat only; 'zzz-beyond' unknown
    expect(over.payload.notes.join(' ')).toMatch(/chat assignments read capped/);
    const exact = await call({}, { messages, chats: mk(50_000) });
    expect(exact.payload.chatsTruncated).toBe(false);
  });
  it('reports from stored rows, performs no writes, keeps unknowns honest', async () => {
    const messages = [{ chat_id: 'a', direction: 'inbound', created_at: '2026-12-18T10:00:00Z' }, { chat_id: 'a', direction: 'outbound', created_at: '2026-12-18T10:20:00Z' }, { chat_id: 'b', direction: 'inbound', created_at: '2026-12-18T11:00:00Z' }];
    const r = await call({ slaMinutes: '60' }, { messages, chats: [{ chat_id: 'a', assigned_to_user_id: 'u1' }, { chat_id: 'b', assigned_to_user_id: null }] });
    expect(r.code).toBe(200);
    expect(r.payload.report.firstResponse).toMatchObject({ count: 1, medianMs: 1_200_000 });
    expect(r.payload.report.sla).toMatchObject({ met: 1, breached: 0, pending: 1 });
    expect(r.payload.report.assignment).toMatchObject({ measured: 0, unknown: 2, unassignedWithOpenWait: 1 });
    expect(r.payload.report.assignment.delay.medianMs).toBeNull();
    expect(r.headers['Cache-Control']).toBe('private, no-store');
    expect(JSON.stringify(r.payload)).not.toMatch(/Bearer|secret|body/);
    expect(m.writes).toEqual([]);
  });
});
