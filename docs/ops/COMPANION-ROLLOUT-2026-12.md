# Companion app rollout: device tokens (2026-12)

Status: planning and checklists only. Written 2026-12-26 from reading code and docs; nothing here was executed.

**The patched branches have NEVER been compiled, unit-tested or run on a device.** Both patch-notes files say so ("No Android SDK here; nothing compiled"). Everything below that says "builds" or "works" is a hypothesis until the owner's build and phone tests in section 3 pass.

Inputs read: `FOLLOPS-WORK-QUEUE.md`, `FOLLOPS-CHECKPOINT.md`, `WP-SEC-06-REMAINING-ANONYMOUS-DEVICE-ENDPOINTS.md`, `PACKET-B2-security-core.md`, `OWNER-DECISIONS-2026-12.md`; companion repos read-only from scratch clones; server code read from `integration/2026-12d` (10d17fe), which carries #55 (cd21b95).

Boundaries (OWNER-DECISIONS D2, PACKET-B2): this document authorizes no merge, deploy, migration, flag, credential change, phone install, customer call, or forwarding test. The companion branches are development branches and must not be merged by an agent (see the CI warning in 1.1).

## 1. Build requirements per app

| Item | dhd-crm-companion | dhd-crm-calllogsync |
|---|---|---|
| Patched branch / head | `feat/device-token-auth` @ 1ad274c | `feat/device-token-auth` @ bfb2436 |
| Master | e9ae1c2 (version bump to 1.1.9) | cc2b643 |
| Stack | Vue 3 + Vite WebView inside Capacitor 8 (`@capacitor/*` ^8.4.0) plus Kotlin native code | Native Kotlin, view binding, WorkManager |
| Package / appId | `com.dhdcrm.companion` | `com.dhdcrm.calllogsync` |
| App version | versionName 1.1.9, versionCode 3 (package.json 1.1.9); the patch changes neither | versionName 1.0.0, versionCode 1; unchanged |
| minSdk / target / compile | 24 / 36 / 36 (`android/variables.gradle`) | 26 / 34 / 34 (`app/build.gradle.kts`) |
| Android Gradle Plugin | 8.13.0 | 8.3.2 (`gradle/libs.versions.toml`) |
| Kotlin | 2.1.0 | 1.9.23 |
| Gradle wrapper | 8.13 | 8.6 |
| JDK | CI uses Temurin 21; local script points at Android Studio's bundled JBR (version not stated). Local JDK: not verified | `jvmTarget` 17; JDK 17 is what AGP 8.3.2 expects. No doc or CI states a JDK: not verified |
| Node / npm | CI uses Node 22 with `npm ci`. Vite ^8.0.12, TypeScript ~6.0.2, vue-tsc ^3.2.8 (lockfile present) | not applicable |
| Android SDK | platform `android-36`, build-tools 35.0.0 (from CI) | platform 34 (QUICK_START.md says API 34). Build-tools version: not verified |
| Token library added by patch | `androidx.security:security-crypto:1.0.0` | `androidx.security:security-crypto:1.1.0-alpha06` (an alpha; the notes say 1.0.0 stable would also work) |
| Existing tests | only the Capacitor example test | only default templates |
| Build commands (from patch notes / CI) | `npm ci && npm run build && npx cap sync android`, then in `android/`: `./gradlew assembleDebug` or `assembleRelease` | `./gradlew assembleDebug` (README mentions a signed release build; exact steps: not verified) |
| CI | `.github/workflows/build-apk.yml` runs only on push to `main`/`master` or manual dispatch | none found |

### 1.1 Signing and release (read before anyone merges or builds a release)
- Companion release: `android/app/build.gradle` has no `signingConfig`. The CI job builds `assembleRelease` (unsigned), then signs with `apksigner` using a keystore decoded from repository secrets (names only: `SIGNING_KEY`, `KEY_ALIAS`, `KEY_STORE_PASSWORD`, `KEY_PASSWORD`). Values are not in this document and were not read.
- **Pushing or merging to `master` runs that workflow, which signs, publishes a GitHub Release, uploads the APK to the project's Supabase storage and calls the CRM `publishVersion` action** (that call is anonymous in the workflow; whether the server gates it: not verified). The patched branch must therefore never be merged to master or its CI dispatched without explicit owner authorization. The workflow is not triggered by pushes to `feat/*` branches.
- Because the version number is unchanged, a patched APK installed over 1.1.9 would be indistinguishable by version from the current build. Before release the owner should decide on a version bump (owner decision, not made here). The CRM's version-reporting use of this number: not verified.
- Observation for the owner (security hygiene, not part of this task): `dhdcrm-release.jks` is tracked in the companion repository (present on master and on the branch). Whether its passwords are strong, and whether the same keystore is the one in the CI secret: not verified. Consider moving it out of the repo and rotating if it is the real signing key. Rotating changes the signature, which blocks in-place updates on phones.
- calllogsync: no signing configuration in the Gradle files and no CI; how its release APK has been signed and distributed: not verified. `isMinifyEnabled = true` for release with a proguard file; whether minification breaks the patched code: not verified.
- Patch-notes drift: calllogsync `PATCH-NOTES-device-token.md` still says "Not pushed", but the branch is on GitHub at bfb2436. The checkpoint's older head numbers (5325e53 / 0c9afde) are superseded by 1ad274c / bfb2436.

