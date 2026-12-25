import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// WP-SEC-05: repeatability and safety of the device_tokens migration on a REAL PostgreSQL server.
// Skipped unless FOLLOPS_TEST_PG_URL points at a throwaway superuser connection (e.g. postgresql://postgres@127.0.0.1:55432/postgres).
// Each test creates and drops its own database; roles are created once. Never point this at a real database.
const URL_ = process.env.FOLLOPS_TEST_PG_URL;
const MIGRATION = readFileSync('supabase/migrations/20261217000100_device_tokens.sql', 'utf8');
const hash = (c: string) => c.repeat(64);
const tmp = URL_ ? mkdtempSync(join(tmpdir(), 'dtpg-')) : '';
let n = 0;

const urlFor = (db: string) => { const u = new URL(URL_!); u.pathname = '/' + db; return u.toString(); };
const psql = (db: string, args: string[], input?: string) =>
  execFileSync('psql', [urlFor(db), '-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', ...args], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const sql = (db: string, s: string) => psql(db, ['-c', s]);
const fails = (db: string, s: string): string => { try { sql(db, s); } catch (e: any) { return String(e.stderr || e.message); } throw new Error('expected failure: ' + s); };
const applySql = (db: string, text: string) => { const f = join(tmp, `m${n++}.sql`); writeFileSync(f, text); return psql(db, ['-f', f]); };
const apply = (db: string, text = MIGRATION) => applySql(db, text);
const asRole = (db: string, role: string, s: string) => sql(db, `set role ${role}; ${s}`);

async function freshDb(opts: { profiles?: boolean } = {}): Promise<string> {
  const db = `dtpg_${process.pid}_${n++}`;
  psql('postgres', ['-c', `create database ${db}`]);
  psql(db, ['-c', `alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
    ${opts.profiles === false ? '' : 'create table public.user_profiles(id uuid primary key);'}`]);
  created.push(db);
  return db;
}
const created: string[] = [];

/** Structural + privilege invariants; returns a list of violations (empty = healthy). */
function invariants(db: string): string[] {
  const v: string[] = [];
  const one = (s: string) => sql(db, s);
  if (one("select relrowsecurity from pg_class where relname='device_tokens'") !== 't') v.push('rls-off');
  if (one("select count(*) from pg_policies where tablename='device_tokens'") !== '0') v.push('has-policies');
  const priv = (role: string, p: string) => one(`select has_table_privilege('${role}','public.device_tokens','${p}')`) === 't';
  for (const r of ['anon', 'authenticated']) if (priv(r, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') || priv(r, 'SELECT') || priv(r, 'INSERT') || priv(r, 'UPDATE') || priv(r, 'DELETE')) v.push(`browser-priv-${r}`);
  for (const p of ['SELECT', 'INSERT', 'UPDATE']) if (!priv('service_role', p)) v.push(`service-missing-${p}`);
  for (const p of ['DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) if (priv('service_role', p)) v.push(`service-extra-${p}`);
  for (const r of ['anon', 'authenticated']) if (one(`select has_function_privilege('${r}','public.device_tokens_guard()','EXECUTE')`) === 't') v.push(`guard-exec-${r}`);
  if (one("select count(*) from pg_trigger where tgrelid='public.device_tokens'::regclass and tgname='device_tokens_guard' and not tgisinternal") !== '1') v.push('trigger-missing');
  if (one("select count(*) from pg_index where indrelid='public.device_tokens'::regclass and indisunique and indnatts=1 and indkey[0]=(select attnum from pg_attribute where attrelid='public.device_tokens'::regclass and attname='token_hash')") !== '1') v.push('unique-hash-missing');
  return v;
}
/** Behavioural invariants (guard + checks) executed as the server role; leaves its rows behind. */
function behaviour(db: string): string[] {
  const v: string[] = [];
  const ins = (h: string, extra = '') => `insert into public.device_tokens(label,token_hash,token_prefix${extra ? ',device_phone' : ''}) values('p','${h}','dht_abcd'${extra ? `,'${extra}'` : ''})`;
  const rej = (what: string, s: string, re: RegExp) => { try { asRole(db, 'service_role', s); v.push(what + ':accepted'); } catch (e: any) { if (!re.test(String(e.stderr))) v.push(what + ':wrong-error'); } };
  const h = hash('7');
  asRole(db, 'service_role', ins(h, '18765550100'));
  rej('dup-hash', ins(h), /unique|device_tokens_token_hash_key/);
  rej('bad-hash', ins('NOTHEX'), /check/);
  rej('swap-hash', `update public.device_tokens set token_hash='${hash('8')}' where token_hash='${h}'`, /device_tokens_immutable/);
  rej('swap-phone', `update public.device_tokens set device_phone='18765550111' where token_hash='${h}'`, /device_tokens_immutable/);
  asRole(db, 'service_role', `update public.device_tokens set revoked_at=now() where token_hash='${h}'`);
  rej('unrevoke', `update public.device_tokens set revoked_at=null where token_hash='${h}'`, /device_tokens_revoked/);
  rej('delete', `delete from public.device_tokens where token_hash='${h}'`, /permission denied/);
  for (const r of ['anon', 'authenticated']) {
    try { asRole(db, r, 'select token_hash from public.device_tokens'); v.push(`read-${r}:accepted`); } catch (e: any) { if (!/permission denied/.test(String(e.stderr))) v.push(`read-${r}:wrong-error`); }
  }
  return v;
}
const dump = (db: string) => sql(db, "select coalesce(string_agg(t::text, E'\\n' order by token_hash),'') from public.device_tokens t");

beforeAll(() => {
  if (!URL_) return;
  psql('postgres', ['-c', `do $$ begin
    if not exists (select 1 from pg_roles where rolname='anon') then create role anon; end if;
    if not exists (select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
    if not exists (select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls; end if; end $$`]);
});
afterAll(() => {
  if (!URL_) return;
  for (const db of created) { try { psql('postgres', ['-c', `drop database if exists ${db}`]); } catch { /* best effort */ } }
  rmSync(tmp, { recursive: true, force: true });
});

describe.skipIf(!URL_)('device_tokens migration on real PostgreSQL', () => {
  it('clean install satisfies every invariant', async () => {
    const db = await freshDb();
    apply(db);
    expect(invariants(db)).toEqual([]);
    expect(behaviour(db)).toEqual([]);
  });

  it('can be applied three times with identical structure and no error', async () => {
    const db = await freshDb();
    apply(db);
    const shape = () => sql(db, `select (select string_agg(attname||format_type(atttypid,atttypmod)||attnotnull, ',' order by attnum) from pg_attribute where attrelid='public.device_tokens'::regclass and attnum>0 and not attisdropped)
      || (select string_agg(conname, ',' order by conname) from pg_constraint where conrelid='public.device_tokens'::regclass)
      || (select string_agg(indexname, ',' order by indexname) from pg_indexes where tablename='device_tokens')`);
    const before = shape();
    apply(db); apply(db);
    expect(shape()).toBe(before);
    expect(invariants(db)).toEqual([]);
    expect(sql(db, "select count(*) from pg_trigger where tgrelid='public.device_tokens'::regclass and not tgisinternal")).toBe('1');
  });

  it('repairs partial compatible states (dropped trigger, dropped unique index, widened grants, RLS off)', async () => {
    const db = await freshDb();
    apply(db);
    sql(db, 'drop trigger device_tokens_guard on public.device_tokens');
    expect(invariants(db)).toContain('trigger-missing');
    apply(db);
    expect(invariants(db)).toEqual([]);
    sql(db, 'alter table public.device_tokens drop constraint if exists device_tokens_token_hash_key; drop index if exists public.device_tokens_token_hash_key');
    expect(invariants(db)).toContain('unique-hash-missing');
    apply(db);
    expect(invariants(db)).toEqual([]);
    sql(db, 'grant all on public.device_tokens to anon; alter table public.device_tokens disable row level security');
    apply(db);
    expect(invariants(db)).toEqual([]);
    expect(behaviour(db)).toEqual([]);
  });

  it('a pre-existing compatible table (hand-made, no trigger, wide grants) is adopted without touching rows', async () => {
    const db = await freshDb();
    sql(db, `create table public.device_tokens(id uuid primary key default gen_random_uuid(), label text not null check (char_length(label) between 1 and 80),
      device_phone text check (device_phone is null or device_phone ~ '^[0-9]{7,15}$'), token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'), token_prefix text not null check (char_length(token_prefix)=8),
      created_by uuid references public.user_profiles(id) on delete set null, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz, extra_note text);
      insert into public.device_tokens(label,token_hash,token_prefix) values('legacy','${hash('9')}','dht_zzzz')`);
    const before = dump(db);
    apply(db);
    expect(dump(db)).toBe(before);
    expect(invariants(db)).toEqual([]);
  });

  const incompatible: Array<[string, string, RegExp]> = [
    ['missing column', 'create table public.device_tokens(id uuid primary key, label text not null)', /missing column/],
    ['wrong type', "create table public.device_tokens(id uuid primary key, label text not null, device_phone text, token_hash bytea not null, token_prefix text not null, created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz)", /has type bytea/],
    ['token_hash nullable', "create table public.device_tokens(id uuid primary key, label text not null, device_phone text, token_hash text, token_prefix text not null, created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz)", /must be NOT NULL/],
    ['no hash format check', "create table public.device_tokens(id uuid primary key, label text not null check (char_length(label) between 1 and 80), device_phone text check (device_phone ~ '^[0-9]{7,15}$'), token_hash text not null, token_prefix text not null check (char_length(token_prefix)=8), created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz)", /sha-256 format check is missing/],
    ['no primary key', "create table public.device_tokens(id uuid not null, label text not null check (char_length(label) between 1 and 80), device_phone text check (device_phone ~ '^[0-9]{7,15}$'), token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'), token_prefix text not null check (char_length(token_prefix)=8), created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz)", /primary key/],
    ['pre-existing RLS policy', "create table public.device_tokens(id uuid primary key default gen_random_uuid(), label text not null check (char_length(label) between 1 and 80), device_phone text check (device_phone is null or device_phone ~ '^[0-9]{7,15}$'), token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'), token_prefix text not null check (char_length(token_prefix)=8), created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz); "+ "alter table public.device_tokens enable row level security; create policy leak on public.device_tokens for select to anon using (true)", /unexpected RLS policy/],
    ['foreign same-named guard function', "create table public.device_tokens(id uuid primary key default gen_random_uuid(), label text not null check (char_length(label) between 1 and 80), device_phone text check (device_phone is null or device_phone ~ '^[0-9]{7,15}$'), token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'), token_prefix text not null check (char_length(token_prefix)=8), created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz); "+ "create function public.device_tokens_guard() returns trigger language plpgsql as $f$ begin return new; end $f$", /different public.device_tokens_guard\(\) function/],
    ['foreign same-named trigger', "create table public.device_tokens(id uuid primary key default gen_random_uuid(), label text not null check (char_length(label) between 1 and 80), device_phone text check (device_phone is null or device_phone ~ '^[0-9]{7,15}$'), token_hash text not null check (token_hash ~ '^[0-9a-f]{64}$'), token_prefix text not null check (char_length(token_prefix)=8), created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz); "+ "create function public.other_fn() returns trigger language plpgsql as $f$ begin return new; end $f$; create trigger device_tokens_guard before update on public.device_tokens for each row execute function public.other_fn()", /calls a different function/],
  ];
  it.each(incompatible)('incompatible existing table (%s) fails with a clear error and changes nothing', async (_n, ddl, re) => {
    const db = await freshDb();
    sql(db, ddl + ';');
    const snap = sql(db, `select (select string_agg(relname||relrowsecurity::text||relacl::text,',' order by relname) from pg_class where relnamespace='public'::regnamespace),
      (select count(*) from pg_proc where proname='device_tokens_guard'), (select count(*) from pg_trigger where not tgisinternal)`);
    let err = '';
    try { apply(db); } catch (e: any) { err = String(e.stderr); }
    expect(err).toMatch(re);
    expect(sql(db, `select (select string_agg(relname||relrowsecurity::text||relacl::text,',' order by relname) from pg_class where relnamespace='public'::regnamespace),
      (select count(*) from pg_proc where proname='device_tokens_guard'), (select count(*) from pg_trigger where not tgisinternal)`)).toBe(snap);
  });

  it('missing prerequisite user_profiles fails clearly and creates nothing', async () => {
    const db = await freshDb({ profiles: false });
    let err = '';
    try { apply(db); } catch (e: any) { err = String(e.stderr); }
    expect(err).toMatch(/prerequisite table public.user_profiles/);
    expect(sql(db, "select to_regclass('public.device_tokens') is null")).toBe('t');
  });

  it('existing rows survive reapply byte-for-byte and the guard still enforces immutability and one-way revoke', async () => {
    const db = await freshDb();
    apply(db);
    sql(db, `insert into public.device_tokens(label,device_phone,token_hash,token_prefix,last_used_at) values
      ('a','18765550100','${hash('a')}','dht_aaaa',now()), ('b',null,'${hash('b')}','dht_bbbb',null);
      update public.device_tokens set revoked_at=now() where token_hash='${hash('b')}'`);
    const before = dump(db);
    apply(db); apply(db);
    expect(dump(db)).toBe(before);
    expect(invariants(db)).toEqual([]);
    expect(behaviour(db)).toEqual([]);
    const err = fails(db, `update public.device_tokens set revoked_at=null where token_hash='${hash('b')}'`);
    expect(err).toMatch(/device_tokens_revoked/);
    expect(fails(db, `update public.device_tokens set token_hash='${hash('c')}' where token_hash='${hash('a')}'`)).toMatch(/device_tokens_immutable/);
  });

  it('hosted-like roles: service_role has exactly SELECT/INSERT/UPDATE, browser roles nothing, guard not executable', async () => {
    const db = await freshDb();
    apply(db);
    expect(invariants(db)).toEqual([]);
    expect(fails(db, `set role authenticated; insert into public.device_tokens(label,token_hash,token_prefix) values('x','${hash('d')}','dht_dddd')`)).toMatch(/permission denied/);
    expect(fails(db, 'set role anon; select count(*) from public.device_tokens')).toMatch(/permission denied/);
    expect(fails(db, 'set role service_role; delete from public.device_tokens')).toMatch(/permission denied/);
  });

  // Mutation proofs: each broken migration must be caught by the invariants/behaviour above (or by the verification block).
  describe('mutation proofs', () => {
    const mutants: Array<[string, (s: string) => string]> = [
      ['grants DELETE to service_role', s => s.replace('GRANT SELECT, INSERT, UPDATE ON', 'GRANT SELECT, INSERT, UPDATE, DELETE ON')],
      ['skips the REVOKE from browser roles', s => s.replace('REVOKE ALL ON public.device_tokens FROM PUBLIC, anon, authenticated, service_role;', '')],
      ['skips ENABLE ROW LEVEL SECURITY', s => s.replace('ALTER TABLE public.device_tokens ENABLE ROW LEVEL SECURITY;', '')],
      ['never recreates the guard trigger', s => s.replace(/CREATE TRIGGER device_tokens_guard[\s\S]*?;\n/, '')],
      ['guard allows un-revoking', s => s.replace('IF OLD.revoked_at IS NOT NULL AND', 'IF FALSE AND')],
      ['guard allows swapping token_hash', s => s.replace('IF NEW.token_hash IS DISTINCT FROM OLD.token_hash', 'IF FALSE')],
      ['guard function executable by anon', s => s.replace('FROM PUBLIC, anon, authenticated;', 'FROM PUBLIC;')],
      ['hash format check weakened', s => s.replace("token_hash ~ '^[0-9a-f]{64}$'", "token_hash ~ '^.*$'")],
      ['unique index removed', s => s.replace('CREATE UNIQUE INDEX IF NOT EXISTS device_tokens_token_hash_key ON public.device_tokens (token_hash);', '')],
    ];
    it.each(mutants)('detects: %s', async (_n, mutate) => {
      const mutated = mutate(MIGRATION);
      expect(mutated).not.toBe(MIGRATION);
      const db = await freshDb();
      let problems: string[] = [];
      try { applySql(db, mutated); problems = [...invariants(db), ...behaviour(db)]; } catch { problems = ['apply-failed']; }
      expect(problems.length).toBeGreaterThan(0);
    });

    it('detects: verification block removed (incompatible table silently adopted)', async () => {
      const mutated = MIGRATION.replace(/DO \$\$\nDECLARE\n  rel   oid[\s\S]*?END \$\$;\n/, '');
      expect(mutated).not.toBe(MIGRATION);
      const db = await freshDb();
      sql(db, "create table public.device_tokens(id uuid primary key default gen_random_uuid(), label text not null, device_phone text, token_hash text not null, token_prefix text not null, created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz);");
      let accepted = true;
      try { applySql(db, mutated); } catch { accepted = false; }
      expect(accepted).toBe(true); // mutant adopts the incompatible table...
      expect(behaviour(db).length).toBeGreaterThan(0); // ...and the behaviour suite exposes the missing checks
      let real = ''; const db2 = await freshDb();
      sql(db2, "create table public.device_tokens(id uuid primary key default gen_random_uuid(), label text not null, device_phone text, token_hash text not null, token_prefix text not null, created_by uuid, created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz);");
      try { apply(db2); } catch (e: any) { real = String(e.stderr); }
      expect(real).toMatch(/sha-256 format check is missing/);
    });
  });
});
