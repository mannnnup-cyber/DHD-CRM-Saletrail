# WP-SEC-02 SSRF guard for the enrichment website scraper

## Metadata

- **Work Packet ID:** `WP-SEC-02`
- **Title:** SSRF-safe fetch for `scrapeWebsite` in `api/contacts.ts`
- **Status:** `Review` (local branch `fix/scrape-ssrf-guard`, based on `fix/api-auth-gating` e5d7b91; independent security review pending; not self-approved)
- **Priority:** P0 follow-up to WP-SEC-01
- **Assigned Agent(s):** Backend agent (single implementer)
- **Constraints:** local only, no merge/deploy/hosted or config change, no real outbound network in tests.

## Objective

`scrapeWebsite(url)` did a bare `fetch` of a caller-supplied/derived URL (enrichContacts, previewEnrichment, enrichLead, and auto-guessed domains), with no address, scheme, redirect, size or time limits, and its extracted fields were returned to the caller. WP-SEC-01 restricted these actions to owner/manager; this packet removes the underlying SSRF.

## Implementation

New `src/lib/safe-fetch.ts` (no pre-existing SSRF helper existed: grep for private-IP/ssrf/allowlist found only unrelated WAF hint text and the social scope allowlist). `scrapeWebsite` now calls `safeFetchHtml(targetUrl)`; extraction logic and the return-null-on-failure contract are unchanged.

Policy:
- Schemes http/https only. Ports: only default (empty) or explicit 80/443. Choice: real company sites use defaults; refusing others removes the port-scan primitive. Userinfo refused.
- Hostname canonicalised by WHATWG `URL` (decimal/octal/hex/short IPv4, fullwidth and circled digits, ideographic dot all become dotted quads), then IP literals are range-checked. `localhost`, `*.localhost` and leftover numeric-looking hosts are refused.
- Blocked IPv4: 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.0.2/24, 192.88.99/24, 192.168/16, 198.18/15, 198.51.100/24, 203.0.113/24, 224/4, 240/4. IPv6: public only if inside 2000::/3 and not 2001::/32 (Teredo), 2001:db8::/32, 2002::/16 (6to4), 3fff::/20; this excludes ::, ::1, fc00::/7, fe80::/10, ff00::/8, NAT64, IPv4-compatible. IPv4-mapped IPv6 is judged by the embedded IPv4.
- DNS: `dns.lookup(all:true)`; ANY non-public answer rejects the host; empty/failed lookup rejects.
- Pinning: Node 22 `https.request`/`http.request` with a custom `lookup` that answers only with the validated address (`pinnedLookup`), `agent:false`; the URL hostname is kept so Host header and TLS SNI/cert verification use the real name. A rebinding second answer is never consulted (one resolve per hop, test asserts it).
- Redirects: manual, max 3, every hop re-run through shape validation and DNS validation; https->http refused; `Accept-Encoding: identity` so the size cap applies to real bytes.
- Total deadline 8 s (aborts the request and the body read), body cap 1 MB (declared length and streamed bytes, connection destroyed), content-type text/html or application/xhtml+xml, 2xx only.
- Errors: `SafeFetchError` has a fixed generic message; the internal `reason` is never sent to callers (scrapeWebsite swallows to null, and callers already return their own text).

## Tests (`tests/safe-fetch.test.ts`, 75 tests, injected resolver/transport, no external network)

Hostile table (35 literals/obfuscations incl. 169.254.169.254, loopback forms, 10/8, 172.16/12, 192.168/16, fc00::/7, fe80::/10, ::1, ::, IPv4-mapped, NAT64, 6to4, decimal/octal/hex, fullwidth), bad schemes, userinfo, ports 22/8080/6379/8443, mixed public+private DNS, private-only/empty/failing DNS, punycode/unicode tricks, rebinding simulation, redirect to private literal, redirect to host resolving private, chain >3 (and exactly 3 ok), downgrade/scheme/port/userinfo redirect, oversize streamed and declared body, slow body timeout, non-HTML types, non-2xx, generic error text, positive public https/xhtml/80, real `defaultTransport` against a loopback server proving address pinning with Host header preserved, and a grep test that `api/contacts.ts` imports `safeFetchHtml` and contains no bare `fetch(`. Hostile cases assert the injected transport was never called.

