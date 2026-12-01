// Pure helpers for re-linking the SAVED Evolution instance (QR or pairing code).
// Kept free of I/O so the request validation and provider-response parsing can be
// unit tested without a provider. The handler in api/whatsapp.ts does the fetches.

export type ConnectionState = 'open' | 'connecting' | 'close' | 'unknown';

/** Instance names go into a URL path, so only allow a conservative character set. */
export function safeInstanceName(value: unknown): string | null {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value) ? value : null;
}

/**
 * Normalise the phone number used for pairing-code linking: country code + number,
 * digits only (E.164 without "+"). Accepts common typing noise (+, spaces, dashes,
 * parentheses). Returns null when it can't be a real international number.
 */
export function normalizePairingNumber(input: unknown): string | null {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  const digits = String(input).trim().replace(/[\s().+-]/g, '');
  if (!/^\d{8,15}$/.test(digits) || digits.startsWith('0')) return null;
  return digits;
}

/** Evolution v2 reports `{ instance: { state } }`; some builds return `{ state }`. */
export function readConnectionState(data: any): ConnectionState {
  const raw = data?.instance?.state ?? data?.state;
  return raw === 'open' || raw === 'connecting' || raw === 'close' ? raw : 'unknown';
}

const QR_DATA_URL = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const BARE_BASE64 = /^[A-Za-z0-9+/=]+$/;
const MAX_QR_LENGTH = 200_000;

/**
 * Extract only the two things the browser needs from `/instance/connect`.
 * Everything else the provider returns is dropped (credentials, raw payloads).
 */
export function readConnectPayload(data: any): { qrCode: string | null; pairingCode: string | null } {
  let qrCode: string | null = null;
  const base64 = data?.base64;
  if (typeof base64 === 'string' && base64.length > 0 && base64.length <= MAX_QR_LENGTH) {
    if (QR_DATA_URL.test(base64)) qrCode = base64;
    else if (BARE_BASE64.test(base64)) qrCode = `data:image/png;base64,${base64}`;
  }

  let pairingCode: string | null = null;
  const code = data?.pairingCode;
  if (typeof code === 'string') {
    const cleaned = code.replace(/[-\s]/g, '').toUpperCase();
    if (/^[A-Z0-9]{8}$/.test(cleaned)) pairingCode = cleaned;
  }
  return { qrCode, pairingCode };
}

/** "ABCD1234" -> "ABCD-1234" (how WhatsApp displays and expects it). */
export function formatPairingCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
}
