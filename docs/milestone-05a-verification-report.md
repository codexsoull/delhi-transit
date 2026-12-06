# Milestone 05A — Verification Report

- **Date:** `2026-12-06`
- **Overall Milestone Status:** **PARTIAL — Python GTFS Hardening & CI Pipeline Complete; Live PostgreSQL + PostGIS CI Run Blocked by Missing GitHub Remote**

> **Strict Execution Honesty Notice**
> Per Milestone 05A rules (*"Do not claim tests passed without execution evidence. Report all failures honestly."*), live PostgreSQL 16 + PostGIS migrations and SQL integrity tests have **not yet been executed** because:
> 1. Neither `psql` nor `docker` is installed on the local Windows workstation.
> 2. This local Git repository currently has **no configured GitHub remote** (`git remote -v` is empty) and `gh` CLI is not installed, so GitHub Actions cannot be triggered automatically from this session.

---

## 1. Database Environment Details

| Component | Target CI Environment (`.github/workflows/database-verification.yml`) | Local Workstation (`2026-12-06`) |
|---|---|---|
| PostgreSQL | `postgis/postgis:16-3.4` (PostgreSQL 16) | **Not installed** |
| PostGIS | PostGIS `3.4` (bundled in CI image) | **Not installed** |
| Extensions | `pgcrypto`, `postgis`, `pg_trgm`, `btree_gist` | **Pending CI / Docker** |
| GitHub Remote / Actions | Configured in `.github/workflows/database-verification.yml` | **No `origin` remote configured** |
| Python | Python `3.12` (CI) / `3.14.6` (Local) | **Available (`Python 3.14.6`)** |

---

## 2. Migration Execution & SQL Test Results

| Artifact | Execution Status | Evidence / Blocker |
|---|---|---|
| [database/migrations/001_initial_schema.sql](../database/migrations/001_initial_schema.sql) | **Pending live execution** | Blocked by missing local PostgreSQL/Docker and unconfigured GitHub remote. |
| [database/migrations/002_integrity_hardening.sql](../database/migrations/002_integrity_hardening.sql) | **Pending live execution** | Blocked by missing local PostgreSQL/Docker and unconfigured GitHub remote. |
| [database/tests/01_verify_schema.sql](../database/tests/01_verify_schema.sql) | **Pending live execution** | Ready for CI execution. |
| [database/tests/02_test_integrity_constraints.sql](../database/tests/02_test_integrity_constraints.sql) | **Pending live execution** | Ready for CI execution (wrapped in `BEGIN; ... ROLLBACK;`). |

### How to Complete Live PostgreSQL + PostGIS Verification Immediately

Push this repository to GitHub (the workflow triggers automatically on push to `database/**`, `etl/**`, or `.github/workflows/database-verification.yml`, and also supports manual `workflow_dispatch`):

```bash
git add .
git commit -m "Milestone 04A-05A: PostgreSQL schema, tests, CI workflow, and GTFS ETL"
git remote add origin https://github.com/<your-org-or-user>/delhi-transit.git
git push -u origin main
```

Once the GitHub Actions run completes, paste the `SELECT version();`, `SELECT PostGIS_Full_Version();`, migration logs, and `PASS:` notices into this report to close Milestone 05A.

---

## 3. CI Workflow Enhancements (`.github/workflows/database-verification.yml`)

Updated [.github/workflows/database-verification.yml](../.github/workflows/database-verification.yml) to ensure:
- Fresh isolated `postgis/postgis:16-3.4` container per run with `pg_isready` health check.
- Explicit logging of `SELECT version();` and `SELECT PostGIS_Full_Version();`.
- Ordered execution of `001_initial_schema.sql` then `002_integrity_hardening.sql` with `-v ON_ERROR_STOP=1 --echo-errors`.
- Execution of `01_verify_schema.sql` and `02_test_integrity_constraints.sql`.
- Post-test assertion confirming `0` persisted synthetic rows remain after transaction rollback.
- Isolated Python ETL unit test execution (`python -m unittest discover -s etl/tests -p "test_*.py" -v`).

---

## 4. GTFS Compatibility Hardening Changes

Reviewed [etl/gtfs/parser.py](../etl/gtfs/parser.py) and [etl/gtfs/validator.py](../etl/gtfs/validator.py) against the official [GTFS Schedule Reference](https://gtfs.org/documentation/schedule/reference/):

1. **Post-midnight service-day times (`> 24:00:00`):**
   - Updated `GTFS_TIME_RE` to `^(\d+):([0-5]\d):([0-5]\d)$` to support arbitrarily high service-day hours (`24:05:00`, `25:35:00`, etc.) while preserving chronological ordering checks (`BACKWARD_TRIP_TIME` rejects `25:40:00` → `25:35:00`).
2. **Non-consecutive increasing `stop_sequence`:**
   - Verified and explicitly tested non-consecutive increasing sequences (`10, 25, 40` and `5, 15`) without requiring consecutive `1, 2, 3` numbering.
3. **`feed_info.txt` conditional presence & recommended metadata:**
   - Added `translations.txt` recognition in `parser.py`.
   - Missing `feed_info.txt` when `translations.txt` is present raises **`MISSING_CONDITIONAL_FEED_INFO` (error)**.
   - Missing `feed_info.txt` when `translations.txt` is absent raises **`MISSING_FEED_INFO` (warning)** while allowing the feed to pass.
   - Present `feed_info.txt` missing `feed_start_date`, `feed_end_date`, or `feed_version` raises **`MISSING_RECOMMENDED_FEED_METADATA` (warning)**; inverted feed date ranges raise **`INVERTED_FEED_DATE_RANGE` (error)**.
4. **Conditional service calendars (`calendar.txt` & `calendar_dates.txt`):**
   - Verified `calendar_dates.txt`-only feeds (`exception_type=1`) pass cleanly with zero warnings when `calendar.txt` is omitted.
   - Added `SERVICE_WITHOUT_ACTIVE_DATES` warning if a `service_id` only appears as removed (`exception_type=2`) without a `calendar.txt` entry.

---

## 5. Python ETL Test Results (Executed Locally)

Command executed on `2026-12-06` (`Python 3.14.6`):

```bash
python -m unittest discover -s etl/tests -p "test_*.py" -v
```

Result: **11/11 tests PASSED (`0.091s`, exit code `0`)**:
- `test_calendar_dates_only_service_calendar_supported` — OK
- `test_conditional_feed_info_required_when_translations_present` — OK
- `test_detects_broken_foreign_keys_sequences_and_times` — OK
- `test_detects_duplicate_stop_and_invalid_coordinates` — OK
- `test_detects_inverted_calendar_range_and_missing_required_columns` — OK
- `test_feed_info_missing_recommended_metadata_emits_warning` — OK
- `test_markdown_report_contains_provenance_and_findings` — OK
- `test_optional_files_absent_handled_gracefully_with_feed_info_warning` — OK
- `test_post_midnight_backward_time_rejected` — OK
- `test_post_midnight_service_day_times_and_non_consecutive_sequences` — OK
- `test_valid_synthetic_feed_passes_validation_and_normalizes` — OK

---

## 6. Remaining Warnings & Blockers

1. **Live PostgreSQL + PostGIS CI execution is still pending** until a GitHub remote is connected and pushed (or Docker/PostgreSQL 16 + PostGIS is installed locally).
2. **Production transit tables remain empty** until OTD/DTS license clearance, Phase IV DMRC GTFS freshness verification, and NMRC/GMRL permissions are secured.