### 1.2 Known build risks (from reading, unconfirmed)
- Nothing was compiled, so Kotlin/TypeScript errors are possible in both patches. calllogsync patch changed `connection.apply {}` to `connection.run {}` to make Boolean returns type-check; unverified.
- Companion needs `npm run build` (vue-tsc strict) to pass before `cap sync`; unverified with the patched `.vue`/`.ts` files.
- Android auto-backup could copy prefs; the encrypted token would not decrypt after restore, so the token would have to be pasted again (patch notes, risks).

## 2. Enrollment procedure (owner)

Server side must already be on the new code and migration `20261217000100_device_tokens.sql` applied (separate owner authorizations, PACKET-B2). Behaviour of token endpoints before the table exists: not verified.

Who can issue tokens: **owner only.** The code (`src/lib/device-tokens-admin.ts`) calls `authenticateRequest(req, res, ['owner'])`; managers get 403 and the panel renders nothing for non-owners. This corrects the earlier assumption that owners and managers can both enroll. A manager cannot create or revoke tokens unless the owner changes the code.

Where: the web CRM, **Call Logs page > "Companion connect" > "Phone access tokens"** panel (`DeviceTokensPanel`, rendered inside `CompanionConnect`). It is not under Settings. The companion's own patch notes say "Companion connect > Phone access tokens" too.

Steps per phone:
1. Sign in to the CRM as owner. Open Call Logs, then Companion connect, then Phone access tokens.
2. Enter a **Label** (required, 1 to 80 characters; e.g. "Sales phone 1") and the **Phone** the app uses (required; digits are extracted, **7 to 15 digits**; the Create button stays disabled below 7). The token is bound to exactly those digits; the app's device phone must equal them or calls get 403.
3. Click Create. The full token (`dht_` plus a random string) is **shown once**; copy it immediately. It cannot be retrieved later (only a hash and an 8-character prefix are stored). Do not paste it into chat, email, tickets or screenshots; send it to the phone through a private channel the owner chooses (not specified here).
4. On the phone, in the patched app:
   - companion: Settings screen > "Device token" password-type field > paste > Save. Banner should read "Device token set". Stored in EncryptedSharedPreferences (file `dhd_secure`), separate from `dhd_prefs`.
   - calllogsync: Settings activity > "Device Token" field > Save (format `dht_...`, 20 to 128 characters; invalid format is refused; blank clears). Stored in EncryptedSharedPreferences (`call_log_sync_secure`); an old plaintext token from earlier builds is migrated once and removed.
5. In the panel the token row should show label, prefix, phone and "Never used" until the first call, then "Last used <time>". Record the entry in the inventory (section 4) with the **last 4 digits only**.
6. Revocation: in the same panel click Revoke on the row (owner only). A revoked token returns 401 on the next call; the app then marks it rejected (section 3). To re-enroll a phone, create a new token and paste it; saving a new token clears the rejected state.
7. A cap of 200 active tokens applies (`MAX_ACTIVE_TOKENS`); revoke unused ones first.

The patched apps work without a token (no header sent) while enforcement is off, so enrollment can proceed phone by phone.

## 3. Phone acceptance checklist (REAL-DEVICE tests, NOT DONE)

**None of these has been run. They need real phones and owner scheduling. Agents must not run them.** No real customer calls, no real customer forwarding, and no messages to customers without explicit owner authorization; use owner-controlled test numbers only. Note `Test webhook` in calllogsync sends a TEST call to the real endpoint (pre-existing behaviour per patch notes), so schedule it deliberately.

Prerequisite: server on #55 code, migration applied, `DEVICE_TOKEN_ENFORCE` unset, one token created for the phone under test, device phone digits equal the token's bound digits. Server logs readable by the owner (Vercel). Mark each with date, tester and build version.

### 3.0 Install and token storage
- [ ] Patched APK installs over / next to the current build on the test phone. Expected: opens, no crash. (NOT DONE)
- [ ] Paste token, Save. Expected: "Device token set" (companion) or accepted without error (calllogsync). (NOT DONE)
- [ ] `adb shell run-as <package> cat shared_prefs/<plain prefs>.xml` shows no token; the secure prefs file is not readable text (needs a debug build). Expected: token absent from plain prefs. (NOT DONE)

