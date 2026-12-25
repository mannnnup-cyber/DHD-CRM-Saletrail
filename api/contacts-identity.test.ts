import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.SUPABASE_PROJECT_URL = 'http://localhost:54321';
  process.env.SUPABASE_SECRET_KEY = 'synthetic-test-key';
  return { tables: {} as Record<string, any[]>, calls: [] as string[] };
});

/** Minimal PostgREST-like fake; `.or()` throws so any interpolated filter string fails the test. */
vi.mock('@supabase/supabase-js', () => {
  const rx = (pattern: string) => {
    let re = '';
    for (let i = 0; i < pattern.length; i++) {
      const ch = pattern[i];
      if (ch === '\\' && i + 1 < pattern.length) re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      else if (ch === '%' || ch === '*') re += '.*';
      else if (ch === '_') re += '.';
      else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
    return new RegExp(`^${re}$`, 'i');
  };
  const createClient = () => ({
    from(table: string) {
      const preds: ((r: any) => boolean)[] = [];
      let max = Infinity;
      const run = () => ({ data: (h.tables[table] || []).filter(r => preds.every(p => p(r))).slice(0, max), error: null });
      const q: any = {
        select: () => q,
        order: () => q,
        or() { throw new Error('.or() with an interpolated filter string must not be used'); },
        ilike(col: string, pattern: string) { h.calls.push(`${table}.ilike.${col}=${pattern}`); const r = rx(pattern); preds.push(x => r.test(String(x[col] ?? ''))); return q; },
        in(col: string, vals: any[]) { h.calls.push(`${table}.in.${col}=${vals.join('|')}`); preds.push(x => vals.includes(x[col])); return q; },
        eq(col: string, v: any) { h.calls.push(`${table}.eq.${col}=${v}`); preds.push(x => x[col] === v); return q; },
        limit(n: number) { max = n; return q; },
        then(resolve: any) { resolve(run()); },
        insert(row: any) {
          const created = { id: `new${(h.tables[table] = h.tables[table] || []).length + 1}`, ...row };
          h.tables[table].push(created);
          return { select: () => ({ single: () => Promise.resolve({ data: { id: created.id }, error: null }) }) };
        },
        update: () => ({ eq: () => Promise.resolve({ error: null }) }),
      };
      return q;
    },
  });
  return { createClient };
});

// WP-SEC-01: the handler now requires a session. These tests target the identity/search logic, not the
// gate (see tests/api-auth-gating.test.ts), so the gate is satisfied with an active owner.
vi.mock('../src/lib/api-auth.js', () => ({
  MANAGER_ROLES: ['owner', 'manager'],
  authenticateRequest: async () => ({ userId: 'test-owner', email: 'owner@example.test', role: 'owner' }),
}));

import handler from './contacts';

async function call(query: Record<string, string>, method = 'GET', body?: any) {
  const res: any = { setHeader: vi.fn(), status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn() };
  await handler({ method, query, body, headers: {} } as any, res);
  return res;
}
const payload = (res: any) => res.json.mock.calls[0][0];
const code = (res: any) => res.status.mock.calls[0]?.[0];

const hostile = ['a@b.com,id.not.is.null', 'x),or(id.neq.0', 'or(a.eq.1)', '*', '%', '_', 'a"b', "o'b", 'a.b,c.d'];

beforeEach(() => {
  h.calls.length = 0;
  h.tables = {
    contacts: [
      { id: 'victim', name: 'Victim', company: 'Corp', email: 'victim@corp.com', phone: '8760000000', phone_normalized: '8760000000', sources: [] },
      { id: 'ada', name: 'Ada', company: 'Analytical', email: 'Ada@Example.com', phone: '8765550100', phone_normalized: '8765550100', sources: ['CRM'] },
    ],
    woo_orders: [
      { id: 'o1', customer_email: 'ada@example.com', customer_phone: '8765550100', created_at: '2026-01-01' },
      { id: 'o2', customer_email: 'victim@corp.com', customer_phone: '8760000000', created_at: '2026-01-02' },
    ],
  };
});

describe('POST /api/contacts?action=resolve', () => {
  // Guards: unescaped `.or(\`email.ilike.${email}\`)` (api/contacts.ts:27) — the fake throws on .or.
  it.each(hostile)('hostile email %j cannot capture an unrelated contact', async email => {
    const res = await call({ action: 'resolve' }, 'POST', { name: 'Mallory', email });
    expect(code(res)).toBe(200);
    expect(payload(res).created).toBe(true);
    expect(payload(res).id).not.toBe('victim');
    expect(payload(res).id).not.toBe('ada');
  });
  // Guards: case-insensitive match regression.
  it('matches the existing contact case-insensitively', async () => {
    const res = await call({ action: 'resolve' }, 'POST', { name: 'X', email: 'ADA@example.com' });
    expect(payload(res)).toEqual({ id: 'ada', created: false });
  });
  // Guards: first-match-wins; no id/PII leak on this unauthenticated route.
  it('returns 409 ambiguous without candidate ids or creating anything', async () => {
    h.tables.contacts.push({ id: 'ada2', name: 'Ada Two', email: 'other@x.com', phone: '8765550100', phone_normalized: '8765550100', sources: [] });
    const before = h.tables.contacts.length;
    const res = await call({ action: 'resolve' }, 'POST', { name: 'X', email: 'ada@example.com' , phone: '876-555-0100' });
    expect(code(res)).toBe(409);
    expect(payload(res)).toMatchObject({ status: 'ambiguous', candidateCount: 2 });
    expect(JSON.stringify(payload(res))).not.toMatch(/ada2|other@x|"ada"/);
    expect(h.tables.contacts.length).toBe(before);
  });
  it('rejects an unusable phone-only identifier', async () => {
    const res = await call({ action: 'resolve' }, 'POST', { name: 'X', phone: '12' });
    expect(code(res)).toBe(400);
  });
});

describe('GET /api/contacts?action=search', () => {
  // Guards: `.or(\`name.ilike.%${q}%,...\`)` interpolation.
  it.each(hostile.filter(q => !['*', '%', '_'].includes(q)))('hostile search %j returns nothing and never touches .or', async q => {
    const res = await call({ action: 'search', search: q });
    expect(code(res)).toBe(200);
    expect(payload(res).contacts).toEqual([]);
  });
  // Guards: LIKE metacharacters not escaped (a `%` search must not list everyone).
  it('treats % and _ literally', async () => {
    expect(payload(await call({ action: 'search', search: '%' })).contacts).toEqual([]);
    expect(payload(await call({ action: 'search', search: '_' })).contacts).toEqual([]);
  });
  it('still finds by name, company or email substring, de-duplicated', async () => {
    const res = await call({ action: 'search', search: 'ada' });
    expect(payload(res).contacts.map((c: any) => c.id)).toEqual(['ada']);
    expect(payload(await call({ action: 'search', search: 'corp' })).contacts.map((c: any) => c.id)).toEqual(['victim']);
  });
});

describe('GET /api/contacts?action=searchOrders', () => {
  // Guards: `customer_email.ilike.%${email}%` interpolation.
  it.each(hostile)('hostile email %j does not widen the order search', async email => {
    const res = await call({ action: 'searchOrders', email });
    expect(code(res)).toBe(200);
    expect(payload(res).orders).toEqual([]);
  });
  it('finds orders by email and by phone suffix, merged without duplicates', async () => {
    const res = await call({ action: 'searchOrders', email: 'ADA@example.com', phone: '+1 876 555 0100' });
    expect(payload(res).orders.map((o: any) => o.id)).toEqual(['o1']);
  });
  it('requires an identifier and bounds its length', async () => {
    expect(code(await call({ action: 'searchOrders' }))).toBe(400);
    expect(code(await call({ action: 'searchOrders', email: 'a'.repeat(300) }))).toBe(400);
  });
});
