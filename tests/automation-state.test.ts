import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import * as real from '../src/lib/automation/state';
import { claimRun, enqueueOutbox, finishRun } from '../src/lib/automation/client';
import { guardAutomationRun } from '../src/lib/automation/hook';

const NOW = 1_000_000;
const OPTS = { leaseMs: 300_000, maxAttempts: 3 };
const NOSTOP = { killSwitch: false, signals: [] as real.StopReason[] };
const row = (o: Partial<real.ClaimRow> = {}): real.ClaimRow => ({ status: 'claimed', attempts: 1, maxAttempts: 3, leaseExpiresAt: NOW + 1000, ...o });

describe('claim decisions', () => {
  it('first claim wins with attempts=1 and a lease', () => {
    const d = real.decideClaim(null, NOSTOP, NOW, OPTS);
    expect(d.outcome).toBe('claimed'); expect(d.next).toMatchObject({ status: 'claimed', attempts: 1, leaseExpiresAt: NOW + 300_000 });
  });
  it('live lease is busy, completed and stopped are duplicates, exhausted stays exhausted', () => {
    expect(real.decideClaim(row(), NOSTOP, NOW, OPTS).outcome).toBe('busy');
    expect(real.decideClaim(row({ status: 'completed' }), NOSTOP, NOW, OPTS).outcome).toBe('duplicate');
    expect(real.decideClaim(row({ status: 'stopped' }), NOSTOP, NOW, OPTS).outcome).toBe('duplicate');
    expect(real.decideClaim(row({ status: 'exhausted' }), NOSTOP, NOW, OPTS).outcome).toBe('exhausted');
  });
  it('expired lease or failed claim is reclaimed with attempts+1 until max attempts', () => {
    const d = real.decideClaim(row({ leaseExpiresAt: NOW - 1 }), NOSTOP, NOW, OPTS);
    expect(d.outcome).toBe('claimed'); expect(d.next!.attempts).toBe(2);
    expect(real.decideClaim(row({ status: 'failed', leaseExpiresAt: null, attempts: 2 }), NOSTOP, NOW, OPTS).next!.attempts).toBe(3);
    const x = real.decideClaim(row({ status: 'failed', leaseExpiresAt: null, attempts: 3 }), NOSTOP, NOW, OPTS);
    expect(x.outcome).toBe('exhausted'); expect(x.next!.status).toBe('exhausted');
  });
  it('lease boundary: expiring exactly now is reclaimable', () => {
    expect(real.decideClaim(row({ leaseExpiresAt: NOW }), NOSTOP, NOW, OPTS).outcome).toBe('claimed');
  });
  it('finish only transitions a live claim', () => {
    expect(real.finishClaim(row(), true).next.status).toBe('completed');
    expect(real.finishClaim(row(), false).next.status).toBe('failed');
    expect(real.finishClaim(row({ status: 'completed' }), false)).toMatchObject({ applied: false });
  });
});

describe('stop conditions', () => {
  it('kill switch beats everything, opt-out beats human reply, human reply stops', () => {
    expect(real.decideClaim(null, { killSwitch: true, signals: ['opt_out'] }, NOW, OPTS).outcome).toBe('killed');
    expect(real.decideClaim(null, { killSwitch: false, signals: ['human_reply', 'opt_out'] }, NOW, OPTS)).toMatchObject({ outcome: 'stopped', reason: 'opt_out' });
    expect(real.decideClaim(null, { killSwitch: false, signals: ['human_reply'] }, NOW, OPTS)).toMatchObject({ outcome: 'stopped', reason: 'human_reply' });
  });
  it('stop applies even to an otherwise reclaimable claim', () => {
    expect(real.decideClaim(row({ leaseExpiresAt: NOW - 1 }), { killSwitch: true, signals: [] }, NOW, OPTS).outcome).toBe('killed');
  });
});

describe('outbox', () => {
  it('only pending rows are created by automations and the transitions are one-way', () => {
    expect(real.AUTOMATION_ENQUEUE_STATUS).toBe('pending');
    expect(real.canTransitionOutbox('pending', 'sent')).toBe(false); // must be approved first
    expect(real.canTransitionOutbox('pending', 'approved')).toBe(true);
    expect(real.canTransitionOutbox('approved', 'sent')).toBe(true);
    expect(real.canTransitionOutbox('sent', 'pending')).toBe(false);
    expect(real.canTransitionOutbox('cancelled', 'approved')).toBe(false);
  });
  it('idempotency key is stable, distinct per window/channel and injection-safe', () => {
    const a = real.outboxIdempotencyKey('r', 'contact', 'c1', 'w1', 'task');
    expect(a).toBe(real.outboxIdempotencyKey('r', 'contact', 'c1', 'w1', 'task'));
    expect(a).not.toBe(real.outboxIdempotencyKey('r', 'contact', 'c1', 'w2', 'task'));
    expect(a).not.toBe(real.outboxIdempotencyKey('r', 'contact', 'c1', 'w1', 'email'));
    expect(real.outboxIdempotencyKey('a:b', 'c', 'd', 'e', 'f')).not.toBe(real.outboxIdempotencyKey('a', 'b:c', 'd', 'e', 'f'));
  });
  it('window key buckets by cooldown', () => {
    expect(real.windowKey(24, 0)).toBe(real.windowKey(24, 86_399_999));
    expect(real.windowKey(24, 0)).not.toBe(real.windowKey(24, 86_400_000));
    expect(real.windowKey(0, 5)).toBe(real.windowKey(24, 5));
  });
});

