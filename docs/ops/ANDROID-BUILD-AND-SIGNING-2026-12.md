# Android build, signing and rotation preparation (2026-12)

Written 2026-12-31/2027-01-01 from scratch clones (deleted afterwards) of `dhd-crm-companion` `feat/device-token-auth` @1ad274c (master e9ae1c2) and `dhd-crm-calllogsync` `feat/device-token-auth` @bfb2436 (master cc2b643). Preparation only: nothing was published, signed with a real key, installed, pushed to the companion repos or run in CI. Anything marked "not verified" was not checked.

Note on `docs/ops/COMPANION-ROLLOUT-2026-12.md`: this document adds to it and corrects nothing except where stated.

## 1. Build attempt

### 1.1 Toolchain required (from the repos)
| | companion | calllogsync |
|---|---|---|
| Gradle | wrapper 8.13 (`services.gradle.org/distributions/gradle-8.13-bin.zip`) | wrapper properties say 8.6, **but `gradle/wrapper/gradle-wrapper.jar` is not committed** |
| AGP / Kotlin | 8.13.0 / 2.1.0 | 8.3.2 / 1.9.23 |
| compileSdk / target / min | 36 / 36 / 24 | 34 / 34 / 26 |
| JDK | CI: Temurin 21 (AGP 8.13 needs 17+) | jvmTarget 17; AGP 8.3.2 needs 17+ (any JDK 17 or 21 runs it) |
| Build-tools | 35.0.0 (CI) | not stated; AGP default (not verified) |
| Other | Node 22, `npm ci`, `npm run build`, `npx cap sync android` | none |
| Repos | google(), mavenCentral() | google(), mavenCentral(), gradlePluginPortal() |

Sandbox has JDK 21.0.13, Gradle 8.14.3 (system), Node 22.23.5, keytool. It has **no Android SDK, no sdkmanager, no apksigner, no build-tools**.

### 1.2 Can the sandbox obtain the rest? No. Hosts refused by the egress proxy (HTTP 403 on CONNECT, "this session's network settings don't allow this host")
- `services.gradle.org` (Gradle wrapper distribution)
- `repo.maven.apache.org` (Maven Central)
- `dl.google.com` (Android SDK command-line tools, SDK packages, Google Maven mirror path)
- `maven.google.com` (Google Maven: AGP, AndroidX)
- `plugins.gradle.org` (Gradle plugin portal)
- `registry.npmjs.org` is allowed (npm works). Git clones of the companion repos over HTTPS and `gh repo clone`/REST releases were also refused or 404; the session's attached local copies were used instead. No TLS verification was disabled and no workaround was attempted.

### 1.3 Results
| App | Step | Result | Evidence |
|---|---|---|---|
| companion | `./gradlew assembleDebug` | **BLOCKED** | wrapper cannot download Gradle 8.13: `services.gradle.org` refused (stack trace in `Install.forceFetch`). Nothing after that step ran |
| companion | web layer `npm ci && npm run build` (`vue-tsc -b && vite build`) | **PASS** | 139 packages installed; vue-tsc clean; vite built 27 modules, `dist/assets/index-*.js` 260 kB. One rollup warning (`INEFFECTIVE_DYNAMIC_IMPORT` for `@capacitor/core`, harmless). This is the first compile evidence for the patched `.vue`/`.ts` files |
| companion | Kotlin compile, `assembleDebug` APK, `cap sync` | **BLOCKED** (not attempted beyond the wrapper; no SDK, no AGP) | as above |
| companion | JVM unit tests | **none exist** (only the template `ExampleUnitTest.java`); and Gradle cannot run anyway | BLOCKED |
| calllogsync | `./gradlew assembleDebug` | **FAIL (repo defect, before the network is even reached)** | `gradlew` cannot start: `gradle-wrapper.jar` is not tracked ("Could not find or load main class"). |
| calllogsync | `gradle assembleDebug` with the sandbox's Gradle 8.14.3 | **BLOCKED** | plugin `com.android.application:8.3.2` not resolvable: google, Maven Central, plugin portal all refused |
| calllogsync | JVM unit tests | none exist (default templates only) | BLOCKED |

