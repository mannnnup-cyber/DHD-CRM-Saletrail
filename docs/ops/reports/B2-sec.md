# B2-rev independent SECURITY review: security-core stack at merged-up tips

Reviewer: Security agent (read-only; no hosted system touched). Date: 2026-12-26.
Reviewed: #49 fix/run-now-session-auth @ d3edf8f598a542c020ec98f5dcb894fac6081c71, #55 feat/device-endpoints @ cd21b95646ec315847cee6adaf125b2d520a7798 (stack: #41 41487b4, #44 e5d7b91, #45 667327b, #47 a7c7db6, #48 d5455a7, #49, #55; #46 cac83ed on #44). Scratch worktree at cd21b95.

## Verdict: PASS (no blocker). One MEDIUM carried item and three LOW/INFO notes below. Owner authorizations unchanged: none given by this review.

## 1. Delta of older reviewed heads vs current tips
- #55: 203bf47..cd21b95 and #49: ad277dc..d3edf8f touch exactly: migration 20261217000100_device_tokens.sql, tests/device-token-auth.test.ts, tests/device-tokens-migration.pg.test.ts, docs, and ONE non-test file: **api/recordings.ts** (handleGetTranscript only).
- That change (the bd8cce9 content merged up from #48): `.single()` replaced by latest-row `.order(generated_at desc nulls last).order(id desc).limit(1).maybeSingle()`; any DB error now returns the generic 500. The ownership check for non-managers sits BEFORE this query and is untouched, so no authorization change. Covered by tests (duplicate call_id keeps ownership). PASS.
- Caveat on the stated baseline: #48 "bd8cce9" is not the #48 branch's own earlier head relative to #49 (bd8cce9 is the recordings commit); bd8cce9..d3edf8f also shows api/crm.ts and src/pages/Settings.tsx, but that is #49's own WP-RUNNOW-01 work, already reviewed at ad277dc; ad277dc..d3edf8f shows no crm.ts/Settings.tsx change. So: no unreviewed api/src non-test change other than the recordings.ts one above.

## 2. End-to-end gating at cd21b95 vs packet B2 claims
- contacts.ts: session required for all actions (editIdentity self-gated owner/manager); manager-only for mergeContacts/migrate/enrichContacts/previewEnrichment/enrichLead. tasks.ts: session. recordings.ts: uploadRecording device token; list/getTranscript session (reps own only); transcribe actions manager-only. email/settings/woocommerce/media actions: authenticateEmail / settingsOwner (owner/manager). woocommerce-webhook: HMAC signature, 503 if unconfigured. recovery-clear: OTP-token based. PASS.
- crm.ts: session required except cron run and analyze. Run = cron proof OR owner/manager session (manager-only if no cron proof); toggleRule manager-only; dismissedBy now from session. PASS.
- whatsapp.ts: device actions (addGSMCall, addWhatsAppCall, getDeviceCommands, ackCommand) via gateWhatsAppDeviceAction; sendForwardCommand always 401 anonymous (managers or phone-bound device token only); getGSMCalls session only (rep filter forced to own phones); getForwardStatus/getInsights token, session, or phone-named anonymous only while not enforcing (counted in logs). Token admin owner-only. Matches packet section 6.
- SSRF: scraper uses safeFetchHtml (api/contacts.ts:487, manager-only action); media proxy uses safeFetchMedia behind mediaActor session and an Evolution-origin check, internal host only via WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION. Guards intact (src/lib/safe-fetch.ts, unchanged by the delta; tests green).
- Legacy key: no new use of SUPABASE_SERVICE_ROLE_KEY as primary. api-auth, device-auth and crm use SUPABASE_SECRET_KEY first with legacy fallback (accepted owner position). api/users.ts still uses the legacy key only, unchanged from master (pre-existing, P0 open item, not new code).
- No secrets found in the diff reviewed (spot scan of tracked changed files; no values reproduced).

## 3. Test runs at cd21b95
- vitest full: 49 files passed, 1 skipped; 1277 tests passed, 25 skipped (the 25 are the real-PostgreSQL device-tokens migration suite, skipped without a PG instance; packet cites 25/25 on PG16 at d5455a7, not re-run here).
- tsc --noEmit: clean. Device/auth tests (device-token-auth, run-now-session-auth, api-auth-gating, spa-api-auth-headers, settings-scope, woocommerce auth) included in the full run, all green. Build not run.
- Count note: packet says 1302 total; here 1277 passed + 25 skipped = 1302. Consistent.

## 4. Device-token flow
- Only SHA-256 hash (+ 8-char prefix) stored; raw token returned once on create; list excludes hash; hash compared with timingSafeEqual; no token/hash/phone logged (test asserts). Tokens phone-bound, cap 200 active, revocation immediate.
- DEVICE_TOKEN_ENFORCE: enforced only if exactly 'true'; unset = log mode (default OFF). Missing token allowed and logged (console.warn) only when not enforcing; present-but-invalid/revoked/mismatched always 401/403 regardless of mode. DB unavailable fails closed (503). PASS.

## Findings (ranked)
1. MEDIUM (known, accepted, packet B1/B3): crm automation run with CRON_SECRET unset and lenient mode returns cronProofOk=true, so `?target=automation&action=run` is anonymously callable (same as before the stack). Mitigation is #56 strict cron / setting CRON_SECRET (owner decision).
2. LOW: `crm?target=analyze` is anonymous at cd21b95 because #46 (cac83ed) is not an ancestor of #55 (it hangs off #44). Packet order lands #46 before #47, so this closes in the merge sequence; verify analyze is gated after the final merge (post-deploy curl).
3. LOW/INFO: while enforcement is OFF, anonymous getInsights/getForwardStatus with a phone parameter stay readable (intentional, logged). Treat as exposure until DEVICE_TOKEN_ENFORCE is turned on after patched companions ship.
4. INFO: api/whatsapp.ts provider webhook POST still has no signature check and api/users.ts still uses legacy service_role key; both pre-existing and outside B2 (packet section 10).
5. INFO: the real-PG migration suite was not executed in this review.

No RLS policy, credential or production state was changed or touched.
