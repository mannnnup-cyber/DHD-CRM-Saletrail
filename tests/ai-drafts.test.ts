import { describe, it, expect, vi } from 'vitest';
import { redact, containsResidualPii } from '../src/lib/ai-drafts/redact';
import { generateDraft, type ModelClient } from '../src/lib/ai-drafts/draft';
import { aiDraftsEnabled } from '../src/lib/ai-drafts/config';
import { newDraft, editDraft, approveDraft, rejectDraft, isSendable } from '../src/lib/ai-drafts/approval';
import { handleAiDrafts, type DraftStore, type Deps } from '../src/lib/ai-drafts/server';
import { quoteIntakeFlow, startRun, advance, suggest } from '../src/lib/guided/flow';

const ON = { FOLLOPS_AI_DRAFTS_ENABLED: 'true' };
const snippets = [{ id: 'k1', title: 'Business hours', body: 'We are open Monday to Friday, 9am to 5pm.' }, { id: 'k2', title: 'Artwork formats', body: 'Send artwork as PDF or AI files.' }];
const fake = (answer: string, ids = ['k1']) => { const complete = vi.fn(async () => JSON.stringify({ answer, sources: ids })); return { complete } as ModelClient & { complete: any }; };

describe('flag', () => {
  it('is off by default and only exact true enables', () => {
    expect(aiDraftsEnabled({})).toBe(false);
    for (const v of ['TRUE', '1', 'yes', ' true', 'false', '']) expect(aiDraftsEnabled({ FOLLOPS_AI_DRAFTS_ENABLED: v })).toBe(false);
    expect(aiDraftsEnabled(ON)).toBe(true);
  });
  it('does not call the model when disabled', async () => {
    const m = fake('x');
    const out = await generateDraft({ messages: [{ from: 'customer', text: 'What are your business hours?' }], snippets }, m, {});
    expect(out.status).toBe('disabled'); expect(m.complete).not.toHaveBeenCalled();
  });
});

describe('redaction', () => {
  const cases: [string, string][] = [
    ['mail me at jane.doe@example.com', 'jane.doe@example.com'],
    ['call +1 (876) 555-0123 now', '555-0123'],
    ['phone 876 555 0123', '555 0123'],
    ['card 4111 1111 1111 1111 exp 12/30', '4111'],
    ['I live at 12 Hope Road Kingston', '12 Hope Road'],
    ['PO Box 4567', '4567'],
    ['my name is Jane Doe', 'Jane'],
    ['Hi Michael, hours?', 'Michael'],
    ['cvv 123', '123'],
    ['see https://x.example/pay?token=abc', 'token'],
  ];
  it.each(cases)('removes %s', (input, leaked) => { const out = redact(input); expect(out).not.toContain(leaked); });
  it('removes known names anywhere', () => expect(redact('ask Ravi about it', { knownNames: ['Ravi Singh'] })).not.toMatch(/Ravi/));
  it('keeps benign quantities', () => expect(redact('I need 500 flyers')).toContain('500 flyers'));
  it('tripwire detects residual PII', () => { expect(containsResidualPii('a@b.com')).toBe(true); expect(containsResidualPii('hello')).toBe(false); });
  it('model never receives raw PII', async () => {
    const m = fake('We are open Monday to Friday.');
    await generateDraft({ messages: [{ from: 'customer', text: 'Hi Jane Doe, jane@example.com 876 555 0123 card 4111 1111 1111 1111 at 12 Hope Road: what are your business hours?' }], snippets, knownNames: ['Jane Doe'] }, m, ON);
    expect(m.complete).toHaveBeenCalledTimes(1);
    const sent = JSON.stringify(m.complete.mock.calls);
    for (const leak of ['jane@example.com', '555 0123', '4111', 'Hope Road', 'Jane']) expect(sent).not.toContain(leak);
  });
});

