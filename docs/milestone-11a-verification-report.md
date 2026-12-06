# Delhi Transit — Milestone 11A Verification Report

- **Milestone:** 11A — Snapshot Downloader, SHA-256 Verification Gate & On-Device Dev Loader
- **Date:** 6 December 2026
- **Environment:** Windows, Node.js `v24.19.0`, Expo SDK `~58.1.1` (`expo-sqlite` `~58.0.18`), TypeScript `~6.0.3`, Python `3.14.6`

---

## 1. Local Mobile & TypeScript Verification

| Check | Command | Result |
|---|---|---|
| Strict TypeScript Typecheck | `npm run typecheck` (`tsc --noEmit`) | **PASS** — `0` errors |
| Pure TypeScript Offline + Downloader Tests | `npm run test:offline` | **PASS** — `13/13` passed (`5/5` routing/fares + `8/8` snapshot downloader) |
| Expo Project Health | `npx expo-doctor` | **PASS** — `20/20` checks passed, no issues detected |
| Android Production Bundle Export | `npx expo export --platform android` | **PASS** — Bundled `1627` modules in `18079ms` (`4.2MB` Hermes `.hbc` bundle) |

### Snapshot Downloader Unit Test Breakdown (`services/__tests__/snapshotDownloader.test.ts`)
1. `PASS: Pure-TS SHA-256 matches FIPS 180-4 test vectors`
2. `PASS: Manifest validation accepts valid v1.0.0 and rejects malformed inputs`
3. `PASS: URL security policy enforces HTTPS in prod and allows LAN/localhost only in dev`
4. `PASS: Update policy covers INSTALL_NEW, UPDATE_AVAILABLE, UP_TO_DATE, and downgrade block`
5. `PASS: End-to-end downloadAndInstallSnapshot happy path verifies checksum and installs atomically`
6. `PASS: Byte-size mismatch rejects before install and deletes staged temp file`
7. `PASS: SHA-256 tamper rejection blocks install and deletes staged temp file`
8. `PASS: Network failure preserves existing active snapshot and leaves zero temp files`

---

## 2. Existing Python Backend Regression Verification

| Suite | Result | Duration |
|---|---|---|
| `etl/tests` | **14 / 14 PASSED** | `0.118s` |
| `graph/tests` | **8 / 8 PASSED** | `0.014s` |
| `routing/tests` | **11 / 11 PASSED** | `0.008s` |
| `fares/tests` | **6 / 6 PASSED** | `0.011s` |
| `snapshots/tests` | **3 / 3 PASSED** | `0.588s` |
| **Total Python Suites** | **42 / 42 PASSED** | — |

---

## 3. Scope & Security Audit

- **Zero fake production URLs:** `OFFICIAL_SNAPSHOT_MANIFEST_URL` defaults to `null` and shows an honest notice in Profile until a verified official release bucket exists.
- **Zero fabricated real transit data or committed artifacts:** No `.sqlite`, `.db`, `.manifest.json`, `etl/raw/`, `etl/reports/`, or `dist/` files are tracked or staged.
- **PostgreSQL migrations & Python suites untouched:** All 42 Python tests and 6 backend CI jobs remain intact.
- **CI Integration:** The 7th parallel CI job (`verify-mobile-offline-engine`) runs `npm run typecheck` and `npm run test:offline` (covering both `offlineRoutingAndFares.test.ts` and `snapshotDownloader.test.ts`).
