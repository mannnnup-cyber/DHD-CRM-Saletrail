// Flag-gated guard used by api/crm.ts fireTask. Fails CLOSED: if the claim RPC errors while the flag is on, the task is
// skipped so the kill switch and stop signals are always honoured. Flag off: no RPC, proceed exactly as before.
import { automationClaimsEnabled, type StopReason } from './state';
import { claimRun, type RpcClient } from './client';

export interface GuardResult { proceed: boolean; claimId: string | null; error?: boolean }
export async function guardAutomationRun(
  sb: RpcClient & { from: (t: string) => any },
  p: { ruleId: string; subjectType: string; subjectId: string; windowKey: (cooldownHours: number) => string },
  env: Record<string, string | undefined> = process.env,
  log: (msg: string) => void = m => console.error(m),
): Promise<GuardResult> {
  if (!automationClaimsEnabled(env)) return { proceed: true, claimId: null };
  try {
    const { data: rule } = await sb.from('automation_rules').select('cooldown_hours').eq('id', p.ruleId).maybeSingle();
    const claim = await claimRun(sb, { ruleId: p.ruleId, subjectType: p.subjectType, subjectId: p.subjectId, windowKey: p.windowKey(rule?.cooldown_hours ?? 24), worker: 'cron' });
    if (claim.outcome !== 'claimed') return { proceed: false, claimId: null };
    return { proceed: true, claimId: claim.claimId ?? null };
  } catch {
    log('automation claim failed closed: task skipped (count 1)'); // count only; no ids, no error text
    return { proceed: false, claimId: null, error: true };
  }
}
export type { StopReason };
