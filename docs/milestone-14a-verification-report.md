# Milestone 14A — Verification Report

**Milestone:** 14A — DMRC August 2025 Fare Ruleset, Interchange Overlay Scaffolder & On-Device Fare Controls  
**Status:** Verified locally (awaiting CI confirmation on push)

---

## 1. Deliverables Summary

| Component | Path | Purpose |
| :--- | :--- | :--- |
| DMRC 2025 Fare Ruleset | `fares/data/dmrc_fare_rules_2025.json` | 12 exact `Decimal` `DISTANCE_SLAB` rules (Mon–Sat ₹11–₹64, Sun/Holiday ₹11–₹54, 10% Smart Card & off-peak discounts, `verification_status: "unverified"`). |
| Airport Express Guardrail | `fares/engine.py`, `services/fares/engine.ts` | Prevents `DMRC_AIRPORT` / `DMRC_ORANGE` from inheriting general `DMRC` slabs (`UNAVAILABLE` / `PARTIAL` until dedicated rules exist). |
| Interchange Scaffolder CLI | `etl/overlays/scaffold.py` | Inspects missing `INTERCHANGE` edges, audits overlay coverage %, and emits schema-valid `unverified` overlay skeletons. |
| Dev Interchange Baseline | `etl/overlays/data/dmrc_interchanges_dev_baseline.json` | 25 undirected interchange pairs (50 directed edges, 100% coverage, `verification_status: "unverified"`, separate-ticket boundaries on Airport Express & Rapid Metro). |
| Mobile Fare Controls | `features/route-results/RouteResultsView.tsx`, `features/route-results/routeMapper.ts` | Compact `Token / QR` \| `Smart Card` and `Mon–Sat` \| `Sun / Holiday` pill toggles recomputing fares in-memory + `"Partial fare"` display. |
| Documentation | `docs/dmrc-fare-and-interchange-overlay-guide.md` | Usage guide for the 2025 fare ruleset, scaffolder CLI, release packaging, and mobile fare controls. |

---

## 2. Automated Test Verification

| Suite | Command | Result |
| :--- | :--- | :--- |
| ETL & Overlays | `python -m unittest discover -s etl/tests -v` | **24/24 passed** (includes scaffold extract/audit/emit & committed dev baseline validation) |
| Network Graph | `python -m unittest discover -s graph/tests -v` | **8/8 passed** |
| Routing Engine | `python -m unittest discover -s routing/tests -v` | **12/12 passed** |
| Fare Engine | `python -m unittest discover -s fares/tests -v` | **7/7 passed** (includes `dmrc_fare_rules_2025.json` load, weekday/Sunday/Smart Card, Airport Express `UNAVAILABLE` & mixed `PARTIAL`) |
| SQLite Snapshots & Release | `python -m unittest discover -s snapshots/tests -v` | **6/6 passed** |
| Mobile Offline TS Suites | `npm.cmd run test:offline` | **24/24 passed** (7 routing/fare + 9 downloader + 5 user data + 3 nearby/line explorer) |
| TypeScript Strict Check | `npm.cmd run typecheck` | **0 errors** |
| Expo Doctor | `npx.cmd expo-doctor` | **20/20 checks passed** |
| Android Production Export | `npx.cmd expo export --platform android` | **Passed** (`1641 modules`, `4.3MB` HBC bundle) |

---

## 3. Local End-to-End Verification (Outside Git)

### A. Overlay Coverage & Corridor Graph Dry-Run
- Base DMRC graph (`etl/raw/dmrc_static_gtfs_v1.zip`): 262 stations, 286 boarding nodes, 550 TRACK edges, 50 INTERCHANGE edges (25 undirected pairs, 50 missing durations).
- `python -m etl.overlays.scaffold --audit-overlay etl/overlays/data/dmrc_interchanges_dev_baseline.json`: **25/25 pairs covered (100.0%)**, **0 stale entries**.
- `dmrc_dry_run` with `--interchange-overlay etl/overlays/data/dmrc_interchanges_dev_baseline.json`: **0 errors** (down from 50), `matched=50`, `remaining_missing_duration=0`, `status=unverified`.

### B. Full Schema v1.1.0 Release Packaging (`snapshots.release`)
Compiled locally into gitignored `etl/reports/releases/v0.1.0-preview.1`:
- `schema_version`: `"1.1.0"`
- `verification_passed`: `true` (`verification_status: "unverified"`)
- `sqlite_size_bytes`: `413,696` bytes (~404 KB)
- `table_counts`: `stations=262`, `boarding_nodes=286`, `graph_edges=600`, `fare_rules=12`, `station_gates=595`, `station_facilities=225`, `station_aliases=76`, `snapshot_meta=7`.

### C. Cross-Line Routing & Fare Check
- **Journey:** `Tughlakabad Station (137)` → `Hauz Khas (59)` via `Kalkaji Mandir` (`DMRC_VIOLET` 6 stops → `INTERCHANGE` → `DMRC_MAGENTA` 5 stops)
  - **Metrics:** 11 stops, 27.9 min, 13.03 km (12–21 km slab), 1 interchange
  - **Weekday Token / QR:** `₹43.00` (`CALCULATED`)
  - **Weekday Smart Card:** `₹38.70` (`CALCULATED`, 10% discount)
  - **Sunday / Holiday Token / QR:** `₹32.00` (`CALCULATED`)
  - **Sunday / Holiday Smart Card:** `₹28.80` (`CALCULATED`, 10% discount)
- **Airport Express Guardrail:** `Dwarka Sector - 21` → `New Delhi` (`DMRC_AIRPORT`)
  - **Result:** `status = UNAVAILABLE`, `total_fare_inr = None` (standard DMRC slabs never misapplied).
