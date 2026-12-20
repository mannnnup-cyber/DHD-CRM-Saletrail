// Pure validator/preview module for the draft-only content pack (schema dhd-content-pack/1).
// It runs in the browser (local preview) AND on the server (authoritative revalidation of the
// manifest plus file metadata the client reports). It has no Node-only imports, does no I/O,
// never fetches a URL and never persists image bytes. Captions and manifest strings are untrusted
// text: they are only length-bounded, control-character-stripped and fingerprinted.

export const PACK_SCHEMA = 'dhd-content-pack/1';
export const LIMITS = {
  manifestBytes: 262144, posts: 25, variantsPerPost: 4, variants: 50, imageBytes: 2097152, megapixels: 25000000, dimension: 10000,
  instagramRatio: [0.8, 1.91] as const, caption: 10000, instagramCaption: 2200, firstComment: 2200, alt: 1000, title: 200,
};
export const PLATFORMS = ['instagram', 'facebook'] as const;
export type PackPlatform = typeof PLATFORMS[number];
export type PackIssue = { severity: 'error' | 'warning'; code: string; path: string; message: string; postId?: string; variantId?: string };
export type FileMeta = { path: string; name?: string; bytes: number; sha256: string; mime: string | null; width: number; height: number; imageIssues?: string[] };
export type PackItem = {
  key: string; postId: string; variantId: string; postVersion: number; title: string; platform: PackPlatform; caption: string; firstComment: string;
  alt: string; asset: { path: string; mime: string; bytes: number; width: number; height: number; sha256: string; provenance: string };
  proposedAt: string | null; stale: boolean; fingerprint: string; issues: PackIssue[]; blocked: boolean;
};
export type PackValidation = { packOk: boolean; packId: string; packVersion: number; issues: PackIssue[]; items: PackItem[] };

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const OFFSET_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const URL_LIKE = /(?:[a-z][a-z0-9+.-]*:\/\/|\bwww\.|\/\/[^\s/]+\.[a-z]{2,})/i;
const ASSET_KEYS = new Set(['path', 'mime', 'alt', 'provenance', 'sha256', 'width', 'height', 'bytes']);
const isObject = (value: unknown): value is Record<string, any> => !!value && typeof value === 'object' && !Array.isArray(value);
// Same character policy as the server `text()` helper so the preview and stored text are identical.
const clean = (value: string) => value.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '');

