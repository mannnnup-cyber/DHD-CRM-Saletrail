import { afterAll, beforeAll, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// WP-SEC-05: executes the real additive migration in PGlite (hosted-style roles, default grants).
let db: PGlite;
const q = async (sql: string, args: any[] = []) => (await db.query<any>(sql, args)).rows;
const hash = (c: string) => c.repeat(64);
const insert = (h: string, extra = '') => q(`insert into public.device_tokens(label,token_hash,token_prefix${extra ? ',' + extra.split('=')[0] : ''}) values('Phone',$1,'dht_abcd'${extra ? ',' + extra.split('=')[1] : ''}) returning id`, [h]);
const reset = () => db.exec('reset role');

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    create table public.user_profiles(id uuid primary key);`);
  await db.exec(readFileSync('supabase/migrations/20261217000100_device_tokens.sql', 'utf8'));
});
afterAll(async () => { await db?.close(); });

it('enables RLS with no policies and closes every browser-role privilege despite hosted default grants (guard: hash exposure to anon/authenticated)', async () => {
  expect((await q("select relrowsecurity from pg_class where relname='device_tokens'"))[0].relrowsecurity).toBe(true);
  expect(await q("select * from pg_policies where tablename='device_tokens'")).toEqual([]);
  const p = (await q(`select has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') a,
    has_table_privilege('authenticated',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') u,
    has_table_privilege('service_role',oid,'SELECT') s, has_table_privilege('service_role',oid,'INSERT') i, has_table_privilege('service_role',oid,'UPDATE') up,
    has_table_privilege('service_role',oid,'DELETE') d from pg_class where relname='device_tokens'`))[0];
  expect(p).toMatchObject({ a: false, u: false, s: true, i: true, up: true, d: false });
  const fn = (await q("select has_function_privilege('anon',oid,'EXECUTE') a,has_function_privilege('authenticated',oid,'EXECUTE') u from pg_proc where proname='device_tokens_guard'"))[0];
  expect(fn).toMatchObject({ a: false, u: false });
});
it('browser roles cannot read or write rows', async () => {
  await insert(hash('a'));
  for (const role of ['anon', 'authenticated']) {
    await db.exec(`set role ${role}`);
    await expect(q('select token_hash from public.device_tokens')).rejects.toThrow(/permission denied/);
    await expect(q("insert into public.device_tokens(label,token_hash,token_prefix) values('x',$1,'dht_abcd')", [hash('b')])).rejects.toThrow(/permission denied/);
    await reset();
  }
});
it('service_role can insert, read and update but cannot delete', async () => {
  await db.exec('set role service_role');
  await q("insert into public.device_tokens(label,token_hash,token_prefix) values('x',$1,'dht_abcd')", [hash('c')]);
  expect((await q('select count(*)::int n from public.device_tokens where token_hash=$1', [hash('c')]))[0].n).toBe(1);
  await expect(q('delete from public.device_tokens where token_hash=$1', [hash('c')])).rejects.toThrow(/permission denied/);
  await reset();
});
it('token_hash is unique and must be a lowercase sha-256 hex digest (guard: duplicate or malformed credential rows)', async () => {
  await insert(hash('d'));
  await expect(insert(hash('d'))).rejects.toThrow(/device_tokens_token_hash_key|unique/);
  await expect(insert('NOTHEX')).rejects.toThrow(/check/);
  await expect(insert('D'.repeat(64))).rejects.toThrow(/check/);
});
it('validates prefix length, label and device phone format', async () => {
  await expect(q("insert into public.device_tokens(label,token_hash,token_prefix) values('x',$1,'short')", [hash('e')])).rejects.toThrow(/check/);
  await expect(q("insert into public.device_tokens(label,token_hash,token_prefix) values('',$1,'dht_abcd')", [hash('e')])).rejects.toThrow(/check/);
  await expect(q("insert into public.device_tokens(label,token_hash,token_prefix,device_phone) values('x',$1,'dht_abcd','+1 876')", [hash('e')])).rejects.toThrow(/check/);
  await q("insert into public.device_tokens(label,token_hash,token_prefix,device_phone) values('x',$1,'dht_abcd','18765550100')", [hash('e')]);
});
it('revocation is one-way and the credential cannot be swapped (guard: un-revoking or re-keying a token row)', async () => {
  const [{ id }] = await insert(hash('f'));
  await q('update public.device_tokens set last_used_at=now() where id=$1', [id]);
  await q('update public.device_tokens set revoked_at=now() where id=$1', [id]);
  const [{ revoked_at }] = await q('select revoked_at from public.device_tokens where id=$1', [id]);
  expect(revoked_at).toBeTruthy();
  await expect(q('update public.device_tokens set revoked_at=null where id=$1', [id])).rejects.toThrow(/device_tokens_revoked/);
  await expect(q('update public.device_tokens set revoked_at=now()+interval \'1 day\' where id=$1', [id])).rejects.toThrow(/device_tokens_revoked/);
  await expect(q('update public.device_tokens set token_hash=$2 where id=$1', [id, hash('1')])).rejects.toThrow(/device_tokens_immutable/);
  await expect(q("update public.device_tokens set device_phone='18765550111' where id=$1", [id])).rejects.toThrow(/device_tokens_immutable/);
  // bookkeeping on a revoked row stays allowed
  await q('update public.device_tokens set last_used_at=now() where id=$1', [id]);
});
it('keeps token rows (with created_by cleared) when the creating user is deleted', async () => {
  const uid = '11111111-1111-4111-8111-111111111111';
  await q('insert into public.user_profiles(id) values($1)', [uid]);
  const [{ id }] = await insert(hash('2'), `created_by='${uid}'`);
  await q('delete from public.user_profiles where id=$1', [uid]);
  expect((await q('select created_by from public.device_tokens where id=$1', [id]))[0].created_by).toBeNull();
});
