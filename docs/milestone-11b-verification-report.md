# Delhi Transit — Milestone 11B Verification Report

- **Milestone:** 11B — DMRC Gate & Parking Excel Ingestion & Station Reconciliation
- **Date:** 6 December 2026
- **Environment:** Windows, Python `3.14.6` (`openpyxl 3.1.5`), Node.js `v24.19.0`

---

## 1. Real Local DMRC Excel Dry-Run Findings (`etl/raw/`, outside Git)

Command executed locally:
```bash
python -m etl.supplementary.dry_run \
  --gtfs etl/raw/dmrc_static_gtfs_v1.zip \
  --gates-xlsx etl/raw/dmrc_station_and_gate_locations.xlsx \
  --parking-xlsx etl/raw/dmrc_station_details_with_parking.xlsx \
  --output-json etl/reports/dmrc_supplementary_dry_run.json
```

- **Canonical GTFS Reference:** `dmrc_static_gtfs_v1.zip` (`SHA-256: bd184a7e13907a223032b3b7886babe52ac16b6149f8404f508712b87492fc1b`), `262` canonical stations (`DMRC`, `NMRC`, `RAPID_METRO`).

| Dataset | Workbook & SHA-256 | Sheets | Rows Scanned | Valid Rows | Validation | `MATCHED` | `AMBIGUOUS` | `UNMATCHED` |
|---|---|---|---|---|---|---|---|---|
| `station_gates` | `dmrc_station_and_gate_locations.xlsx` (`098b998f44bc...1d6d3b`) | `stations`, `gates` | `687` | `625` | `188` errors, `0` warnings | `465` (`74.4%`) | `0` | `160` (`66` distinct names/codes) |
| `station_facilities` | `dmrc_station_details_with_parking.xlsx` (`ca6beda45b3f...92bd6d`) | `Sheet1` | `261` | `261` | `0` errors, `0` warnings | `213` (`81.6%`) | `0` | `48` (`46` distinct names) |

### Notable Real-World Findings (Zero-Guess Quarantining)
- **`station_gates` Validation Error Breakdown (`188` total):**
  - `INVALID_COORDINATE_FORMAT`: `84` (malformed raw coordinate strings)
  - `MISSING_REQUIRED_FIELD`: `62` (rows missing gate name or station code)
  - `COORDINATE_OUT_OF_NCR_BOUNDS`: `25` (coordinates outside NCR `[28.0, 29.2]` / `[76.5, 78.0]`)
  - `INCOMPLETE_COORDINATE_PAIR`: `17` (cleared to `NULL` to preserve `chk_sg_lat_lon_pair`)
- **Top Unmatched Gate Codes/Names (`66` distinct):** Line-suffixed interchange codes present in the `gates` sheet but absent from the `stations` sheet (`BCGN L-8`, `BCGN-3`, `CTST-2`, `CTST-6`, `HKS-2`, `INA 7`, `KKDA-4`, `KKDA-7`, `LJPN7`, `NSHP-1`, `RG-3`) and renamed/spacing variants (`Millennium City Centre Gurugram`, `Anand Vihar Isbt`, `Janakpuri East`, `Janakpuri West`, `Sector - 34 Noida`).
- **Top Unmatched Parking Names (`46` distinct):** Official Excel spelling drift & spacing variants vs. GTFS `stops.txt` (`Central Secretariate`, `Ecorts Mujeshar`, `Hazrat Nizamudin`, `South Extention`, `Rajan Nahar Singh Balabgarh`, `Sec52 Noida`, `Sector Fifty Nine Noida`, `Delhi Cant`, `R K Asharam Marg`).

---

## 2. Local Automated Test Results

### Python Test Suites (`46 / 46 PASSED`)
| Suite | Result | Duration |
|---|---|---|
| `etl/tests` (includes `test_supplementary_excel.py`) | **18 / 18 PASSED** | `0.263s` |
| `graph/tests` | **8 / 8 PASSED** | `0.010s` |
| `routing/tests` | **11 / 11 PASSED** | `0.011s` |
| `fares/tests` | **6 / 6 PASSED** | `0.008s` |
| `snapshots/tests` | **3 / 3 PASSED** | `0.328s` |

### Mobile TypeScript Offline Test Suite (`13 / 13 PASSED`)
- `npm run test:offline`: `5/5` routing/fare engine tests + `8/8` snapshot downloader tests — **13/13 PASSED**.

---

## 3. Scope & Git Hygiene Audit
- Zero files from `etl/raw/` or `etl/reports/` are tracked or staged.
- Zero changes to Expo mobile files (`app/`, `components/`, `features/`, `services/`) or PostgreSQL SQL migrations (`001_initial_schema.sql`, `002_integrity_hardening.sql`).
- `etl/requirements.txt` updated with `openpyxl>=3.1.0` and installed in CI job `verify-gtfs-etl`.
