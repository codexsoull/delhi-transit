# Milestone 09 — Fare Calculation Engine Verification Report

- **Date:** `2026-12-06`
- **Scope Executed:** Strictly synthetic (`SYNTH_*`) fare rules and routes across distance slabs, station-count slabs, flat fares, corridor overrides, multi-operator additive ticketing, day types, effective dates, and `Decimal` discounts.
- **Restrictions Honored:** Zero hardcoded real DMRC/NMRC/Rapid Metro fare tables, zero mobile UI edits, zero SQL migration edits, zero files committed from `etl/raw/` or `etl/reports/`.

---

## 1. Local Automated Test Results (`Python 3.14.6`)

| Package | Command | Result |
|---|---|---|
| **`fares/tests`** | `python -m unittest discover -s fares/tests -p "test_*.py" -v` | **6/6 PASSED (`0.012s`)** |
| **`routing/tests`** | `python -m unittest discover -s routing/tests -p "test_*.py" -v` | **11/11 PASSED (`0.017s`)** |
| **`graph/tests`** | `python -m unittest discover -s graph/tests -p "test_*.py" -v` | **8/8 PASSED (`0.016s`)** |
| **`etl/tests`** | `python -m unittest discover -s etl/tests -p "test_*.py" -v` | **14/14 PASSED (`0.121s`)** |
| **Total** | — | **39/39 PASSED (`0` failures)** |

### CLI Verification
- `python -m fares.cli --help` exited `0` with expected arguments (`snapshot`, `fare_rules`, `--origin`, `--destination`, `--preference`, `--date`, `--day-type`, `--payment`, `--off-peak`, `--format`).

---

## 2. CI Workflow Integration (5 Parallel Jobs)

Updated [.github/workflows/database-verification.yml](../.github/workflows/database-verification.yml) to add `verify-fare-engine` alongside:
1. `verify-postgres-schema` (PostgreSQL 16 + PostGIS migrations & SQL integrity tests)
2. `verify-gtfs-etl` (`etl/tests`)
3. `verify-network-graph` (`graph/tests`)
4. `verify-routing-engine` (`routing/tests`)
5. `verify-fare-engine` (`fares/tests`)

---

## 3. Readiness for Milestone 10 (Offline SQLite Snapshot & Mobile Integration)

All core backend/domain layers are now modular, deterministic, provenance-tracked, and CI-verified:
- PostgreSQL + PostGIS schema (`database/`)
- Static GTFS validator & DMRC corridor-collapse adapter (`etl/`)
- Multi-operator `TransitGraph` & topology validator (`graph/`)
- Multi-preference Dijkstra & Yen's K-shortest alternatives (`routing/`)
- Rule-driven `Decimal` fare engine (`fares/`)
