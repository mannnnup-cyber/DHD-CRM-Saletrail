// WP-AUTO-01 pure state machine for automation claims, stop conditions and the outbox.
// Mirrors the SQL in supabase/migrations/20261219000100_automation_foundation.sql so the rules are unit-testable
// without a database. Nothing here sends anything: the outbox is the future sending boundary and automations may only enqueue.

export type ClaimStatus = 'claimed' | 'completed' | 'failed' | 'stopped' | 'exhausted';
export type StopReason = 'opt_out' | 'human_reply';
export type ClaimOutcome = 'claimed' | 'duplicate' | 'busy' | 'stopped' | 'exhausted' | 'killed';

export interface ClaimRow {
  status: ClaimStatus;
  attempts: number;
  maxAttempts: number;
  leaseExpiresAt: number | null; // epoch ms
}
export interface StopInput {
  killSwitch: boolean;
  signals: StopReason[]; // uncleared signals for the subject
}
export interface ClaimDecision {
  outcome: ClaimOutcome;
  reason?: StopReason;
  next?: ClaimRow;
}

/** Stop conditions in priority order: kill switch, opt-out, human reply. */
export function evaluateStop(input: StopInput): { stop: false } | { stop: true; outcome: 'killed' | 'stopped'; reason?: StopReason } {
  if (input.killSwitch) return { stop: true, outcome: 'killed' };
  if (input.signals.includes('opt_out')) return { stop: true, outcome: 'stopped', reason: 'opt_out' };
  if (input.signals.includes('human_reply')) return { stop: true, outcome: 'stopped', reason: 'human_reply' };
  return { stop: false };
}

/** Decide what a worker gets when it asks for a (rule, subject, window) claim. `existing` is null when no row exists yet. */
export function decideClaim(existing: ClaimRow | null, stop: StopInput, now: number, opts: { leaseMs: number; maxAttempts: number }): ClaimDecision {
  const s = evaluateStop(stop);
  if (s.stop) return { outcome: s.outcome, reason: s.reason };
  const lease = now + opts.leaseMs;
  if (!existing) return { outcome: 'claimed', next: { status: 'claimed', attempts: 1, maxAttempts: opts.maxAttempts, leaseExpiresAt: lease } };
  if (existing.status === 'completed' || existing.status === 'stopped') return { outcome: 'duplicate' };
  if (existing.status === 'exhausted') return { outcome: 'exhausted' };
  if (existing.status === 'claimed' && existing.leaseExpiresAt !== null && existing.leaseExpiresAt > now) return { outcome: 'busy' };
  if (existing.attempts >= existing.maxAttempts) return { outcome: 'exhausted', next: { ...existing, status: 'exhausted', leaseExpiresAt: null } };
  return { outcome: 'claimed', next: { ...existing, status: 'claimed', attempts: existing.attempts + 1, leaseExpiresAt: lease } };
}

/** Result of finishing a claim. Only a live 'claimed' row may transition. */
export function finishClaim(row: ClaimRow, ok: boolean): { applied: boolean; next: ClaimRow } {
  if (row.status !== 'claimed') return { applied: false, next: row };
  return { applied: true, next: { ...row, status: ok ? 'completed' : 'failed', leaseExpiresAt: null } };
}

// ---- Outbox ---------------------------------------------------------------
export type OutboxStatus = 'pending' | 'approved' | 'cancelled' | 'sent' | 'failed';
const OUTBOX_TRANSITIONS: Record<OutboxStatus, OutboxStatus[]> = {
  pending: ['approved', 'cancelled'],
  approved: ['sent', 'failed', 'cancelled'],
  failed: ['approved', 'cancelled'],
  sent: [],
  cancelled: [],
};
export function canTransitionOutbox(from: OutboxStatus, to: OutboxStatus): boolean {
  return OUTBOX_TRANSITIONS[from].includes(to);
}
/** Automations only ever create 'pending' rows; approval and sending belong to a future human-gated sender. */
export const AUTOMATION_ENQUEUE_STATUS: OutboxStatus = 'pending';

/** Stable key so a retried or duplicated enqueue for the same action collapses to one outbox row. */
export function outboxIdempotencyKey(ruleId: string, subjectType: string, subjectId: string, windowKey: string, channel: string): string {
  return [ruleId, subjectType, subjectId, windowKey, channel].map(p => encodeURIComponent(p)).join(':');
}

/** Cooldown window bucket: all runs inside the same cooldown period share one key. */
export function windowKey(cooldownHours: number, now: number): string {
  const hours = Number.isFinite(cooldownHours) && cooldownHours > 0 ? cooldownHours : 24;
  const ms = hours * 3_600_000;
  return `cd${hours}:${Math.floor(now / ms)}`;
}

/** Flag gate. Strict equality with the string 'true'; anything else, including '1' or unset, is off. */
export function automationClaimsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.AUTOMATION_CLAIMS_ENABLED === 'true';
}
