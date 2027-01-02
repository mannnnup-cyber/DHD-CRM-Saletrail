# Android dev build results in isolated GitHub Actions (Task Z3 / U5, 2027-01-02)

Goal: prove whether the two companion repos build. Result: **both build a debug APK in CI**, after minimal build fixes that are NOT in the dev branches (they exist only on the new `ci/android-dev-build` branches). Nothing was merged, no PR, no tag/release, no secrets, no keystore, nothing pushed to master or to `feat/device-token-auth`.

**The APKs are debug builds signed with a throwaway Gradle-generated debug key. They are NOT production signed and cannot update a production install.**

## Branches (new, created from the dev branch, pushed without force)
| Repo | Base | ci branch head |
|---|---|---|
| mannnnup-cyber/dhd-crm-companion | feat/device-token-auth 1ad274c (master e9ae1c2 untouched) | `ci/android-dev-build` 80d023d6f8d5faa71c0237eb5432d39fa35c787e |
| mannnnup-cyber/dhd-crm-calllogsync | feat/device-token-auth bfb2436 (master cc2b643 untouched) | `ci/android-dev-build` 42e24d1954757f89f7852a14d2b727e512d21dd8 |

Workflow `.github/workflows/android-dev-build.yml` in each: triggers only `push` to `ci/android-dev-build` and `workflow_dispatch`; `permissions: contents: read`; checkout with `persist-credentials: false`; no `secrets.*` anywhere; no release/tag/Supabase/CRM/signing step; artifact retention 7 days. Only `actions/*`, `android-actions/setup-android@v3` and `gradle/actions/setup-gradle@v4` (calllogsync) are used (tag-pinned, not SHA-pinned).

Isolation check: the existing companion `build-apk.yml` triggers on push to `main`/`master` and `workflow_dispatch`; it does not match `ci/android-dev-build`. Confirmed in practice: all 3 runs on the ci branch are "Android dev build" only. calllogsync has no other workflow.

## Companion (run 53297713267, PASS)
URL: https://github.com/mannnnup-cyber/DHD-CRM-Companion/actions/runs/53297713267
| Step | Result |
|---|---|
| npm ci | pass |
| `npm run build` (vue-tsc -b + vite build) | pass |
| npm test | no script defined (skipped) |
| `npx cap sync android` | pass |
| `./gradlew testDebugUnitTest` | pass (only the template ExampleUnitTest exists; no real tests) |
| `./gradlew assembleDebug` | pass |
Tools: ubuntu-latest (image ubuntu-26.04, 20261220.41), Node v22.24.0, npm 10.9.9, Temurin 21.0.13.1+2, Gradle 8.13 (wrapper), Kotlin 2.0.21 (Gradle's embedded), SDK platform android-36, build-tools 35.0.0 (35.0.1 also preinstalled).
APK: `app-debug.apk`, 5,573,151 bytes, **sha256 27be7ec0d78d2fa6266563412fba4691934dac0999a3a22b516999dfe2ba451f**, package `com.dhdcrm.companion`, **versionName 1.1.9, versionCode 3** (from aapt2 badging and build.gradle), compileSdk 36. Artifact `companion-debug-apk-NOT-PRODUCTION-SIGNED` (5,195,823 bytes zipped), expires 2027-01-09.

Earlier attempts on this repo:
1. Run 53297024279 FAIL: `./gradlew: Permission denied` (mode not executable in git). CI-only fix: `chmod +x android/gradlew` step (no repo mode change).
2. Run 53297157892 FAIL (**real code defect**): `compileDebugKotlin`: `DeviceAuth.kt:25 Unresolved reference 'MasterKey'` and a follow-on argument mismatch at line 27. `DeviceAuth.kt` (device-token patch, commit f224789) uses `MasterKey`, which does not exist in `androidx.security:security-crypto:1.0.0` that `android/app/build.gradle` declares. Minimal fix, commit 80d023d on the ci branch only: dependency `security-crypto:1.0.0` -> `1.1.0-alpha06` (the version calllogsync already uses). No app logic changed. **The dev branch `feat/device-token-auth` will not compile until this same bump is applied.** An alpha library is now a dependency of the companion.

## CallLogSync (run 53297710569, PASS)
URL: https://github.com/mannnnup-cyber/DHD-CRM-CallLogSync/actions/runs/53297710569
| Step | Result |
|---|---|
| `gradle testDebugUnitTest` | pass (NO-SOURCE, no tests exist) |
| `gradle assembleDebug` | pass |
Tools: Temurin 17.0.21.1+2, Gradle 8.6 provisioned by `gradle/actions/setup-gradle` (repo has no `gradle-wrapper.jar`; nothing committed), Kotlin 1.9.20 (embedded), AGP 8.3.2 (from repo), platform android-34, build-tools 34.0.0.
APK: `app-debug.apk`, 7,158,208 bytes, **sha256 994574d6a923629334e9399868ec219b8d87dfaa98a998c4805494659eb217c1**, package `com.dhdcrm.calllogsync`, **versionName 1.0.0, versionCode 1**, compileSdk 34. Artifact `calllogsync-debug-apk-NOT-PRODUCTION-SIGNED` (6,153,852 bytes zipped), expires 2027-01-09.

Earlier attempts (real repo defects, predicted in ANDROID-BUILD-AND-SIGNING section 1.4):
1. Run 53297033068 FAIL: `dataBindingMergeDependencyArtifactsDebug`: AndroidX dependencies present but `android.useAndroidX` not enabled (repo has no `gradle.properties`). CI-only workaround: `-Pandroid.useAndroidX=true` on the Gradle command line (repo unchanged).
2. Run 53297425381 FAIL: `processDebugResources`: `color/primary_dark` and `color/white` not found (referenced by `themes.xml`), plus missing `@mipmap/ic_launcher(_round)`. Minimal fix, commit 42e24d1 on the ci branch only: add the two colors to `colors.xml` and placeholder text-XML mipmap shapes (`mipmap-anydpi/ic_launcher.xml`, `ic_launcher_round.xml`). No binaries committed. Placeholder icons are not real artwork.
The production APK for this app therefore cannot be rebuilt from `feat/device-token-auth` as-is: it needs those resource fixes plus `android.useAndroidX=true` (and a wrapper jar or the CI Gradle provisioning).

## Attempts per repo
companion: 4 runs (2 CI-only/real failures, then pass on the 3rd fix). calllogsync: 4 runs (same pattern). Within the ~5 limit.

## Not verified / limits
- The `apksigner verify --print-certs` grep printed nothing (pattern did not match output format); debug-key certificate not recorded. APK contents were not installed or run on a device or emulator.
- Unit tests are template-only in both apps: "pass" means compile/task success, not coverage.
- Gradle dependency caching (calllogsync uses setup-gradle cache) is the only cache; no secrets involved.
- Runtime behaviour against the CRM (#55 device tokens) is still untested.

## What the owner needs to do
1. Apply the two real fixes to the dev branches (or cherry-pick from the ci branches): companion security-crypto bump; calllogsync resource and `gradle.properties` fixes. Review and merge at the owner's discretion.
2. Keep the ci branches or delete them; the workflow cannot publish anything.
3. Download artifacts from the run pages above (7 days) for an emulator or test-phone check.
