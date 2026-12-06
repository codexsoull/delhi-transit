# Delhi Transit — Milestone 12A Verification Report

- **Milestone:** 12A — Saved Journeys & Favorite Stations (Offline User Persistence)
- **Date:** 6 December 2026
- **Environment:** Windows, Node.js `v24.19.0`, Expo SDK `~58.1.1` (`expo-sqlite` `~58.0.18`), TypeScript `~6.0.3`, Python `3.14.6`

---

## 1. Local Mobile & TypeScript Verification

| Check | Command | Result |
|---|---|---|
| Strict TypeScript Typecheck | `npm run typecheck` (`tsc --noEmit`) | **PASS** — `0` errors |
| Pure TypeScript Offline + Downloader + User Data Tests | `npm run test:offline` | **PASS** — `18/18` passed (`5/5` routing/fares + `8/8` downloader + `5/5` user data) |
| Expo Project Health | `npx expo-doctor` | **PASS** — `20/20` checks passed, no issues detected |
| Android Production Bundle Export | `npx expo export --platform android` | **PASS** — Bundled `1629` modules in `18245ms` (`4.2MB` Hermes `.hbc` bundle) |

### User Data Repository Unit Test Breakdown (`services/__tests__/userDataRepository.test.ts`)
1. `PASS: Save journey, idempotent upsert, and lastUsedAtUtc DESC ordering`
2. `PASS: Rejects invalid journey inputs (same origin/dest, empty IDs/names)`
3. `PASS: Remove saved journey flips isJourneySaved cleanly`
4. `PASS: Toggle favorite stations on/off and list ordered by createdAtUtc DESC`
5. `PASS: Pub/sub listener fires on save, remove, and toggle mutations`

---

## 2. Existing Python Backend Regression Verification (`49 / 49 PASSED`)

| Suite | Result | Duration |
|---|---|---|
| `etl/tests` | **21 / 21 PASSED** | `0.333s` |
| `graph/tests` | **8 / 8 PASSED** | `0.022s` |
| `routing/tests` | **11 / 11 PASSED** | `0.012s` |
| `fares/tests` | **6 / 6 PASSED** | `0.016s` |
| `snapshots/tests` | **3 / 3 PASSED** | `0.636s` |

---

## 3. Scope & Isolation Audit
- User bookmarks live exclusively in `delhi_transit_user.sqlite` (read-write WAL mode), completely isolated from read-only transit snapshots.
- Bookmark toggle is disabled for `__DEV__` preview fixtures so synthetic dev samples never pollute user bookmarks.
- Zero `.sqlite`, `.db`, `.manifest.json`, `etl/raw/`, `etl/reports/`, or `dist/` files are tracked or staged; PostgreSQL migrations and Python tests remain untouched.