describe('grounding', () => {
  it('hands off without calling the model when no snippet matches', async () => {
    const m = fake('x');
    const out = await generateDraft({ messages: [{ from: 'customer', text: 'Can you ship to Mars with discount?' }], snippets }, m, ON);
    expect(out).toEqual({ status: 'handoff', reason: 'no_grounding' }); expect(m.complete).not.toHaveBeenCalled();
  });
  it('hands off when no client is configured', async () => {
    expect((await generateDraft({ messages: [{ from: 'customer', text: 'What are your business hours?' }], snippets }, null, ON)).status).toBe('handoff');
  });
  it('creates a pending ai draft with cited sources', async () => {
    const out = await generateDraft({ messages: [{ from: 'customer', text: 'What are your business hours?' }], snippets }, fake('We are open Monday to Friday, 9am to 5pm.'), ON);
    expect(out).toMatchObject({ status: 'pending', author: 'ai', sources: ['k1'] });
  });
  it('rejects uncited, foreign-cited, sentinel and leaked-placeholder output', async () => {
    const q = { messages: [{ from: 'customer' as const, text: 'What are your business hours?' }], snippets };
    expect((await generateDraft(q, fake('hi', []), ON)).status).toBe('handoff');
    expect((await generateDraft(q, fake('hi', ['zzz']), ON)).status).toBe('handoff');
    expect((await generateDraft(q, { complete: async () => 'HANDOFF' }, ON)).status).toBe('handoff');
    expect((await generateDraft(q, fake('Hello [NAME]'), ON)).status).toBe('handoff');
    expect((await generateDraft(q, fake('mail a@b.com'), ON)).status).toBe('handoff');
    expect((await generateDraft(q, { complete: async () => { throw new Error('x'); } }, ON)).status).toBe('handoff');
  });
});

describe('approval', () => {
  const d0 = newDraft('1', 'c', 'Open 9-5', ['k1']);
  it('starts pending/ai and is not sendable', () => { expect(d0).toMatchObject({ status: 'pending', author: 'ai' }); expect(isSendable(d0, d0.text)).toBe(false); });
  it('approval records approver and exact text', () => {
    const a = approveDraft(d0, 'user-1', 'Open 9-5', new Date(0));
    expect(a).toMatchObject({ status: 'approved', approved_by: 'user-1', approved_text: 'Open 9-5' }); expect(isSendable(a, 'Open 9-5')).toBe(true);
  });
  it('refuses AI/blank approver and mismatched text', () => {
    expect(() => approveDraft(d0, 'ai', d0.text)).toThrow(); expect(() => approveDraft(d0, '', d0.text)).toThrow();
    expect(() => approveDraft(d0, 'u', 'other')).toThrow();
  });
  it('edit voids approval and requires re-approval of new text', () => {
    const a = approveDraft(d0, 'u1', d0.text); const e = editDraft(a, 'u2', 'Open 8-6');
    expect(e.status).toBe('pending'); expect(e.approved_by).toBeNull(); expect(isSendable(e, 'Open 8-6')).toBe(false);
    expect(isSendable(a, 'Open 8-6')).toBe(false);
    expect(isSendable(approveDraft(e, 'u2', 'Open 8-6'), 'Open 8-6')).toBe(true);
  });
  it('rejected drafts cannot be approved or sent', () => { const r = rejectDraft(d0, 'u'); expect(() => approveDraft(r, 'u', r.text)).toThrow(); expect(isSendable(r, r.text)).toBe(false); });
});