### 3.1 Per-endpoint checks (each with a valid, matching token)
| # | Check | Expected | Done |
|---|---|---|---|
| 1 | Call log sync: make or receive a call on the test phone, trigger sync (companion native `SyncWorker` / WebView `useCallSync`; calllogsync worker or manual sync) | `addGSMCall` 200; the call appears in CRM Call Logs; log has no `[device-auth] unauthenticated device call` line | [ ] NOT DONE |
| 2 | WhatsApp call (companion only): place or receive a WhatsApp call on the test phone | `addWhatsAppCall` 200; entry appears in CRM; no unauthenticated log line | [ ] NOT DONE |
| 3 | Device commands and ack (companion only): create a harmless test command for the phone from the CRM | `getDeviceCommands` returns it; `ackCommand` 200; command shows acknowledged; ack for another phone's command would be 403 | [ ] NOT DONE |
| 4 | Recording upload (companion only): record a test call between owner-controlled numbers, let upload run | `uploadRecording` 200 via native worker or WebView path; recording visible in CRM. File kept on device if upload fails | [ ] NOT DONE |
| 5 | Forwarding status: open the forwarding screen | `getForwardStatus` sends `phone=<digits>` and the token, 200; only this phone's entry returned | [ ] NOT DONE |
| 6 | Forward command: use an owner-controlled target number and only with explicit owner authorization to change the phone's forwarding | `sendForwardCommand` 200 with token; invalid target (not 7 to 15 digits, optional +) rejected 400. NOT to be run against customer lines | [ ] NOT DONE, needs explicit owner authorization |
| 7 | Insights: open the insights tab | `getInsights&phone=` 200 with token | [ ] NOT DONE |
| 8 | Token usage visible: Phone access tokens panel | row shows "Last used <time>" (updates throttled to once a minute) | [ ] NOT DONE |

### 3.2 Failure behaviour
| # | Scenario | Expected (per patch notes and server code) | Done |
|---|---|---|---|
| 9 | **Revoked token (401):** revoke the test token in the panel, then trigger any call | Server 401 "Invalid device credential". App flags the token **rejected**, shows "Device token rejected", workers/uploads stop with **no retry loop**; recordings stay on the device; after the flag is set the app sends **no request** until a new token is saved. Then paste a new token: calls resume | [ ] NOT DONE |
| 10 | **Wrong or malformed token (401):** paste a `dht_` string that does not exist | same as 9, one request only | [ ] NOT DONE |
| 11 | **Token bound to another phone (403):** token for phone A in the app whose device phone is B | Server 403 "Device credential is not valid for this device". Companion shows "Device token is not bound to this phone number..." and does **not** flag the token rejected; no retry. (How calllogsync treats 403: not verified, the notes only describe 401.) | [ ] NOT DONE |
| 12 | No token set, enforcement off | `addGSMCall`, `addWhatsAppCall`, commands, recording, `getForwardStatus`/`getInsights` (with phone) still succeed and are counted in logs; `sendForwardCommand` returns **401** | [ ] NOT DONE |
| 13 | 503 from server (auth temporarily unavailable) | generic handling, token not flagged rejected (companion: "existing generic handling"; exact behaviour: not verified) | [ ] NOT DONE |

### 3.3 Sign-off
Owner signs each device in section 4 only after rows 1 to 12 pass for that app on that phone. Date and tester: ______ (blank).

## 4. Device inventory (template, intentionally EMPTY)

Do not fill with guesses. Record phone numbers as last 4 digits only; never store tokens, full numbers or the token hash here.

| Staff name | Phone number (last 4 only) | Device model | App versions installed (companion / calllogsync) | Token created date | Token label | Enrolled (Y/N) | Last verified date |
|---|---|---|---|---|---|---|---|
| | | | | | | | |
| | | | | | | | |
| | | | | | | | |

Which phones exist, which apps each runs, and which app instance owns call logging per phone: not verified (not in the repo). Running both apps on one phone could double-log calls through `addGSMCall`; whether that is the case: not verified.

## 5. Enforcement sequence