### 1.4 Static findings for calllogsync that will likely fail a real build (read from the file list, **not verified by a build**)
1. No `gradle-wrapper.jar` (verified: build cannot start with `./gradlew`).
2. No `gradle.properties`, so `android.useAndroidX=true` is absent; AGP 8 with AndroidX dependencies normally refuses to build without it.
3. The manifest references `@mipmap/ic_launcher` and `@mipmap/ic_launcher_round`, but `app/src/main/res` contains only `layout` and `values`: resource linking would fail.
4. A stray second `AndroidManifest.xml` at the repo root (with `package=` attribute) that AGP does not use.
5. release uses `isMinifyEnabled = true`; the proguard rules were not reviewed for the new security-crypto code (not verified).
This means the rollout doc's "builds" hypothesis is weaker for calllogsync than for the companion; treat calllogsync as "needs repo fixes first" until a build proves otherwise. `androidx.security:security-crypto:1.1.0-alpha06` is an alpha.

### 1.5 What a development-only CI workflow could do instead (proposal, docs only; NOT added to any repo)
Reason: GitHub-hosted runners can reach Gradle, Maven, Google hosts and the SDK. It must live on a dev branch, use no secrets, sign only with AGP's auto-generated debug key, publish nothing. The existing `build-apk.yml` must not be used for this (it signs, releases, uploads to Supabase and calls `publishVersion` on push to master).

```yaml
# PROPOSAL ONLY (docs). Would be added by the owner on a dev branch such as feat/device-token-auth.
name: Debug build (dev only, no secrets)
on:
  workflow_dispatch:
  pull_request:
    branches: [ 'feat/**' ]        # PRs targeting dev branches only; never master/main
permissions:
  contents: read                    # no write, no id-token, no secrets referenced anywhere
jobs:
  companion-debug:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '22', cache: npm }
      - run: npm ci && npm run build && npx cap sync android
      - uses: actions/setup-java@v4
        with: { distribution: temurin, java-version: '21' }
      - uses: android-actions/setup-android@v3
        with: { packages: 'build-tools;35.0.0 platforms;android-36' }
      - working-directory: android
        run: ./gradlew testDebugUnitTest assembleDebug --no-daemon     # debug variant only
      - uses: actions/upload-artifact@v4
        with: { name: companion-debug-apk, path: android/app/build/outputs/apk/debug/*.apk, retention-days: 3 }
```
For calllogsync the same shape works only after fixes 1-3 in 1.4 (or with `gradle/actions/setup-gradle@v4` and `gradle-version: 8.6` instead of the wrapper). Caveat: a debug APK is signed with a different (debug) certificate than production, so it cannot be installed over a production install (see 3.1); test on a dedicated phone or after uninstalling.

## 2. Keystore investigation (non-secret facts only)
`dhdcrm-release.jks` is tracked in the companion repo (on master and the branch; in the last known commit e9ae1c2, 2026-06-27; full history not available: the local copy is shallow).

**Password status:** the keystore password, key alias and key password are documented **in plaintext in the repo's `RELEASE.md`** (lines 66-99, section "APK Signing - Keystore Details", including `gh secret set` examples). The store and key passwords are the same, low-entropy value. That documented value was used once with `keytool -list -v` on a scratch copy; no other password was tried. The value is deliberately not reproduced here.

Facts from `keytool -list -v` (public information):
| Fact | Value |
|---|---|
| Keystore type | PKCS12 (provider SUN), 1 entry, PrivateKeyEntry |
| Alias | `dhdcrm` |
| Subject = issuer (self-signed) | `CN=DHD CRM, OU=Mobile, O=DHD, L=Kingston, ST=Jamaica, C=JM` |
| Serial | 99eb387275702642 |
| Created | 2026-06-11 |
| Validity | 2026-06-11 to 2053-10-27 |
| Key / signature | RSA 2048, SHA384withRSA |
| Certificate SHA-256 | `F8:F2:8C:42:19:C2:2A:11:85:A8:A3:E7:00:D7:31:98:01:44:9A:C1:21:EB:A8:9D:7A:B2:53:26:08:E6:B3:05` |
| Certificate SHA-1 | `69:7C:1E:B9:0D:77:A8:9E:8B:60:1E:E9:9D:4D:1B:1C:82:7E:40:8C` (as printed by keytool; compare by SHA-256) |

