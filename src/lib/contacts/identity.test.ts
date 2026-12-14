import { describe, expect, it, vi } from 'vitest';
import {
  findContactByPhone, findContactCandidates, normalizePhone, phoneFromChatId, phoneIdentity,
  resolveContactId, resolveContactIdentity, searchPattern,
} from './identity';

/**
 * Fake `contacts` table that behaves like PostgREST for ilike/eq and THROWS on
 * `.or()`: any code path that builds a filter string fails the test loudly.
 */
export function fakeContacts(seed: any[] = [], opts: { failSelect?: boolean; failInsert?: boolean } = {}) {
  const contacts = [...seed];
  const log = { filters: [] as string[], updates: [] as any[], inserts: [] as any[] };
  const client: any = {
    from(table: string) {
      if (table !== 'contacts') throw new Error(`unexpected table ${table}`);
      return {
        select() {
          const preds: ((c: any) => boolean)[] = [];
          let max = Infinity;
          const q: any = {
            or() { throw new Error('.or() filter string must not be used'); },
            filter() { throw new Error('.filter() must not be used'); },
            ilike(col: string, pattern: string) {
              log.filters.push(`ilike:${col}:${pattern}`);
              let re = '';
              for (let i = 0; i < pattern.length; i++) {
                const ch = pattern[i];
                if (ch === '\\' && i + 1 < pattern.length) re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                else if (ch === '%' || ch === '*') re += '.*';
                else if (ch === '_') re += '.';
                else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              }
              const rx = new RegExp(`^${re}$`, 'i');
              preds.push(c => rx.test(String(c[col] ?? '')));
              return q;
            },
            eq(col: string, v: any) { log.filters.push(`eq:${col}:${v}`); preds.push(c => c[col] === v); return q; },
            limit(n: number) { max = n; return q; },
            then(resolve: any) {
              if (opts.failSelect) return resolve({ data: null, error: { message: 'boom' } });
              resolve({ data: contacts.filter(c => preds.every(p => p(c))).slice(0, max), error: null });
            },
          };
          return q;
        },
        insert(row: any) {
          log.inserts.push(row);
          const created = { id: `c${contacts.length + 1}`, ...row };
          if (!opts.failInsert) contacts.push(created);
          return { select: () => ({ single: () => Promise.resolve(opts.failInsert ? { data: null, error: { message: 'x' } } : { data: { id: created.id }, error: null }) }) };
        },
        update(patch: any) {
          return { eq: (_k: string, id: string) => { log.updates.push({ id, patch }); Object.assign(contacts.find(x => x.id === id) || {}, patch); return Promise.resolve({ error: null }); } };
        },
      };
    },
  };
  return { client, contacts, log };
}

const src = { source: 'WHATSAPP' };

describe('phone helpers', () => {
  // Guards: divergent normalisation between channels (GSM used full digits, so it never matched).
  it('normalizePhone keeps the last 10 digits regardless of punctuation or country code', () => {
    expect(normalizePhone('+1 (876) 555-0100')).toBe('8765550100');
    expect(normalizePhone('18765550100')).toBe('8765550100');
    expect(normalizePhone('876-555-0100')).toBe('8765550100');
  });
  // Guards: a LID/group number or a shortcode being treated as someone's phone.
  it('phoneIdentity rejects shortcodes and numbers longer than E.164', () => {
    expect(phoneIdentity('1234')).toBe('');
    expect(phoneIdentity('123456789012345678')).toBe('');
    expect(phoneIdentity('+1 876 555 0100')).toBe('8765550100');
  });
  it('phoneFromChatId accepts personal JIDs only', () => {
    expect(phoneFromChatId('18765550100@s.whatsapp.net')).toBe('8765550100');
    expect(phoneFromChatId('18765550100@c.us')).toBe('8765550100');
    expect(phoneFromChatId('227355818745976@lid')).toBe('');
    expect(phoneFromChatId('120363025-1700000000@g.us')).toBe('');
    expect(phoneFromChatId('status@broadcast')).toBe('');
    expect(phoneFromChatId('')).toBe('');
  });
});