describe('flag gate', () => {
  it('is on only for the exact string true', () => {
    expect(real.automationClaimsEnabled({})).toBe(false);
    for (const v of ['1', 'TRUE', 'yes', '', 'false', ' true']) expect(real.automationClaimsEnabled({ AUTOMATION_CLAIMS_ENABLED: v })).toBe(false);
    expect(real.automationClaimsEnabled({ AUTOMATION_CLAIMS_ENABLED: 'true' })).toBe(true);
  });
});

describe('rpc client', () => {
  const fake = (data: any, error: any = null) => { const calls: any[] = []; return { calls, rpc: async (fn: string, args: any) => { calls.push({ fn, args }); return { data, error }; } }; };
  it('maps arguments and returns the outcome', async () => {
    const sb = fake({ outcome: 'claimed', claimId: 'x' });
    expect((await claimRun(sb, { ruleId: 'r', subjectType: 'contact', subjectId: 'c', windowKey: 'w' })).outcome).toBe('claimed');
    expect(sb.calls[0]).toMatchObject({ fn: 'automation_claim_run', args: { p_rule: 'r', p_lease_seconds: 300, p_max_attempts: 3 } });
    await enqueueOutbox(sb, { claimId: 'x', channel: 'task', payload: {}, idempotencyKey: 'k' });
    expect(sb.calls[1].fn).toBe('automation_enqueue');
  });
  it('throws on rpc errors', async () => {
    const sb = fake(null, { message: 'boom' });
    await expect(claimRun(sb, { ruleId: 'r', subjectType: 'c', subjectId: 'c', windowKey: 'w' })).rejects.toThrow('boom');
    await expect(finishRun(sb, 'x', true)).rejects.toThrow('boom');
  });
});

describe('hook guard (fireTask)', () => {
  const sbFor = (rpc: (fn: string, a: any) => Promise<any>) => ({ rpc, from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { cooldown_hours: 12 } }) }) }) }) });
  const P = { ruleId: 'r', subjectType: 'contact', subjectId: 'c', windowKey: (h: number) => 'w' + h };
  it('flag off: no RPC at all and proceeds', async () => {
    let calls = 0; const sb = sbFor(async () => { calls++; return { data: null, error: null }; });
    for (const env of [{}, { AUTOMATION_CLAIMS_ENABLED: '1' }, { AUTOMATION_CLAIMS_ENABLED: 'false' }]) expect(await guardAutomationRun(sb, P, env)).toEqual({ proceed: true, claimId: null });
    expect(calls).toBe(0);
  });
  it('flag on: claimed proceeds with the claim id and the rule cooldown window', async () => {
    let args: any; const sb = sbFor(async (_f, a) => { args = a; return { data: { outcome: 'claimed', claimId: 'k' }, error: null }; });
    expect(await guardAutomationRun(sb, P, { AUTOMATION_CLAIMS_ENABLED: 'true' })).toEqual({ proceed: true, claimId: 'k' });
    expect(args.p_window).toBe('w12');
  });
  it('flag on: killed, stopped, busy, duplicate, exhausted all skip', async () => {
    for (const outcome of ['killed', 'stopped', 'busy', 'duplicate', 'exhausted']) {
      const sb = sbFor(async () => ({ data: { outcome }, error: null }));
      expect((await guardAutomationRun(sb, P, { AUTOMATION_CLAIMS_ENABLED: 'true' })).proceed).toBe(false);
    }
  });
  it('flag on: RPC error or throw FAILS CLOSED with a count-only log (no ids, no error text)', async () => {
    const logs: string[] = [];
    for (const rpc of [async () => ({ data: null, error: { message: 'secret-detail c' } }), async () => { throw new Error('secret-detail c'); }]) {
      const r = await guardAutomationRun(sbFor(rpc as any), P, { AUTOMATION_CLAIMS_ENABLED: 'true' }, m => logs.push(m));
      expect(r).toEqual({ proceed: false, claimId: null, error: true });
    }
    expect(logs).toHaveLength(2); for (const l of logs) expect(l).not.toMatch(/secret-detail|contact|\bc\b/);
  });
});

