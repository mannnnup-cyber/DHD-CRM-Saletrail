# A5 independent QA: integration/2026-12d @ 6c6671a921b1f2657e227ef1e336fd6117b7e6fe (base master e0c4c55)

Verdict: **PASS with findings** (no blocker for a dev integration candidate; 1 MEDIUM test gap and 1 MEDIUM carried-over security note should be tracked before any release). Read-only review in scratch worktree /var/tmp/a5qa (removed-able). Security review of the combined gate was NOT performed by QA; api/crm.ts and api/whatsapp.ts remain flagged for the Security agent.

## Verification
- Ancestry: 34fe890, 47aec2d, 08acb3b, cd21b95, d3edf8f, d5455a7, cac83ed, 62ed97b, 11c27a0, b64fa02, 20cf518, 9a04ce8, 5b0594f, 2e62b79 are all ancestors of the head. #42 e4a2cd1 is NOT an ancestor (correct, excluded).
- tsc --noEmit: clean. Full vitest: 71 files passed / 5 skipped, 1589 passed, 110 skipped (matches). `npm run build`: ok. Non-test api/*.ts count: 12.
- No conflict markers in the tree. git diff --check: whitespace only (src/lib/contacts/fake-contacts.ts EOF, identity-country.test.ts:57, tests/publishing-handler.test.ts:17), cosmetic.
- Lost-hunk check: for each PR, every line the PR added to a code/test file was looked up in the integration file. Missing lines only in: api/crm.ts (#49 open-analyze exemption, #46 old managerOnly expr, #39 in-handler lenient check; all intentionally superseded by the combined gate), tests/api-auth-gating.test.ts (#49 "OPEN P0" analyze entries, superseded by #46 manager matrix), tests/crm-automation-auth.test.ts (#39 expectations, deliberately changed), tests/settings-scope and spa-api-auth-headers (2-3 lines each, #46 wording/ordering; tests pass). The 1-line "absent" hits in tests/social-runtime.test.ts and tests/provider-redaction-runtime.test.ts are the `sources` array lines; the merged arrays were inspected and are the exact union of both sides (publishing/*, attribution/report+index, ai-drafts/*, safe-fetch). No silent loss found. No duplicated headings found in docs.
- Merged gate (api/crm.ts 510-528) reads as documented: cron proof OK passes (automation run only); else session required; manager for toggleRule, automation run, every analyze action except getMetrics. Warn restored.

## Findings (ranked)
1. MEDIUM, test gap (mutation survives): `tests/crm-automation-auth.test.ts` "other automation actions are not unlocked by cron proof" sends NO cron proof at all (headers {}), so it only proves an unauthenticated caller gets 401, not that a valid proof cannot unlock other actions. Mutations that widen the gate both left 267/267 api-auth-gating + crm-automation-auth tests green: (a) `cronProofOk = (isCronRun || analyze/analyzeCall) && verifyCron(...)`; (b) `cronProofOk = verifyCron(...)` (cron proof accepted for ANY crm target/action). The gating matrix has `cron` kind entries only for the run action. Control mutation (removing the analyze manager rule) correctly failed 3 tests. Recommend adding a test: valid Bearer CRON_SECRET + no session on a non-run action (analyze/analyzeCall, automation/toggleRule, a plain read) must be 401. The weaker `toMatchObject({success:false})` replacing `toEqual({error:'Unauthorized'})` is acceptable but looser.
2. MEDIUM, carried-over security: gate uses verifyCron mode 'lenient'. With CRON_SECRET unset, verifyCron returns ok, so automation&action=run is callable with no credentials (only a console warning). This is the documented transitional behavior (#39) and is why #42 strict is deferred, but it must not ship unless CRON_SECRET is confirmed set in production. Needs Security sign-off.
3. LOW: docs and test whitespace nits listed above; INTEGRATION-CANDIDATE doc states tsc/vitest/build claims, all reproduced.
4. INFO: Mocked browser smoke (A5d) and real-PG migration chain not re-run by this review.

## Feature flags (merged tree) - all default OFF
- DEVICE_TOKEN_ENFORCE: enforce only if === 'true' (src/lib/device-auth.ts:23), else log mode.
- WA_RECEIPTS_ENABLED: active only if === '1' (api/whatsapp.ts:193).
- AUTOMATION_CLAIMS_ENABLED: === 'true' (src/lib/automation/state.ts:81).
- FOLLOPS_AI_DRAFTS_ENABLED: === 'true' (src/lib/ai-drafts/config.ts).
- SOCIAL_PUBLISHING_WRITES_ENABLED: writes blocked unless === 'true' (src/lib/publishing/commands.ts).
- SOCIAL_AI_ENABLED: 503 unless === 'true' (src/lib/publishing/ai.ts).
- WHATSAPP_MEDIA_ALLOW_INTERNAL_EVOLUTION: true only if === 'true' (api/whatsapp.ts:886).
- WHATSAPP_LABEL_WRITES_ENABLED: === 'true' (phone-labels-server.ts:24); .env.example sets false.
No vercel.json/.env.example entry enables any of them.
