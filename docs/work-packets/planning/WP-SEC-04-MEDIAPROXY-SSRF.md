# WP-SEC-04 WhatsApp mediaProxy URL-mode SSRF

## Metadata

- **Work Packet ID:** `WP-SEC-04` (the WP-SEC-02 doc called this "WP-SEC-03")
- **Title:** URL mode of `api/whatsapp.ts` `mediaProxy` only relays legitimate, SSRF-safe URLs
- **Status:** `Review` (local branch `fix/media-proxy-ssrf`, based on `fix/scrape-ssrf-guard` 49912c0; Security + QA review pending, not self-approved)
- **Assigned Agent(s):** Backend agent (single implementer)
- **Constraints:** local only, no merge/deploy/hosted or config change, no real network in tests.

## Problem

`mediaProxy?url=` did `fetch(url)` for any request-supplied http/https URL and returned the body. Any authenticated user (reps included, via `mediaActor`) could read internal addresses (cloud metadata, localhost, private nets, the Evolution host) through the CRM.

## Legitimate uses found (grep `mediaProxy` in `src/`, `api/`)

- `src/pages/WhatsApp.tsx:2109`: `?url=<m.mediaUrl>` fallback when a message has no id; `mediaUrl` is the DB `media_url` column.
- Server redirect fallbacks in `api/whatsapp.ts` (msgId mode, 5 places) redirect to `?url=<stored media_url>`.
- `WhatsApp.tsx:1901/1969/2970/3062`: `?url=<avatars[chatId]>`. The `avatar` action does not exist in `api/` and avatar loading is disabled in the UI ("avatar endpoint not supported"), so there is no server-side avatar URL source today. Avatars are therefore not allowed through (no stored field to match).
- No code, test or doc references WhatsApp/Meta CDN hostnames (`.whatsapp.net`, `.fbcdn.net`); media_url values are whatever the provider payload carried (`imageMessage.url` etc. at webhook and `fetchMessages`). Not guessed: no CDN suffix allowlist. Stored-URL matching already covers them.

## Implementation

