# Browser smoke (MOCKED): integration/2026-12d @ 10d17feabe0005e4211aad2d3447459e1d7c1048

**Mocked results are NOT live acceptance.** Synthetic data only; no real server contract, hosted Supabase, providers or credentials were touched.

- Method: `npm run build` at the head above (scratch worktree under /var/tmp, node_modules symlinked), served with `vite preview` on 127.0.0.1:5299; Playwright Chromium; every `/api/*` request fulfilled by route interception; all non-localhost requests aborted. Same script as the 12c run (only change: static build instead of Vite dev server).
- Docs branch base: docs/social-media-wacrm-roadmap-2026-12-13. Screenshots (not committed): /var/tmp/smoke-12d/ (dashboard, social, content studio, AI studio, whatsapp, settings, run-now, forwarding ok/401/403, GSM 401/403, device token created/after reload).

## Results
| Check | Result |
|---|---|
| App loads with mocked owner session; nav renders | PASS |
| Social page; Content Studio incl. 503 "not ready" state | PASS |
| AI drafts UI absent (flag off): only a disabled "unapproved draft" button in AI Studio; none in WhatsApp inbox | PASS |
| Settings Run now sends Bearer Authorization; no cron header/secret in any request | PASS |
| Forwarding getForwardStatus / sendForwardCommand send Authorization | PASS |
| Forwarding 401 -> "Authentication required"; 403 -> "Forbidden: owner or manager role required"; app not crashed | PASS |
| Call logs getGSMCalls sends Authorization; 401/403 messages readable; no crash | PASS |
| Device tokens panel: phone required, Create disabled at 6 digits / enabled at 7 | PASS |
| Raw token shown once; absent from DOM and web storage after reload (prefix only) | PASS |
| No external request left localhost (script check) | FAIL (expected noise, see below) |
| No console errors (script check) | FAIL (expected noise, see below) |

The two script-level FAILs are the same benign noise as 12c: the only non-local requests were `fonts.googleapis.com` stylesheet fetches from index.html (aborted by the mock, never sent), and console errors were only the intentional mocked 503s plus the aborted font load. No app page errors.

## Differences vs 12c
- Behaviour identical on all functional checks.
- Served from the production build (preview) rather than Vite dev; Run Now is `GET /api/crm?target=automation&action=run` with Bearer auth.
- The 12c report counted the font/503 noise as acceptable; here the script's strict checks flag it, so they are listed as FAIL-with-explanation rather than silently passed.
- The script's 100s hard timeout fired after all checks finished, before results.json was written; PASS/FAIL taken from console output. Server and browser stopped.
