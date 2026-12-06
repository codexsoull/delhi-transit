# Delhi Transit — Database Verification Report

- **Milestone:** 04B — Database Verification & ETL Foundation
- **Inspection Date:** `2026-12-06`
- **Migrations Reviewed:**
  - [database/migrations/001_initial_schema.sql](../database/migrations/001_initial_schema.sql)
  - [database/migrations/002_integrity_hardening.sql](../database/migrations/002_integrity_hardening.sql)

---

## 1. PostgreSQL Environment Status

| Tool / Runtime | Local Workstation Status | Notes |
|---|---|---|
| PostgreSQL (`psql`) | **Not installed** | Checked PATH and `C:\Program Files\PostgreSQL`. |
| Docker | **Not installed** | Checked PATH and `C:\Program Files\Docker`. |
| Python | **Available (`Python 3.14.6`)** | Used to execute the GTFS ETL unit test suite (`6/6` passed). |
| CI PostGIS Runner | **Configured** | [.github/workflows/database-verification.yml](../.github/workflows/database-verification.yml) using `postgis/postgis:16-3.4`. |

> **Honest Execution Statement:** Because neither PostgreSQL nor Docker is available on this local workstation, live SQL migrations and database constraint tests have **not** been executed locally yet. All automated SQL test suites and the GitHub Actions PostGIS service workflow are ready to run immediately in CI or on any workstation with Docker/PostgreSQL 16 + PostGIS.

---

## 2. Schema Review Findings & Hardening Changes (`002_integrity_hardening.sql`)

A line-by-line review of `001_initial_schema.sql` identified **4 concrete schema weaknesses**, all resolved additively in [002_integrity_hardening.sql](../database/migrations/002_integrity_hardening.sql) without rewriting `001_initial_schema.sql`:

| # | Area Reviewed | Problem Discovered in `001_initial_schema.sql` | Resolution in `002_integrity_hardening.sql` |
|---|---|---|---|
| **1** | **Walking Transfer Operator Consistency** | `walking_transfers.from_operator_id` and `to_operator_id` referenced `operators(id)` independently of `from_station_id` and `to_station_id`, allowing an endpoint station to be tagged with the wrong operator. | Added `UNIQUE (id, operator_id)` on `stations` and composite FKs `fk_wt_from_station_operator` / `fk_wt_to_station_operator` referencing `stations(id, operator_id)`. |
| **2** | **PostGIS Geometry ↔ Lat/Lon Sync** | `chk_stations_location_sync` and `chk_sg_location_sync` verified only that `location` was inside the NCR bounding box, not that `location` matched `latitude`/`longitude` or was populated whenever `latitude`/`longitude` were populated. | Replaced both CHECK constraints so `(latitude, longitude, location)` must be either all `NULL` or all `NOT NULL` with `ABS(ST_Y - latitude) <= 0.00001` and `ABS(ST_X - longitude) <= 0.00001`. |
| **3** | **Effective-Date Overlap in Schedules & Fares** | `UNIQUE (line_id, station_id, direction_terminal_station_id, day_type, effective_from)` prevented identical start dates, but still permitted overlapping date ranges (e.g., `Jan–Dec` overlapping `Jun–Jan`). Same risk existed on `fare_rules` slabs. | Enabled `btree_gist` and added GiST exclusion constraints `excl_os_no_overlapping_dates` on `operating_schedules` and `excl_fare_no_overlapping_slabs` on `fare_rules` for non-deprecated rows. |
| **4** | **Cascading Deletion Risk** | `station_line_memberships` and `walking_transfers` used `ON DELETE CASCADE` on `stations(id)` / `metro_lines(id)`, creating risk of silently wiping verified routing edges on accidental deletion. | Replaced those foreign keys with `ON DELETE RESTRICT`. |

### Additional Items Reviewed & Confirmed Sound
- **Geographic bounds (`lat 27.5–29.5`, `lon 76.2–78.2`):** Confirmed appropriately scoped for Delhi NCR (Delhi, Noida, Greater Noida, Gurugram, Faridabad, Ghaziabad, Bahadurgarh) with expansion headroom while rejecting `(0, 0)` and swapped lat/lon.
- **Directed connections:** `station_connections` models directed `(from_membership_id -> to_membership_id)` edges with `is_bidirectional` metadata, cleanly supporting one-way loops (e.g., Gurugram Rapid Metro Cyber City loop).
- **Record-level provenance:** All 13 transit tables carry `data_source_id`, `dataset_version_id`, `verification_status`, `last_verified_at`, `effective_from`, and `effective_to`.

---

## 3. Automated SQL Verification Suite Ready for Execution

| Test File | Coverage | Status |
|---|---|---|
| [database/tests/01_verify_schema.sql](../database/tests/01_verify_schema.sql) | Extensions (`pgcrypto`, `postgis`, `pg_trgm`, `btree_gist`), all 15 tables, `>=15` triggers, `>=25` custom indexes, `>=30` FKs, and `002` hardening constraints. | **Pending PostGIS runtime** |
| [database/tests/02_test_integrity_constraints.sql](../database/tests/02_test_integrity_constraints.sql) | Uniqueness, FK & composite FK rejection, cross-station interchange rejection, invalid/drifted coordinates, PostGIS `ST_Distance`, self-edges, walking-transfer operator mismatch, negative travel times, invalid fare ranges/discounts/dates, overlapping schedule exclusion, `ON DELETE RESTRICT`, and full `ROLLBACK`. | **Pending PostGIS runtime** |
