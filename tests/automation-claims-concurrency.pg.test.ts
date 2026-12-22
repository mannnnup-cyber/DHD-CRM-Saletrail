import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
// Real multi-connection concurrency proof for the WP-AUTO-01 claim/outbox SQL.
// Runs ONLY when FOLLOPS_TEST_PG_URL points at a disposable local PostgreSQL superuser connection
// (e.g. postgres://postgres@127.0.0.1:54399/postgres). Skipped otherwise, so default `vitest run` and CI are unaffected.
// Every call is a SEPARATE `psql` OS process = separate backend connection (no pg driver dependency).
// A session advisory-lock barrier holds all workers until N are blocked, then releases them at once.
// Throwaway databases per scenario group; the committed migration is never modified: mutation proofs edit an in-memory COPY.
const URL_ = process.env.FOLLOPS_TEST_PG_URL;
const MIG = readFileSync('supabase/migrations/20261219000100_automation_foundation.sql', 'utf8');
const RULE = '0b8f55a0-f110-4504-8e16-c9b6c79c5726';
const NEEDLES = {
  uniqueIndex: 'CREATE UNIQUE INDEX IF NOT EXISTS automation_run_claims_unique ON public.automation_run_claims (rule_id, subject_type, subject_id, window_key);',
  claimLock: "AND window_key = p_window\n    FOR UPDATE;",
  enqueueLock: "WHERE id = p_claim FOR UPDATE;\n  IF NOT FOUND THEN RAISE EXCEPTION 'claim not found'; END IF;\n  IF EXISTS",
  outboxIndex: 'CREATE UNIQUE INDEX IF NOT EXISTS automation_outbox_idempotency ON public.automation_outbox (idempotency_key);',
  outboxConflict: ' ON CONFLICT (idempotency_key) DO NOTHING RETURNING id INTO v_id;',
  guardTrigger: 'CREATE TRIGGER automation_outbox_guard BEFORE INSERT OR UPDATE ON public.automation_outbox\n  FOR EACH ROW EXECUTE FUNCTION public.automation_outbox_guard();',
  cancelCompare: "(to_jsonb(NEW) - 'status' - 'updated_at') IS NOT DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updated_at')",
  payloadCap: "  IF octet_length(COALESCE(p_payload, '{}'::jsonb)::text) > 8192 THEN RAISE EXCEPTION 'payload too large'; END IF;\n",
  killCheck: "  IF EXISTS (SELECT 1 FROM public.automation_controls WHERE kill_switch) THEN\n    RETURN jsonb_build_object('outcome', 'killed');\n  END IF;\n",
};
const swap = (sql: string, from: string, to: string) => { if (!sql.includes(from)) throw new Error('mutation needle not found: ' + from.slice(0, 50)); return sql.replace(from, to); };
const MUTATION_DEFS: Record<string, () => string> = {
  none: () => MIG,
  noUnique: () => swap(MIG, NEEDLES.uniqueIndex, ''),
  // The mutant also sleeps between the (now unlocked) read and the write. This only WIDENS the race window the lock exists to close
  // (microseconds -> 300 ms), making the unlocked outcome deterministic instead of scheduler luck. The unmutated function is unchanged.
  noClaimLock: () => swap(MIG, NEEDLES.claimLock, 'AND window_key = p_window;\n  PERFORM pg_sleep(0.3);'),
  noEnqueueLock: () => swap(MIG, NEEDLES.enqueueLock, 'WHERE id = p_claim;\n  PERFORM pg_sleep(0.3);\n  IF NOT FOUND THEN RAISE EXCEPTION \'claim not found\'; END IF;\n  IF EXISTS'),
  noOutboxUnique: () => swap(swap(MIG, NEEDLES.outboxIndex, ''), NEEDLES.outboxConflict, ' RETURNING id INTO v_id;'),
  noKillCheck: () => swap(MIG, NEEDLES.killCheck, ''),
  noOutboxGuard: () => swap(MIG, NEEDLES.guardTrigger, ''),
  weakCancelGuard: () => swap(MIG, NEEDLES.cancelCompare, 'NEW.claim_id = OLD.claim_id AND NEW.channel = OLD.channel AND NEW.payload = OLD.payload AND NEW.idempotency_key = OLD.idempotency_key'),
  noPayloadCap: () => swap(MIG, NEEDLES.payloadCap, ''),
};
// Built lazily so a stale needle fails only the one mutation test (on its assertion path), never the whole file.
const mutationSql = (name: string) => MUTATION_DEFS[name]();

