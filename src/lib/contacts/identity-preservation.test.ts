import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { fakeContacts } from './fake-contacts';
import { findContactByPhone, resolveContactId, resolveContactIdentity } from './identity';

const read = (p: string) => readFileSync(join(__dirname, '../../..', p), 'utf8');
const snapshot = (rows: any[]) => JSON.parse(JSON.stringify(rows));
const shared = () => [
  { id: 'a', name: 'Ada', email: 'ada@x.com', phone: '8765550100', phone_normalized: '8765550100', company: 'Acme', sources: ['CRM'] },
  { id: 'b', name: 'Bob', email: 'bob@x.com', phone: '8765550100', phone_normalized: '8765550100', company: 'Bolt', sources: ['CRM'] },
];

describe('shared phone number (two contacts, one number) across every channel', () => {
  // Guards: any channel picking "the first" contact, creating a third, or writing to either.
  it.each(['whatsapp', 'email', 'woocommerce'])('%s resolve leaves both contacts untouched and unlinked', async channel => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client, contacts, log } = fakeContacts(shared());
    const before = snapshot(contacts);
    expect(await resolveContactId(client, { name: 'Caller', phone: '+1 876 555 0100', company: 'Zed', source: channel.toUpperCase() }, channel)).toBeNull();
    expect(contacts).toEqual(before);
    expect(log.inserts).toEqual([]);
    expect(log.updates).toEqual([]);
  });
  it('GSM lookup does not attach the call to either contact', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client, contacts } = fakeContacts(shared());
    expect(await findContactByPhone(client, '18765550100', 'gsm')).toBeNull();
    expect(contacts.length).toBe(2);
  });
});

describe('conflicting email vs phone owners', () => {
  // Guards: letting the email win (or the phone win) and then filling the other identifier onto the winner.
  it('is ambiguous, evidence names which identifier matched whom, and nothing is written', async () => {
    const { client, contacts, log } = fakeContacts([
      { id: 'a', email: 'ada@x.com', phone: '8760000001', phone_normalized: '8760000001', sources: [] },
      { id: 'b', email: 'bob@x.com', phone: '8765550100', phone_normalized: '8765550100', sources: [] },
    ]);
    const before = snapshot(contacts);
    const out: any = await resolveContactIdentity(client, { name: 'N', email: 'ada@x.com', phone: '8765550100', source: 'EMAIL' });
    expect(out.status).toBe('ambiguous');
    expect(out.candidates).toEqual([{ id: 'a', matchedOn: ['email'] }, { id: 'b', matchedOn: ['phone'] }]);
    expect(contacts).toEqual(before);
    expect(log.updates).toEqual([]);
  });
});

describe('simultaneous contact creation', () => {
  // Guards: the check-then-insert race inside one warm process (removing the identity lock makes this create 2 rows).
  it('concurrent resolves for the same new person create exactly one contact and all get its id', async () => {
    const { client, contacts } = fakeContacts([], { latencyMs: 5 });
    const outs = await Promise.all(Array.from({ length: 6 }, (_, i) =>
      resolveContactIdentity(client, { name: `W${i}`, email: 'New@X.com', phone: i % 2 ? '8765550177' : undefined, source: 'WHATSAPP' })));
    expect(contacts.length).toBe(1);
    expect(new Set(outs.map((o: any) => o.id)).size).toBe(1);
    expect(outs.filter(o => o.status === 'created').length).toBe(1);
    expect(outs.filter(o => o.status === 'matched').length).toBe(5);
  });
  it('concurrent resolves of DIFFERENT people do not block or merge each other', async () => {
    const { client, contacts } = fakeContacts([], { latencyMs: 2 });
    await Promise.all(['a@x.com', 'b@x.com', 'c@x.com'].map(email => resolveContactIdentity(client, { name: email, email, source: 'EMAIL' })));
    expect(contacts.map(c => c.email).sort()).toEqual(['a@x.com', 'b@x.com', 'c@x.com']);
  });
  // Guards: a duplicate created by a cross-instance race being silently resolved to one side later.
  it('if duplicates were created elsewhere (cross-instance race) the next resolve is a deliberate ambiguity', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client, contacts } = fakeContacts([{ id: 'x1', email: 'dup@x.com', sources: [] }, { id: 'x2', email: 'dup@x.com', sources: [] }]);
    const before = snapshot(contacts);
    expect((await resolveContactIdentity(client, { name: 'D', email: 'dup@x.com', source: 'EMAIL' })).status).toBe('ambiguous');
    expect(contacts).toEqual(before);
  });
});