describe('findContactCandidates: filter injection and wildcards (SECURITY)', () => {
  const victim = { id: 'victim', email: 'victim@corp.com', phone_normalized: '8760000000', sources: [] };
  const hostile = [
    'a@b.com,id.not.is.null', 'x@y.com),email.neq.(z', 'or(id.not.is.null)', 'a.b@c.com,and(id.gt.0)',
    '"@x.com"', "o'brien@x.com", 'a*@corp.com', '*', '%', '_@_.com', '%@corp.com', 'victim@corp.com%', 'a\\@b.com',
  ];
  // Guards: reverting to `.or(\`email.ilike.${email}\`)` (the fake throws on .or) and any wildcard capture.
  it.each(hostile)('hostile email %j never reaches .or and never matches the unrelated contact', async email => {
    const { client } = fakeContacts([victim]);
    const r = await findContactCandidates(client, { email });
    expect(r).toEqual({ ok: true, candidates: [] });
  });
  // Guards: case-insensitive match lost when moving off .or/ilike.
  it('still matches the same email case-insensitively', async () => {
    const { client } = fakeContacts([{ id: 'k1', email: 'Ada.Lovelace+crm@Example.com' }]);
    const r: any = await findContactCandidates(client, { email: '  ada.lovelace+CRM@example.COM ' });
    expect(r.candidates.map((c: any) => c.id)).toEqual(['k1']);
    expect(r.candidates[0].matchedOn).toEqual(['email']);
  });
  // Guards: '_' / '%' wildcard capture (john_smith matched johnXsmith).
  it('treats _ and % literally', async () => {
    const { client } = fakeContacts([{ id: 'k1', email: 'johnXsmith@x.com' }, { id: 'k2', email: 'john_smith@x.com' }]);
    const r: any = await findContactCandidates(client, { email: 'john_smith@x.com' });
    expect(r.candidates.map((c: any) => c.id)).toEqual(['k2']);
  });
  // Guards: '*' (unescapable PostgREST wildcard) widening the lookup; uses exact eq instead.
  it('uses exact equality for emails containing *', async () => {
    const { client, log } = fakeContacts([{ id: 'k1', email: 'someone@x.com' }, { id: 'k2', email: 'a*b@x.com' }]);
    const r: any = await findContactCandidates(client, { email: 'a*b@x.com' });
    expect(r.candidates.map((c: any) => c.id)).toEqual(['k2']);
    expect(log.filters).toEqual(['eq:email:a*b@x.com']);
  });
  // Guards: wildcard hits crowding out / being accepted without the in-code exact check.
  it('verifies returned rows exactly even if the backend over-returns', async () => {
    const { client } = fakeContacts([{ id: 'k1', email: 'other@x.com' }]);
    client.from = () => ({ select: () => { const q: any = { ilike: () => q, eq: () => q, limit: () => Promise.resolve({ data: [{ id: 'k1', email: 'other@x.com' }], error: null }) }; return q; } });
    const r: any = await findContactCandidates(client, { email: 'mine@x.com' });
    expect(r.candidates).toEqual([]);
  });
  it('phone lookups are exact on the normalised value', async () => {
    const { client } = fakeContacts([{ id: 'k1', phone_normalized: '8765550100' }, { id: 'k2', phone_normalized: '8765550101' }]);
    const r: any = await findContactCandidates(client, { phone: '+1 (876) 555-0100' });
    expect(r.candidates.map((c: any) => c.id)).toEqual(['k1']);
  });
});

