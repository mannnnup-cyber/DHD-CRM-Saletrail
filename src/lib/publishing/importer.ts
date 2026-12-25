import { id, reject, text } from './provider.js';
import { rpc } from './store.js';
import { validatePack, diffVariant, LIMITS, PLATFORMS, type FileMeta, type PackItem } from './contentPack.js';

// Draft-only content-pack import actions (WP-SOCIAL-02). Nothing here calls a provider mutation,
// approves, schedules or receives image bytes: the client sends the manifest plus metadata/hashes
// of the files it hashed locally, and this module revalidates everything with the same pure
// validator, then reads/writes only through the reviewed SQL functions.

const bodyObject = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : reject(400, 'Import request is invalid.');
function sanitizeFiles(value: unknown): FileMeta[] {
  if (!Array.isArray(value) || value.length > LIMITS.posts) reject(400, 'File metadata is invalid.');
  return value.map((raw: any) => {
    const file = bodyObject(raw);
    const num = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 1e10 ? v as number : -1;
    return { path: text(file.path, 200), name: text(file.name, 200), bytes: num(file.bytes), sha256: text(file.sha256, 64), mime: typeof file.mime === 'string' ? text(file.mime, 40) : null, width: num(file.width), height: num(file.height), imageIssues: Array.isArray(file.imageIssues) ? file.imageIssues.slice(0, 10).map((v: unknown) => text(v, 40)) : [] };
  });
}
function accountMap(value: unknown, provider: any) {
  const input = value === undefined ? {} : bodyObject(value), map: Record<string, any> = {};
  for (const platform of PLATFORMS) {
    const raw = input[platform];
    if (raw === undefined || raw === null || raw === '') continue;
    // An id outside readiness metadata is an authorization failure, never silently ignored.
    const account = provider.account(id(raw));
    if (account.platform !== platform) reject(403, 'Account platform does not match the destination.');
    map[platform] = account;
  }
  return map;
}
async function prepare(caller: any, provider: any, input: any) {
  const manifest = bodyObject(input.manifest);
  if (JSON.stringify(manifest).length > LIMITS.manifestBytes) reject(413, 'Manifest is too large.');
  const files = sanitizeFiles(input.files), accounts = accountMap(input.accountMap, provider);
  const validation = await validatePack(manifest, files);
  if (!validation.packOk) reject(400, `Content pack is invalid: ${validation.issues.filter(i => i.severity === 'error').slice(0, 3).map(i => i.message).join(' ')}`);
  const items = validation.items.map(item => {
    const account = accounts[item.platform];
    const issues = [...item.issues];
    let reason = item.blocked ? (item.issues.find(i => i.severity === 'error')?.message || 'Variant is invalid.') : '';
    if (!item.blocked && !account) reason = `Map an accessible ${item.platform} account for this destination.`;
    else if (!item.blocked && item.caption.length > account.charLimit) reason = `Caption exceeds ${account.charLimit} characters for the selected account.`;
    return { item: { ...item, issues }, account: account || null, reason, blocked: item.blocked || !!reason };
  });
  const mapped = await rpc(caller.admin, 'social_import_status', { p_workspace: provider.workspace, p_actor: caller.actor, p_pack: validation.packId, p_request: null });
  return { validation, items, existing: new Map<string, any>((mapped?.items || []).map((row: any) => [`${row.postId}/${row.variantId}`, row])) };
}
const publicAccount = (account: any) => account ? { id: account.id, platform: account.platform, name: account.name, connection: account.connection } : null;