### 2.1 Is it the production signing key, and do installed apps use it?
- Evidence that it is the production key: `RELEASE.md` says it "is used to sign every release" and that the CI secret `SIGNING_KEY` is the base64 of this very file; CI signs with `KEY_ALIAS`, `KEY_STORE_PASSWORD`, `KEY_PASSWORD` matching these documented values. A keystore created 2026-06-11 and a companion 1.1.9 bump on 2026-06-27 are consistent with it. **Not verified:** that the secret's content equals this file (secret values unreadable; `gh` could not see the repo's secrets or releases: REST returned 404), and that phones' installed APKs carry this certificate.
- Published release assets: **not accessible** (`gh api .../releases` returned 404 for both repos in this session), so no APK certificate could be compared. The owner can verify in one minute: `apksigner verify --print-certs DHD-CRM-Companion-v1.1.9.apk` (or `keytool -printcert -jarfile`) and compare the SHA-256 above. Verdict: **not verified**.
- A `debug` or other key could have signed earlier sideloaded builds (especially calllogsync, see below): not verified.

### 2.2 What CI does on push to master (`.github/workflows/build-apk.yml`; triggers: push to `main`/`master`, and `workflow_dispatch`)
1. checkout, Node 22, `npm ci`, `npm run build`, `npx cap sync android`, JDK 21, Android SDK.
2. `./gradlew assembleRelease` (unsigned), then decode keystore from a secret, zipalign, **sign with apksigner**, verify.
3. upload the signed APK as a workflow artifact (30 days).
4. **Publish a GitHub Release** `v<package.json version>` via `softprops/action-gh-release` (make_latest).
5. **Upload the APK to Supabase Storage** bucket `releases` (`x-upsert: true`, file name from the tag).
6. **POST the CRM `publishVersion`** action with version and download URL (anonymous request, `|| true`).
Secrets used (names only): `SIGNING_KEY`, `KEY_ALIAS`, `KEY_STORE_PASSWORD`, `KEY_PASSWORD`, `SUPABASE_SERVICE_KEY`; plus the built-in `GITHUB_TOKEN` (permission `contents: write`). No signing secrets are needed for any step on the dev branch, and the branch does not trigger this workflow.
Observations: the signing passwords are passed on the apksigner command line; `versionName/versionCode` are hard-coded in `android/app/build.gradle` (1.1.9 / 3) while the tag and release come from `package.json`, so the two can drift and **CI never bumps `versionCode`**. calllogsync has no CI and no signing config: how it was signed and distributed is **not verified**.

### 2.3 Distribution channel found in code
Companion: manual sideload of the signed APK. `App.vue` calls `checkVersion` on the CRM (and reads `updateAvailable/latestVersion/downloadUrl` piggy-backed on sync responses); "Install update" opens the URL in the external browser (`window.open(..., '_system')`); the URL is the Supabase public `releases` bucket file, falling back to the GitHub "releases/latest" page. The manifest requests `REQUEST_INSTALL_PACKAGES`. No Play Store evidence: **Play distribution is not verified and not assumed**. calllogsync: not verified.

## 3. Rotation and distribution research

