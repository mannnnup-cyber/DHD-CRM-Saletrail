import { describe, expect, it, vi } from 'vitest';
import { fakeContacts } from './fake-contacts';
import { comparePhones, findContactByPhone, parsePhone, phoneIdentity, resolveContactIdentity } from './identity';

const snap = (rows: any[]) => JSON.parse(JSON.stringify(rows));
const src = { source: 'WHATSAPP' };
const jm = (extra: any = {}) => ({ id: 'jm', name: 'Ada', email: null, phone: '+1 876 555 0100', phone_normalized: '8765550100', sources: [], ...extra });

describe('parsePhone: provable country only (no invented coverage)', () => {
  // Guards: Jamaican local forms not normalising to the same +1876/+1658 identity.
  it.each([
    ['555-0100', '18765550100'], ['876-555-0100', '18765550100'], ['(876) 555 0100', '18765550100'],
    ['1-876-555-0100', '18765550100'], ['18765550100', '18765550100'], ['+1 876 555 0100', '18765550100'],
    ['001 876 555 0100', '18765550100'], ['658-555-0100', '16585550100'], ['1 658 555 0100', '16585550100'],
  ])('%s => %s', (raw, full) => expect(parsePhone(raw)?.full).toBe(full));
  it('explicit international numbers keep their own country code', () => {
    expect(parsePhone('+44 876 555 0100')?.full).toBe('448765550100');
    expect(parsePhone('+91 8765550100')?.full).toBe('918765550100');
    expect(parsePhone('00447911123456')?.full).toBe('447911123456');
  });
  // Guards: guessing a country for numbers outside Jamaica/876/658.
  it.each(['212 555 0100', '2125550100', '12125550100', '13812345678', '07911 123456'])('%s has an UNKNOWN country', raw => {
    expect(parsePhone(raw)?.full).toBeNull();
  });
  // Guards: shortcodes and LID-length ids becoming identifiers.
  it.each(['', '123', '123456', '+1234567890123456'])('%j is not an identifier', raw => {
    expect(parsePhone(raw)).toBeNull();
    expect(phoneIdentity(raw)).toBe('');
  });
  it('7-digit local numbers also query the legacy 7-digit key', () => {
    expect(parsePhone('555-0100')?.keys.sort()).toEqual(['5550100', '8765550100']);
    expect(parsePhone('+18765550100')?.keys.sort()).toEqual(['5550100', '8765550100']);
  });
});

describe('Jamaican forms all match each other (stored in any form)', () => {
  const forms = ['555-0100', '876-555-0100', '1-876-555-0100', '18765550100', '+1 876 555 0100'];
  // Guards: any stored/incoming form pair failing to match (incl. legacy 7-digit phone_normalized).
  for (const stored of forms) for (const incoming of forms) {
    it(`stored ${stored} <- incoming ${incoming}`, async () => {
      const legacy7 = stored === '555-0100';
      const { client, log } = fakeContacts([jm({ phone: stored, phone_normalized: legacy7 ? '5550100' : '8765550100' })]);
      expect(await resolveContactIdentity(client, { name: 'X', phone: incoming, ...src })).toEqual({ status: 'matched', id: 'jm' });
      expect(log.inserts).toEqual([]);
    });
  }
  it('658 matches 658 and never 876', async () => {
    const { client } = fakeContacts([jm({ phone: '658 555 0100', phone_normalized: '6585550100' })]);
    expect(await resolveContactIdentity(client, { name: 'X', phone: '+1 658 555 0100', ...src })).toEqual({ status: 'matched', id: 'jm' });
    expect((await resolveContactIdentity(client, { name: 'X', phone: '+1 876 555 0100', ...src })).status).toBe('created');
  });
});

