# Milestone 06 — Network Graph Verification Report

- **Date:** `2026-12-06`
- **Scope Executed:** Purely synthetic (`SYNTH_*`) multi-line, multi-operator fixtures and schema-aligned DB-API loader tests.
- **Real DMRC Data Status:** **Pending Milestone 05B Owner Authorization** (zero fabricated DMRC, NMRC, or Rapid Metro stations, lines, timings, or fares were introduced).

---

## 1. Local Automated Test Results (`Python 3.14.6`)

### 1.1 Network Graph Unit Tests (`graph/tests`)
Command:
```bash
python -m unittest discover -s graph/tests -p "test_*.py" -v
```
Result: **8/8 tests PASSED (`0.019s`, exit code `0`)**
- `test_detects_orphan_nodes_and_disconnected_operator_components` — OK
- `test_deterministic_serialization_and_round_trip_checksum` — OK
- `test_enforces_transfer_separation_invariants` — OK
- `test_flags_one_way_edge_symmetry_warning` — OK
- `test_postgres_loader_expands_walking_transfers_without_merging_stations` — OK
- `test_rejects_duplicate_node_ids_and_broken_edge_references` — OK
- `test_rejects_invalid_physical_metrics_and_missing_provenance` — OK
- `test_valid_multi_operator_graph_builds_and_validates_cleanly` — OK

### 1.2 Existing Python GTFS ETL Tests (`etl/tests`)
Command:
```bash
python -m unittest discover -s etl/tests -p "test_*.py" -v
```
Result: **11/11 tests PASSED (`0.103s`, exit code `0`)**

### 1.3 Dry-Run CLI Check
Command:
```bash
python -m graph.cli --help
```
Result: **Exited `0`** with expected usage arguments (`snapshot`, `--report-out`, `--snapshot-out`).

---

## 2. CI Workflow Integration

Updated [.github/workflows/database-verification.yml](../.github/workflows/database-verification.yml) to add a third parallel job:
- `verify-postgres-schema` — PostgreSQL 16 + PostGIS migrations (`001`, `002`) and SQL integrity tests (`01`, `02`, clean rollback).
- `verify-gtfs-etl` — `python -m unittest discover -s etl/tests -p "test_*.py" -v`
- `verify-network-graph` — `python -m unittest discover -s graph/tests -p "test_*.py" -v`

---

## 3. Honest Status & Pending Items

- **Executed & Verified Locally:** All `graph/` modules, deterministic serialization/checksum verification, topology validator rules, DB-API loader logic, and all 19 unit tests (`8` graph + `11` ETL).
- **Pending Real Transit Data (Milestone 05B):** Running `graph/` against real DMRC PostgreSQL tables awaits project owner authorization of the official DMRC static GTFS archive ([docs/dmrc-data-authorization-checklist.md](./dmrc-data-authorization-checklist.md)).
- **Deferred to Milestone 07:** Routing algorithms (Dijkstra / multi-criteria search for Fastest, Fewest Changes, Least Walk) and offline `expo-sqlite` graph snapshot consumption on Android.