function memStore(): DraftStore & { rows: any[] } {
  const rows: any[] = [];
  return { rows, async insert(r) { rows.push({ ...r }); }, async get(id) { return rows.find((r) => r.id === id) || null; }, async update(r) { const i = rows.findIndex((x) => x.id === r.id); rows[i] = { ...rows[i], ...r }; }, async list() { return rows; } };
}
function call(deps: Deps, action: string, body: any, headers: any = { authorization: 'Bearer t' }, method = 'POST') {
  return new Promise<{ status: number; json: any }>((resolve) => {
    const res: any = { status(c: number) { res.c = c; return res; }, setHeader() {}, json(j: any) { resolve({ status: res.c || 200, json: j }); return res; } };
    handleAiDrafts({ method, query: { action }, body, headers } as any, res, deps);
  });
}
describe('endpoint', () => {
  const body = { conversationRef: 'c1', messages: [{ from: 'customer', text: 'What are your business hours?' }], snippets };
  const mk = (over: Partial<Deps> = {}): Deps => ({ authenticate: async () => ({ id: 'u1', role: 'rep' }), store: memStore(), model: fake('We are open Monday to Friday.'), env: ON, ...over });
  it('is 404 and touches nothing when flag off', async () => {
    const auth = vi.fn(); const m = fake('x');
    const r = await call(mk({ env: {}, authenticate: auth as any, model: m }), 'aiDraftCreate', body);
    expect(r.status).toBe(404); expect(auth).not.toHaveBeenCalled(); expect(m.complete).not.toHaveBeenCalled();
  });
  it('requires authentication and an allowed role', async () => {
    expect((await call(mk({ authenticate: async () => null }), 'aiDraftCreate', body)).status).toBe(401);
    expect((await call(mk({ authenticate: async () => ({ id: 'u', role: 'viewer' }) }), 'aiDraftCreate', body)).status).toBe(403);
    expect((await call(mk(), 'aiDraftCreate', body, {}, 'GET')).status).toBe(405);
  });
  it('create -> approve flow; approve never sends and records approver', async () => {
    const deps = mk(); const c = await call(deps, 'aiDraftCreate', body);
    expect(c.json.draft.status).toBe('pending');
    const id = c.json.draft.id;
    expect((await call(deps, 'aiDraftApprove', { id, text: 'tampered' })).status).toBe(409);
    const a = await call(deps, 'aiDraftApprove', { id, text: c.json.draft.text });
    expect(a.json).toMatchObject({ sent: false }); expect(a.json.draft).toMatchObject({ approved_by: 'u1', approved_text: c.json.draft.text });
  });
  it('ungrounded question returns handoff and stores nothing', async () => {
    const deps = mk(); const r = await call(deps, 'aiDraftCreate', { ...body, messages: [{ from: 'customer', text: 'zebra giraffe' }] });
    expect(r.json.handoff).toBe(true); expect((deps.store as any).rows).toHaveLength(0);
  });
  it('contains no send path', async () => {
    const fs = await import('node:fs');
    for (const f of ['src/lib/ai-drafts/server.ts', 'src/lib/ai-drafts/draft.ts', 'src/lib/ai-drafts/approval.ts', 'src/lib/guided/flow.ts']) expect(fs.readFileSync(f, 'utf8')).not.toMatch(/sendText|sendMessage|\bfetch\(|message\/send/);
  });
});

describe('guided flow', () => {
  it('walks quote intake to human handoff and never auto-sends', () => {
    let run = startRun(quoteIntakeFlow);
    expect(suggest(quoteIntakeFlow, run).autoSend).toBe(false);
    for (const [i, t] of ['Business cards', '500', 'next Friday', '1'].entries()) run = advance(quoteIntakeFlow, run, { id: 'm' + i, text: t }).run;
    expect(run.data).toMatchObject({ product: 'Business cards', quantity: '500', artwork: 'Yes, I have artwork' });
    expect(run.done).toBe(true); expect(run.handoff).toBe(true);
    expect(suggest(quoteIntakeFlow, run).handoff).toBe(true);
  });
  it('duplicate inbound does not advance twice; invalid input stays', () => {
    let r = startRun(quoteIntakeFlow); r = advance(quoteIntakeFlow, r, { id: 'a', text: 'Mugs' }).run;
    const dup = advance(quoteIntakeFlow, r, { id: 'a', text: 'Mugs' }); expect(dup.accepted).toBe(false); expect(dup.run).toBe(r);
    const bad = advance(quoteIntakeFlow, r, { id: 'b', text: 'lots' }); expect(bad.accepted).toBe(false); expect(bad.run.stepId).toBe('quantity');
  });
  it('makes no price/stock/lead-time promises', () => { for (const s of Object.values(quoteIntakeFlow.steps)) expect(s.prompt).not.toMatch(/\$|price of|in stock|days|guarantee/i); });
});
