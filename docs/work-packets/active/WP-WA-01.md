# WP-WA-01 Evolution delivery and read receipts

Branch `feat/wa-receipts` (from master). Not applied, not deployed, no live send, no hosted change.

## Payload verification
Verified from Evolution source (raw GitHub, `whatsapp.baileys.service.ts` `messages.update` handler and `utils/renderStatus.ts`, main = 2.4.0):
`{ event: "messages.update", instance, data: { keyId, remoteJid, fromMe, participant, status, instanceId, messageId? } }`,
status one of ERROR, PENDING, SERVER_ACK, DELIVERY_ACK, READ, PLAYED. Group receipts arrive as per-participant events
(`participant` set, status DELIVERY_ACK or READ).

**Blocker (not resolved):** the live server runs 2.3.7 and its payload has not been observed (needs an owner-approved
controlled test message plus read-only log observation). Evolution docs host was not reachable from this environment.
Implementation is therefore built only on the source-verified shape, tolerant of array `data`, and OFF by default.

## Behaviour
- `src/lib/whatsapp/receipts.ts`: `parseReceiptEvents` (outbound one-to-one only; group/participant, inbound, unknown status dropped), pure `reduceStatus`, `applyReceipts`.
- Status: pending < sent < delivered < read (PLAYED maps to read). Never downgrades; replays are no-ops; read may arrive before delivered.
- failed (ERROR): accepted only while status is null/pending/sent; never overwrites delivered/read; delivered/read supersede failed.
- Match: `provider='evolution' AND direction='outbound' AND provider_message_id = keyId`. Update is compare-and-set on the previously read value, retried up to 3 times, so concurrent events cannot downgrade.
- `api/whatsapp.ts`: one guarded early block before the webhook callback (callback text untouched, so `tests/settings-scope.test.ts` baseline rules are preserved). Other events, and all events when the flag is off, follow the existing path (always 200).
- Migration `supabase/migrations/20261218000000_whatsapp_delivery_status.sql` is additive (`delivery_status`, `delivery_status_at`) and NOT applied. Set `WA_RECEIPTS_ENABLED=1` only after it is applied.

## Not done / limitations
- Early receipts (before the outbound row is stored) are counted unmatched and dropped; no parking table.
- Group per-participant receipts are not aggregated.
- The `messages` read action still returns `status: 'unknown'`; wiring `delivery_status` into it and the UI must wait until the column exists (selecting a missing column would break reads).
- Webhook signature verification remains an open item: the endpoint is unauthenticated, so a forged event with a known message id could mark a message delivered/read (cannot downgrade). Needs the webhook authentication decision and Security review before enabling in production.
- Update failures (e.g. column missing) do not fail the webhook (still 200); they are counted and logged as a count/code-only line (`[wa-receipts] failed=N ambiguous=M codes=...`), never ids, phone numbers or payload.
- Duplicate matches: up to 5 candidate rows are read; if more than one row shares the provider_message_id the event is skipped (counted as `ambiguous`), never applied to an arbitrary row.

## Owner / schema decision (open)
Is `whatsapp_messages.provider_message_id` unique per provider for outbound rows? No constraint exists and none was added here (no schema change, no destructive migration). Owner decides whether to add a partial unique index (after a read-only duplicate check) or accept skip-on-duplicate behaviour. Until decided, duplicates simply never receive receipts.

## Tests
`src/lib/whatsapp/receipts.test.ts`, `tests/wa-receipts-handler.test.ts`. Mutation checks (each failed the suite when applied): downgrade allowed, failed overwrites delivered, group filter removed, inbound filter removed, compare-and-set removed, replay guard removed, direction filter removed.
