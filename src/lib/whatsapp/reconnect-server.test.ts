import { describe, expect, it } from 'vitest';
import { formatPairingCode, normalizePairingNumber, readConnectPayload, readConnectionState, safeInstanceName } from './reconnect-server';

describe('safeInstanceName', () => {
  it.each(['dhd-crm-mpvtxwbu-ujwki9', 'a', 'Instance_1.prod'])('accepts %s', name => {
    expect(safeInstanceName(name)).toBe(name);
  });
  it.each(['', '../admin', 'a/b', 'a b', 'a?x=1', '-leading', 'x'.repeat(101), null, undefined, 42, {}])('rejects %j', name => {
    expect(safeInstanceName(name)).toBeNull();
  });
});

describe('normalizePairingNumber', () => {
  it('strips typing noise down to digits', () => {
    expect(normalizePairingNumber('+1 (876) 555-1234')).toBe('18765551234');
    expect(normalizePairingNumber(' 18765551234 ')).toBe('18765551234');
    expect(normalizePairingNumber(18765551234)).toBe('18765551234');
  });
  it.each(['', '12345', '0876555123', '1'.repeat(16), 'abc', '+1 876 555 12a4', null, undefined, {}, ['18765551234']])('rejects %j', value => {
    expect(normalizePairingNumber(value)).toBeNull();
  });
});

describe('readConnectionState', () => {
  it('reads both provider shapes and falls back to unknown', () => {
    expect(readConnectionState({ instance: { state: 'open' } })).toBe('open');
    expect(readConnectionState({ state: 'connecting' })).toBe('connecting');
    expect(readConnectionState({ instance: { state: 'close' } })).toBe('close');
    expect(readConnectionState({ instance: { state: 'weird' } })).toBe('unknown');
    expect(readConnectionState(null)).toBe('unknown');
  });
});

describe('readConnectPayload', () => {
  it('keeps a PNG data URL and a well-formed pairing code, nothing else', () => {
    const out = readConnectPayload({ base64: 'data:image/png;base64,AAAA', pairingCode: 'wzye-h1yy', code: '2@secret', apikey: 'private-key', count: 3 });
    expect(out).toEqual({ qrCode: 'data:image/png;base64,AAAA', pairingCode: 'WZYEH1YY' });
  });
  it('adds the data URL prefix to bare base64', () => {
    expect(readConnectPayload({ base64: 'AAAA' }).qrCode).toBe('data:image/png;base64,AAAA');
  });
  it.each([
    'javascript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'data:image/svg+xml;base64,PHN2Zz4=',
    'https://evil.example/qr.png',
    '<img src=x onerror=alert(1)>',
  ])('drops an unsafe QR value %s', base64 => {
    expect(readConnectPayload({ base64 }).qrCode).toBeNull();
  });
  it('drops oversized QR values and malformed pairing codes', () => {
    expect(readConnectPayload({ base64: 'A'.repeat(200_001) }).qrCode).toBeNull();
    for (const pairingCode of ['SHORT', 'TOOLONGCODE1', 'ABC<>123', null, 12345678]) {
      expect(readConnectPayload({ pairingCode }).pairingCode).toBeNull();
    }
  });
});

describe('formatPairingCode', () => {
  it('groups eight characters as XXXX-XXXX', () => {
    expect(formatPairingCode('WZYEH1YY')).toBe('WZYE-H1YY');
    expect(formatPairingCode('ABC')).toBe('ABC');
  });
});