1. Server code (#55 stack) and the device_tokens migration deployed under their own owner authorizations. Know that **#55 breaks old companion builds on four endpoints even with `DEVICE_TOKEN_ENFORCE` off** (PACKET-B2 section 6): `sendForwardCommand` is always 401 anonymously; `getForwardStatus` without a `phone` parameter is 401; `getGSMCalls` is session-only (old companions that read call logs through it lose that); `getInsights` is 401 without a phone parameter. Plan the phone updates to land at or before the #55 merge, or accept that forwarding control, status and insights in old builds stop working. (For the exact per-endpoint list consult PACKET-B2 section 6; where this document and the packet differ, the packet wins.)
2. Build the patched apps and pass section 3 on one test phone first.
3. **Update every phone first**, one at a time: install, create and paste its token, verify with section 3, record in section 4. Phones left on old builds keep working for the five original device actions only while enforcement is off.
4. Watch server logs for a full cycle (the notes use 15/60 minutes) for `[device-auth] unauthenticated device call`; zero lines from any phone is the gate. How the owner reads these logs: not verified (Vercel log search is assumed).
5. Only then **consider** `DEVICE_TOKEN_ENFORCE=true`. This is an **owner decision requiring separate explicit authorization**, and the sentence must state that every phone runs the patched companion (PACKET-B2). Exactly the string `true` enables it. With it on, unenrolled or old phones get 401 immediately on the device actions and on tokenless `getForwardStatus`/`getInsights`.
6. After enabling, re-run rows 1, 9 and 12 on a test phone and watch logs; keep section 6 ready.

## 6. Rollback

- Stop enforcement: unset `DEVICE_TOKEN_ENFORCE` (or set it to anything other than `true`) in Vercel Production and redeploy. Tokenless device calls are allowed again (log-only). This is an environment change and needs owner authorization like the set.
- Revoke one token (lost or suspect phone): owner, Call Logs > Companion connect > Phone access tokens > Revoke. Immediate; the phone's calls get 401 and it must be re-enrolled with a new token.
- A phone with a bad build: reinstall the previous APK. Old APKs work for the original device actions while enforcement is off, but **not** for the four #55 endpoints unless #55 is reverted (PACKET-B2: reverting #55 re-opens the four anonymous endpoints).
- Whole-stack rollback is a git revert, top of stack first (#55, #49, #48, ...), per PACKET-B2 section 7. The `device_tokens` table drop is emergency-only, owner-approved only, and destroys issued tokens; it never touches contacts, deals, chats, settings or integrations.
- Token revocation and enforcement changes never delete call logs or recordings.

## 7. Endpoints each app calls and token coverage

Base: the CRM's `/api/whatsapp?action=...` (and `/api/recordings?action=uploadRecording`). Token = `Authorization: Bearer dht_...` as sent by the patched apps (header only, never in a URL).

| Action | Companion | calllogsync | Patched app sends token | Server check (#48 + #55, integration/2026-12d) |
|---|---|---|---|---|
| `addGSMCall` | yes (native sync, WebView sync) | yes (worker, manual sync, webhook test) | yes | token verified; bad/revoked 401 always; none allowed unless enforce; token phone must equal body `phone`, else 403 |
| `addWhatsAppCall` | yes | no | yes | same; bound to body `devicePhone` |
| `getDeviceCommands` | yes | no | yes | same; bound to query `phone` |
| `ackCommand` | yes | no | yes | same; bound to the command's stored phone |
| `uploadRecording` (`/api/recordings`) | yes (native worker, WebView) | no | yes | device-facing per `api/recordings.ts` header comment; the exact gating code was not re-read here: not verified beyond that |
| `sendForwardCommand` | yes | no | yes | session (owner/manager) or device token bound to `devicePhone`; anonymous always 401, even with enforcement off; target validated (`+` optional, 7 to 15 digits) |
| `getForwardStatus` | yes | no | yes (and now sends `phone`) | device token bound to `phone`, or session; tokenless allowed only with `phone` and enforcement off; response filtered to that phone |
| `getInsights` | yes | no | yes | same binding on `phone`; tokenless only with `phone` and enforcement off |
| `checkVersion` | yes | no | **no** (deliberately) | anonymous; not covered by tokens |
| `getGSMCalls` | not called by the companion apps found | no | not applicable | web only: session required, no token path; reps limited to their own phone |
| Token admin (`deviceTokenCreate`/`List`/`Revoke`) | no (web CRM only) | no | not applicable | owner session only |
| `publishVersion` | not called by the app (called by companion CI) | no | no | gating: not verified |

Anything not listed above that either app calls: none found by grep of `action=` strings in the companion source; calllogsync only calls the configured webhook (`addGSMCall`) per its patch notes. Other calls through the Capacitor/Android layers: not verified.

## 8. Open items for the owner
- Schedule the build on a machine with the Android SDK, then the section 3 tests on a test phone.
- Decide version bump, signing approach and whether the committed keystore should be rotated and removed from the repo.
- Provide the real device list (section 4) and decide who may issue forwarding commands and the target-number policy (open in PACKET-B2; no denylist invented).
- Decide if managers should be allowed to enroll tokens (currently owner only).
- Enforcement authorization (section 5 step 5) is separate and not requested here.
