# Browser smoke: integration/2026-12b @ ba886f0c742db3ebabac92abf66e95e6facafc2c

Synthetic data only. Vite dev server on 127.0.0.1:5199, Chromium via Playwright. All `/api/*` mocked with `page.route`; every non-localhost request aborted. Mock shapes inferred from client code. No tracked files modified. Screenshots (1x): `/tmp/claude-0/-home-claude/8608cf04-51ff-5da0-b850-b11476057e6f/scratchpad/smoke/*.png`; script `smoke.js` and `results.json` there.

| Check | Result |
|---|---|
| App loads with mocked owner session (localStorage `dhd_auth`) | PASS |
| Main nav renders | PASS |
| Social Media page renders | PASS |
| Content Studio renders; API 503 shows "not ready: storage not initialized" / "BrightBean readiness unavailable" | PASS |
| WhatsApp inbox renders; no AI-draft UI anywhere visited; AI Studio tab only has a disabled "Use edited text in a new unapproved draft" button | PASS |
| Settings renders; Automation tab has Run Now | PASS |
| Run Now sends `Authorization: Bearer ...` (GET /api/crm?target=automation&action=run); no cron header/secret in any request | PASS |
| Device tokens panel ("Phone access tokens"), reached via Call Logs > Connect Phone (not the WhatsApp page); Create disabled at 6 digits, enabled at 7 | PASS |
| Raw token shown once after create; absent from DOM and web storage after reload (prefix only listed) | PASS |
| No request left localhost | PASS (see note) |
| Console errors | Only expected: aborted Google Fonts stylesheet and the intentional mocked 503s |

Note: index.html links fonts.googleapis.com; it was attempted by the page and aborted by the harness (never sent). Not covered: real server contract, hosted Supabase, real providers.
