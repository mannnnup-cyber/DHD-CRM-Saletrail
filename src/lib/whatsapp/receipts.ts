// WP-WA-01: delivery/read receipt reconciliation for Evolution MESSAGES_UPDATE.
// Payload shape verified from Evolution source (whatsapp.baileys.service.ts, `messages.update`
// handler -> sendDataWebhook): body = { event, instance, data: { keyId, remoteJid, fromMe,
// participant, status, instanceId, messageId? } }, status in ERROR|PENDING|SERVER_ACK|
// DELIVERY_ACK|READ|PLAYED (utils/renderStatus.ts). Verified against main (2.4.0); the live
// server runs 2.3.7 and has NOT been observed (see docs/work-packets/active/WP-WA-01.md).

export type ReceiptStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

const RANK: Record<Exclude<ReceiptStatus, 'failed'>, number> = { pending: 0, sent: 1, delivered: 2, read: 3 };
const PROVIDER_STATUS: Record<string, ReceiptStatus> = {
  ERROR: 'failed', PENDING: 'pending', SERVER_ACK: 'sent', DELIVERY_ACK: 'delivered', READ: 'read', PLAYED: 'read',
};

export interface ReceiptEvent { providerMessageId: string; status: ReceiptStatus }

export const isReceiptStatus = (value: unknown): value is ReceiptStatus =>
  typeof value === 'string' && (value === 'failed' || value in RANK);

/**
 * Parse an Evolution webhook body. Returns null when the body is not a messages.update event
 * (so the caller leaves every other event on the existing path). Returns only receipts for
 * OUR outbound one-to-one messages; group receipts (per-participant) and unknown statuses are
 * dropped rather than guessed.
 */
export function parseReceiptEvents(body: any): ReceiptEvent[] | null {
  if (!body || typeof body !== 'object' || typeof body.event !== 'string') return null;
  if (body.event.toLowerCase().replace(/_/g, '.') !== 'messages.update') return null;
  const items = Array.isArray(body.data) ? body.data : [body.data];
  const out: ReceiptEvent[] = [];
  for (const item of items.slice(0, 100)) {
    if (!item || typeof item !== 'object') continue;
    const id = item.keyId;
    if (typeof id !== 'string' || !id || id.length > 255) continue;
    if (item.fromMe !== true) continue;
    if (typeof item.remoteJid === 'string' && item.remoteJid.endsWith('@g.us')) continue;
    if (item.participant) continue;
    const status = typeof item.status === 'string' ? PROVIDER_STATUS[item.status] : undefined;
    if (!status) continue;
    out.push({ providerMessageId: id, status });
  }
  return out;
}

/**
 * Monotonic reducer. sent < delivered < read; never downgrades; replays are no-ops.
 * failed: accepted only while nothing better is known (null/pending/sent). Evidence of
 * delivery/read supersedes a recorded failure; a failure never overwrites delivered/read.
 */
export function reduceStatus(current: unknown, incoming: ReceiptStatus): { status: ReceiptStatus | null; changed: boolean } {
  const cur = isReceiptStatus(current) ? current : null;
  if (cur === incoming) return { status: cur, changed: false };
  if (cur === null) return { status: incoming, changed: true };
  if (incoming === 'failed') {
    const settled = cur === 'delivered' || cur === 'read';
    return settled ? { status: cur, changed: false } : { status: 'failed', changed: true };
  }
  if (cur === 'failed') return incoming === 'pending' ? { status: cur, changed: false } : { status: incoming, changed: true };
  return RANK[incoming] > RANK[cur] ? { status: incoming, changed: true } : { status: cur, changed: false };
}

/** Apply receipts through a Supabase client with compare-and-set; never throws. */
export async function applyReceipts(sb: any, events: ReceiptEvent[]): Promise<{ applied: number; unmatched: number; failed: number; ambiguous: number }> {
  const result = { applied: 0, unmatched: 0, failed: 0, ambiguous: 0 };
  const codes = new Set<string>();
  const note = (e: any) => { const c = e && typeof e.code === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(e.code) ? e.code : 'unknown'; codes.add(c); };
  for (const ev of events) {
    try {
      let done = false;
      for (let attempt = 0; attempt < 3 && !done; attempt++) {
        const { data, error } = await sb.from('whatsapp_messages').select('id, delivery_status')
          .eq('provider', 'evolution').eq('direction', 'outbound').eq('provider_message_id', ev.providerMessageId).limit(5);
        if (error) { note(error); result.failed++; done = true; break; }
        const candidates = Array.isArray(data) ? data : [];
        // provider_message_id is not known to be unique: never update an arbitrary row.
        if (candidates.length > 1) { result.ambiguous++; done = true; break; }
        const row = candidates[0];
        if (!row) { result.unmatched++; done = true; break; }
        const next = reduceStatus(row.delivery_status, ev.status);
        if (!next.changed || !next.status) { done = true; break; }
        let q = sb.from('whatsapp_messages').update({ delivery_status: next.status, delivery_status_at: new Date().toISOString() }).eq('id', row.id);
        q = row.delivery_status == null ? q.is('delivery_status', null) : q.eq('delivery_status', row.delivery_status);
        const { data: updated, error: updateError } = await q.select('id');
        if (updateError) { note(updateError); result.failed++; done = true; break; }
        if (updated?.length) { result.applied++; done = true; }
      }
    } catch (e) { note(e); result.failed++; }
  }
  // Count/code-only diagnostics: never ids, phone numbers or payload.
  if (result.failed || result.ambiguous) console.warn(`[wa-receipts] failed=${result.failed} ambiguous=${result.ambiguous} codes=${[...codes].join(',') || 'none'}`);
  return result;
}