Mutation checks (each made the suite fail, then reverted): any-address check weakened to first-address (1 failure); redirect revalidation removed (1); redirect DNS re-check skipped (1); IP pinning removed (3); extra second resolve (rebinding assertion, 1).

## Other fetches of user-controlled URLs (not changed)

| Location | Target | Status |
|---|---|---|
| `api/settings.ts:60` | provider URL from settings | `redirect:'error'`, timeout; target validated by settings URL rules (WooCommerce/settings work); not re-audited here |
| `api/whatsapp.ts` (many, e.g. 446, 496, 536, 935, 1005, 1404-1560, 1802, 2227) | `EVOLUTION_API_URL` env plus instance names | server-configured base; most `redirect:'error'` |
| `api/whatsapp.ts:817-2148` (media/reaction/chat calls) | `EVOLUTION_API_URL` env base plus encoded instance/path parts | server-configured, not caller-controlled hosts; some (e.g. 901 sendReaction) lack `redirect:'error'`/timeout, low risk, needs triage |
| `api/woocommerce.ts:40,48` | store URL from settings | has WAF/diagnostic handling; validated in orders.ts; no pinned-IP check |
| `api/email.ts`, `api/users.ts`, `api/recordings.ts` | fixed vendor hosts (Anthropic, OpenAI, Resend) | not user-controlled |
| `src/lib/whatsapp/phone-labels-server.ts`, `src/lib/inbox/social-server.ts` | configured origins | `redirect:'error'`, timeouts |

## Residual limits

- Default transport uses system DNS then pins; an HTTP proxy env (HTTP_PROXY) is not honoured by `http.request` so none is bypassed.
- Port policy blocks sites on non-default ports (intended).
- `website_url` saved on the contact is still the caller-provided string (as before), not the redirect target.
- GitNexus unavailable: callers mapped by grep (`scrapeWebsite`: findCompanyWebsite, enrichContacts, previewEnrichment, enrichLead).
- Other fetch sites above are untouched; none takes a fully caller-supplied host, but `settings.ts:60` and `woocommerce.ts` use owner-configured URLs without a private-address check (settings URL validation not re-audited here).

## Review outcome (2026-12-16)

Independent security review of `22780d4`: PASS, no blocker (75/75 safe-fetch tests re-run on Node v22.23.5). Applied after review: the whole `2001::/23` IETF-protocol range is now rejected (previously only `2001::/32` and documentation).

Other unguarded fetch sites, in priority order (triage; none changed here):
1. **FIXED in WP-SEC-04 (branch `fix/media-proxy-ssrf`, pending review).** Original finding: **`api/whatsapp.ts` ~873 `mediaProxy` URL mode (HIGH):** `fetch(mediaUrl)` of a request-supplied URL, http and https allowed, `redirect:'error'`, no host/IP check. Behind `mediaActor` (any authenticated user, including reps), so this is an authenticated SSRF proxy whose body is returned. Needs its own packet (WP-SEC-03): allow only hosts that match stored `media_url` rows / the configured Evolution host, and route through a safe-fetch variant that permits media content types.
2. `api/whatsapp.ts` calls built on `EVOLUTION_API_URL` (medium-low): confirm the setting is owner-only and consider validating the URL at save time so the API key cannot be sent to an attacker host.
3. `api/woocommerce.ts` (~40, 48; low-medium): owner-configured `WC_API_BASE`; credentials go to whatever host is configured.
4. `api/settings.ts`, `api/email.ts`, `api/users.ts`, `api/recordings.ts`: fixed vendor URLs, no action.

## QA follow-up (2026-12-21)

- A 2xx response with no `Content-Type` header is rejected (reason `content-type`), same as any non-HTML type; `text/html` and `application/xhtml+xml` are accepted. This was already the behaviour; it is now documented and tested.
- Regression tests pin the full `2001::/23` block (2001::1, 2001:1::1, 2001:1ff:ffff::1 blocked; 2001:4860:: and 2001:200:: allowed), so narrowing it to /32 fails the suite.
