# Delhi Transit — Milestone 10B Verification Report

- **Milestone:** 10B — Expo Mobile `expo-sqlite` Reader, On-Device Routing/Fares & UI Integration
- **Date:** 6 December 2026
- **Environment:** Windows, Node.js `v24.19.0`, Expo SDK `~58.1.1` (`expo-sqlite` `~58.0.18`), TypeScript `~6.0.3`, Python `3.14.6`

---

## 1. Local Mobile & TypeScript Verification

| Check | Command | Result |
|---|---|---|
| Strict TypeScript Typecheck | `npm run typecheck` (`tsc --noEmit`) | **PASS** — `0` errors |
| Pure TypeScript Offline Engine Tests | `npm run test:offline` | **PASS** — `5/5` passed, `0` failed |
| Expo Project Health | `npx expo-doctor` | **PASS** — `20/20` checks passed, no issues detected |
| Android Production Bundle Export | `npx expo export --platform android` | **PASS** — Bundled `1624` modules in `18743ms` (`4.1MB` Hermes `.hbc` bundle) |

### TypeScript Unit Test Breakdown (`services/__tests__/offlineRoutingAndFares.test.ts`)
1. `PASS: Preference differentiation: FASTEST vs FEWEST_CHANGES vs LEAST_WALK`
2. `PASS: Alternative routes: corridor deduplication & physical-station loop prevention`
3. `PASS: Null edge duration rejection (never silently defaulted)`
4. `PASS: Exact integer-paise fares: DISTANCE_SLAB, CORRIDOR_OVERRIDE, multi-operator split, SMART_CARD discount`
5. `PASS: Snapshot metadata contract validation (schema_version === "1.0.0")`

---

## 2. Existing Python Backend Regression Verification

| Suite | Result | Duration |
|---|---|---|
| `etl/tests` | **14 / 14 PASSED** | `0.097s` |
| `graph/tests` | **8 / 8 PASSED** | `0.014s` |
| `routing/tests` | **11 / 11 PASSED** | `0.010s` |
| `fares/tests` | **6 / 6 PASSED** | `0.007s` |
| `snapshots/tests` | **3 / 3 PASSED** | `0.311s` |
| **Total Python Suites** | **42 / 42 PASSED** | — |

---

## 3. Scope & Data Integrity Audit

- **Zero fabricated real transit data:** All unit tests use strictly synthetic (`SYNTH_*`) fixtures; no DMRC, NMRC, or Rapid Metro stations, timings, or fare tables were hardcoded.
- **Zero snapshot/raw artifacts committed:** No `.sqlite`, `.db`, `.manifest.json`, `etl/raw/`, `etl/reports/`, or `dist/` files are tracked or staged.
- **PostgreSQL migrations & Python tests untouched:** `database/migrations/001_initial_schema.sql`, `002_integrity_hardening.sql`, and all existing Python suites remain unchanged.
- **CI Integration:** Added 7th parallel job `verify-mobile-offline-engine` to `.github/workflows/database-verification.yml` running `npm ci`, `npm run typecheck`, and `npm run test:offline` alongside the 6 existing PostgreSQL & Python jobs.
