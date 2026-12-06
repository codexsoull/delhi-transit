# Milestone 05B — DMRC Static GTFS Validation Report

- **Source Portal:** Delhi Transport Stack (`https://delhi.transportstack.in/data-services`)
- **License Reference:** Delhi Transport Stack `LicenceAgreement1.0.pdf`
- **Authorization Status:** Owner signed off (`2026-12-06`)
- **Validation Command Executed:**
  ```bash
  python -m etl.gtfs.dry_run "etl/raw/dmrc_static_gtfs_v1.zip" \
    --source DMRC_DTS \
    --version dmrc_static_gtfs_v1 \
    --license "Delhi Transport Stack LicenceAgreement1.0.pdf" \
    --report-out "etl/reports/dmrc_validation_report.md" \
    --preview-out "etl/reports/dmrc_import_preview.json"
  ```
- **Dry-Run Exit Code:** `0` (**PASS — 0 Structural Errors, 1 Warning**)
- **Verification Status:** `unverified` *(requires Phase IV delta handling, calendar expiry review, and corridor normalization before staging)*

---

## 1. Archive Provenance & File Inventory

| Field | Value |
|---|---|
| **Original Filename** | `dmrc_static_gtfs_v1.zip` |
| **File Size** | `1,134,673` bytes (`~1.08 MB`) |
| **Download Date (IST)** | `2026-12-06 12:42:58` |
| **SHA-256 Checksum** | `bd184a7e13907a223032b3b7886babe52ac16b6149f8404f508712b87492fc1b` |
| **Internal Latest File Timestamp** | `2023-08-10 11:59:24` (`calendar.txt`) |
| **Feed Version (`feed_info.txt`)** | *Not present* (`feed_info.txt` omitted from archive) |
| **Calendar Start / End Date** | `20190101` → `20251231` (**EXPIRED as of `2026-12-06`**) |

### Files Inside Archive

| GTFS File | Present | Uncompressed Size | ZIP Member Timestamp | Row Count |
|---|---|---|---|---|
| `agency.txt` | Yes | `185 B` | `2023-03-28 20:54:50` | `1` |
| `stops.txt` | Yes | `10,617 B` | `2023-08-10 01:24:08` | `262` |
| `routes.txt` | Yes | `2,324 B` | `2023-03-28 20:54:50` | `36` *(directional/short-turn variants across 11 physical corridors)* |
| `trips.txt` | Yes | `179,499 B` | `2023-08-10 11:58:18` | `5,438` |
| `stop_times.txt` | Yes | `6,153,345 B` | `2023-08-10 11:58:18` | `128,434` |
| `calendar.txt` | Yes | `208 B` | `2023-08-10 11:59:24` | `3` (`weekday`, `saturday`, `sunday`) |
| `shapes.txt` | Yes | `276,119 B` | `2023-03-28 20:54:50` | `6,643` |
| `calendar_dates.txt` | No *(optional)* | — | — | — |
| `transfers.txt` | No *(optional)* | — | — | — |
| `feed_info.txt` | No *(recommended)* | — | — | — |

*(Note: Archive also contains 7 macOS metadata entries under `__MACOSX/._*`, which the parser ignored cleanly.)*

---

## 2. Structural Validation Findings

| Severity | Code | File | Details |
|---|---|---|---|
| **WARNING** | `MISSING_FEED_INFO` | `feed_info.txt` | Recommended `feed_info.txt` is absent; publisher/version metadata cannot be verified from the archive itself. |

All structural checks passed with **0 errors**:
- **Required files & columns:** All present and valid.
- **Identifiers & foreign keys:** Zero duplicate `stop_id`s, `route_id`s, `trip_id`s, or `service_id`s; zero broken FK references across `routes`, `trips`, `stop_times`, and `calendar`.
- **Duplicate `stop_name` check:** `0` exact duplicate `stop_name` strings across all 262 stops (note: `Sikanderpur` and `Sikanderpur (Rapid Metro)` exist as two separate stops).
- **Stop sequences & times:** All `128,434` `stop_times.txt` rows passed monotonic sequence and `HH:MM:SS` time validation.
- **Geographic coordinates:** All `262` stops fall within valid Delhi NCR bounds:
  - Latitude range: `[28.339899, 28.742872]`
  - Longitude range: `[76.919128, 77.544075]`
- **Track distance coverage:** `128,434 / 128,434` (`100%`) of `stop_times.txt` rows include `shape_dist_traveled`, and `shapes.txt` provides `6,643` polyline points.

---

## 3. Critical Operational & Quality Findings (Beyond Schema Validity)

1. **Expired Service Calendar (`calendar.txt`):** All three services (`weekday`, `saturday`, `sunday`) cover `20190101` through `20251231`. As of `2026-12-06`, the calendar is **expired by ~11 months**.
2. **Archive Age (`2023-08-10`):** Internal ZIP timestamps confirm the dataset reflects mid-2023 operations and predates late-2023 through 2026 network openings (detailed in [docs/dmrc-phase-iv-gap-report.md](./dmrc-phase-iv-gap-report.md)).
3. **Missing `agency_id` and `route_color` in `routes.txt`:** All 36 rows leave `agency_id` and `route_color` blank, even though `routes.txt` includes `AQUA` (NMRC) and `RAPID` (Gurugram Rapid Metro) alongside DMRC corridors.
4. **Directional/Short-Turn Route Explosion:** `routes.txt` models each direction and short-turn service pattern as a separate `route_id` (36 rows for 11 physical lines), which must be collapsed into canonical lines + branches before PostgreSQL staging.
5. **No `transfers.txt`:** Cross-station pedestrian transfers (`Noida Sec-52` ↔ `Noida Sector 51`, `Dhaula Kuan` ↔ `Durgabai Deshmukh South Campus`) are absent from the feed and must be explicitly verified and added to `walking_transfers`.