const urlFor = (db: string) => { const u = new URL(URL_!); u.pathname = '/' + db; return u.toString(); };
type Res = { code: number | null; out: string; err: string };
const psql = (url: string, sql: string): Promise<Res> => new Promise(resolve => {
  const c = spawn('psql', [url, '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-']); let out = '', err = '';
  c.stdout.on('data', d => out += d); c.stderr.on('data', d => err += d); c.on('close', code => resolve({ code, out, err })); c.stdin.end(sql);
});
const scalar = async (db: string, sql: string) => { const r = await psql(urlFor(db), sql); if (r.code !== 0) throw new Error(r.err); return r.out.trim(); };

let dbSeq = 0;
async function createDb(mutation: string) {
  const name = `follops_auto_${process.pid}_${Date.now()}_${++dbSeq}`;
  let r = await psql(urlFor('postgres'), `create database ${name}`); if (r.code !== 0) throw new Error(r.err);
  const boot = `do $$ declare r text; begin foreach r in array array['anon','authenticated'] loop if not exists(select from pg_roles where rolname=r) then execute format('create role %I',r); end if; end loop;
   if not exists(select from pg_roles where rolname='service_role') then create role service_role bypassrls; end if; end $$;
   create table automation_rules(id uuid primary key default gen_random_uuid(), name text, cooldown_hours int default 24);
   alter default privileges in schema public grant all on tables to anon,authenticated,service_role;alter default privileges in schema public grant all on functions to anon,authenticated,service_role;
   insert into automation_rules(id,name) values('${RULE}','r1');`;
  r = await psql(urlFor(name), [boot, mutationSql(mutation)].join('\n')); if (r.code !== 0) throw new Error('setup failed: ' + r.err);
  return name;
}
const dropDb = (name: string) => psql(urlFor('postgres'), `drop database if exists ${name} with (force)`);

type Call = { ok: boolean; json?: any; err?: string };
async function concurrently(db: string, calls: string[]): Promise<Call[]> {
  const cls = 1000 + Math.floor(Math.random() * 1e6);
  const ctl = spawn('psql', [urlFor(db), '-X', '-q', '-A', '-t']); let ctlOut = ''; ctl.stdout.on('data', d => ctlOut += d);
  ctl.stdin.write(`select pg_advisory_lock(${cls},1);select 'LOCKED';\n`);
  for (let i = 0; i < 200 && !ctlOut.includes('LOCKED'); i++) await new Promise(r => setTimeout(r, 25));
  expect(ctlOut).toContain('LOCKED');
  const pending = calls.map(sql => psql(urlFor(db), `begin;set local role service_role;select pg_advisory_xact_lock_shared(${cls},1);\n${sql}\ncommit;`));
  let waiting = 0;
  for (let i = 0; i < 400 && waiting < calls.length; i++) { await new Promise(r => setTimeout(r, 25)); waiting = Number(await scalar(db, `select count(*) from pg_locks where locktype='advisory' and classid=${cls} and not granted`)); }
  expect(waiting).toBe(calls.length); // every worker is a distinct backend, all blocked on the barrier right before the call
  ctl.stdin.end(`select pg_advisory_unlock(${cls},1);\n`);
  return (await Promise.all(pending)).map(r => {
    if (r.code !== 0) return { ok: false, err: r.err.trim() };
    const last = r.out.trim().split('\n').filter(Boolean).pop()!; try { return { ok: true, json: JSON.parse(last) }; } catch { return { ok: true, json: last }; }
  });
}
const serial = async (db: string, sql: string) => { const r = await psql(urlFor(db), `set role service_role;\n${sql}`); if (r.code !== 0) throw new Error(r.err); return JSON.parse(r.out.trim().split('\n').filter(Boolean).pop()!); };
const q = (db: string, sql: string) => scalar(db, sql);
const claimSql = (subject: string, window = 'w1', lease = 300, max = 3) => `select public.automation_claim_run('${RULE}','contact','${subject}','${window}','worker',${lease},${max});`;
const enqSql = (claim: string, key: string) => `select public.automation_enqueue('${claim}','task','{"t":1}'::jsonb,'${key}');`;
const tally = (res: Call[]) => res.reduce<Record<string, number>>((m, r) => { const k = r.ok ? r.json.outcome : 'ERROR'; m[k] = (m[k] || 0) + 1; return m; }, {});

