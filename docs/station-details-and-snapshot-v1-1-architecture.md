# Delhi Transit — Station Details & Snapshot Schema v1.1.0 Architecture

- **Milestone:** 12B — Station Details, Exit Gates & Parking UI (Snapshot Schema v1.1.0)
- **Snapshot Schema:** `1.1.0` (`SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS = ("1.0.0", "1.1.0")`)
- **Modules:**
  - `snapshots/` (`models.py`, `schema.py`, `compiler.py`, `verifier.py`, `cli.py`)
  - `etl/supplementary/dry_run.py` (`matched_gates` & `matched_facilities` export)
  - `services/storage/` (`types.ts`, `snapshotManifest.ts`, `transitRepository.ts`)
  - `app/station-details.tsx` & `features/station-details/StationDetailsView.tsx`

---

## 1. Snapshot Schema `1.1.0` Delta

Adds two read-only tables and one index to the Milestone 10A SQLite DDL while keeping `PRAGMA foreign_keys = ON;` strictly enforced:

- `station_gates` (`gate_id TEXT PRIMARY KEY`, `station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT`, `gate_name TEXT NOT NULL`, `landmark TEXT`, `latitude REAL`, `longitude REAL`, `is_accessible INTEGER CHECK (is_accessible IS NULL OR is_accessible IN (0, 1))`)
- `station_facilities` (`station_id TEXT PRIMARY KEY REFERENCES stations(station_id) ON DELETE RESTRICT`, `has_parking INTEGER CHECK (has_parking IS NULL OR has_parking IN (0, 1))`, `parking_details TEXT`, `raw_attributes_json TEXT`)
- Index: `idx_station_gates_station` on `station_gates(station_id)`

### Zero-Fabrication Guardrail
Only `ReconciliationStatus.MATCHED` rows from `etl/supplementary/dry_run.py` are exported into `matched_gates` and `matched_facilities`. `AMBIGUOUS` and `UNMATCHED` rows are never compiled into snapshots, and any orphan `station_id` is rejected by SQLite foreign-key enforcement (`SnapshotBuildError`).

---

## 2. Backward Compatibility (`1.0.0` & `1.1.0`)

- **Manifest & Metadata Validation:** `parseSnapshotManifest(...)`, `evaluateSnapshotUpdate(...)`, and `parseSnapshotMetaRows(...)` accept both `"1.0.0"` and `"1.1.0"` and reject unsupported major versions (e.g., `"2.0.0"`).
- **Graceful Repository Fallback:** `ExpoSqliteTransitRepository.getStationGates(...)` and `getStationFacility(...)` check `sqlite_master` before querying, returning `[]` and `null` cleanly when reading a `1.0.0` bundle.
- **Verifier Parity:** `verify_sqlite_snapshot(...)` checks `REQUIRED_TABLES_V1_0` / `REQUIRED_INDEXES_V1_0` for `1.0.0` bundles and full `1.1.0` tables + `idx_station_gates_station` for `1.1.0` bundles, and catches `sqlite3.DatabaseError` cleanly on corrupted files.

---

## 3. CLI Pipeline (`supplementary.dry_run` → `snapshots.cli compile`)

```bash
# 1. Reconcile DMRC Excel workbooks -> gitignored supplementary JSON (MATCHED rows only)
python -m etl.supplementary.dry_run \
  --gtfs etl/raw/dmrc_static_gtfs_v1.zip \
  --gates-xlsx etl/raw/dmrc_station_and_gate_locations.xlsx \
  --parking-xlsx etl/raw/dmrc_station_details_with_parking.xlsx \
  --output-json etl/reports/dmrc_supplementary_dry_run.json

# 2. Compile v1.1.0 SQLite snapshot + SHA-256 manifest
python -m snapshots.cli compile \
  --graph-json etl/reports/dmrc_preview_graph.json \
  --supplementary-json etl/reports/dmrc_supplementary_dry_run.json \
  --output-sqlite etl/reports/dmrc_preview_v1_1.sqlite \
  --output-manifest etl/reports/dmrc_preview_v1_1.manifest.json
```

---

## 4. Station Details UI Contract (`StationDetailsView.tsx`)

- **Entry Points:** Accessible from **Saved → Favorite Stations** and **Plan → Station Search** (`(i)` info action) via `/station-details?stationId=...`.
- **Sections:** Serving Metro Lines (colored with `METRO_LINE_TOKENS`), Exit Gates & Landmarks (honest empty card when absent), Parking & Facilities (`Available` / `Not Available` / `Unknown` + details, or honest empty card), Favorite Station star toggle (`expoUserDataRepository.toggleFavoriteStation`), and `"Plan from this station"` quick action pre-filling the Plan tab origin.
