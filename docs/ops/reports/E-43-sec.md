# E-43 security review: PR #43 feat/content-pack-media @34fe8901b83b2acdc0c98f47e4c40e64e0ecee9e (agent a28d806c72a0d61b8; transcribed by orchestrator, agent had no write tool)

Verdict: **PASS** (stack 08acb3b #40, 47aec2d #38).
- `git diff cede0ec 34fe890 -- api src` is empty: merge-ups since the earlier PASS changed only migrations, their pg tests and docs. #43's own delta over #40 is 5 src files plus tests (client.ts, commands.ts, ContentPackImport.tsx, PublishingPreview.tsx, ContentStudio.tsx).
- No HIGH/MEDIUM. Upload runs writeGate() (503 unless SOCIAL_PUBLISHING_WRITES_ENABLED === 'true') and provider.permission('upload_media') before any DB lookup, claim or provider call; flag off means nothing written/uploaded and the UI shows a disabled notice.
- Server derives import facts from its own social_import_status map; 409 unless sha256, mime, byte size and dimensions all match; browser filename/title/alt/provenance ignored. Size cap about 2 MB (base64 length <= 2796204, strict base64 regex); validateImage allows JPEG/PNG only; packId regex-validated. No SSRF vector (no server-side URL fetch). Checksum reuse avoids duplicate provider upload and records a provenance row in social_audit without bytes or secrets. No console logging added.
- No new SUPABASE_SERVICE_ROLE_KEY use (pre-existing fallbacks and the legacy-key P0 remain, unaffected).
- LOW: upload role gate relies on provider.permission; its owner/manager mapping was not separately traced (generic authenticated flow confirmed; schedule/cancel/recovery remain owner-only).
- Checks at 34fe890: content-pack-media, content-pack-media-ui, publishing-import-sql tests 28/28; tsc exit 0.