export type Metrics = { claimed: number; errors: number; rows: number };
/** N simultaneous claims for the same rule+subject+window on a fresh subject. */
export async function sameKeyClaims(db: string, n: number, subject: string): Promise<Metrics> {
  const res = await concurrently(db, Array.from({ length: n }, () => claimSql(subject)));
  return { claimed: res.filter(r => r.ok && r.json.outcome === 'claimed').length, errors: res.filter(r => !r.ok).length, rows: Number(await q(db, `select count(*) from automation_run_claims where subject_id='${subject}'`)) };
}
export async function expiredReclaim(db: string, n: number, subject: string): Promise<{ claimed: number; attempts: string }> {
  const first = await serial(db, claimSql(subject));
  await q(db, `update automation_run_claims set lease_expires_at = now() - interval '1 minute' where id='${first.claimId}'`);
  const res = await concurrently(db, Array.from({ length: n }, () => claimSql(subject)));
  return { claimed: res.filter(r => r.ok && r.json.outcome === 'claimed').length, attempts: await q(db, `select attempts from automation_run_claims where id='${first.claimId}'`) };
}
export async function sameClaimEnqueues(db: string, n: number, subject: string): Promise<{ enqueued: number; outbox: number }> {
  const c = await serial(db, claimSql(subject));
  const res = await concurrently(db, Array.from({ length: n }, (_, i) => enqSql(c.claimId, `${subject}-k${i}`)));
  return { enqueued: res.filter(r => r.ok && r.json.outcome === 'enqueued').length, outbox: Number(await q(db, `select count(*) from automation_outbox where subject_id='${subject}'`)) };
}
export async function sameKeyEnqueues(db: string, n: number, tag: string): Promise<{ enqueued: number; outbox: number; errors: number }> {
  const claims: string[] = []; for (let i = 0; i < n; i++) claims.push((await serial(db, claimSql(`${tag}-s${i}`))).claimId);
  const res = await concurrently(db, claims.map(id => enqSql(id, `${tag}-shared-key`)));
  return { enqueued: res.filter(r => r.ok && r.json.outcome === 'enqueued').length, outbox: Number(await q(db, `select count(*) from automation_outbox where idempotency_key='${tag}-shared-key'`)), errors: res.filter(r => !r.ok).length };
}

