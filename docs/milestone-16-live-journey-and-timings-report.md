# Milestone 16 (Phase 2) — Live Journey Assistant & First/Last Metro Timings Report

**Milestone:** 16 (Phase 2 of Pillars A–F Roadmap)  
**Snapshot Schema:** `1.2.0` (backward-compatible with `1.0.0` & `1.1.0`)

---

## 1. Deliverables Summary

### A. GTFS First & Last Metro Timings Extractor (`etl/gtfs/timings_extractor.py`)
- Extracts scheduled first and last departures per physical station, metro corridor, terminal headsign, and service day type (`WEEKDAY`, `SATURDAY`, `SUNDAY`, `ALL`) directly from `stop_times.txt`, `trips.txt`, `routes.txt`, and `calendar.txt`.
- Compares post-midnight GTFS service-day timestamps (`>= 86400`s) in raw seconds before formatting to `HH:MM` so `00:15` after midnight is preserved as the **last** train, not misclassified as the first train.
- Excludes alighting-only final stops and prunes rare single-trip midnight depot short-turns.
- Local DMRC GTFS extraction: **711** scheduled direction entries across 262 stations.

### B. Snapshot Schema `v1.2.0` (`snapshots/`)
- Upgraded [models.py](file:///c:/Users/adiis/Desktop/Delhi%20Transit/snapshots/models.py), [schema.py](file:///c:/Users/adiis/Desktop/Delhi%20Transit/snapshots/schema.py), [compiler.py](file:///c:/Users/adiis/Desktop/Delhi%20Transit/snapshots/compiler.py), [verifier.py](file:///c:/Users/adiis/Desktop/Delhi%20Transit/snapshots/verifier.py), and [release.py](file:///c:/Users/adiis/Desktop/Delhi%20Transit/snapshots/release.py) with `station_timings` and `--timings-json`.
- Updated [snapshotManifest.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/storage/snapshotManifest.ts) so upgrading from `1.1.0` to `1.2.0` evaluates as `UPDATE_AVAILABLE`, and [transitRepository.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/storage/transitRepository.ts) so `1.0.0` / `1.1.0` snapshots degrade gracefully (`[]`).

### C. Live Journey Assistant & "Never Miss Your Stop" (`services/journey/`, `features/live-journey/`)
- Created pure-TypeScript [liveJourneyTracker.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/journey/liveJourneyTracker.ts):
  - `buildLiveJourneyPlan`: expands `RouteResult` legs into deduplicated ordered physical checkpoints with transfer instructions and cumulative durations.
  - `evaluateGpsJourneyProgress`: monotonic forward Haversine snapping (`<= 650 m`), explicitly separating `GPS_LOCKED` / `GPS_IN_TRANSIT` from `WEAK_SIGNAL` (`> 250 m` accuracy, typical underground) and `OFF_ROUTE` (`> 1.5 km`).
  - `evaluateStopAlerts`: triggers & deduplicates `APPROACHING_INTERCHANGE`, `AT_INTERCHANGE`, `APPROACHING_DESTINATION` (configurable 1 or 2 stops ahead), and `ARRIVED_DESTINATION` alerts.
- Built [LiveJourneyView.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/features/live-journey/LiveJourneyView.tsx) and [live-journey.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/app/live-journey.tsx):
  - Foreground `expo-location` tracking (`GPS: ON/OFF`), manual `← Prev Stop` / `Passed Next Stop →` buttons for underground stretches, `Vibration.vibrate` + banner stop alerts, highlighted interchange guidance, and destination exit gate handoff.
  - Wired from **`Start Live Journey`** in [RouteResultsView.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/features/route-results/RouteResultsView.tsx).

### D. First & Last Metro Timings UI (`features/station-details/`)
- Added **`FIRST & LAST METRO TIMINGS`** (`Mon–Fri`, `Saturday`, `Sunday` pills) in [StationDetailsView.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/features/station-details/StationDetailsView.tsx) with an honest `"Static GTFS schedule (subject to operational changes)"` notice.

---

## 2. Verification Results

- **Python Test Suites:** 59/59 passed (`etl` 25, `graph` 8, `routing` 12, `fares` 7, `snapshots` 7)
- **TypeScript Offline Tests (`npm.cmd run test:offline`):** 35/35 passed across all 6 suites (including 4 new Milestone 16 tests in [liveJourneyAndTimings.test.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/__tests__/liveJourneyAndTimings.test.ts))
- **TypeScript Strict Check (`npm.cmd run typecheck`):** 0 errors
- **Expo Doctor (`npx.cmd expo-doctor`):** 20/20 checks passed
- **Android Bundle Export (`npx.cmd expo export --platform android`):** Exited 0 (`1651 modules`, `4.4MB` HBC bundle)
- **Local `v1.2.0` Dev Snapshot Release (`etl/reports/releases/dev-lan`):** `548,864` bytes, `verification_passed: true`, `stations=262`, `station_timings=711`, `station_gates=595`, `station_facilities=225`, `station_aliases=90`, `fare_rules=12`.