/** Safe relative asset path: no traversal, absolute, backslash, drive, scheme, encoding or URL forms. */
export function safeAssetPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 200) return false;
  if (value.includes('\\') || value.includes('%') || value.includes(':') || value.startsWith('/') || value.includes('//')) return false;
  if (!/^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/.test(value)) return false;
  if (value.split('/').some(part => part === '.' || part === '..' || part.startsWith('.'))) return false;
  return /\.(?:jpe?g|png)$/i.test(value);
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('Secure hashing is unavailable in this browser.');
  const digest = new Uint8Array(await subtle.digest('SHA-256', bytes as unknown as BufferSource));
  return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array, start: number, end: number) {
  if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = crcTable[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
export type ImageInspection = { ok: boolean; mime: 'image/jpeg' | 'image/png' | null; width: number; height: number; bytes: number; issues: string[] };
/**
 * Structural inspection of real bytes (never the filename): magic number, complete marker/chunk
 * structure, PNG chunk CRCs, JPEG start-of-frame dimensions and a mandatory end marker. Truncated
 * or corrupt files fail. It does not decode pixels; the browser image element does that for display.
 */
export function inspectImage(bytes: Uint8Array): ImageInspection {
  const fail = (...issues: string[]): ImageInspection => ({ ok: false, mime: null, width: 0, height: 0, bytes: bytes.length, issues });
  if (!bytes.length) return fail('empty_file');
  if (bytes.length > LIMITS.imageBytes) return { ...fail('too_large'), mime: bytes[0] === 0xff ? 'image/jpeg' : bytes[0] === 0x89 ? 'image/png' : null };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let mime: ImageInspection['mime'] = null, width = 0, height = 0;
  const issues: string[] = [];
  if (bytes.length > 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)) {
    mime = 'image/png';
    let offset = 8, seenHeader = false, seenData = false, seenEnd = false, palette = false, colorType = -1;
    while (offset + 12 <= bytes.length && !seenEnd) {
      const length = view.getUint32(offset), type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
      const end = offset + 12 + length;
      if (length > 0x7fffffff || end > bytes.length) { issues.push('truncated'); break; }
      if (crc32(bytes, offset + 4, offset + 8 + length) !== view.getUint32(offset + 8 + length)) { issues.push('corrupt_chunk'); break; }
      if (!seenHeader) {
        if (type !== 'IHDR' || length !== 13) { issues.push('corrupt_header'); break; }
        width = view.getUint32(offset + 8); height = view.getUint32(offset + 12); colorType = bytes[offset + 17]; seenHeader = true;
        const depth = bytes[offset + 16];
        if (![0, 2, 3, 4, 6].includes(colorType) || ![1, 2, 4, 8, 16].includes(depth) || bytes[offset + 18] !== 0 || bytes[offset + 19] !== 0 || bytes[offset + 20] > 1) { issues.push('corrupt_header'); break; }
      } else if (type === 'PLTE') palette = true;
      else if (type === 'IDAT') seenData = true;
      else if (type === 'IEND') seenEnd = true;
      offset = end;
    }
    if (!issues.length) {
      if (!seenHeader) issues.push('corrupt_header');
      else if (!seenEnd) issues.push('truncated');
      else if (offset !== bytes.length) issues.push('trailing_data');
      else if (!seenData || (colorType === 3 && !palette)) issues.push('corrupt_data');
    }
  } else if (bytes.length > 4 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    mime = 'image/jpeg';
    let offset = 2, frame = false, scan = false;
    while (offset + 4 <= bytes.length && !scan) {
      if (bytes[offset] !== 0xff) { issues.push('corrupt_data'); break; }
      while (bytes[offset + 1] === 0xff && offset + 2 < bytes.length) offset++;
      const marker = bytes[offset + 1];
      if (marker === 0xd9) break;
      const length = view.getUint16(offset + 2);
      if (length < 2 || offset + 2 + length > bytes.length) { issues.push('truncated'); break; }
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        if (length < 8 || bytes[offset + 4] !== 8) { issues.push('corrupt_header'); break; }
        height = view.getUint16(offset + 5); width = view.getUint16(offset + 7); frame = true;
        if (![1, 3].includes(bytes[offset + 9])) { issues.push('unsupported_encoding'); break; }
      } else if ([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) { issues.push('unsupported_encoding'); break; }
      else if (marker === 0xda) { if (!frame) issues.push('corrupt_header'); scan = true; }
      offset += 2 + length;
    }
    if (!issues.length) {
      if (!frame || !scan) issues.push('truncated');
      else if (bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) issues.push('truncated');
    }
  } else return fail('unsupported_format');
  if (!issues.length && (!width || !height || width > LIMITS.dimension || height > LIMITS.dimension || width * height > LIMITS.megapixels)) issues.push('dimensions_out_of_range');
  return { ok: !issues.length, mime, width, height, bytes: bytes.length, issues };
}

/** Parse untrusted manifest text with a hard size bound. Never evaluates anything. */
export function parseManifestText(textValue: string): { manifest: unknown; issues: PackIssue[] } {
  const bytes = new TextEncoder().encode(textValue).length;
  if (bytes > LIMITS.manifestBytes) return { manifest: null, issues: [{ severity: 'error', code: 'manifest_too_large', path: '$', message: `Manifest is larger than ${LIMITS.manifestBytes} bytes.` }] };
  try { return { manifest: JSON.parse(textValue), issues: [] }; } catch { return { manifest: null, issues: [{ severity: 'error', code: 'manifest_not_json', path: '$', message: 'Manifest is not valid JSON.' }] }; }
}

/** Deterministic per-variant content fingerprint: any change to what a draft would contain changes it. */
export async function variantFingerprint(item: Pick<PackItem, 'postId' | 'variantId' | 'platform' | 'caption' | 'firstComment' | 'alt' | 'proposedAt' | 'title'> & { packId: string; assetSha256: string; assetMime: string }) {
  const canonical = JSON.stringify([PACK_SCHEMA, item.packId, item.postId, item.variantId, item.platform, item.title, item.caption, item.firstComment, item.alt, item.assetSha256, item.assetMime, item.proposedAt]);
  return sha256Hex(new TextEncoder().encode(canonical));
}

export function normalizeProposedTime(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 40 || !OFFSET_TIME.test(value)) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

/**
 * Validate the manifest together with metadata of the user-selected local files. Pack-level errors
 * (schema, bounds, duplicates) make packOk false. Per-variant problems only block that variant.
 */
export async function validatePack(raw: unknown, files: FileMeta[] = [], now = Date.now()): Promise<PackValidation> {
  const issues: PackIssue[] = [], items: PackItem[] = [];
  // err() is for pack-level/structural problems that stop import of the whole pack (fatal).
  let fatal = false;
  const err = (code: string, path: string, message: string, extra: Partial<PackIssue> = {}) => { fatal = true; issues.push({ severity: 'error', code, path, message, ...extra }); };
  const warn = (code: string, path: string, message: string, extra: Partial<PackIssue> = {}) => { issues.push({ severity: 'warning', code, path, message, ...extra }); };
  const result = (packId = '', packVersion = 0): PackValidation => ({ packOk: !fatal, packId, packVersion, issues, items });
  if (!isObject(raw)) { err('manifest_invalid', '$', 'Manifest must be a JSON object.'); return result(); }
  if (raw.schema_version !== PACK_SCHEMA) { err('bad_schema', 'schema_version', `Unsupported schema. Expected ${PACK_SCHEMA}.`); return result(); }
  if (typeof raw.pack_id !== 'string' || !ID.test(raw.pack_id)) { err('bad_pack_id', 'pack_id', 'pack_id must be 1-120 letters, digits, dot, dash or underscore.'); return result(); }
  const packId = raw.pack_id;
  if (!Number.isInteger(raw.pack_version) || raw.pack_version < 1 || raw.pack_version > 1000000) err('bad_pack_version', 'pack_version', 'pack_version must be a positive integer.');
  if (raw.status !== 'draft_only') err('not_draft_only', 'status', 'Only packs marked draft_only can be imported.');
  if (raw.automatic_publication_allowed !== false) err('auto_publish_flag', 'automatic_publication_allowed', 'automatic_publication_allowed must be false.');
  if (raw.timezone !== undefined && raw.timezone !== 'America/Jamaica') err('bad_timezone', 'timezone', 'Pack times must use America/Jamaica.');
  if (!Array.isArray(raw.posts) || !raw.posts.length) { err('no_posts', 'posts', 'The pack contains no posts.'); return result(packId, Number(raw.pack_version) || 0); }
  if (raw.posts.length > LIMITS.posts) { err('too_many_posts', 'posts', `A pack may contain at most ${LIMITS.posts} posts.`); return result(packId, Number(raw.pack_version) || 0); }
  const fileMap = new Map<string, FileMeta>();
  for (const file of files) if (isObject(file) && typeof file.path === 'string') fileMap.set(file.path, file);
  const postIds = new Set<string>(), variantIds = new Set<string>();
  let variantTotal = 0;
  for (const [index, post] of raw.posts.entries()) {
    const at = `posts[${index}]`;
    if (!isObject(post)) { err('post_invalid', at, 'Post must be an object.'); continue; }
    const postId = typeof post.id === 'string' && ID.test(post.id) ? post.id : '';
    if (!postId) { err('bad_post_id', `${at}.id`, 'Post id is missing or unsafe.'); continue; }
    if (postIds.has(postId)) { err('duplicate_post_id', `${at}.id`, `Duplicate post id ${postId}.`, { postId }); continue; }
    postIds.add(postId);
    if (!Number.isInteger(post.version) || post.version < 1 || post.version > 1000000) err('bad_post_version', `${at}.version`, 'Post version must be a positive integer.', { postId });
    if (post.format !== undefined && post.format !== 'single_image') err('unsupported_format', `${at}.format`, 'Only single_image posts are supported.', { postId });
    const title = typeof post.title === 'string' ? clean(post.title).slice(0, LIMITS.title) : '';
    const postIssues: PackIssue[] = [];
    const perr = (code: string, path: string, message: string) => { const issue: PackIssue = { severity: 'error', code, path, message, postId }; postIssues.push(issue); issues.push(issue); };
    const asset = isObject(post.asset) ? post.asset : null;
    let normalizedAsset: PackItem['asset'] | null = null, alt = '';
    if (!asset) perr('asset_missing', `${at}.asset`, 'Post has no asset object.');
    else {
      for (const key of Object.keys(asset)) if (!ASSET_KEYS.has(key)) perr('unexpected_asset_field', `${at}.asset.${key}`, 'Unexpected asset field (external references are not accepted).');
      for (const key of ['path', 'mime', 'alt', 'provenance', 'sha256'] as const) if (typeof asset[key] === 'string' && URL_LIKE.test(asset[key])) perr('external_url', `${at}.asset.${key}`, 'External URLs are not accepted in asset fields.');
      if (!safeAssetPath(asset.path)) perr('unsafe_path', `${at}.asset.path`, 'Asset path must be a plain relative .jpg/.jpeg/.png path with no traversal, URL, backslash or absolute form.');
      if (typeof asset.alt !== 'string' || !clean(asset.alt).trim()) perr('alt_missing', `${at}.asset.alt`, 'Alternative text is required.');
      else if (asset.alt.length > LIMITS.alt) perr('alt_too_long', `${at}.asset.alt`, `Alternative text is longer than ${LIMITS.alt} characters.`);
      else alt = clean(asset.alt).trim();
      if (typeof asset.sha256 !== 'string' || !HEX64.test(asset.sha256)) perr('bad_sha256', `${at}.asset.sha256`, 'Manifest sha256 must be 64 lowercase hex characters.');
      if (!['image/jpeg', 'image/png'].includes(asset.mime)) perr('bad_mime', `${at}.asset.mime`, 'Asset mime must be image/jpeg or image/png.');
      for (const key of ['width', 'height', 'bytes'] as const) if (!Number.isInteger(asset[key]) || asset[key] < 1) perr('bad_asset_number', `${at}.asset.${key}`, `Asset ${key} must be a positive integer.`);
      if (!postIssues.length) {
        const file = safeAssetPath(asset.path) ? fileMap.get(asset.path) : undefined;
        if (!file) perr('file_missing', `${at}.asset.path`, `Select the local file for ${asset.path}.`);
        else {
          if (file.imageIssues?.length) perr('image_invalid', `${at}.asset.path`, `Image is not a valid complete JPEG/PNG (${file.imageIssues.join(', ')}).`);
          if (!Number.isInteger(file.bytes) || file.bytes < 1) perr('image_invalid', `${at}.asset.path`, 'File size is invalid.');
          else if (file.bytes > LIMITS.imageBytes) perr('image_too_large', `${at}.asset.path`, 'Image is larger than 2 MiB.');
          if (typeof file.sha256 !== 'string' || file.sha256 !== asset.sha256) perr('sha_mismatch', `${at}.asset.sha256`, 'The selected file does not match the SHA-256 in the manifest.');
          if (file.mime !== asset.mime) perr('mime_mismatch', `${at}.asset.mime`, 'The file content type does not match the manifest.');
          if (file.bytes !== asset.bytes) perr('bytes_mismatch', `${at}.asset.bytes`, 'The file size does not match the manifest.');
          if (!Number.isInteger(file.width) || !Number.isInteger(file.height) || file.width < 1 || file.height < 1 || file.width > LIMITS.dimension || file.height > LIMITS.dimension || file.width * file.height > LIMITS.megapixels) perr('dimensions_out_of_range', `${at}.asset.path`, 'Image dimensions are outside 25 megapixels / 10,000 px.');
          else if (file.width !== asset.width || file.height !== asset.height) perr('dimensions_mismatch', `${at}.asset.width`, 'Decoded dimensions do not match the manifest.');
        }
        if (!postIssues.length && file) normalizedAsset = { path: asset.path, mime: asset.mime, bytes: asset.bytes, width: asset.width, height: asset.height, sha256: asset.sha256, provenance: typeof asset.provenance === 'string' ? clean(asset.provenance).slice(0, 300) : '' };
      }
    }
    if (!Array.isArray(post.variants) || !post.variants.length || post.variants.length > LIMITS.variantsPerPost) { err('bad_variants', `${at}.variants`, `Each post needs 1-${LIMITS.variantsPerPost} variants.`, { postId }); continue; }
    const platforms = new Set<string>();
    for (const [vIndex, variant] of post.variants.entries()) {
      const vat = `${at}.variants[${vIndex}]`;
      variantTotal++;
      if (variantTotal > LIMITS.variants) { err('too_many_variants', 'posts', `A pack may contain at most ${LIMITS.variants} variants.`); return result(packId, Number(raw.pack_version) || 0); }
      if (!isObject(variant)) { err('variant_invalid', vat, 'Variant must be an object.', { postId }); continue; }
      const variantId = typeof variant.id === 'string' && ID.test(variant.id) ? variant.id : '';
      if (!variantId) { err('bad_variant_id', `${vat}.id`, 'Variant id is missing or unsafe.', { postId }); continue; }
      if (variantIds.has(variantId)) { err('duplicate_variant_id', `${vat}.id`, `Duplicate variant id ${variantId}.`, { postId, variantId }); continue; }
      variantIds.add(variantId);
      // `own` mirrors post-level asset problems onto this variant (already recorded once in `issues`).
      const own: PackIssue[] = postIssues.map(issue => ({ ...issue, variantId }));
      const verr = (code: string, path: string, message: string) => { const issue: PackIssue = { severity: 'error', code, path, message, postId, variantId }; own.push(issue); issues.push(issue); };
      if (!PLATFORMS.includes(variant.platform)) verr('bad_platform', `${vat}.platform`, 'Platform must be instagram or facebook.');
      else if (platforms.has(variant.platform)) verr('duplicate_platform', `${vat}.platform`, 'A post may have one variant per platform.');
      else platforms.add(variant.platform);
      const caption = typeof variant.caption === 'string' ? clean(variant.caption) : '';
      if (!caption.trim()) verr('caption_missing', `${vat}.caption`, 'Caption is required.');
      else if (caption.length > LIMITS.caption || (variant.platform === 'instagram' && caption.length > LIMITS.instagramCaption)) verr('caption_too_long', `${vat}.caption`, `Caption exceeds the ${variant.platform === 'instagram' ? LIMITS.instagramCaption : LIMITS.caption} character limit.`);
      const firstComment = typeof variant.first_comment === 'string' ? clean(variant.first_comment) : '';
      if (variant.first_comment !== undefined && typeof variant.first_comment !== 'string') verr('bad_first_comment', `${vat}.first_comment`, 'first_comment must be text.');
      else if (firstComment.length > LIMITS.firstComment) verr('first_comment_too_long', `${vat}.first_comment`, 'First comment is too long.');
      let proposedAt: string | null = null;
      if (variant.suggested_at !== undefined && variant.suggested_at !== null) {
        proposedAt = normalizeProposedTime(variant.suggested_at);
        if (!proposedAt) verr('bad_time', `${vat}.suggested_at`, 'Proposed time needs an explicit UTC offset (for example -05:00).');
      }
      if (variant.account_id !== undefined && variant.account_id !== null) warn('manifest_account_ignored', `${vat}.account_id`, 'Account ids in the manifest are ignored; map accounts explicitly.', { postId, variantId });
      if (variant.account_id !== undefined && variant.account_id !== null) own.push(issues[issues.length - 1]);
      const stale = proposedAt !== null && Date.parse(proposedAt) < now + 120000;
      if (stale) { warn('stale_time', `${vat}.suggested_at`, 'Proposed time has passed. It is kept unchanged; choose a new time deliberately before approval.', { postId, variantId }); own.push(issues[issues.length - 1]); }
      // The Instagram ratio only matters when this variant targets Instagram.
      if (variant.platform === 'instagram' && normalizedAsset) {
        const ratio = normalizedAsset.width / normalizedAsset.height;
        if (ratio < LIMITS.instagramRatio[0] || ratio > LIMITS.instagramRatio[1]) verr('instagram_ratio', `${at}.asset`, 'Image aspect ratio must be between 4:5 and 1.91:1 for Instagram.');
      }
      const blocked = own.some(issue => issue.severity === 'error');
      const base = { postId, variantId, platform: variant.platform as PackPlatform, caption, firstComment, alt, proposedAt, title, packId, assetSha256: normalizedAsset?.sha256 || '', assetMime: normalizedAsset?.mime || '' };
      items.push({ key: `${postId}/${variantId}`, postId, variantId, postVersion: Number.isInteger(post.version) ? post.version : 0, title, platform: base.platform, caption, firstComment, alt,
        asset: normalizedAsset || { path: typeof asset?.path === 'string' ? asset.path : '', mime: '', bytes: 0, width: 0, height: 0, sha256: '', provenance: '' }, proposedAt, stale,
        fingerprint: blocked ? '' : await variantFingerprint(base), issues: own, blocked });
    }
  }
  return result(packId, Number(raw.pack_version) || 0);
}

export type VariantDiff = { field: string; before: string; after: string }[];
/** Explicit, reviewable diff between the stored mapping/draft and a re-imported variant. */
export function diffVariant(before: { caption?: string; firstComment?: string; accountId?: string; alt?: string; assetSha256?: string; proposedAt?: string | null }, after: { caption: string; firstComment: string; accountId?: string; alt: string; assetSha256: string; proposedAt: string | null }): VariantDiff {
  const rows: VariantDiff = [];
  const compare = (field: string, a: unknown, b: unknown) => { if ((a ?? '') !== (b ?? '')) rows.push({ field, before: String(a ?? ''), after: String(b ?? '') }); };
  compare('caption', before.caption, after.caption); compare('firstComment', before.firstComment, after.firstComment); compare('alt', before.alt, after.alt);
  compare('image sha256', before.assetSha256, after.assetSha256); compare('proposed time', before.proposedAt ? new Date(before.proposedAt).toISOString() : '', after.proposedAt);
  if (after.accountId !== undefined) compare('account', before.accountId, after.accountId);
  return rows;
}