describe('resolveContactIdentity', () => {
  // Guards: re-introducing first-match-wins.
  it('returns ambiguous for two contacts sharing a phone and neither links nor creates nor updates', async () => {
    const { client, contacts, log } = fakeContacts([
      { id: 'a', phone_normalized: '8765550100', sources: [] }, { id: 'b', phone_normalized: '8765550100', sources: [] },
    ]);
    const out = await resolveContactIdentity(client, { name: 'X', phone: '876-555-0100', ...src });
    expect(out.status).toBe('ambiguous');
    expect((out as any).candidates.map((c: any) => c.id).sort()).toEqual(['a', 'b']);
    expect(contacts.length).toBe(2);
    expect(log.inserts).toEqual([]);
    expect(log.updates).toEqual([]);
  });
  // Guards: email owner and phone owner being different people silently resolved to one.
  it('returns ambiguous when the email and the phone belong to different contacts', async () => {
    const { client, log } = fakeContacts([
      { id: 'a', email: 'a@x.com', sources: [] }, { id: 'b', phone_normalized: '8765550100', sources: [] },
    ]);
    const out = await resolveContactIdentity(client, { name: 'X', email: 'a@x.com', phone: '8765550100', ...src });
    expect(out).toMatchObject({ status: 'ambiguous' });
    expect((out as any).candidates).toEqual([{ id: 'a', matchedOn: ['email'] }, { id: 'b', matchedOn: ['phone'] }]);
    expect(log.updates).toEqual([]);
  });
  // Guards: counting one contact matched by both identifiers as two candidates.
  it('treats one contact matching on email AND phone as a single match', async () => {
    const { client } = fakeContacts([{ id: 'a', email: 'a@x.com', phone_normalized: '8765550100', sources: ['WHATSAPP'] }]);
    expect(await resolveContactIdentity(client, { name: 'X', email: 'A@x.com', phone: '8765550100', ...src })).toEqual({ status: 'matched', id: 'a' });
  });
  it('fills only empty fields and appends the source on a single match', async () => {
    const { client, log } = fakeContacts([{ id: 'a', email: 'a@x.com', company: 'Keep', sources: ['CRM'] }]);
    await resolveContactIdentity(client, { name: 'Other', email: 'a@x.com', phone: '8765550100', company: 'Overwrite', source: 'EMAIL' } as any);
    expect(log.updates[0].patch).toEqual({ phone_normalized: '8765550100', phone: '8765550100', sources: ['CRM', 'EMAIL'] });
  });
  it('creates a contact when nothing matches', async () => {
    const { client, contacts } = fakeContacts();
    expect(await resolveContactIdentity(client, { name: 'N', email: 'N@x.com', phone: '8765550101', ...src })).toEqual({ status: 'created', id: 'c1' });
    expect(contacts[0]).toMatchObject({ email: 'n@x.com', phone_normalized: '8765550101', status: 'NEW', sources: ['WHATSAPP'] });
  });
  // Guards: a failed lookup being read as "no match" and creating a duplicate (old behaviour).
  it('a failed lookup is an error and creates nothing', async () => {
    const { client, log } = fakeContacts([], { failSelect: true });
    expect(await resolveContactIdentity(client, { name: 'N', email: 'n@x.com', ...src })).toEqual({ status: 'error' });
    expect(log.inserts).toEqual([]);
  });
  it('a failed insert is an error', async () => {
    const { client } = fakeContacts([], { failInsert: true });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await resolveContactIdentity(client, { name: 'N', email: 'n@x.com', ...src })).toEqual({ status: 'error' });
  });
  // Guards: creating junk contacts from LID/group/shortcode "phones".
  it('reports no_identifier for unusable phones and empty input', async () => {
    const { client, log } = fakeContacts();
    expect(await resolveContactIdentity(client, { name: 'G', phone: '120363025123456789', ...src })).toEqual({ status: 'no_identifier' });
    expect(await resolveContactIdentity(client, { name: 'S', phone: '4321', ...src })).toEqual({ status: 'no_identifier' });
    expect(await resolveContactIdentity(client, { name: 'E', ...src })).toEqual({ status: 'no_identifier' });
    expect(log.inserts).toEqual([]);
  });
});

describe('resolveContactId / findContactByPhone (ingestion wrappers)', () => {
  it('returns null and warns with counts only (no identifiers) when ambiguous', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client } = fakeContacts([{ id: 'a', email: 'p@x.com' }, { id: 'b', email: 'P@X.com' }]);
    expect(await resolveContactId(client, { name: 'X', email: 'p@x.com', ...src }, 'email')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain('p@x.com');
    warn.mockRestore();
  });
  // Guards: GSM lookup with full digits (18765550100) never matching last-10 storage; and picking a side when ambiguous.
  it('findContactByPhone matches across country-code formats and refuses ambiguity', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const one = fakeContacts([{ id: 'a', name: 'Ada', phone_normalized: '8765550100' }]);
    expect(await findContactByPhone(one.client, '18765550100', 'gsm')).toEqual({ id: 'a', name: 'Ada' });
    const two = fakeContacts([{ id: 'a', phone_normalized: '8765550100' }, { id: 'b', phone_normalized: '8765550100' }]);
    expect(await findContactByPhone(two.client, '18765550100', 'gsm')).toBeNull();
    expect(await findContactByPhone(fakeContacts([], { failSelect: true }).client, '18765550100', 'gsm')).toBeNull();
  });
});

describe('searchPattern', () => {
  it('escapes LIKE metacharacters in user search text', () => {
    expect(searchPattern('50%_off\\')).toBe('%50\\%\\_off\\\\%');
  });
});