### 3.1 Can an in-place update survive a signing key change? Partly, with conditions
- Android normally allows an update only if the certificate matches ("The system allows the update if the certificates match", https://developer.android.com/studio/publish/app-signing).
- APK Signature Scheme v3 adds **proof-of-rotation**: a lineage of old-to-new certificates stored in the signing block, so an APK signed with the new key plus lineage can be accepted over an install signed with the old key (https://source.android.com/docs/security/features/apksigning/v3; https://developer.android.com/about/versions/pie/android-9.0). The AOSP page does not state the install-time behaviour in one sentence; the guarantee is the design of the lineage. **Not verified on a device.**
- Limits: rotation is honoured by Android 9 (API 28) and higher; "Devices running Android 8.1 (API level 27) or lower don't support changing the signing certificate" and for `minSdk` 27 or lower you should also use the old certificate. The AOSP page says rotation is not recommended for Android 12 and earlier; `apksigner` docs: rotated keys are "supported on devices that run Android 13 (API level 33) or higher" by default (v3.1 block), and `--rotation-min-sdk-version 28` is needed for Android 9 to 12L (https://developer.android.com/studio/command-line/apksigner). Companion `minSdk` is 24, calllogsync 26: phones on Android 7 to 8.1 cannot take a rotation and would need uninstall. Phone Android versions in use: **not verified**.
- Tooling: `apksigner rotate --out lineage --old-signer --ks old.jks --new-signer --ks new.jks`, then `apksigner sign --ks old.jks --next-signer --ks new.jks --lineage lineage ... --rotation-min-sdk-version 28`. Needs build-tools with apksigner (not available in this sandbox), the **old keystore** and its password, and a new keystore. The lineage must be kept permanently and reused at every later rotation.
- Play App Signing "key upgrade" exists only if the app is on Google Play with Play App Signing; no evidence here that it is (3.4). Without Play, a lost or compromised key means losing the ability to update in place ("if you lose your app's signing key, you lose the ability to update your app").
- If rotation is unsuitable (old Android, or the old key is unavailable): the phone must **uninstall then install** the new build. **Uninstalling deletes app-private data** (general Android behaviour, not separately fetched). Android Auto Backup may restore some data after reinstall ("Data is restored whenever the app is installed", https://developer.android.com/identity/data/autobackup), but both apps set `allowBackup="true"` with no custom rules and the encrypted token cannot be decrypted after restore (Keystore-bound; per patch notes), so **do not rely on backup**.
- Also: changing the key is a security decision. Because the current passwords are documented in the repo, anyone with repo read access could sign a malicious "update" that phones would accept. That is the reason to rotate; the cost is the above.

### 3.2 Local data on the phones (from code) and how to preserve it
Companion (`com.dhdcrm.companion`):
- `SharedPreferences dhd_prefs`: `webhook_url`, `device_phone`, `auto_record`, `bg_sync`, `last_sync_bg` (sync watermark: calls older than this are not re-sent).
- `EncryptedSharedPreferences dhd_secure`: the device token and rejected flag (Keystore-bound; lost on uninstall).
- WebView `localStorage`: `dhd_webhook_url`, `dhd_device_phone`, `dhd_last_sync`, `dhd_total_synced`, `dhd_autorecord`, `dhd_bgsync`, `dhd_call_target`, `dhd_onboarding_done`, `dhd_notif_access_granted`, cached forwarding status `fwd_status_<digits>`.
- **Unsynchronised records:** call recordings waiting for upload in `filesDir/recordings/*.m4a` (deleted only after a successful upload; kept on failure) plus the WorkManager queue (its own SQLite database under the app data) of pending upload and sync jobs. No Room database in this app. The call log itself lives in the system call log, not in the app, and is re-read from the `last_sync_bg` watermark, so an uninstall that resets the watermark to 0 will re-send the whole call log: expect server-side duplicate handling (not verified).
calllogsync (`com.dhdcrm.calllogsync`): `call_log_sync_prefs` (`webhook_url`, `device_phone`, `sync_interval`, `last_sync_time`, `last_sync_status`, `device_id`) and `call_log_sync_secure` (token, rejected flag); WorkManager periodic job. No Room, no local queue of unsent calls found (calls are read from the system log at sync time).

Preservation steps (owner): before any uninstall, (a) in each app, note webhook URL, phone digits and toggles (screenshots without the token); (b) open the companion Recordings screen and let uploads finish on Wi-Fi, confirm none are pending (the `recordings` folder is empty); (c) if pending recordings remain, copy them off the phone (USB file transfer is not possible for private app storage; a debug build with `adb run-as` or the in-app export, if any, would be needed: **no export feature found**) or delay the uninstall until uploaded; (d) issue a fresh token after reinstall (the old token cannot be recovered; the owner can revoke the old one); (e) after reinstall, expect a one-time re-send of the call log.

### 3.3 Versioning
`versionCode` must strictly increase for an update to install (companion is 3, calllogsync 1). The patch changes neither. Use at least companion `versionCode 4` with a new `versionName`, and keep `package.json`, `build.gradle` versionName and the tag in step (CI does not bump versionCode). Android rejects a lower versionCode as a downgrade; a same-version install over itself needs `adb install -r -d` or an uninstall. The CRM's `checkVersion` compares `versionName` strings (how exactly: not verified).

### 3.4 Secure, owner-controlled distribution options (no assumption about the current one)
1. Keep sideloading, but move the APK out of a public bucket: Supabase `releases` is publicly readable per the URL shape; a private bucket with signed, short-lived URLs issued by the CRM to authenticated staff would reduce exposure (owner decision; CRM change not designed here).
2. Google Play **internal testing** or a **managed Google Play private app** (needs a developer account; enables Play App Signing and key upgrade; the upload key then differs from the signing key). First upload of an app already sideloaded under another key cannot become an update; Play requires its own signing arrangement (not verified in detail).
3. MDM / enterprise distribution if the business uses one (none found in the repos).
4. Always publish the SHA-256 of each APK and of the signing certificate out of band (for example in the owner's password manager) and have staff compare after install.

## 4. OWNER-CONTROLLED ROTATION AND INSTALLATION PROCEDURE (nothing here was executed)
Only the owner performs these steps. Agents must not run them.
1. Decide whether to rotate at all. If the repo is private and only the owner can read it, the documented password may be an acceptable risk for now; if anyone else has or had access, plan rotation. Decide whether distribution stays sideload or moves to Play (3.4).
2. Inventory phones: device, Android version (Settings > About), installed app versions, whether each app is installed, and what certificate signs each install. For a phone with adb or a backup APK: `apksigner verify --print-certs` against the APK file, compare with the SHA-256 in section 2. Fill in the rollout doc section 4 inventory (last 4 digits only).
3. Stop the risk growing first (independent of rotation): move the keystore and the RELEASE.md passwords out of the repo (keep an offline, encrypted, backed-up copy: losing it means no updates), and remove the plaintext passwords from documentation. Note that they remain in git history.
4. On a build machine you control (not the sandbox): install JDK 21, Android SDK platform 36 and build-tools 35.0.0 (and API 34 for calllogsync), then build the **debug** variant of each patched branch and run it on a dedicated test phone that has no production install; complete rollout doc section 3.
5. Generate the new keystore locally (`keytool -genkeypair -keyalg RSA -keysize 4096 ...`), with a strong random password stored only in the owner's password manager; back it up offline in two places. Do not commit it.
6. Create the lineage (old key to new key) with `apksigner rotate`, keeping the lineage file with the keystore backups.
7. Bump versions: companion `versionCode` 4 or higher, new `versionName`; calllogsync after its repo fixes (1.4).
8. Build the release APK from the approved branch, sign with `apksigner sign --ks old --next-signer --ks new --lineage lineage --rotation-min-sdk-version 28`, and verify with `apksigner verify --print-certs -v` (expect v3 with a lineage). Record the APK SHA-256.
9. Test the upgrade on a spare phone that has the **current production APK installed** (Android 9 or higher): install the new APK over it (`adb install -r` or the file). Expected: update succeeds, settings and token remain. If a phone on Android 7 to 8.1 is involved, expect "signatures do not match" and plan uninstall for it. Record results. **This has not been tested.**
10. Update CI secrets only on the owner's decision (`SIGNING_KEY` etc., names listed in 2.2) and only after changing the workflow to support the lineage; until then do not merge the patched branches to master (CI would sign with whatever the secrets contain and publish).
11. Roll out phone by phone: preserve data (3.2), install, paste a fresh device token (rollout doc section 2), verify (rollout doc section 3), inventory.
12. Phones that cannot update in place: follow 3.2 preservation, uninstall, install the new APK, set webhook URL and phone, paste a new token, confirm the first sync and recording upload.
13. Revoke old device tokens for replaced phones; only then consider `DEVICE_TOKEN_ENFORCE` (rollout doc section 5).
14. Keep the old keystore until all phones have taken the rotated build; retire it after, and record the certificate SHA-256 of both keys.

## 5. Compatibility test plan against #55 (isolated environment, NOT RUN)
Environment: the integration branch (candidate `integration/2026-12d` or `12e`, which include #55) run locally (`vercel dev` or the repo's test server) against a **throwaway local PostgreSQL** seeded with the migrations (device_tokens migration included) and a Supabase-compatible or mock layer, with `DEVICE_TOKEN_ENFORCE` unset, then again set to `true`. Phones or an emulator point the webhook URL at the test host over HTTPS or allow cleartext only for the test (`network_security_config.xml` governs this: not verified). Use owner-test numbers only. Create one token bound to the test phone digits via the owner panel.

Requests the apps make (from code). Bodies are JSON unless noted; "token" means `Authorization: Bearer dht_...`.
| Endpoint | Companion | calllogsync | Request |
|---|---|---|---|
| `addGSMCall` | native `SyncWorker` (hourly), WebView `useCallSync` | worker, manual sync, Test webhook | POST `/api/whatsapp?action=addGSMCall`; companion body `{calls:[{phoneNumber,callType,duration_seconds,timestamp}],device,phone,app_version,sim_count,android_version,device_brand}`; calllogsync `{calls:[...],device,phone}` plus `Device-Name` header |
| `addWhatsAppCall` | `WhatsAppCallListener` | no | POST `...?action=addWhatsAppCall` `{callerName,callType,durationSeconds,timestamp,devicePhone,source}` |
| `getDeviceCommands` | `CommandWorker` (15 min) | no | GET `...?action=getDeviceCommands&phone=<digits>` |
| `ackCommand` | `CommandWorker` | no | POST `...?action=ackCommand` `{commandId,status,resultMessage}` |
| `uploadRecording` | native worker and WebView | no | POST multipart `/api/recordings?action=uploadRecording` fields `file, filename, phone_number, timestamp_ms, device_phone, duration_ms, size_bytes` |
| `sendForwardCommand` | Settings screen | no | POST `...?action=sendForwardCommand` `{command,targetNumber,sim,devicePhone}` |
| `getForwardStatus` | Forwarding screen | no | GET `...?action=getForwardStatus&phone=<digits>` (patched); the **old build sends no `phone`** (and a relative URL) |
| `getInsights` | Insights tab | no | GET `...?action=getInsights&phone=<digits>` (old build also sent phone, without a token) |
| `checkVersion` | launch, manual check | no | GET `...?action=checkVersion&current=<versionName>`, never a token |

Expected status per build (from rollout doc sections 5 and 7 and PACKET-B2; the server-side behaviour is **not re-verified here**):
| Request | Old build (no token), enforce OFF | Old build, enforce ON | New build + valid matching token | New build, revoked/garbage token | New build, token for other phone |
|---|---|---|---|---|---|
| addGSMCall | 200 (logs "unauthenticated device call") | 401 | 200, token "Last used" updates | 401, app pauses | 403 |
| addWhatsAppCall | 200 | 401 | 200 | 401 | 403 |
| getDeviceCommands | 200 | 401 | 200 | 401 | 403 |
| ackCommand | 200 | 401 | 200 (bound to command's phone) | 401 | 403 |
| uploadRecording | 200 (gating detail not verified) | 401 expected, not verified | 200 | 401 | 403 |
| sendForwardCommand | **401 always** | 401 | 200 (valid target); invalid target 400 | 401 | 403 |
| getForwardStatus | **401 (no phone)** | 401 | 200 only this phone's entry | 401 | 403 |
| getInsights | 200 (sends phone) | 401 | 200 | 401 | 403 |
| checkVersion | 200 | 200 | 200 | 200 | 200 |
| getGSMCalls (web only) | not called by either app | | | | |
Also test: 503 handling (stop the token-verifying store) must not mark the token rejected; a 401 must stop further requests until a new token is saved (count requests); 403 in calllogsync (behaviour not verified); upload keeps the file on failure; both apps installed on one phone (double logging, not verified); upgrade-over-install keeps settings (after step 9 above).
Evidence to capture: server access log lines per request, HTTP status, app screenshot of state, APK version and certificate SHA-256.

## 6. What was executed versus not
Executed: read of the rollout doc and code; scratch clones (local copies of the attached repos, deleted after); `npm ci` and `npm run build` on the companion branch (PASS); attempts of the Gradle wrapper and system Gradle (refused hosts, section 1.2); reachability probes of the five Android build hosts; `keytool -list -v` on a scratch copy of the keystore with the password documented in RELEASE.md; reading of Android documentation (links inline, retrieved 2026-12-28 to 2026-12-31).
Not executed / not possible: any Android compile, APK, unit test or emulator run; apksigner (no build-tools); rotation and lineage; comparing published APK signatures (repo releases inaccessible); reading CI secrets; running CI; any push to the companion repos; any server request. Unknowns: production key identity on phones, phone Android versions, whether Play is used, calllogsync signing/distribution, `publishVersion` server gating, exact `checkVersion` logic, 403 handling in calllogsync.