describe('existing associations are never silently reassigned or overwritten', () => {
  const existing = () => [{ id: 'a', name: 'Ada', email: 'ada@x.com', phone: '876 555 0100', phone_normalized: '8765550100', company: 'Acme', sources: ['CRM'] }];
  // Guards: overwrite of name/email/phone/company by a later channel; id change.
  it.each(['WHATSAPP', 'EMAIL', 'WOOCOMMERCE'])('%s match only fills empty fields and appends a source', async source => {
    const { client, contacts, log } = fakeContacts(existing());
    const out: any = await resolveContactIdentity(client, { name: 'Different Name', email: 'ADA@x.com', phone: '+1 876 555 0100', company: 'Other Co', source });
    expect(out).toEqual({ status: 'matched', id: 'a' });
    expect(contacts[0]).toMatchObject({ name: 'Ada', email: 'ada@x.com', phone: '876 555 0100', company: 'Acme' });
    for (const u of log.updates) expect(Object.keys(u.patch).sort()).toEqual(['sources']);
    expect(contacts[0].sources).toEqual(['CRM', source]);
  });
  // Guards: a new identifier (phone) from a channel being attached to a contact that matched on email only when
  // that phone already belongs to another contact (silent reassignment of the number).
  it('a phone owned by another contact is never copied onto an email match', async () => {
    const { client, contacts } = fakeContacts([
      { id: 'a', email: 'ada@x.com', phone_normalized: null, sources: [] },
      { id: 'b', email: 'bob@x.com', phone: '8765550100', phone_normalized: '8765550100', sources: [] },
    ]);
    const out = await resolveContactIdentity(client, { name: 'A', email: 'ada@x.com', phone: '8765550100', source: 'WHATSAPP' });
    expect(out.status).toBe('ambiguous');
    expect(contacts[0].phone_normalized).toBeNull();
  });
});

describe('no automatic destructive merge', () => {
  // Guards: the fake has no delete(); any delete/merge call by the resolver would throw. Also checks the
  // resolver only ever issues select/insert/update with fill-only patches.
  it('the resolver never deletes, merges or rewrites child rows', async () => {
    const { client, contacts } = fakeContacts(shared());
    const tables: string[] = [];
    const from = client.from.bind(client);
    client.from = (t: string) => { tables.push(t); return from(t); };
    await resolveContactIdentity(client, { name: 'x', email: 'ada@x.com', source: 'EMAIL' });
    await resolveContactIdentity(client, { name: 'x', phone: '8765550100', source: 'EMAIL' });
    expect(new Set(tables)).toEqual(new Set(['contacts']));
    expect(contacts.length).toBe(2);
  });
  // Guards: wiring a merge/delete into automatic ingestion or the resolver by source inspection.
  it('no automatic path references merge, delete or contact-id rewrites', () => {
    const identity = read('src/lib/contacts/identity.ts');
    expect(identity).not.toMatch(/\)\s*\.delete\(|mergeContacts|merged_into|rpc\(/);
    for (const file of ['api/email.ts', 'api/whatsapp.ts', 'src/lib/woocommerce/persist.ts']) {
      expect(read(file), file).not.toMatch(/mergeContacts|merged_into_id/);
    }
    const contacts = read('api/contacts.ts');
    const resolveBlock = contacts.slice(contacts.indexOf("action === 'resolve'"), contacts.indexOf("action === 'update'"));
    expect(resolveBlock).not.toMatch(/mergeContacts|\)\s*\.delete\(/);
    // the only merge entry point is the explicit, user-invoked action
    expect(contacts.match(/mergeContacts\(req, res\)/g)?.length).toBe(1);
  });
});