describe('different country codes sharing the last 10 digits are NOT the same customer', () => {
  // Guards: reverting to last-10 matching (every case below would then match or link).
  it.each([
    ['+44 876 555 0100', 'GB'], ['+91 8765550100', 'IN'], ['00448765550100', 'GB (00 prefix)'], 
  ])('incoming %s vs an existing +1 876 contact: review, nothing written/linked/created', async incoming => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client, contacts, log } = fakeContacts([jm()]);
    const before = snap(contacts);
    const out: any = await resolveContactIdentity(client, { name: 'Mallory', phone: incoming, company: 'Evil', ...src });
    expect(out.status).toBe('ambiguous');
    expect(out.candidates).toEqual([{ id: 'jm', matchedOn: ['phone'], phoneReview: 'country_mismatch' }]);
    expect(contacts).toEqual(before);
    expect(log.inserts).toEqual([]);
    expect(log.updates).toEqual([]);
  });
  it('the reverse: an incoming Jamaican number vs an existing +44 contact is review too', async () => {
    const { client, contacts } = fakeContacts([jm({ phone: '+44 876 555 0100' })]);
    const out: any = await resolveContactIdentity(client, { name: 'X', phone: '18765550100', ...src });
    expect(out).toMatchObject({ status: 'ambiguous' });
    expect(contacts.length).toBe(1);
  });
  it('GSM lookup (+44 caller, Jamaican contact) does not attach the call', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(await findContactByPhone(fakeContacts([jm()]).client, '+447911123456'.replace('7911123456', '8765550100'), 'gsm')).toBeNull();
  });
  // Guards: an email match silently accepting a phone from another country.
  it('an email match whose stored phone collides with a different country is review, not a match', async () => {
    const { client, log } = fakeContacts([jm({ email: 'ada@x.com' })]);
    const out = await resolveContactIdentity(client, { name: 'X', email: 'ada@x.com', phone: '+91 8765550100', ...src });
    expect(out.status).toBe('ambiguous');
    expect(log.updates).toEqual([]);
  });
  // Guards: a coincidental last-10 collision blocking an exact international match.
  it('two contacts (+1 876 and +44 sharing last 10): the exact +1 876 number matches only its owner', async () => {
    const { client, contacts } = fakeContacts([jm(), jm({ id: 'uk', phone: '+44 876 555 0100' })]);
    expect(await resolveContactIdentity(client, { name: 'X', phone: '876-555-0100', ...src })).toEqual({ status: 'matched', id: 'jm' });
    expect(await resolveContactIdentity(client, { name: 'X', phone: '+44 876 555 0100', ...src })).toEqual({ status: 'matched', id: 'uk' });
    expect(contacts.length).toBe(2);
  });
  it('two contacts with the SAME full number stay ambiguous (shared number)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { client } = fakeContacts([jm(), jm({ id: 'b' })]);
    expect((await resolveContactIdentity(client, { name: 'X', phone: '+18765550100', ...src })).status).toBe('ambiguous');
  });
});

describe('legacy rows: only last-10 phone_normalized, country not recoverable', () => {
  // Guards: matching on last-10 alone (the old behaviour) for rows with no raw phone.
  it.each([null, '', undefined])('raw phone %j => review, never a silent match', async phone => {
    const { client, contacts, log } = fakeContacts([jm({ phone })]);
    const before = snap(contacts);
    const out: any = await resolveContactIdentity(client, { name: 'X', phone: '+1 876 555 0100', ...src });
    expect(out.status).toBe('ambiguous');
    expect(out.candidates[0].phoneReview).toBe('country_unverified');
    expect(contacts).toEqual(before);
    expect(log.inserts).toEqual([]);
  });
  it('raw phone that contradicts phone_normalized is not proof', async () => {
    const { client } = fakeContacts([jm({ phone: '+44 7911 123456' })]);
    expect((await resolveContactIdentity(client, { name: 'X', phone: '+18765550100', ...src })).status).toBe('ambiguous');
  });
  it('raw phone proving the same country matches (legacy 876 row without +)', async () => {
    const { client } = fakeContacts([jm({ phone: '876-555-0100' })]);
    expect(await resolveContactIdentity(client, { name: 'X', phone: '+18765550100', ...src })).toEqual({ status: 'matched', id: 'jm' });
  });
  it('both countries unknown: identical raw digits match, anything else is review', async () => {
    const { client } = fakeContacts([jm({ phone: '212 555 0100', phone_normalized: '2125550100' })]);
    expect(await resolveContactIdentity(client, { name: 'X', phone: '2125550100', ...src })).toEqual({ status: 'matched', id: 'jm' });
    expect((await resolveContactIdentity(client, { name: 'X', phone: '+1 212 555 0100', ...src })).status).toBe('ambiguous');
  });
});

describe('comparePhones', () => {
  it('reports the verdicts', () => {
    const inc = parsePhone('+18765550100')!;
    expect(comparePhones(inc, { phone: '876-555-0100' })).toBe('same');
    expect(comparePhones(inc, { phone: '+448765550100' })).toBe('country_mismatch');
    expect(comparePhones(inc, { phone: null })).toBe('country_unverified');
  });
});
