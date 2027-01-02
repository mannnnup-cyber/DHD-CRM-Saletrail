# Companion app update system: investigation and secure-publication design (Task Z2)

Date: 2027-01-02. Status: READ-ONLY investigation plus design. No code, workflow, secret, release, hosted system or app setting was changed. Nothing here is implemented.

Evidence sources (all read locally from git, none from hosted systems):

| Short name | Repo / ref | Commit |
|---|---|---|
| CRM master | DHD-CRM-Saletrail `origin/master` | e0c4c55 |
| CRM int-e | DHD-CRM-Saletrail `origin/integration/2026-12e` (contains #44-#56 combined) | 1530497 |
| #44 / #48 / #49 / #55 | branches `fix/api-auth-gating` e5d7b91, `feat/device-token` d5455a7, `fix/run-now-session-auth`, `feat/device-endpoints` cd21b95 | see left |
| Companion master | dhd-crm-companion `master` | e9ae1c2 |
| Companion patched | dhd-crm-companion `feat/device-token-auth` | 1ad274c |
| CallLogSync master / patched | dhd-crm-calllogsync `master` / `feat/device-token-auth` | cc2b643 / bfb2436 |

Line numbers below are for the file as it exists at the named ref. "Not verified" means it cannot be established from code/docs/git and needs a hosted check or an owner answer.

Headline answers:

1. `checkVersion` is anonymous on master and stays anonymous on int-e, #44, #48, #49 and #55. Old installed apps can still call it after all of them. (Section 1 and 7.)
2. `publishVersion` is NOT anonymous on master. It has been owner/manager-session-gated since commit 243b83d (2026-10-30), so the CI call (no credentials, `|| true`) has been failing silently since then. No companion release has been built since (last release v1.1.9, 2026-06-27), so the breakage has not yet been exercised. (Section 1 and 3.)
3. Next version proposal: 1.2.0, versionCode 10200 (derived), built from the device-token branch. (Section 4.)

---

## 1. CRM side

### 1.1 Where the code lives

Everything is in the single file `api/whatsapp.ts` (no separate version endpoint; the 12-file Vercel limit is respected: exactly 12 non-test `api/*.ts` files on master and on int-e, verified with `git ls-tree`).

| Piece | master (e0c4c55) | int-e (1530497) |
|---|---|---|
| Release-info cache + `fetchLatestRelease()` | `api/whatsapp.ts:48-73` | `api/whatsapp.ts:29-54` |
| Handler entry | `:155` | `:136` |
| `addGSMCall` (registers device + piggy-backs update info) | `:2312`, device upsert `:2337-2347`, update info `:2444-2446` | `:2296`, update info `:2425-2426` |
| `getLatestRelease` | `:2469-2474` | `:2449-2454` |
| `checkVersion` | `:2476-2494` | `:2456-2474` |
| `publishVersion` | `:2496-2512` | `:2476-2492` |

### 1.2 Data stored and reported

- Storage: table `app_settings` (`supabase/email_schema.sql:168-178`: `setting_key` unique, `setting_value` text, `category`, `description`, timestamps). Two keys, written by `publishVersion` (`master :2504-2507`):
  - `COMPANION_APP_VERSION` (plain string, e.g. `1.1.9`)
  - `COMPANION_APP_DOWNLOAD_URL` (default `https://github.com/mannnnup-cyber/DHD-CRM-Companion/releases/latest` when no URL is sent)
- NOT stored: versionCode, commit SHA, SHA-256, file size, release notes, publish time (`publishedAt` is hard-coded `null` at `:59`-`:70`), who published, status. There is no history: each publish overwrites the previous value, so there is no record of what was advertised when.
- Read path: `fetchLatestRelease()` reads both keys with the service-role client, caches in module memory for 5 minutes (`:48-52`). `publishVersion` nulls the cache (`:2508`) but only in the one serverless instance that served the publish, so other warm instances can advertise the old version for up to 5 minutes. If the DB read throws or returns no version, it returns `version: null` and the fallback GitHub URL (`:70-72`); callers then report no update.
- How devices report their version: `addGSMCall` body field `app_version` (and `sim_count`, `android_version`, `device_brand`) is upserted into `devices.app_version` keyed on `phone_number` (`master :2337-2347`). It is only recorded when the body contains `phone`. `checkVersion` also receives `current=` as a query string. The web Companion page shows `devices.app_version` from `listDevices` (`api/users.ts:394`, `src/pages/CompanionApp.tsx:219,430-455`); its `versionStatus()` uses string equality (`CompanionApp.tsx:267-271`), so any difference, including a phone NEWER than the stored latest, renders "update available".

### 1.3 Authentication on each action, by ref

| Action | master | int-e (#44+#48+#49+#55+#56+...) | #44 alone | #48 (device-token) | #55 (device-endpoints) |
|---|---|---|---|---|---|
| `checkVersion` | anonymous (no gate; `Access-Control-Allow-Origin: *` set at `:157`) | anonymous (not in `DEVICE_ACTIONS`, not in `DEVICE_ENDPOINT_ACTIONS`, not in settings list) | untouched (`#44` only changes contacts/crm/tasks/email plus resolver refactor in whatsapp.ts) | untouched | untouched |
| `getLatestRelease` | anonymous (also called by the web UI, `CompanionApp.tsx:257-262`, with no auth header) | anonymous | untouched | untouched | untouched |
| `publishVersion` | owner/manager SESSION required: listed in `whatsappSettingsMethods` (`src/lib/settings/server.ts:3`, `publishVersion:'POST'`), gate at `api/whatsapp.ts:164-169` calls `settingsOwner()` (`server.ts:6-12`: `authenticateEmail`, role owner or manager, DB-URL match check) | same, gate at `:157-162` | same | same | same |
| `addGSMCall` (second update channel) | anonymous | `DEVICE_ACTIONS` (`src/lib/device-auth.ts:13`): device token optional while `DEVICE_TOKEN_ENFORCE` is not exactly `'true'`, invalid token always 401; 401 when enforced and no token | untouched | as int-e | as int-e |

Answers to the specific questions:
- Are they anonymous on master? `checkVersion`: yes. `publishVersion`: no, session-gated (containment commit 243b83d, 2026-10-30, `git log -S"publishVersion:'POST'"`). Hosted state is not verified.
- Which of #44/#55 gate them? Neither touches either action. #44 (WP-SEC-01) covers contacts/crm/tasks; #55 (WP-SEC-06) gates exactly `sendForwardCommand`, `getForwardStatus`, `getInsights`, `getGSMCalls` (`src/lib/device-endpoint-auth.ts:9`). #48 (WP-SEC-05) gates `addGSMCall`, `addWhatsAppCall`, `getDeviceCommands`, `ackCommand` plus `uploadRecording` in `api/recordings.ts`. `publishVersion` is gated by the earlier master containment, not by any of the December PRs.
- Does `checkVersion` remain reachable by old apps after #55? Yes. See section 7.

### 1.4 Weaknesses found (CRM side)

1. `publishVersion` has no validation at all: any non-empty string is accepted as a version, any string (no scheme/host check) as `downloadUrl` (`:2499-2507`). A compromised owner session, or the old anonymous call before 2026-10-30, could point every phone's "Install Update" at an arbitrary URL. Android's signature check blocks an update signed with a different key, but the banner itself would still lure users to a hostile download.
2. No monotonic check: publishing 1.1.8 after 1.1.9 is accepted and makes the web UI flag every 1.1.9 phone as "update available".
3. Inconsistent comparison: `checkVersion` does numeric dotted compare (`:2483-2490`), correct for 1.1.10 vs 1.1.9, but `addGSMCall` returns `updateAvailable` as `release.version !== appVersion` (`:2446`), a string inequality, and the web UI does the same. Downgrade or pre-release strings produce false "update available". `Number("1.2.0-rc1")` is `NaN`; every comparison with NaN is false, so a pre-release tag silently never compares.
4. CORS is `*` on all of these (`:157`); fine for a read-only version check, worth remembering if a browser-callable publish path is ever added (do not).
5. Cache is per-instance, 5 minutes (see 1.2).

---

## 2. Companion app (master e9ae1c2)

### 2.1 Update check

- On startup: `onMounted` calls `checkForUpdate()` (`src/App.vue:1261-1263`, non-blocking). It derives the CRM origin from the saved webhook URL, calls `GET {origin}/api/whatsapp?action=checkVersion&current={APP_VERSION}` with NO Authorization header (`App.vue:1213`; patch notes confirm the token is "Not sent on checkVersion"). There is a manual "Check for Updates" button (`App.vue:603-607`). If no webhook URL is configured the function throws and nothing is shown (the comment about a direct GitHub fallback, `:1179-1181`, is not implemented; the repo is private anyway, `gh api` reports `private: true`).
- During sync: the JS sync (`src/composables/useCallSync.ts:86-122`) reads `updateAvailable/latestVersion/downloadUrl` from the `addGSMCall` response and sets module refs; a `watch` in `App.vue:1196-1202` raises the banner. The native background `SyncWorker` (every 60 min) ignores the response body entirely (`SyncWorker.kt:69-74`, it only checks HTTP 2xx), so background syncs never surface updates; only the foreground JS sync and the startup check do.
- Banner/UI: "Update Available (x)" banner (`App.vue:45-53`), Settings row with badge and "Install vX" button (`:590-610`).

### 2.2 Version comparison

- The app does no comparison itself; it trusts the server's `updateAvailable` boolean (`App.vue:1218`, `useCallSync.ts:118`).
- `APP_VERSION` is `package.json` version injected at build by Vite (`vite.config.ts:12`, `__APP_VERSION__`). The native worker reports the Android `versionName` (`SyncWorker.kt:45-48,63`). These are two independent hand-edited fields (package.json and `android/app/build.gradle`), so `devices.app_version` (set by whichever sync ran last) and `checkVersion current=` can disagree if they drift. Today both are 1.1.9.
- Server semantics: `checkVersion` numeric per-segment (good for 1.1.10); `addGSMCall` string `!==` (false positives on downgrade/equal-but-formatted, e.g. `1.1.9` vs `1.1.9.0` or `v1.1.9`). There is no `v` prefix handling: CI publishes the version without `v` (`build-apk.yml:148`) and the app sends none, so they match today.

### 2.3 Install flow, failure and offline handling

- Install: `installUpdate()` does `window.open(updateDownloadUrl, '_system')` (`App.vue:1234-1236`), i.e. opens the APK URL in the external browser; the user then downloads and taps the file and must allow "install unknown apps" for that browser. No in-app download, no checksum or signature verification in the app, no `REQUEST_INSTALL_PACKAGES`/FileProvider flow (not verified in manifest; not searched beyond `file_paths.xml` presence). Android itself enforces same-signature and versionCode >= installed.
- The download URL is whatever the CRM returned, falling back to `https://github.com/mannnnup-cyber/DHD-CRM-Companion/releases/latest` (`App.vue:1191`). That GitHub URL requires repo access (the repo is private) so a phone cannot use it; only the Supabase public-bucket URL works for phones.
- Failure: any fetch or JSON failure is caught; with manual check it shows "Could not reach update server" (`:1228-1230`), on startup it is silent (`console.warn`). No retry, no scheduling, no cached "update available" across restarts (state is in memory only). Offline means the user simply sees nothing.
- A non-2xx from `addGSMCall` (for example HTTP 401 once tokens are enforced) throws before the update info is read (`useCallSync.ts:106`), so in the unpatched app a rejected sync loses the piggy-backed update hint; the startup `checkVersion` is independent and unaffected.

### 2.4 Local data and settings (what an in-place update must preserve)

Same `applicationId com.dhdcrm.companion` and same signing key are required for an in-place update, which keeps app data (Android behaviour, not tested on a device here).

| Store | Keys / content | Where written |
|---|---|---|
| WebView `localStorage` | `dhd_webhook_url`, `dhd_device_phone`, `dhd_last_sync`, `dhd_total_synced` (`useCallSync.ts:6-9`), `dhd_onboarding_done` (`Onboarding.vue:296`), `dhd_call_target` (`App.vue:891`), `dhd_autorecord`, `dhd_bgsync`, `dhd_notif_access_granted` (`App.vue:1005-1040`), `fwd_status_<phone>` (`useForwarding.ts:20-32`) | JS |
| Native `SharedPreferences` file `dhd_prefs` | `webhook_url`, `device_phone`, `last_sync_bg`, `auto_record`, `bg_sync` | `CallRecorderPlugin.kt:33-75`, `SyncWorker.kt:71` |
| Patched branch only: `EncryptedSharedPreferences` file `dhd_secure` | device token (`dht_...`), rejected flag | `DeviceAuth.kt`, see `PATCH-NOTES-device-token.md` |
| Device storage | call recordings (files) awaiting `RecordingUploadWorker`; the patch notes say a rejected token keeps recordings on device | `CallRecordingService.kt`, `RecordingUploadWorker.kt` |
| Room/SQLite | none found (`grep` for Room/SQLite returned nothing) | n/a |

Unsynced-record note: call-log entries are not queued locally; they are re-read from the Android call log using `last_sync`/`last_sync_bg` timestamps. Unsynced recordings are the only locally queued artifacts. Whether uninstall/reinstall (instead of update) loses the device token, webhook URL and recordings: yes for all of the above (app-private storage), so a signature mismatch forcing uninstall is a real data-loss event. Owner must therefore never change the signing key without a planned reinstall per phone (see 3.4).

### 2.5 How the version is reported
JS sync: `app_version: __APP_VERSION__` (`useCallSync.ts:96`); native worker: `versionName` from `PackageManager` (`SyncWorker.kt:45-63`); `checkVersion` query: `APP_VERSION`. No versionCode is reported anywhere.

---

## 3. CI workflow (`.github/workflows/build-apk.yml`, companion master)

- Triggers: `push` to `main` or `master`, and `workflow_dispatch` (`:3-6`). There is no tag trigger, no path filter, no approval environment: every push to master builds and releases whatever `package.json` says.
- Permissions: `contents: write` (`:8-9`).
- Steps: read version from `package.json` (`:25-31`, tag = `v<version>`); `npm ci`, `npm run build`, `npx cap sync android`; JDK 21; Android SDK; `./gradlew assembleRelease` (unsigned, no signingConfig in `build.gradle`); decode keystore from secret to `/tmp` (`:61-63`); `zipalign` + `apksigner sign` (`:65-78`); `apksigner verify` (`:82-86`); build info (short commit SHA, date, human size `du -sh`, `:88-97`); upload workflow artifact (30 days); GitHub Release via `softprops/action-gh-release@v2` with `tag_name v<version>`, name `DHD CRM Companion v<version>`, `make_latest: true` (`:106-131`); upload to Supabase Storage (`:133-144`); notify CRM (`:146-154`); summary.
- Secret NAMES used: `SIGNING_KEY`, `KEY_ALIAS`, `KEY_STORE_PASSWORD`, `KEY_PASSWORD`, `SUPABASE_SERVICE_KEY`; implicit `GITHUB_TOKEN` for the release action. (Values not read.) Secrets are interpolated directly into the shell command line (`:74-76,140`); GitHub masks them in logs but they appear in process arguments.
- Release naming: tag `v<package.json version>`, asset `DHD-CRM-Companion-v<version>.apk`.
- APK storage: GitHub release asset (private repo, not usable by phones) and Supabase Storage bucket `releases`, object `DHD-CRM-Companion-v<version>.apk`, uploaded with `POST .../storage/v1/object/releases/<file>` and header `x-upsert: true` (`:138-143`). Public URL pattern advertised: `https://<project>.supabase.co/storage/v1/object/public/releases/DHD-CRM-Companion-v<version>.apk` (`:151`; project host is hard-coded in the workflow, not a secret).
- The publish call (`:146-154`): `curl -sf -X POST "https://dhd-crm-saletrail.vercel.app/api/whatsapp?action=publishVersion" -H "Content-Type: application/json" -d '{"version":..., "downloadUrl":...}' || true`. No Authorization header. Fail-suppression is exactly the trailing `|| true` on line 154 (plus `-s` hiding the body; `-f` makes curl exit non-zero, which `|| true` then swallows). The Supabase upload step (`:138-143`) uses `-sf` without `|| true`, so it does fail the job; only the CRM notification is swallowed.
- Checksum / commit SHA: no SHA-256 is computed anywhere. The short commit SHA exists only in the release body (`:91,114`); it is not sent to the CRM. Size is a human string (`du -sh`), also only in the release body.
- Overwrite hazard: because the trigger is every push to master, the tag derives from `package.json`, Supabase `x-upsert: true` and the release action both replace existing objects, a push without a version bump silently REPLACES the APK for the already-advertised version. Evidence consistent with this: several releases have identical asset sizes (v1.1.1-v1.1.3 all 3596495 bytes; v1.1.7/v1.1.6 3604687; v1.1.8/v1.1.9 3608783), so at least some version numbers map to code changes that did not change the size; whether bytes differ is not verified.
- Other findings (record only, not fixed here):
  - `dhdcrm-release.jks` is committed to companion master (`git ls-files`), and `RELEASE.md:66-87` documents the keystore password, alias and key password in plain text (values deliberately not reproduced in this document). The repo is private, but this means the signing identity is in every clone and in git history. The signing key cannot simply be rotated: existing phones reject updates signed with a different certificate and would need uninstall/reinstall (data loss, see 2.4). Decision needed (section 8).
  - Release `latest` (2026-06-12, asset `DHD-CRM-Companion-signed.apk`) is an older stray release; v1.1.5 has no release although a commit "(v1.1.5)" exists (`9b71e20`).
  - `build-apk.yml:106-131` release body advertises "In-app update notifications"; no test job, no lint, no APK checksum in the release.

---

## 4. Current versions and U1 proposal

| Place | versionName | versionCode |
|---|---|---|
| Companion master `package.json:4` | 1.1.9 | n/a |
| Companion master `android/app/build.gradle:11-12` | 1.1.9 | 3 |
| Patched `feat/device-token-auth` (`package.json`, `build.gradle`) | 1.1.9 (unchanged) | 3 (unchanged; patch notes: "versions/signing/CI untouched") |
| CallLogSync master `app/build.gradle.kts:14-15` | 1.0.0 | 1 |

GitHub releases (`gh api repos/.../releases`, read-only): latest `v1.1.9` published 2026-06-27T20:17:52Z, asset `DHD-CRM-Companion-v1.1.9.apk` (3,608,783 bytes). Also v1.0.0 ... v1.1.8 (no v1.1.5), plus the older `latest` release. The last CI run (#70, commit e9ae1c2) concluded success on 2026-06-27.

Latest version stored in the CRM: not verifiable without hosted access. Inference from code: v1.1.9 (2026-06-27) predates the 2026-10-30 gating of `publishVersion`, so its anonymous publish plausibly succeeded and `COMPANION_APP_VERSION` is most likely `1.1.9`. Owner/hosted check needed: read `app_settings` keys `COMPANION_APP_VERSION` and `COMPANION_APP_DOWNLOAD_URL` (or call `GET /api/whatsapp?action=getLatestRelease`).

versionCode history (git): `versionCode 1` from the first commit until v1.1.8 set it to 2 (`2157e35`), v1.1.9 set 3 (`e9ae1c2`). So releases v1.0.0-v1.1.7 (19 releases) all shipped `versionCode 1` while versionName moved. On Android a package update normally requires versionCode >= the installed one, and same-code reinstalls depend on the installer; whether those phones actually updated from one to the next in the field is not verified (owner: confirm via `devices.app_version` history or a phone check). This is a reason to make versionCode strictly monotonic from now on.

### Proposed next version (U1): 1.2.0, versionCode 10200

Reasoning:
- The patched branch adds user-visible behaviour (device-token field in Settings, new error banners, new native storage, a new dependency `androidx.security:security-crypto`) and changes how every companion call authenticates. That is a feature-level change: MINOR bump from 1.1.9 gives 1.2.0. A patch bump (1.1.10) would under-state it and 1.1.10 is also the riskiest string for the `addGSMCall` `!==` path only by being different, so no technical objection, it is purely a labelling choice.
- versionCode rule proposal: `versionCode = major*10000 + minor*100 + patch` (1.2.0 -> 10200, 1.2.1 -> 10201, 2.0.0 -> 20000). It is strictly greater than every prior code (max 3), derivable, and CI can assert it. Minimal alternative if the owner prefers simple counters: 4, then +1 per release; either way it must strictly increase on every published build, including security hotfixes.
- Conventions: patch = fixes only; minor = new features or any change to auth/sync contract that is backward compatible with the server; major = server contract break requiring coordinated CRM deploy; security hotfix = patch bump (or minor if behaviour changes), release notes start with `[security]`, and optionally (design 6.6) the CRM marks it `mandatory`. No pre-release suffixes in anything published to phones (the server compare cannot handle them).
- Guard against publishing older or duplicate versions: see 6.3 (server enforces strictly increasing semver and versionCode, idempotent same-version-same-hash, 409 on same-version-different-hash) and 6.5 (CI fails if the tag already exists with a different commit, and stops using `x-upsert: true`).

---

## 5. CallLogSync

- Update mechanism: none. No `checkVersion` call, no version string in the payload (`CallLogSyncWorker.kt:72-81` sends `phoneNumber`, call fields and `phone` only; `app_version` absent), no CI workflow, no GitHub releases (`gh api .../releases` empty), `versionName 1.0.0`/`versionCode 1`. Updates mean manual sideloading of a hand-built APK.
- What it does: reads the Android call log every 60 minutes and POSTs to the same `addGSMCall` endpoint the companion uses (`README.md:132`, `BACKEND_INTEGRATION.md:370`). That is a strict subset of the companion's call-log sync. The companion additionally does recording, WhatsApp call notifications, forwarding commands, insights, update checks.
- Overlap and which phones use which: not determinable from code or docs. Hints available to the owner: rows in `devices` with `app_version` NULL and a `device_model` that is not `Manufacturer Model` are likely CallLogSync or old builds (CallLogSync never sends `app_version`, companion native sync sends `Build.MANUFACTURER Build.MODEL`, companion JS sync sends `Capacitor/Android x`); the CRM Companion page shows "unknown" for those (`CompanionApp.tsx:455`). Owner to confirm the phone inventory.
- Dual install on one phone: both post to `addGSMCall`; the handler dedupes `cellular_calls` on phone+timestamp (`master :2351-2370` comment, upsert with unique-violation ignore at `:2437-2440`), so double counting is unlikely but not tested.
- Token impact: #48 enforcement would 401 CallLogSync too; it has its own patched branch (`bfb2436`, device token + encrypted storage) that needs sideloading on each phone.

U6 options (neither app retired):
- A. Leave CallLogSync as is, record it as unsupported for updates, and inventory phones. Lowest effort; those phones are stranded on any contract change (including token enforcement) until manually reinstalled.
- B. Migrate each CallLogSync phone to the companion (one-time manual install of the companion, then it self-updates). Recommended long-term: one app, one update path, one token flow. Does not retire the CallLogSync repo; it simply stops being deployed to phones.
- C. Backport a minimal update check to CallLogSync (send `app_version`, call `checkVersion`, show a link). Requires giving it signing, CI and versionCode discipline first; not recommended (duplicated effort for a strict subset app).
Recommendation: A for now plus B on a per-phone basis when the owner next touches each phone, decided from the inventory.

---

## 6. U2 secure publication design (not implemented)

### 6.1 Goals
Only the release pipeline (or the owner) can advertise a version; what is advertised is a build that exists, has the claimed hash, is newer than the current one, is hosted at a known location, and is approved by the owner; failures are visible and recoverable; old apps keep working against unchanged `checkVersion` / `addGSMCall` response shapes.

### 6.2 Credential options compared

| | A. Dedicated release-publish token (hashed, single-action scope) | B. GitHub OIDC workload identity verified in the CRM |
|---|---|---|
| Secret to store | One long-lived token in GitHub secrets (`CRM_RELEASE_PUBLISH_TOKEN`), hash in DB | None long-lived; workflow requests a short-lived signed JWT |
| Revocation | Set `revoked_at`; rotate by issuing a new one | Change the allowed claims/repo in server config; nothing to revoke |
| Fits existing code | Reuses the device-token pattern (`src/lib/device-auth.ts:24-64`: `sha256` hash, `timingSafeEqual`, `revoked_at`, `last_used_at`) and the owner admin pattern (`src/lib/device-tokens-admin.ts`) | New code: fetch/cache GitHub JWKS, verify RS256 with `node:crypto` (`createPublicKey({format:'jwk'})`, no new dependency; `package.json` has no `jose`), check `iss`, `aud`, `exp`, `iat`, `repository`, `ref`, `sha`, `job_workflow_ref`, `run_id`, dedupe on `jti` |
| Vercel serverless | Trivial: one DB lookup | Feasible: one outbound JWKS fetch (cacheable in module memory for an hour, 60 s `maxDuration` on this route, `vercel.json`), RSA verify is milliseconds. Risk: GitHub JWKS/OIDC outage blocks publishing (recoverable by re-run or owner session) |
| Works for private repos | yes | yes (OIDC is available to private repos; needs `permissions: id-token: write`) |
| Failure modes | Token leak in a log/fork PR; mitigated by scope (publish one release record, cannot approve, cannot read data) | Misconfigured claim matching (too loose accepts forks/other repos); needs careful tests |
| 12-api-file limit | No new api file: logic in `src/lib/release-publish.ts`, routed from `api/whatsapp.ts` before the CORS/settings block exactly like `handleDeviceTokenAdmin` (`integration :139-141`) | Same |
| Complexity / time | Low | Medium |

Recommendation: implement A first (it is the smallest change that removes the anonymous/suppressed call and is consistent with how the team already issues and revokes device tokens), design the credential check behind one function so B can replace it later without touching the validation rules. B is the better end state (no stored secret) and is recommended as a follow-up if the owner wants zero long-lived CI secrets for the CRM.

A in detail: new table `companion_release_tokens` (id, token_hash unique, label, scope check `= 'publish_version'`, created_at, revoked_at, last_used_at), created by an owner-only admin action in the same style as `deviceTokenCreate/List/Revoke` (raw token shown once, prefix e.g. `dhr_`, max 2 active). Only the publish route accepts it; it is rejected everywhere else (separate prefix and table, so it can never be used as a device token, and a device token can never publish).

### 6.3 Payload and validation (server)

Request `POST /api/whatsapp?action=publishVersion` with `Authorization: Bearer dhr_...`, body (strict JSON, 16 KB cap, unknown fields rejected):

```
{ "version": "1.2.0", "versionCode": 10200, "commitSha": "<40 hex>", "sha256": "<64 hex>",
  "sizeBytes": 3608783, "url": "https://<project>.supabase.co/storage/v1/object/public/releases/DHD-CRM-Companion-v1.2.0.apk",
  "notes": "<=2000 chars", "runId": "<github run id>", "runAttempt": 1 }
```

Rules, each with a distinct 4xx and an audit row:
1. Version regex `^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$` (no `v` prefix, no pre-release, each segment <= 9999). `versionCode` integer, must equal `major*10000+minor*100+patch` if the owner adopts the derived rule (else just strictly greater).
2. Monotonic: `version` > current approved or pending-latest by numeric compare and `versionCode` strictly greater; otherwise 409 `older_version`.
3. Idempotency: same `version` + same `sha256` + same `commitSha` returns 200 `already_published` with the stored state (safe CI re-run, safe replay); same `version` with a different `sha256` or `commitSha` returns 409 `version_conflict` and is logged as a high-signal event.
4. URL allowlist computed server-side, not trusted: must equal exactly `${SUPABASE_PROJECT_URL}/storage/v1/object/public/releases/DHD-CRM-Companion-v${version}.apk` (the location the workflow really uses, `build-apk.yml:151`). The GitHub release URL (`https://github.com/mannnnup-cyber/dhd-crm-companion/releases/download/v<ver>/...`) may be stored as `github_url` for reference but must never be advertised to phones while the repo is private. No redirects followed, no other hosts.
5. Artifact check before advertising: server performs `HEAD` (expect 200, `content-length == sizeBytes`, plausible content-type) and then a streaming GET hashed with SHA-256 compared to `sha256` (3.6 MB, well within the 60 s function limit; cap at e.g. 25 MB). Missing APK returns 422 `artifact_missing`, hash mismatch 422 `checksum_mismatch`. Fetch uses a fixed host and a timeout; it is not SSRF-reachable because the URL is reconstructed, not taken from input.
6. Size and commit format validated; `commitSha` stored for traceability.

### 6.4 Replay, audit, state

- Replay protection: idempotent semantics (rule 3) make a replayed identical request harmless; `runId+runAttempt` are stored unique so a captured request for a different hash cannot be replayed; optional `X-Release-Timestamp` rejected if older than 10 minutes. Under B, `jti` is stored unique.
- Tables (additive migration, RLS deny-all, service role only): `companion_releases` (id, version, version_code, commit_sha, sha256, size_bytes, url, github_url, notes, status `pending|approved|rejected|superseded|revoked`, run_id, token_id or `owner:<id>`, created_at, approved_by, approved_at) and `companion_release_events` (append-only audit: time, actor, result code, version, reason; no tokens, no IPs).
- `app_settings` keys stay as the compatibility pointer: on approval the server writes `COMPANION_APP_VERSION` / `COMPANION_APP_DOWNLOAD_URL` exactly as today, so `checkVersion`, `addGSMCall` and `getLatestRelease` and every already-installed app work unchanged. Rolling back = approve/re-point to an earlier approved row with an explicit owner action that is allowed to lower the pointer (the only path that may go backwards; audited).
- Fix at the same time (small, server-only): make `addGSMCall` use the same numeric compare as `checkVersion`, and clear the cache across instances by stamping the cached value with the DB `updated_at` or lowering the TTL on publish, so approvals take effect within seconds.

### 6.5 Workflow changes (companion repo, for a later task)

1. Compute `sha256sum` and exact byte size of the signed APK; read `versionCode` from `android/app/build.gradle` and fail if it does not equal the derived value or package.json mismatches `versionName`.
2. Preflight: fail if tag `v<version>` already exists on a different commit; remove `x-upsert: true` (or only allow it with an explicit `republish` dispatch input), so a push without a bump fails instead of overwriting a live APK.
3. Replace the notify step with an authenticated call using `CRM_RELEASE_PUBLISH_TOKEN`, remove `|| true`, use `curl --fail-with-body --retry 3 --max-time 60`, print the response code and body (no secrets), and fail the job on any non-2xx except the idempotent 200.
4. After publish, `GET checkVersion` must show the new version once approved, or show `pending` state in the job summary with the approval instructions.
5. Recoverable state: the workflow gets a `workflow_dispatch` input `republish_only: true, tag: vX.Y.Z` that skips build, downloads the existing APK, recomputes hash and re-calls publish (safe because of idempotency). A failed CRM call therefore leaves: GitHub release + Supabase APK present, CRM not advertising, job red, one-click re-run.
6. Move secrets out of command-line interpolation into `env:` and use `pass:env:` for apksigner (separate hardening, optional).

### 6.6 Owner approval gate (recommended on)

Publish creates a `pending` row; nothing changes for phones. The owner approves from the CRM Companion page or via an owner-session action (for example `approveCompanionRelease`, routed through the same lib handler) after installing the build on one test phone. Approve sets the `app_settings` pointer, supersedes older rows and is audited. Optional later: `auto_approve_patch` flag, and a `mandatory`/`minSupportedVersion` field for security hotfixes (requires app support, not available in 1.1.9).

### 6.7 Test matrix (for the implementation task)

| # | Case | Expected |
|---|---|---|
| 1 | Valid token, valid new version, APK present, hash matches | 200, row `pending`; `checkVersion` unchanged until approve; after approve `checkVersion` returns new version |
| 2 | No credential | 401, nothing written, audit row |
| 3 | Invalid / revoked / wrong-prefix / device token / expired | 401 (device token must NOT work here), audit row |
| 4 | Owner session without token | allowed (manual path), audited as owner; non-owner session 403 |
| 5 | Exact replay of a successful request | 200 `already_published`, no new row |
| 6 | Same version, different sha256 or commit | 409 `version_conflict` |
| 7 | Invalid version (`v1.2.0`, `1.2`, `1.2.0-rc1`, `01.2.0`, huge) | 400 |
| 8 | Older or equal version / versionCode not greater | 409 `older_version` |
| 9 | URL not equal to the reconstructed Supabase URL (other host, GitHub URL, `http:`, extra path, redirect) | 400 `url_not_approved`; no outbound fetch to that URL |
| 10 | APK missing at URL | 422 `artifact_missing` |
| 11 | Wrong checksum / wrong size | 422 `checksum_mismatch` / `size_mismatch` |
| 12 | CI-CRM failure (CRM 5xx / timeout) | Workflow fails red after retries; re-run via `republish_only` succeeds idempotently |
| 13 | Unapproved pending version | `checkVersion`, `getLatestRelease`, `addGSMCall` do not advertise it |
| 14 | Old app calls `checkVersion` (no auth header), after all of #44/#48/#49/#55 deployed and enforcement on | 200, same response shape |
| 15 | `tests/settings-scope`-style pin: only 12 non-test `api/*.ts` files | passes |
| 16 | Oversized / non-JSON / unknown-field body | 400/413 |

---

## 7. Compatibility sequencing with #55 / #48 / #49

**Can old installed apps still call `checkVersion` after #55/#44 (and #48/#49, and the whole int-e stack)? YES.** Evidence: `checkVersion` appears in no gate list on any ref: not in `DEVICE_ACTIONS` (`device-auth.ts:13`), not in `DEVICE_ENDPOINT_ACTIONS` (`device-endpoint-auth.ts:9`), not in `whatsappSettingsMethods` (`settings/server.ts:3`), and the `case 'checkVersion'` body is byte-identical on master and int-e (`master :2476-2494`, `int-e :2456-2474`). Unpatched apps send no Authorization header on it (`App.vue:1213`) and the patched app deliberately does not either. So no server change is required to keep the update path alive.

What old apps DO lose, by change:
- #48 with `DEVICE_TOKEN_ENFORCE` unset (default): nothing (log-only). With `DEVICE_TOKEN_ENFORCE=true`: unpatched apps get 401 on `addGSMCall`, `getDeviceCommands`, `ackCommand`, `uploadRecording` (sync stops; the piggy-backed update hint also stops) but the startup and manual `checkVersion` still work and still offer the APK.
- #55: `sendForwardCommand` is always 401 for unpatched apps, even with enforcement off; `getForwardStatus`/`getInsights` need a `phone` parameter and are counted/allowed only while enforcement is off (`device-endpoint-auth.ts:105-112`); `docs/ops/SECURITY-RELEASE-CANDIDATE-1.md:50` already calls #55 breaking for the unpatched companion.
- #44/#49: no effect on the companion.

Conditions under which "old apps can update" would fail (guard against them): a future deny-by-default gate on `api/whatsapp.ts` that forgets `checkVersion`/`getLatestRelease` (add a test, matrix row 14); the phone having no saved webhook URL or a webhook host that no longer serves the CRM; the phone's browser lacking "install unknown apps" permission; the approved/advertised URL not being the public Supabase one; signature mismatch (keystore change).

Recommended release order so no phone is stranded:
1. Baseline: owner/hosted check that `GET /api/whatsapp?action=getLatestRelease` and `checkVersion` answer anonymously and that `COMPANION_APP_VERSION` is 1.1.9; take the phone inventory from the `devices` table (which phones run which version/app).
2. Deploy CRM #44-#47 and #48 (log-only, enforcement unset) per `docs/RELEASE-ORDER-2026-12.md`. No effect on old apps.
3. Deploy the U2 server work (section 6: migration, validation, approval gate) with `checkVersion`/`addGSMCall` behaviour unchanged.
4. Release companion 1.2.0 (versionCode 10200) built from the device-token branch merged to master, using the new CI publish path; owner approves after a test phone check. Existing 1.1.9 phones see "Update Available" (numeric compare 1.2.0 > 1.1.9) and install through the browser flow. Do this BEFORE #55 so that every phone can still reach forwarding.
5. Per phone: confirm 1.2.0 in `devices.app_version`, issue and paste its token, watch for zero `[device-auth] unauthenticated device call` lines for a full cycle (24-48 h).
6. Deploy #49 then #55 only after all active phones are on 1.2.0 with tokens; set `DEVICE_TOKEN_ENFORCE=true` last.
7. Any phone still on 1.1.9 after step 6 keeps the update path (`checkVersion`), is degraded (no sync/forwarding) until updated, and the banner is the recovery route. CallLogSync phones have no update path at all (section 5) and must be sideloaded or migrated before enforcement.

---

## 8. Owner decisions needed

1. Approve next version 1.2.0 / versionCode rule (derived 10200, or simple 4) for the device-token companion release (section 4).
2. Choose credential approach: A (release-publish token, recommended first) or B (GitHub OIDC); and whether the owner-approval gate (pending until approved) is on by default (recommended yes).
3. Confirm hosted values: current `COMPANION_APP_VERSION` / `COMPANION_APP_DOWNLOAD_URL`, whether the Supabase `releases` bucket is public and lists only expected files, and the Vercel project that serves `dhd-crm-saletrail.vercel.app` (the URL hard-coded in the workflow) is the production CRM.
4. Signing key exposure: the keystore file is committed and its credentials are in `RELEASE.md` (companion repo). Decide whether to (a) leave as is (private repo), (b) remove from the working tree but keep the key (history still contains it), or (c) rotate, which strands every installed phone until uninstall/reinstall with data loss. Not recommended without a planned per-phone reinstall window.
5. Phone inventory: which phones run the companion vs CallLogSync (U6), and whether to migrate CallLogSync phones (option B).
6. Whether to clean up the stray release `latest` and the missing v1.1.5, and whether to remove the GitHub-URL fallback (`App.vue:1191`, `whatsapp.ts` default) from future apps since the repo is private.
7. Whether to allow the `workflow_dispatch` `republish_only` path and who may trigger it.
8. Whether a mandatory-update flag (`minSupportedVersion`) is wanted for security hotfixes; this needs app changes in a later release.
9. Confirm the unverified Android behaviours on a test phone before rollout: in-place update keeps settings/token, behaviour of updating with same versionCode (legacy releases), and browser "install unknown apps" prompts.

## Appendix: what was and was not done

Read-only: git clones of the two companion repos into a scratch directory (deleted afterwards), `git show/grep` on CRM refs, `gh api` for release/run metadata. Nothing pushed to the companion repos. No hosted system, secret value or keystore content was accessed or reproduced. Note: while inspecting `RELEASE.md` a plain-text keystore credential was displayed in the investigation session output; it is not reproduced here. The owner should treat it as exposed to anyone with repo access and weigh decision 4.
