# Browser smoke (MOCKED): integration/2026-12e @ 153049763e73fe103c6f6eb77567bf03ad57a379

**Mocked results are NOT live acceptance.** Synthetic data only; no hosted Supabase, providers, real credentials or messages were touched.

- Method: `npm run build` at the head above in a scratch worktree under /var/tmp (node_modules symlinked; the head is identical to /home/claude/wt-int5), served with `vite preview` on 127.0.0.1:5299; pre-installed Playwright Chromium; every `/api/*` request fulfilled by route interception; every non-localhost request aborted. Procedure as in BROWSER-SMOKE-integration-2026-12d.md. Screenshots (not committed): /var/tmp/smoke-12e/.
- Two runs: **owner** mock (Content Studio mocked 503 "not ready", as in 12d) and **manager** mock (Content Studio readiness mocked OK with provider writes off, one imported draft without media; plus an "every /api returns 401" crash check). Build succeeded (`vite build`, single-file bundle).

## Results (both runs unless noted)
| Check | Result |
|---|---|
| App loads with mocked session; nav renders | PASS |
| Settings Run now: `GET /api/crm?target=automation&action=run` sends `Authorization: Bearer <session>`; no cron header/secret in any request; result shown (owner and manager) | PASS |
| Forwarding getForwardStatus / sendForwardCommand send Authorization; 401 -> "Authentication required", 403 -> "Forbidden: owner or manager role required"; no crash (owner and manager) | PASS |
| Call logs getGSMCalls sends Authorization; 401/403 messages readable (owner and manager) | PASS |
| Device tokens panel: phone required, Create disabled at 6 digits, enabled at 7; raw token shown once; absent from DOM and web storage after reload (prefix only) | PASS |
| AI drafts UI absent: only a disabled "Use edited text in a new unapproved draft" button in AI Studio; none in WhatsApp inbox | PASS |
| App does not crash when every /api call returns 401 (root still renders, zero page errors; manager run) | PASS |
| Content Studio: owner mock shows "not ready / storage not initialized" state; manager mock loads Health view | PASS |
| Import pack view loads; notice "Provider writes are disabled until owner-authorized UAT. Nothing can be uploaded or attached."; "Attach all" and "Upload and attach image" disabled | PASS |
| Response-time / ops view under a manager mock | NOT APPLICABLE: no UI exists. `action=responseTimes` is an API-only handler in api/crm.ts (src/lib/ops/response-report.ts); nothing in src/ calls it, so it is covered by unit tests only, not this smoke |
| Script check "no external request left localhost" | FAIL, benign (below) |
| Script check "no console errors" | FAIL, benign (below) |

## Benign noise vs real failures
- **Benign:** `fonts.googleapis.com` stylesheet requests from index.html, aborted by the mock and never sent (shows as `net::ERR_FAILED` console lines). Owner-run console 503 lines are the intentional mocked Content Studio 503. Manager-run 401 console lines are the intentional "all 401" step.
- **Script artefact, not an app failure:** my first manager run threw a `replaceAll` TypeError in the Import pack list because my mocked imported-draft item lacked `state`; fixed the mock and reran clean (real API items carry `state`). The manager script's "attach/upload disabled" check matched the "Scheduled" nav tab; the actual attach/upload buttons were disabled.
- **Real failures in the app:** none found. The scripts' HARD TIMEOUT line fires after all checks, before results JSON; PASS/FAIL taken from console output.

## Repo checks at this head
- **Feature flags default off:** SOCIAL_PUBLISHING_WRITES_ENABLED and SOCIAL_AI_ENABLED (must equal `true`), WHATSAPP_LABEL_WRITES_ENABLED (`true`; `.env.example` sets false), WA_RECEIPTS_ENABLED (`1`); all unset means off. Observed UI behaviour matches (writes-disabled notice, AI drafts absent).
- **api files:** 12 non-test files in api/ (contacts, crm, email, recordings, recovery-clear, settings, social, tasks, users, whatsapp, woocommerce-webhook, woocommerce); the Vercel function cap of 12 is not exceeded.
- **Secrets scan (regex over tracked files):** no service-role keys, private keys or provider tokens. One pre-existing hit: `check_original_db.mjs` (from commit 60a3b27) hardcodes a Supabase JWT whose decoded role is `anon` (public key class, not a service secret); not introduced by this branch, recommend removing it from the repo. Other match is `api/users.ts` reading env var names only.
- **Companion compatibility (from SECURITY-RELEASE-CANDIDATE-1.md, not exercised here):** the browser smoke does not run the Android companion. Per that doc, #55 is breaking for an unpatched companion (anonymous sendForwardCommand always 401; getForwardStatus without `phone` 401; getGSMCalls session-only); the device-token issue path in the UI was verified with mocks only. Companion patch and rollout remain a live/manual gate.

Servers and browsers started for this run were stopped; the scratch worktree was removed.
