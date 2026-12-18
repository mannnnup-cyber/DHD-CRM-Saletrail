# WP-RUNNOW-01 Settings "Run now" with session auth

Status: implemented locally on `fix/run-now-session-auth` (base `feat/device-token` a514e5b). No PR.

Problem: Settings "Run now" called `crm?target=automation&action=run` without credentials; once CRON_SECRET is enforced it fails, and shipping the secret to the browser is unacceptable. `dismiss` trusted `dismissedBy` from the body.

Change (api/crm.ts, no new api file): run is allowed by `verifyCron` (cron Bearer/X-Cron-Secret/?secret=) or an owner/manager session through `authenticateRequest(MANAGER_ROLES)`. `dismissed_by` = `caller.userId`. Settings.tsx sends `authHeaders()`. `tests/settings-scope.test.ts` baseline diff list extended by that one call; `tests/spa-api-auth-headers.test.ts` allowlist entry removed.

Tests: `tests/run-now-session-auth.test.ts` (owner, manager, rep 403, anonymous/forged/wrong secret 401, cron Bearer without session lookup, spoofed dismissedBy). Mutation checks: dropping the manager role restriction, reading dismissedBy from body, and bypassing the cron-proof short circuit each fail tests.

Residual: unset CRON_SECRET keeps legacy open run. No live sends.
