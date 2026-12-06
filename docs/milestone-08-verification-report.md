# Milestone 08 — Alternative Route Optimization Verification Report

- **Date:** `2026-12-06`
- **Scope Executed:** Strictly synthetic (`SYNTH_*`) multi-corridor, multi-operator fixtures.
- **Restrictions Honored:** Zero fare calculation implemented (Milestone 09), zero mobile UI edits, zero SQL migration edits, zero files committed from `etl/raw/` or `etl/reports/`.

---

## 1. Local Automated Test Results (`Python 3.14.6`)

### 1.1 Routing Engine & Alternatives (`routing/tests`)
Command:
```bash
python -m unittest discover -s routing/tests -p "test_*.py" -v
```
Result: **11/11 tests PASSED (`0.016s`, exit code `0`)**
- `test_alternatives.py` (**5/5 PASSED**):
  - `test_corridor_deduplication_strict_dominance_and_detour_cap` — OK
  - `test_determinism_and_provenance` — OK
  - `test_discovers_distinct_multi_corridor_alternatives_and_respects_preferences` — OK
  - `test_filters_and_edge_cases` — OK
  - `test_single_path_network_and_missing_metric_error` — OK
- `test_routing_engine.py` (**6/6 PASSED**): all Milestone 07 tests continue to pass untouched.

### 1.2 Network Graph (`graph/tests`)
Result: **8/8 tests PASSED (`0.016s`, exit code `0`)**

### 1.3 Python GTFS ETL (`etl/tests`)
Result: **14/14 tests PASSED (`0.116s`, exit code `0`)**

### 1.4 CLI Extension Check
Command:
```bash
python -m routing.cli --help
```
Result: **Exited `0`** — confirmed `--alternatives` and `--max-duration-ratio` flags alongside existing `--origin`, `--destination`, `--preference`, `--no-walk`, `--no-operator-change`, and `--format`.

---

## 2. CI Workflow Discovery

`.github/workflows/database-verification.yml` runs `python -m unittest discover -s routing/tests -p "test_*.py" -v` inside the `verify-routing-engine` job, automatically discovering and executing both `test_routing_engine.py` and `test_alternatives.py` alongside `verify-postgres-schema`, `verify-gtfs-etl`, and `verify-network-graph`.

---

## 3. Readiness for Milestone 09 (Fare Calculation Engine)

Both `primary_route` and every route in `alternatives` are full `RouteResult` objects carrying `total_track_distance_m` separately from `total_walk_distance_m`, plus per-leg `operator_id`, `line_id`, `stop_count`, `distance_m`, and `requires_new_ticket` — ready for Milestone 09's multi-operator fare calculator.
