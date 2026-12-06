# Delhi Transit — Supplementary Excel ETL & Station Reconciliation Architecture

- **Milestone:** 11B — DMRC Gate & Parking Excel Ingestion & Station Reconciliation
- **Package Root:** [etl/supplementary/](../etl/supplementary/)
- **Target PostgreSQL Tables:** `station_gates` and `station_facilities` ([001_initial_schema.sql](../database/migrations/001_initial_schema.sql))

---

## 1. Workbook-to-Schema Column Mapping

### A. Gate Locations (`dmrc_station_and_gate_locations.xlsx` → `station_gates`)
- **Sheets:** `stations` (provides `Station Code` → `Name` lookup) and `gates`.
- **Mapping:**
  | Excel Column (`gates` sheet) | Parsed Field (`ParsedGateRow`) | PostgreSQL `station_gates` Target | Notes |
  |---|---|---|---|
  | `Station Code Name` (joined via `stations.Station Code` → `stations.Name`) | `raw_station_name`, `raw_station_code` | `station_id` (via reconciler) | Line-suffixed codes absent from `stations` sheet remain unresolved and are quarantined as `UNMATCHED`. |
  | `Gate Name` | `gate_number_or_name` | `gate_code` / `gate_name` | Required non-empty string. |
  | `Location` | `landmark_or_description` | `nearby_landmarks` | Whitespace-normalized; empty cells become `None`. |
  | `Latitude of Gate` | `latitude` | `latitude` | Parses numeric floats and directional strings (e.g. `28.7445508N`); validated against NCR bounds `[28.0, 29.2]`. |
  | `Longitude of Gate` | `longitude` | `longitude` | Parses numeric floats and directional strings (e.g. `77.1378509E`); validated against NCR bounds `[76.5, 78.0]`. |
  | *(optional)* `is_accessible` | `is_accessible` | `is_wheelchair_accessible` | Strict deterministic boolean parser; blank/ambiguous stays `None`. |
- **Coordinate Pair Invariant:** If either `latitude` or `longitude` fails format or NCR bounds validation, both are cleared to `None` with an explicit `INCOMPLETE_COORDINATE_PAIR` error so records never violate PostgreSQL's `chk_sg_lat_lon_pair` constraint.

### B. Parking & Station Details (`dmrc_station_details_with_parking.xlsx` → `station_facilities`)
- **Sheet:** `Sheet1`.
- **Mapping:**
  | Excel Column | Parsed Field (`ParsedParkingRow`) | PostgreSQL `station_facilities` Target | Notes |
  |---|---|---|---|
  | `station_name` | `raw_station_name` | `station_id` (via reconciler) | Required non-empty string. |
  | `parking_available` | `has_parking` | `facility_type='parking'`, `is_available` | Strict binary/boolean normalization (`0`/`1`, `Y`/`N`, `True`/`False`); blanks/ambiguous values stay `None` with a warning. |
  | `gate_location`, `parking_cycle`, `parking_motorcycle`, `parking_car` | `parking_details` | `location_note` | Structured summary when parking is available. |
  | All non-empty columns (including `toilet`, `elevated`, `contractor`, `parking_lat`, `parking_lon`) | `raw_attributes` | Preserved for secondary facility extraction (`washroom`, etc.) | Stored losslessly as `dict[str, str]`. |

---

## 2. Zero-Guess Normalization & Reconciliation Rules (`etl/supplementary/reconciler.py`)

`normalize_station_name(raw_name)` applies only explicit, deterministic transformations:
1. Lowercase and replace `&` with ` and `.
2. Replace punctuation (`.`, `-`, `/`, `,`, `(`, `)`) with spaces and collapse whitespace.
3. Expand documented whole-word abbreviations (`sec` → `sector`, `stn` → `station`, `rd` → `road`, `mkt` → `market`, `hosp` → `hospital`, `ctrl` → `central`, `extn` → `extension`, `jn` → `junction`).

### Zero-Guess Guardrail
- **`MATCHED`:** Normalized name maps uniquely to exactly one canonical station from `etl/gtfs/dmrc_adapter.py`.
- **`AMBIGUOUS`:** Normalized name matches multiple canonical stations — never silently picks one.
- **`UNMATCHED`:** No canonical station matches (e.g., Phase IV station absent from mid-2023 GTFS, line-suffixed gate code, or DMRC Excel spelling drift) — never invents a station or merges by GPS proximity. All unmatched names are surfaced for audited `station_aliases` curation.

---

## 3. Future Snapshot Extension (`SNAPSHOT_SCHEMA_VERSION = "1.1.0"`)

Once unmatched DMRC station names are resolved through an audited `station_aliases` table and coordinate anomalies are reviewed, `snapshots/schema.py` can introduce a backward-compatible minor schema bump (`1.1.0`) adding read-only `station_gates` and `station_facilities` tables indexed by `station_id` for gate-level exit guidance and parking badges in the Expo mobile app.
