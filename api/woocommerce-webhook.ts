import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import { verifyWooSignature } from '../src/lib/webhook-security.js';
import { syncWooOrders } from '../src/lib/woocommerce/persist.js';

// WooCommerce signs the RAW request bytes (HMAC-SHA256, base64). Vercel's
// default body parsing discards those bytes, and re-serialising the parsed JSON
// never matches WooCommerce's PHP encoding (escaped slashes, unicode escapes),
// so valid deliveries were rejected with 401. Read the raw stream ourselves.
export const config = {
  api: {
    bodyParser: false,
  },
};

// Self-contained Supabase client — does NOT import from src/lib/supabase (Vite-only)
const _supabaseUrl = process.env.SUPABASE_PROJECT_URL || process.env.VITE_SUPABASE_URL || '';
const _supabaseKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
const supabase = _supabaseUrl && _supabaseKey ? createClient(_supabaseUrl, _supabaseKey) : null;

// SECURITY (Step 13, SECURITY.md): when this secret is set in the Vercel env,
// unsigned or wrongly-signed deliveries are rejected. Fail-closed by design.
const WC_WEBHOOK_SECRET = process.env.WC_WEBHOOK_SECRET || '';

// WooCommerce order payloads are a few KB; refuse anything absurd before buffering it.
const MAX_BODY_BYTES = 1_000_000;

/** Read the request body as a UTF-8 string; null if it exceeds the size cap. */
async function readRawBody(req: VercelRequest): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as any) {
    const buf: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buf.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(buf);
  }
  const bytes = Buffer.concat(chunks);
  const decoded = bytes.toString('utf8');
  // Reject malformed UTF-8 rather than authenticate replacement characters.
  if (!Buffer.from(decoded, 'utf8').equals(bytes)) throw new Error('Invalid UTF-8');
  return decoded;
}

/** WooCommerce's setup ping is unsigned and must never reach order persistence. */
function isSetupPing(raw: string, headers: VercelRequest['headers']): boolean {
  return /^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(String(headers['content-type'] || ''))
    && /^webhook_id=[1-9]\d{0,19}$/.test(raw)
    && !Object.keys(headers).some(key => key.toLowerCase().startsWith('x-wc-webhook-') && key.toLowerCase() !== 'x-wc-webhook-signature');
}

/** Parse only after authentication, or after recognizing the non-writing setup ping. */
function parsePayload(raw: string): any {
  const text = raw.trim();
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // WooCommerce only sends POST webhooks
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  // Fail-closed HMAC verification (SECURITY.md Step 13):
  //  - real deliveries require a valid signature; only the exact setup ping is unsigned
  //  - secret unconfigured -> 503, do NOT silently accept unauthenticated writes.
  if (!WC_WEBHOOK_SECRET) {
    return res.status(503).json({ error: 'Webhook not configured' });
  }

  // Reject an oversized declared length up front so the sender gets a clean 413
  // instead of a connection reset when the stream is torn down mid-upload.
  if (Number(req.headers['content-length'] || 0) > MAX_BODY_BYTES) {
    return res.status(413).json({ error: 'Payload too large' });
  }
  let rawBody: string | null;
  try { rawBody = await readRawBody(req); }
  catch { return res.status(400).json({ error: 'Invalid request body' }); }
  if (rawBody === null) return res.status(413).json({ error: 'Payload too large' });

  const setupPing = isSetupPing(rawBody, req.headers);
  const signature = req.headers['x-wc-webhook-signature'];
  if (signature === undefined && setupPing) return res.status(200).json({ ok: true, ping: true });
  const ok = verifyWooSignature({
    rawBody,
    // This endpoint captures the raw stream; never authenticate reserialized JSON.
    parsedBody: undefined,
    signature,
    secret: WC_WEBHOOK_SECRET,
  });
  if (!ok) {
    // WooCommerce expects 2xx on accepted deliveries only; 401 makes it retry.
    return res.status(401).json({ error: 'Invalid signature' });
  }

  if (setupPing) {
    return res.status(200).json({ ok: true, ping: true });
  }
  const payload = parsePayload(rawBody);

  const topic = (req.headers['x-wc-webhook-topic'] as string) || '';
  const order = payload;

  if (!order || !order.id) {
    return res.status(400).json({ error: 'Invalid payload' });
  }

  // Only handle order topics
  if (!topic.startsWith('order.')) {
    return res.status(200).json({ ok: true, skipped: true });
  }

  if (!supabase) {
    // 503 (not 200) so WooCommerce retries instead of treating the order as saved
    console.error('WooCommerce webhook: Supabase not configured');
    return res.status(503).json({ error: 'Database not configured' });
  }

  // Created and updated deliveries are the same upsert (keyed on woo_order_id)
  if (topic === 'order.created' || topic === 'order.updated') {
    const out = await syncWooOrders(supabase, [order]);
    if (out.failed > 0) {
      // Non-2xx makes WooCommerce retry the delivery
      console.error('WooCommerce webhook save failed for order', order.id, out.errors[0] || '');
      return res.status(500).json({ error: 'Failed to save order' });
    }
    return res.status(200).json({ ok: true, topic, orderId: order.id, degradedStatus: out.degradedStatus > 0 });
  }

  return res.status(200).json({ ok: true, topic, orderId: order.id, skipped: true });
}
