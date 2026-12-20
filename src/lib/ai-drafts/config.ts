// AI drafting is OFF unless the env flag is exactly the string 'true'.
export const AI_DRAFTS_FLAG = 'FOLLOPS_AI_DRAFTS_ENABLED';
export function aiDraftsEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env[AI_DRAFTS_FLAG] === 'true';
}