const SCENARIOS = [16, 8];
describe.skipIf(!URL_)('automation claims/outbox under real multi-connection concurrency (FOLLOPS_TEST_PG_URL)', () => {
  const dbs: string[] = []; let db: string;
  beforeAll(async () => { db = await createDb('none'); dbs.push(db); }, 120000);
  afterAll(async () => { for (const d of dbs) await dropDb(d); }, 120000);

  for (const n of SCENARIOS) {
    it(`(1) ${n} simultaneous claims, same rule+subject+window -> exactly one claimed, rest busy, one row`, async () => {
      const subj = `c1-${n}`, res = await concurrently(db, Array.from({ length: n }, () => claimSql(subj)));
      expect(tally(res)).toEqual({ claimed: 1, busy: n - 1 });
      expect(await q(db, `select count(*) from automation_run_claims where subject_id='${subj}'`)).toBe('1');
    }, 120000);
    it(`(2) ${n} workers racing to reclaim one expired lease -> exactly one wins, attempts bumped once`, async () => {
      const m = await expiredReclaim(db, n, `c2-${n}`); expect(m).toEqual({ claimed: 1, attempts: '2' });
    }, 120000);
    it(`(3) ${n} simultaneous claims on DIFFERENT subjects -> all claimed (no over-blocking)`, async () => {
      const res = await concurrently(db, Array.from({ length: n }, (_, i) => claimSql(`c3-${n}-${i}`)));
      expect(tally(res)).toEqual({ claimed: n });
    }, 120000);
    it(`(4) ${n} simultaneous enqueues on one claim -> exactly one outbox row, claim completed`, async () => {
      const m = await sameClaimEnqueues(db, n, `c4-${n}`); expect(m).toEqual({ enqueued: 1, outbox: 1 });
      expect(await q(db, `select status from automation_run_claims where subject_id='c4-${n}'`)).toBe('completed');
    }, 120000);
    it(`(5) ${n} enqueues from different claims sharing one idempotency key -> one outbox row, rest duplicate`, async () => {
      const m = await sameKeyEnqueues(db, n, `c5-${n}`); expect(m).toEqual({ enqueued: 1, outbox: 1, errors: 0 });
    }, 120000);
  }

  it('(6) kill switch: every concurrent claim is refused and no claim row exists; clearing it resumes', async () => {
    await q(db, 'update automation_controls set kill_switch = true');
    const res = await concurrently(db, Array.from({ length: 8 }, () => claimSql('c6')));
    expect(tally(res)).toEqual({ killed: 8 }); expect(await q(db, `select count(*) from automation_run_claims where subject_id='c6'`)).toBe('0');
    await q(db, 'update automation_controls set kill_switch = false');
    expect((await serial(db, claimSql('c6'))).outcome).toBe('claimed');
  }, 120000);
  it('(7) opt-out and human-reply stop claims; opt-out wins; cleared signal resumes', async () => {
    await q(db, `insert into automation_stop_signals(subject_type,subject_id,reason) values ('contact','c7','human_reply'),('contact','c7','opt_out')`);
    const res = await concurrently(db, Array.from({ length: 8 }, () => claimSql('c7')));
    expect(tally(res)).toEqual({ stopped: 8 }); expect(res[0].json.reason).toBe('opt_out');
    expect(await q(db, `select count(*) from automation_run_claims where subject_id='c7' and status='stopped'`)).toBe('1');
    await q(db, `insert into automation_stop_signals(subject_type,subject_id,reason) values ('contact','c7b','human_reply')`);
    expect((await serial(db, claimSql('c7b'))).reason).toBe('human_reply');
  }, 120000);
  it('(8) stop signal arriving after the claim blocks the enqueue (no outbox row)', async () => {
    const c = await serial(db, claimSql('c8'));
    await q(db, `insert into automation_stop_signals(subject_type,subject_id,reason) values ('contact','c8','opt_out')`);
    const r = await serial(db, enqSql(c.claimId, 'c8-k'));
    expect(r).toMatchObject({ outcome: 'stopped', reason: 'opt_out' }); expect(await q(db, `select count(*) from automation_outbox where subject_id='c8'`)).toBe('0');
  }, 120000);
  it('(9) max attempts: failures reclaim until the cap, then exhausted; completed claims are duplicates', async () => {
    const outcomes: string[] = [];
    for (let i = 0; i < 4; i++) {
      const c = await serial(db, claimSql('c9', 'w1', 300, 3)); outcomes.push(c.outcome);
      if (c.outcome === 'claimed') await serial(db, `select public.automation_finish_run('${c.claimId}', false, 'boom');`);
    }
    expect(outcomes).toEqual(['claimed', 'claimed', 'claimed', 'exhausted']);
    expect(await q(db, `select status||':'||attempts from automation_run_claims where subject_id='c9'`)).toBe('exhausted:3');
    const ok = await serial(db, claimSql('c9b')); await serial(db, `select public.automation_finish_run('${ok.claimId}', true);`);
    expect((await serial(db, claimSql('c9b'))).outcome).toBe('duplicate');
  }, 120000);
  it('(10) a new window (cooldown bucket) allows a new claim; enqueue always creates pending rows only', async () => {
    expect((await serial(db, claimSql('c10', 'w1'))).outcome).toBe('claimed'); expect((await serial(db, claimSql('c10', 'w2'))).outcome).toBe('claimed');
    expect(await q(db, `select count(*) from automation_outbox where status <> 'pending'`)).toBe('0');
  }, 120000);
  it('(11) anon and authenticated roles cannot call the functions or read the tables', async () => {
    for (const role of ['anon', 'authenticated']) {
      const r = await psql(urlFor(db), `set role ${role}; select public.automation_claim_run('${RULE}','contact','x','w',null,300,3);`); expect(r.code).not.toBe(0);
      const t = await psql(urlFor(db), `set role ${role}; select * from public.automation_outbox;`); expect(t.code).not.toBe(0);
    }
  }, 60000);

  const outboxProbe = async (d: string, tag: string) => {
    const c = await serial(d, claimSql(tag)); const e = await serial(d, enqSql(c.claimId, tag + '-k'));
    const attempts = await Promise.all([
      psql(urlFor(d), `set role service_role; insert into automation_outbox(claim_id,rule_id,channel,subject_type,subject_id,idempotency_key) values ('${c.claimId}','${RULE}','task','contact','${tag}','${tag}-direct');`),
      psql(urlFor(d), `set role service_role; update automation_outbox set status='sent' where id='${e.outboxId}';`),
      psql(urlFor(d), `set role service_role; update automation_outbox set status='approved' where id='${e.outboxId}';`),
    ]);
    return { directInsertOk: attempts[0].code === 0, sentOk: attempts[1].code === 0, approvedOk: attempts[2].code === 0, status: await q(d, `select status from automation_outbox where id='${e.outboxId}'`), rows: Number(await q(d, `select count(*) from automation_outbox where subject_id='${tag}'`)) };
  };
  it('(12) service_role cannot insert outbox rows directly nor set sent/approved by plain UPDATE; pending can be cancelled', async () => {
    expect(await outboxProbe(db, 'c12')).toEqual({ directInsertOk: false, sentOk: false, approvedOk: false, status: 'pending', rows: 1 });
    const id = await q(db, `select id from automation_outbox where subject_id='c12'`);
    expect((await psql(urlFor(db), `set role service_role; update automation_outbox set status='cancelled' where id='${id}';`)).code).toBe(0);
    expect((await psql(urlFor(db), `set role service_role; update automation_outbox set status='pending' where id='${id}';`)).code).not.toBe(0);
  }, 60000);
  const cancelProbe = async (d: string, tag: string) => {
    const mk = async (t: string) => { const c = await serial(d, claimSql(t)); return (await serial(d, enqSql(c.claimId, `${t}-k`))).outboxId as string; };
    const a = await mk(`${tag}a`), b = await mk(`${tag}b`);
    const upd = (id: string, set: string) => psql(urlFor(d), `set role service_role; update automation_outbox set status='cancelled', ${set} where id='${id}';`);
    const changedSubject = await upd(a, `subject_id='other'`);
    const changedRule = await upd(a, `subject_type='other'`);
    const changedCreated = await upd(a, `created_at=created_at - interval '1 day'`);
    const plain = await psql(urlFor(d), `set role service_role; update automation_outbox set status='cancelled', updated_at=now() where id='${b}';`);
    return { changedSubjectOk: changedSubject.code === 0, changedTypeOk: changedRule.code === 0, changedCreatedOk: changedCreated.code === 0, plainOk: plain.code === 0 };
  };
  it('(12b) cancel must leave every other column unchanged; plain cancel accepted', async () => {
    expect(await cancelProbe(db, 'c12b')).toEqual({ changedSubjectOk: false, changedTypeOk: false, changedCreatedOk: false, plainOk: true });
  }, 60000);
  it('(13) payload cap: 8 KB accepted, over 8 KB rejected with no outbox row', async () => {
    const mk = (n: number) => `{"k":"${'x'.repeat(n)}"}`;
    const ok = await serial(db, claimSql('c13a')); const big = await serial(db, claimSql('c13b'));
    expect((await serial(db, `select public.automation_enqueue('${ok.claimId}','task','${mk(8000)}'::jsonb,'c13a-k');`)).outcome).toBe('enqueued');
    const r = await psql(urlFor(db), `set role service_role; select public.automation_enqueue('${big.claimId}','task','${mk(8300)}'::jsonb,'c13b-k');`);
    expect(r.code).not.toBe(0); expect(r.err).toContain('payload too large');
    expect(await q(db, `select count(*) from automation_outbox where subject_id='c13b'`)).toBe('0');
  }, 60000);

  it('(14) migration is rerunnable: a second apply succeeds, keeps data/kill switch/stop signals, leaves one guard trigger', async () => {
    const d = await createDb('none'); dbs.push(d);
    await scalar(d, `update automation_controls set kill_switch=true; insert into automation_stop_signals(subject_type,subject_id,reason) values('contact','rr1','opt_out');`);
    const again = await psql(urlFor(d), MIG); expect(again.code, again.err).toBe(0);
    const third = await psql(urlFor(d), MIG); expect(third.code, third.err).toBe(0);
    expect(await scalar(d, `select kill_switch from automation_controls`)).toBe('t');
    expect(await scalar(d, `select count(*) from automation_controls`)).toBe('1');
    expect(await scalar(d, `select count(*) from automation_stop_signals where subject_id='rr1'`)).toBe('1');
    expect(await scalar(d, `select count(*) from pg_trigger where tgname='automation_outbox_guard' and not tgisinternal`)).toBe('1');
    // guard still enforced after reruns: direct insert refused for service_role
    const r = await psql(urlFor(d), `set role service_role; insert into automation_outbox(claim_id,rule_id,channel,subject_type,subject_id,idempotency_key) values(gen_random_uuid(),'${RULE}','task','a','b','k');`);
    expect(r.code).not.toBe(0);
  }, 120000);

  describe('mutation proofs (scratch copies of the SQL, committed migration untouched)', () => {
    const fresh = async (mut: string) => { const d = await createDb(mut); dbs.push(d); return d; };
    it('control: unmutated copy passes the same scenarios', async () => {
      const d = await fresh('none');
      expect(await sameKeyClaims(d, 16, 'm')).toEqual({ claimed: 1, errors: 0, rows: 1 });
      expect(await expiredReclaim(d, 16, 'm2')).toEqual({ claimed: 1, attempts: '2' });
      expect(await sameClaimEnqueues(d, 16, 'm3')).toEqual({ enqueued: 1, outbox: 1 });
      expect(await sameKeyEnqueues(d, 8, 'm4')).toEqual({ enqueued: 1, outbox: 1, errors: 0 });
    }, 180000);
    it('removing the unique index is detected (claims error or duplicate)', async () => {
      const m = await sameKeyClaims(await fresh('noUnique'), 16, 'm'); console.log('noUnique', JSON.stringify(m));
      expect(m.claimed !== 1 || m.errors > 0 || m.rows !== 1).toBe(true);
    }, 120000);
    it('removing the claim row lock is detected (two workers win the same expired lease)', async () => {
      const m = await expiredReclaim(await fresh('noClaimLock'), 16, 'm'); console.log('noClaimLock', JSON.stringify(m));
      expect(m.claimed > 1 || m.attempts !== '2').toBe(true);
    }, 120000);
    it('removing the enqueue row lock is detected (several outbox rows for one claim)', async () => {
      const m = await sameClaimEnqueues(await fresh('noEnqueueLock'), 16, 'm'); console.log('noEnqueueLock', JSON.stringify(m));
      expect(m.enqueued > 1 || m.outbox > 1).toBe(true);
    }, 120000);
    it('removing the outbox idempotency unique+conflict is detected (duplicate outbox rows for one key)', async () => {
      const m = await sameKeyEnqueues(await fresh('noOutboxUnique'), 8, 'm'); console.log('noOutboxUnique', JSON.stringify(m));
      expect(m.outbox > 1 || m.enqueued > 1).toBe(true);
    }, 120000);
    it('removing the kill-switch check in claim is detected on the assertion (control refuses, mutant claims)', async () => {
      const kill = async (d: string) => { await q(d, 'update automation_controls set kill_switch = true'); const res = await concurrently(d, Array.from({ length: 8 }, () => claimSql('m'))); return { tally: tally(res), rows: Number(await q(d, `select count(*) from automation_run_claims`)) }; };
      expect(await kill(await fresh('none'))).toEqual({ tally: { killed: 8 }, rows: 0 });
      const m = await kill(await fresh('noKillCheck')); console.log('noKillCheck', JSON.stringify(m));
      expect(m.tally.killed ?? 0).toBeLessThan(8); expect(m.rows).toBeGreaterThan(0);
    }, 120000);
    it('removing the outbox write guard trigger is detected (direct insert and sent/approved updates succeed)', async () => {
      const ctl = await outboxProbe(await fresh('none'), 'm'); expect(ctl).toMatchObject({ directInsertOk: false, sentOk: false, approvedOk: false });
      const m = await outboxProbe(await fresh('noOutboxGuard'), 'm'); console.log('noOutboxGuard', JSON.stringify(m));
      expect(m.directInsertOk || m.sentOk || m.approvedOk).toBe(true);
    }, 120000);
    it('weakening the cancel-branch column comparison is detected (cancel with changed subject_id succeeds)', async () => {
      expect(await cancelProbe(await fresh('none'), 'm')).toMatchObject({ changedSubjectOk: false, plainOk: true });
      const m = await cancelProbe(await fresh('weakCancelGuard'), 'm');
      expect(m.changedSubjectOk || m.changedTypeOk || m.changedCreatedOk).toBe(true);
    }, 120000);
    it('removing the payload cap is detected (oversize payload enqueued)', async () => {
      const big = `{"k":"${'x'.repeat(9000)}"}`;
      const tryBig = async (d: string) => { const c = await serial(d, claimSql('m')); return (await psql(urlFor(d), `set role service_role; select public.automation_enqueue('${c.claimId}','task','${big}'::jsonb,'m-k');`)).code === 0; };
      expect(await tryBig(await fresh('none'))).toBe(false); expect(await tryBig(await fresh('noPayloadCap'))).toBe(true);
    }, 120000);
  });
});