export async function importPreview(caller: any, provider: any, input: any) {
  const { validation, items, existing } = await prepare(caller, provider, input);
  const rows = items.map(({ item, account, reason, blocked }) => {
    const row = existing.get(item.key) || null;
    let outcome = blocked ? 'blocked' : 'new', diff: any[] = [];
    if (!blocked && row) {
      if (row.fingerprint === item.fingerprint && row.accountId === account.id) outcome = 'unchanged';
      else {
        diff = diffVariant({ caption: row.caption, firstComment: row.firstComment, accountId: row.accountId, alt: row.asset?.alt, assetSha256: row.asset?.sha256, proposedAt: row.proposedAt }, { caption: item.caption, firstComment: item.firstComment, accountId: account.id, alt: item.alt, assetSha256: item.asset.sha256, proposedAt: item.proposedAt });
        outcome = row.state !== 'draft' ? 'locked' : row.edited ? 'edited' : 'changed';
      }
    }
    return { key: item.key, postId: item.postId, variantId: item.variantId, platform: item.platform, title: item.title, caption: item.caption, firstComment: item.firstComment, alt: item.alt, asset: item.asset, proposedAt: item.proposedAt, stale: item.stale, fingerprint: item.fingerprint,
      issues: item.issues, blocked, reason, account: publicAccount(account), outcome, diff, existing: row ? { draftId: row.draftId, version: row.version, state: row.state, edited: row.edited, mediaCount: row.mediaCount } : null };
  });
  return { success: true, packId: validation.packId, packVersion: validation.packVersion, issues: validation.issues, items: rows, summary: { total: rows.length, ready: rows.filter(r => !r.blocked).length, blocked: rows.filter(r => r.blocked).length, stale: rows.filter(r => r.stale).length }, notice: 'Preview only. Nothing was saved, uploaded, approved or scheduled.' };
}

export async function importCommit(caller: any, provider: any, input: any) {
  const requestId = id(input.requestId);
  const confirm = input.confirm === undefined ? {} : bodyObject(input.confirm);
  const { validation, items } = await prepare(caller, provider, input);
  const sendable = items.filter(i => !i.blocked);
  const send = sendable.map(({ item, account }) => {
    const base = confirm[item.key];
    return { postId: item.postId, variantId: item.variantId, platform: item.platform, accountId: account.id, caption: item.caption, firstComment: item.firstComment, fingerprint: item.fingerprint, proposedAt: item.proposedAt,
      asset: { path: item.asset.path, mime: item.asset.mime, bytes: item.asset.bytes, width: item.asset.width, height: item.asset.height, sha256: item.asset.sha256, provenance: item.asset.provenance, alt: item.alt },
      ...(Number.isInteger(base) && base >= 1 ? { confirmUpdate: true, baseVersion: base } : {}) };
  });
  let stored: any = { results: [], counts: {}, runId: null, replayed: false };
  if (send.length) stored = await rpc(caller.admin, 'social_import_pack', { p_workspace: provider.workspace, p_actor: caller.actor, p_input: { packId: validation.packId, packVersion: validation.packVersion, requestId, items: send } });
  const byKey = new Map<string, any>((stored.results || []).map((r: any) => [`${r.postId}/${r.variantId}`, r]));
  const results = items.map(({ item, blocked, reason }) => blocked ? { postId: item.postId, variantId: item.variantId, status: 'blocked', code: 'not_importable', reason } : byKey.get(item.key) || { postId: item.postId, variantId: item.variantId, status: 'blocked', code: 'missing_result', reason: 'No result was recorded.' });
  const counts: Record<string, number> = { created: 0, unchanged: 0, updated: 0, conflict: 0, blocked: 0 };
  for (const r of results) counts[r.status] = (counts[r.status] || 0) + 1;
  return { success: true, packId: validation.packId, packVersion: validation.packVersion, runId: stored.runId, replayed: stored.replayed === true, counts, results, notice: 'Drafts only. No media was uploaded; nothing was approved, scheduled or published.' };
}

export async function importStatus(caller: any, workspace: string, query: any) {
  const pack = query.packId === undefined ? null : typeof query.packId === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(query.packId) ? query.packId : reject(400, 'Invalid pack id.');
  const request = query.requestId === undefined ? null : id(query.requestId);
  const data = await rpc(caller.admin, 'social_import_status', { p_workspace: workspace, p_actor: caller.actor, p_pack: pack, p_request: request });
  return { success: true, items: data.items, runs: data.runs, run: data.run };
}
export type { PackItem };
