import { describe, it, expect } from 'vitest';
import { createHmac } from 'crypto';
import {
  safeEqual,
  bearerToken,
  verifyWooSignature,
  verifyWhatsAppWebhook,
  verifyCron,
} from './webhook-security';

const SECRET = 'test-secret-abc123';
const raw = JSON.stringify({ id: 1, status: 'processing' });
const goodSig = createHmac('sha256', SECRET).update(raw, 'utf8').digest('base64');

describe('safeEqual', () => {
  it('accepts equal strings', () => expect(safeEqual(SECRET, SECRET)).toBe(true));
  it('rejects unequal strings', () => expect(safeEqual(SECRET, 'nope')).toBe(false));
  it('rejects length-mismatched strings', () => expect(safeEqual(SECRET, 'short')).toBe(false));
  it('tolerates nullish input', () => {
    expect(safeEqual(undefined as unknown as string, SECRET)).toBe(false);
    expect(safeEqual(SECRET, null as unknown as string)).toBe(false);
  });
});

describe('bearerToken', () => {
  it('extracts bearer token case-insensitively', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    expect(bearerToken('bearer abc')).toBe('abc');
  });
  it('returns null for missing or malformed headers', () => {
    expect(bearerToken(undefined)).toBeNull();
    expect(bearerToken('Basic abc')).toBeNull();
    expect(bearerToken('Bearer')).toBeNull();
    expect(bearerToken('')).toBeNull();
  });
});

describe('verifyWooSignature — fail-closed', () => {
  it('rejects when the secret is not configured', () => {
    expect(verifyWooSignature({ rawBody: raw, parsedBody: JSON.parse(raw), signature: goodSig, secret: '' })).toBe(false);
  });
  it('rejects a missing signature header', () => {
    expect(verifyWooSignature({ rawBody: raw, parsedBody: JSON.parse(raw), signature: undefined, secret: SECRET })).toBe(false);
  });
  it('rejects an empty signature header', () => {
    expect(verifyWooSignature({ rawBody: raw, parsedBody: JSON.parse(raw), signature: '', secret: SECRET })).toBe(false);
  });
  it('accepts a valid signature over the raw body', () => {
    expect(verifyWooSignature({ rawBody: raw, parsedBody: JSON.parse(raw), signature: goodSig, secret: SECRET })).toBe(true);
  });
  it('accepts a valid signature over the canonical re-serialized body (parsed fallback)', () => {
    const parsed = JSON.parse(raw);
    const canonical = JSON.stringify(parsed);
    const sig = createHmac('sha256', SECRET).update(canonical, 'utf8').digest('base64');
    expect(verifyWooSignature({ rawBody: 'different-bytes', parsedBody: parsed, signature: sig, secret: SECRET })).toBe(true);
  });
  it('rejects a signature signed with the wrong secret', () => {
    const wrong = createHmac('sha256', 'wrong-secret').update(raw, 'utf8').digest('base64');
    expect(verifyWooSignature({ rawBody: raw, parsedBody: JSON.parse(raw), signature: wrong, secret: SECRET })).toBe(false);
  });
});

describe('verifyWhatsAppWebhook — fail-closed', () => {
  it('rejects when the secret is not configured', () => {
    expect(verifyWhatsAppWebhook({ secret: '', headers: { 'x-webhook-secret': SECRET } })).toBe(false);
  });
  it('accepts X-Webhook-Secret header', () => {
    expect(verifyWhatsAppWebhook({ secret: SECRET, headers: { 'x-webhook-secret': SECRET } })).toBe(true);
  });
  it('accepts Authorization: Bearer', () => {
    expect(verifyWhatsAppWebhook({ secret: SECRET, headers: { authorization: `Bearer ${SECRET}` } })).toBe(true);
  });
  it('accepts ?secret= query fallback', () => {
    expect(verifyWhatsAppWebhook({ secret: SECRET, headers: {}, querySecret: SECRET })).toBe(true);
  });
  it('rejects a missing or wrong secret proof', () => {
    expect(verifyWhatsAppWebhook({ secret: SECRET, headers: {} })).toBe(false);
    expect(verifyWhatsAppWebhook({ secret: SECRET, headers: { 'x-webhook-secret': 'wrong' } })).toBe(false);
  });
});

describe('verifyCron', () => {
  it('strict mode: rejects when CRON_SECRET is unset', () => {
    expect(verifyCron({ headers: {}, configuredSecret: '', mode: 'strict' })).toEqual({ ok: false });
  });
  it('lenient mode: allows but warns when CRON_SECRET is unset', () => {
    expect(verifyCron({ headers: {}, configuredSecret: '', mode: 'lenient' })).toEqual({ ok: true, warn: true });
  });
  it('accepts Vercel-style Authorization: Bearer', () => {
    expect(verifyCron({ headers: { authorization: `Bearer ${SECRET}` }, configuredSecret: SECRET, mode: 'strict' })).toEqual({ ok: true });
  });
  it('accepts legacy X-Cron-Secret and ?secret=', () => {
    expect(verifyCron({ headers: { 'x-cron-secret': SECRET }, configuredSecret: SECRET, mode: 'strict' })).toEqual({ ok: true });
    expect(verifyCron({ headers: {}, querySecret: SECRET, configuredSecret: SECRET, mode: 'strict' })).toEqual({ ok: true });
  });
  it('rejects an invalid or missing secret when one is configured', () => {
    expect(verifyCron({ headers: { authorization: 'Bearer wrong' }, configuredSecret: SECRET, mode: 'strict' })).toEqual({ ok: false });
    expect(verifyCron({ headers: {}, configuredSecret: SECRET, mode: 'strict' })).toEqual({ ok: false });
  });
});
