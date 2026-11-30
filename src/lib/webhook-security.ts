/**
 * webhook-security — shared, fail-closed authentication helpers for
 * inbound webhooks and cron triggers.
 *
 * Design rules (SECURITY.md):
 *  - If a secret is configured, requests WITHOUT valid proof are rejected.
 *  - If a secret is NOT configured, `failClosed` lets callers choose whether
 *    to refuse the request (webhooks) or warn-and-continue (cron, to keep the
 *    9am automation alive while the owner rotates CRON_SECRET in).
 *  - Comparison is always timing-safe; secrets are never logged or returned.
 *
 * Env vars consumed by callers:
 *   WC_WEBHOOK_SECRET        — WooCommerce webhook (X-WC-Webhook-Signature, HMAC-SHA256 base64)
 *   WHATSAPP_WEBHOOK_SECRET  — Evolution/Green API webhook (X-Webhook-Secret or Bearer)
 *   CRON_SECRET              — Vercel cron (Authorization: Bearer <secret>), legacy X-Cron-Secret
 */

import { createHmac, timingSafeEqual } from 'crypto';

/** Timing-safe string comparison; constant-time on length-mismatch paths too. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(String(a ?? ''), 'utf8');
  const bb = Buffer.from(String(b ?? ''), 'utf8');
  if (ab.length !== bb.length) {
    // Compare against self to keep timing uniform, then fail.
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

/** Extract `Bearer <token>` from an Authorization header, else null. */
export function bearerToken(header: unknown): string | null {
  if (typeof header !== 'string') return null;
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m ? m[1].trim() : null;
}

/**
 * Verify a WooCommerce webhook signature. WooCommerce signs the RAW request
 * body bytes with HMAC-SHA256 and base64-encodes the digest. Callers should
 * pass the raw body string captured before JSON parsing; a canonical
 * `JSON.stringify(body)` fallback is attempted because @vercel/node may
 * pre-parse the body and drop the original bytes.
 *
 * Returns true ONLY when `secret` is set, the signature header is present,
 * and the digest matches the raw (or canonical) body. Never logs the secret.
 */
export function verifyWooSignature(opts: {
  rawBody: string;
  parsedBody: unknown;
  signature: unknown;
  secret: string;
}): boolean {
  const { rawBody, parsedBody, signature, secret } = opts;
  if (!secret) return false;
  if (typeof signature !== 'string' || signature.length === 0) return false;
  const digest = (payload: string): string =>
    createHmac('sha256', secret).update(payload, 'utf8').digest('base64');
  if (safeEqual(digest(rawBody), signature)) return true;
  if (parsedBody !== undefined) {
    try {
      if (safeEqual(digest(JSON.stringify(parsedBody)), signature)) return true;
    } catch {
      /* non-serializable body — fall through */
    }
  }
  return false;
}

/**
 * Verify an inbound WhatsApp provider webhook (Evolution / Green API).
 * Accepts either `X-Webhook-Secret: <secret>` or `Authorization: Bearer <secret>`.
 * Returns true ONLY when `secret` is set and one of the two headers matches.
 */
export function verifyWhatsAppWebhook(opts: {
  secret: string;
  headers: Record<string, unknown>;
  querySecret?: unknown;
}): boolean {
  const { secret, headers, querySecret } = opts;
  if (!secret) return false;
  const pick = (...names: string[]): unknown => {
    for (const n of names) {
      const v = headers[n];
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return undefined;
  };
  const shared = pick('x-webhook-secret', 'X-Webhook-Secret', 'x-webhook-secret-256');
  if (typeof shared === 'string' && safeEqual(shared, secret)) return true;
  const bearer = bearerToken(pick('authorization', 'Authorization'));
  if (typeof bearer === 'string' && safeEqual(bearer, secret)) return true;
  if (typeof querySecret === 'string' && safeEqual(querySecret, secret)) return true;
  return false;
}

/**
 * Verify a Vercel cron trigger. Vercel sends `Authorization: Bearer <CRON_SECRET>`;
 * legacy `X-Cron-Secret` and `?secret=` are kept for manual/owner triggers only.
 *
 * `mode`:
 *  - 'strict'  — reject when CRON_SECRET is configured and proof is missing/invalid.
 *  - 'lenient' — when CRON_SECRET is unset, allow (automation engine keeps running
 *                for the legacy deployment) but return a `warn: true` so the caller
 *                can log an explicit unauthenticated-run warning.
 */
export function verifyCron(opts: {
  headers: Record<string, unknown>;
  querySecret?: unknown;
  configuredSecret: string;
  mode: 'strict' | 'lenient';
}): { ok: boolean; warn?: boolean } {
  const { headers, querySecret, configuredSecret, mode } = opts;
  if (!configuredSecret) {
    if (mode === 'strict') return { ok: false };
    return { ok: true, warn: true };
  }
  const pick = (n: string): unknown => headers[n];
  const bearer = bearerToken(pick('authorization') ?? pick('Authorization'));
  const legacy = pick('x-cron-secret') ?? pick('X-Cron-Secret');
  if (typeof bearer === 'string' && safeEqual(bearer, configuredSecret)) return { ok: true };
  if (typeof legacy === 'string' && safeEqual(legacy, configuredSecret)) return { ok: true };
  if (typeof querySecret === 'string' && safeEqual(querySecret, configuredSecret)) return { ok: true };
  return { ok: false };
}