- Policy (`proxyMediaUrl` in `src/lib/whatsapp/media-server.ts`): a URL is fetched only if (a) it equals byte for byte a `whatsapp_messages.media_url` (parameterised `.eq('media_url', url).limit(1)`, then re-compared in code; no `.or()`), or (b) its host and effective port equal the configured Evolution API URL (no userinfo). Otherwise 400 (unparseable/non-http) or 403 `URL is not available through the media proxy.` before any I/O. Messages are not per-user scoped anywhere in this API (every `mediaActor` role sees all messages), so "viewable by caller" equals "stored".
- Fetch uses new `safeFetchMedia` in `src/lib/safe-fetch.ts` (core refactored; `safeFetchHtml` behaviour unchanged): public addresses only, pinned connection, manual redirects (3, revalidated), https->http refused, 20 s deadline, content types image/*, audio/*, video/*, application/pdf only (415 otherwise, so JSON/HTML are refused), cap `PROXY_BYTES` 4,400,000 by header and stream (413). Upstream failure/block is a generic 502. Response uses the existing `proxyHeaders` + `safeProxyMime` (unknown subtypes still become attachment/octet-stream).
- **Internal Evolution host exception:** default OFF. Only when env `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION=true` (owner-set; add in Vercel only if Evolution lives on a private/internal address, e.g. Railway http internal), the exact configured Evolution `host:port` may skip the port and private-address checks. Other host, other port, or IP form of the same host are not exempt; redirects off that host are fully revalidated. The guard is not loosened globally. The Evolution host is also allowed without a stored row (provider-hosted media), with no apikey sent in URL mode. Note the Evolution URL is owner-editable via settings, so the exception follows that setting.
- `msgId` mode is unchanged. `tests/settings-scope.test.ts` needed no change: `mediaProxy` is already in its reviewed `changed` set and I added no other function edits (import line of `api/whatsapp.ts` plus the URL-mode block only).
- Test seam: `mediaFetchDeps` (resolver/transport) exported from media-server.ts, used only by tests. `tests/provider-redaction-runtime.test.ts` copy list gained `src/lib/safe-fetch.ts` (the runtime import check copies the dependency closure).

## Tests (no real network)

- `tests/f1-media-api.test.ts`: stored URL relayed via pinned transport with sanitised headers; 17 hostile URLs (metadata IP, localhost, RFC1918, IPv6 forms, userinfo, public unstored, http variant of a stored https URL, file/javascript/gopher, scheme-relative) refused with transport and global fetch never called; stored URL pointing at a private address refused; stored URL redirecting to private refused; JSON/HTML rejected; oversize by header and stream; exact-match parameterised filter (no `or`); Evolution host allowed; internal exception off by default, on with flag, exact host:port only; anonymous/invalid-token/405/role tests unchanged and green.
- `tests/safe-fetch.test.ts`: media types, content-type rejections, caps, default guards, exception scope, redirect from exception host to private.
- `tests/settings-containment.test.ts`: three old "prefix trap" media tests now assert refusal with no outbound request (403); same-origin tests now run through the injected transport.
- Mutation checks (each failed the suite, then reverted): stored/allowlist check removed (18 failures), private-address check in safe-fetch removed (6), content-type check removed (16), exception port check removed (1), plain `fetch` substituted for `safeFetchMedia` (11).
- Results: `npx vitest run` 45 files / 1151 tests pass; `npx tsc --noEmit` clean; `npm run build` ok; `git diff --check` clean; secret scan of the diff: nothing.

## Other client-influenced fetches in `api/whatsapp.ts` (grep of all `fetch(`)

None other takes a request-supplied URL or host. All others use the `EVOLUTION_API_URL` base (env or owner setting) with server-built paths (lines ~446, 496, 536, 817 msgId getBase64, 901, 935, 1005, 1041, 1404-1560, 1635, 1802, 1954-2050, 2148, 2227). The `msgId` mode (817) posts the stored raw message to the configured Evolution host; unchanged. `setWebhook` target is validated in the settings path (not re-audited).

## Residual limits

- Evolution-host allowance sends no credentials but lets any authenticated user GET any path on the configured (public or flagged-internal) Evolution host that returns media types; with the flag on this is an internal GET primitive limited to that one host:port and media content types.
- A poisoned `media_url` row (written by an authenticated provider webhook or owner) would still be fetched, but only to public addresses.
- Port policy: stored media on non-80/443 ports is refused (intended).
- Stored-URL query is an exact match on an unindexed-or-indexed column; large tables may need an index on `media_url` (not added; no DB changes in this WP).
- GitNexus unavailable: callers found by grep (`mediaProxy` call sites above; `safeFetchHtml` still used only by `scrapeWebsite`).

## Review outcome (2026-12-17) and disclosed behaviour change

Independent security review of `ae4843a`: PASS, no blocker. Independent QA: PASS with one disclosed-after-review regression:

- **R1 (medium, user-visible):** the URL-mode fallback now relays only image/audio/video/PDF content types. A stored `media_url` that serves another type (docx, xlsx, zip, or WhatsApp CDN `.enc` blobs returned as `application/octet-stream`) now gets **415** where the old code returned an octet-stream attachment. The normal chat path uses `msgId` mode, which is unchanged, so images, audio, video and documents in the main chat are unaffected; this only changes the URL-mode fallback (media grid and server redirect fallbacks) for non-media types. The old behaviour relayed bytes that were encrypted and unusable in the `.enc` case. Widening the type list would reopen the stored-XSS/relay surface the guard closes, so it is deliberately not widened here. If documents must download through URL mode, add specific document types to `MEDIA_TYPE` and to `safeProxyMime` (forced `Content-Disposition: attachment`) in a reviewed follow-up.
- **R2 (low):** stored URLs on ports other than 80/443 are refused; a private Evolution host without `WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION=true` returns 502/403 (functional, not a security issue).
- Security notes: a poisoned `media_url` row (from an inbound payload) is still fetched, but only to public addresses and only as image/audio/video/PDF, served with `nosniff`, sandbox CSP and attachment disposition for unknown types; with the Evolution exception on, any GET path on that single host:port is fetchable without credentials.

## Follow-up note (WP-SEC-05)

The companion-endpoint and `api/recordings.ts` gap noted in the WP-SEC-01/02 open items is addressed by `WP-SEC-05-DEVICE-TOKENS.md` (review pending).
