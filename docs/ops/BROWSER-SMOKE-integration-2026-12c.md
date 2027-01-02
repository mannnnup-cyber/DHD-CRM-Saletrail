# Browser smoke: integration/2026-12c @ cf275325d6da4db77bec7a9058beddd5061b6c0f

Synthetic data only; Vite dev 127.0.0.1:5299; Chromium/Playwright; all /api/* mocked; non-localhost requests aborted. No tracked files modified. Script and 1x screenshots: /tmp/claude-0/-home-claude/8608cf04-51ff-5da0-b850-b11476057e6f/scratchpad/smoke2/

PASS: app loads with mocked owner session; nav; Social page; Content Studio incl. 503 not-ready state; no AI-drafts UI (only a disabled "unapproved draft" button in AI Studio); Settings Run Now sends Bearer Authorization, no cron header/secret in any request; Settings > Team getForwardStatus and sendForwardCommand send Authorization; CallLogs getGSMCalls sends Authorization; 401 shows "Authentication required", 403 shows "Forbidden: owner or manager role required" (forwarding and CallLogs); Device tokens panel: phone required, Create disabled at 6 digits/enabled at 7, raw token shown once, absent from DOM and web storage after reload (prefix only).

Console errors: only intentional mocked 503s and aborted Google Fonts stylesheet.
External requests: only fonts.googleapis.com (index.html), aborted, never sent.
Not covered: real server contract, hosted Supabase, real providers.