describe('boundaries (static)', () => {
  const lib = ['state.ts', 'client.ts', 'index.ts'].map(f => readFileSync('src/lib/automation/' + f, 'utf8')).join('\n');
  it('library has no network or sender code and nothing sets sent/approved', () => {
    expect(lib).not.toMatch(/\bfetch\s*\(|sendMessage|sendText|nodemailer|evolution/i);
  });
  it('hook is flag gated and the claim migration keeps the unique index, RLS and service_role-only grants', () => {
    const crm = readFileSync('api/crm.ts', 'utf8');
    expect(crm).toMatch(/guardAutomationRun\(sb,/);
    expect(crm).toMatch(/if \(!guard\.proceed\) return;/);
    const mig = readFileSync('supabase/migrations/20261219000100_automation_foundation.sql', 'utf8');
    expect(mig).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS automation_run_claims_unique ON public.automation_run_claims \(rule_id, subject_type, subject_id, window_key\)/);
    expect(mig.match(/ENABLE ROW LEVEL SECURITY/g)!.length).toBe(4);
    expect(mig).not.toMatch(/GRANT[^;]*\bTO\b[^;]*\b(anon|authenticated|PUBLIC)\b/i);
    expect(mig).toMatch(/octet_length\(.*> 8192/);
    expect(mig).toMatch(/CREATE TRIGGER automation_outbox_guard BEFORE INSERT OR UPDATE/);
    expect(mig).not.toMatch(/USING\s*\(\s*true\s*\)/i);
  });
});

// ---- Mutation checks: a scratch copy of state.ts with one guard removed must make the behaviour tests detect it ----
const SRC = readFileSync('src/lib/automation/state.ts', 'utf8');
function load(src: string): typeof real {
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const m: any = { exports: {} }; new Function('module', 'exports', 'process', js)(m, m.exports, process); return m.exports;
}
const mutate = (from: string, to: string) => { if (!SRC.includes(from)) throw new Error('needle missing: ' + from); return load(SRC.replace(from, to)); };
/** Returns true when any behavioural probe disagrees with the real implementation. */
function detected(m: typeof real): boolean {
  const probes: Array<(x: typeof real) => unknown> = [
    x => x.decideClaim(row(), NOSTOP, NOW, OPTS).outcome,
    x => x.decideClaim(row({ status: 'completed' }), NOSTOP, NOW, OPTS).outcome,
    x => x.decideClaim(row({ status: 'failed', attempts: 3, leaseExpiresAt: null }), NOSTOP, NOW, OPTS).outcome,
    x => x.decideClaim(null, { killSwitch: true, signals: [] }, NOW, OPTS).outcome,
    x => x.decideClaim(null, { killSwitch: false, signals: ['human_reply', 'opt_out'] }, NOW, OPTS),
    x => x.decideClaim(null, { killSwitch: false, signals: ['human_reply'] }, NOW, OPTS).outcome,
    x => x.finishClaim(row({ status: 'completed' }), false).applied,
    x => x.canTransitionOutbox('pending', 'sent'),
    x => x.automationClaimsEnabled({ AUTOMATION_CLAIMS_ENABLED: '1' }),
    x => x.decideClaim(row({ leaseExpiresAt: NOW - 1 }), NOSTOP, NOW, OPTS).next,
  ];
  return probes.some(p => JSON.stringify(p(m)) !== JSON.stringify(p(real)));
}
describe('mutation checks', () => {
  it('control: unmutated copy is not detected', () => { expect(detected(load(SRC))).toBe(false); });
  const cases: Array<[string, string, string]> = [
    ['live lease no longer busy', "existing.leaseExpiresAt > now", "false"],
    ['completed claims are re-run', "existing.status === 'completed' || existing.status === 'stopped'", "false"],
    ['max attempts ignored', "existing.attempts >= existing.maxAttempts", "false"],
    ['kill switch ignored', "if (input.killSwitch) return", "if (false) return"],
    ['opt-out priority lost', "input.signals.includes('opt_out')", "false"],
    ['human reply ignored', "input.signals.includes('human_reply')", "false"],
    ['finish can revive terminal claims', "if (row.status !== 'claimed') return", "if (false) return"],
    ['outbox may skip approval', "pending: ['approved', 'cancelled']", "pending: ['approved', 'cancelled', 'sent']"],
    ['flag accepts any truthy value', "=== 'true'", "!== undefined"],
    ['attempts do not increment', "attempts: existing.attempts + 1", "attempts: existing.attempts"],
  ];
  for (const [name, from, to] of cases) it(`detects: ${name}`, () => { expect(detected(mutate(from, to))).toBe(true); });
});
