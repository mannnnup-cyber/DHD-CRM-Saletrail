// Thin RPC wrappers around the claim/outbox SQL functions. The client is injected so this is unit-testable.
// Claims and enqueue only; there is no send path.
import type { ClaimOutcome } from './state';

export interface RpcClient {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: { message: string } | null }>;
}
export interface ClaimResult { outcome: ClaimOutcome; claimId?: string; attempts?: number; reason?: string }

export async function claimRun(
  sb: RpcClient, p: { ruleId: string; subjectType: string; subjectId: string; windowKey: string; worker?: string; leaseSeconds?: number; maxAttempts?: number }
): Promise<ClaimResult> {
  const { data, error } = await sb.rpc('automation_claim_run', {
    p_rule: p.ruleId, p_subject_type: p.subjectType, p_subject_id: p.subjectId, p_window: p.windowKey,
    p_worker: p.worker ?? null, p_lease_seconds: p.leaseSeconds ?? 300, p_max_attempts: p.maxAttempts ?? 3,
  });
  if (error) throw new Error(`automation_claim_run failed: ${error.message}`);
  return data as ClaimResult;
}

export async function finishRun(sb: RpcClient, claimId: string, ok: boolean, errorText?: string): Promise<void> {
  const { error } = await sb.rpc('automation_finish_run', { p_claim: claimId, p_ok: ok, p_error: errorText ?? null });
  if (error) throw new Error(`automation_finish_run failed: ${error.message}`);
}

export async function enqueueOutbox(
  sb: RpcClient, p: { claimId: string; channel: 'task' | 'whatsapp' | 'email'; payload: Record<string, unknown>; idempotencyKey: string }
): Promise<{ outcome: string; outboxId?: string }> {
  const { data, error } = await sb.rpc('automation_enqueue', {
    p_claim: p.claimId, p_channel: p.channel, p_payload: p.payload, p_idempotency_key: p.idempotencyKey,
  });
  if (error) throw new Error(`automation_enqueue failed: ${error.message}`);
  return data;
}
