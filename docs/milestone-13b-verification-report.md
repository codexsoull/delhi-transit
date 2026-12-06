# Delhi Transit — Milestone 13B Verification Report

- **Milestone:** 13B — Reproducible Snapshot Release Pipeline & Standalone Android APK Configuration (`eas.json`)
- **Date:** 6 December 2026
- **Environment:** Windows, Python `3.14.6`, Node.js `v24.19.0`, Expo SDK `~58.1.1`, TypeScript `~6.0.3`

---

## 1. Local Automated Test Results

### Python Test Suites (`54 / 54 PASSED`)
| Suite | Result | Duration |
|---|---|---|
| `etl/tests` | **22 / 22 PASSED** | `0.270s` |
| `graph/tests` | **8 / 8 PASSED** | `0.015s` |
| `routing/tests` | **12 / 12 PASSED** | `0.013s` |
| `fares/tests` | **6 / 6 PASSED** | `0.011s` |
| `snapshots/tests` (includes `test_release_pipeline.py`) | **6 / 6 PASSED** | `1.401s` |

### Mobile TypeScript & Expo Verification
| Check | Command | Result |
|---|---|---|
| Strict TypeScript Typecheck | `npm run typecheck` (`tsc --noEmit`) | **PASS** — `0` errors |
| Pure TypeScript Offline Tests | `npm run test:offline` | **PASS** — `23/23` passed (`6/6` routing/fares + `9/9` downloader + `5/5` user data + `3/3` nearby & line explorer) |
| Expo Project Health | `npx expo-doctor` | **PASS** — `20/20` checks passed, no issues detected |
| Expo Public Config | `npx expo config --type public` | **PASS** — `android.package: com.delhitransit.app`, foreground-only location permissions, zero background location permissions |
| Android Production Bundle Export | `npx expo export --platform android` | **PASS** — Bundled `1641` modules in `35025ms` (`4.3MB` Hermes `.hbc` bundle) |

---

## 2. `eas.json` & `app.json` Audit
- **`eas.json`:** Configured `cli.version >= 12.0.0`, `cli.appVersionSource: "remote"`, `development` (internal APK dev client), `preview` (internal standalone APK), `production` (auto-incrementing Android App Bundle `.aab`), and `submit.production`.
- **`app.json`:** Added `expo-location` plugin with honest foreground permission text (`"Find nearby Delhi NCR metro stations offline using your location."`) and explicitly disabled background location (`isAndroidBackgroundLocationEnabled: false`, `isIosBackgroundLocationEnabled: false`).
- **Official Snapshot Feed:** `getOfficialSnapshotManifestUrl()` reads `process.env.EXPO_PUBLIC_SNAPSHOT_MANIFEST_URL` via strict HTTPS `resolveOfficialManifestUrl(...)` and returns `null` when unset — zero hardcoded fake CDN URLs.
- **Git Hygiene:** `.gitignore` updated to exclude `*.apk`, `*.aab`, `*.keystore`, `*.manifest.json`, and `etl/reports/releases/`. Zero binary/native folders (`android/`, `ios/`) or raw/report files committed.
