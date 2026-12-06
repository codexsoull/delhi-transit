# Milestone 07 — Core Routing Engine Verification Report

- **Date:** `2026-12-06`
- **Scope Executed:** Strictly synthetic (`SYNTH_*`) multi-line, multi-operator transit graphs.
- **Real DMRC Data Status:** **Pending Milestone 05B Owner Authorization** (no real DMRC, NMRC, or Rapid Metro stations, lines, schedules, or fares were fabricated or imported).

---

## 1. Local Automated Test Results (`Python 3.14.6`)

### 1.1 Core Routing Engine Unit Tests (`routing/tests`)
Command:
```bash
python -m unittest discover -s routing/tests -p "test_*.py" -v
```
Result: **6/6 tests PASSED (`0.008s`, exit code `0`)**
- `test_determinism_and_provenance_preservation` — OK
- `test_missing_edge_metric_raises_invalid_graph_metric_error` — OK
- `test_multi_source_avoids_redundant_origin_interchange_and_aggregates_legs` — OK
- `test_same_origin_destination_and_error_cases` — OK
- `test_three_preferences_select_three_distinct_optimal_paths` — OK
- `test_transfer_and_operator_change_filters` — OK

### 1.2 Network Graph Unit Tests (`graph/tests`)
Command:
```bash
python -m unittest discover -s graph/tests -p "test_*.py" -v
```
Result: **8/8 tests PASSED (`0.015s`, exit code `0`)**

### 1.3 Python GTFS ETL Unit Tests (`etl/tests`)
Command:
```bash
python -m unittest discover -s etl/tests -p "test_*.py" -v
```
Result: **11/11 tests PASSED (`0.092s`, exit code `0`)**

### 1.4 Dry-Run CLI Check
Command:
```bash
python -m routing.cli --help
```
Result: **Exited `0`** with expected arguments (`snapshot`, `--origin`, `--destination`, `--preference`, `--no-walk`, `--no-operator-change`, `--format`).

---

## 2. CI Workflow Integration

Updated [.github/workflows/database-verification.yml](../.github/workflows/database-verification.yml) to run **4 parallel verification jobs**:
1. `verify-postgres-schema` (PostgreSQL 16 + PostGIS migrations & integrity tests)
2. `verify-gtfs-etl` (`etl/tests`)
3. `verify-network-graph` (`graph/tests`)
4. `verify-routing-engine` (`routing/tests`)

---

## 3. Honest Status & Follow-Up

- **Verified:** Multi-preference Dijkstra (`FASTEST`, `FEWEST_CHANGES`, `LEAST_WALK`), multi-source/multi-target boarding optimality, contiguous leg aggregation, walking/operator filters, error handling (`StationNotFoundError`, `NoRouteFoundError`, `InvalidGraphMetricError`), determinism, and provenance preservation on synthetic fixtures.
- **Pending Real Data:** Live DMRC route queries await Milestone 05B authorization ([docs/dmrc-data-authorization-checklist.md](./dmrc-data-authorization-checklist.md)).
- **Next Engineering Milestone (Milestone 08):** Alternative route generation & ranking (K-shortest diverse routes) built cleanly atop `routing/` and `graph/`.
