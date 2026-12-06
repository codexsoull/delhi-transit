# Delhi Transit — DMRC Corridor-Collapse Adapter Architecture

- **Milestone:** 05C — DMRC Corridor-Collapse Adapter & Real-Network Graph Dry-Run
- **Modules:** [etl/gtfs/dmrc_adapter.py](../etl/gtfs/dmrc_adapter.py), [etl/gtfs/dmrc_dry_run.py](../etl/gtfs/dmrc_dry_run.py)
- **Purpose:** Deterministically transform DMRC's directional/short-turn static GTFS `routes.txt` into canonical physical corridors, extract verified distance and travel-time deltas, deduplicate true multi-corridor interchanges, and bridge directly into `TransitGraph` (`graph/`).

---

## 1. Why a Corridor-Collapse Adapter Is Required

In the official `dmrc_static_gtfs_v1.zip` feed:
- `routes.txt` contains **36 separate `route_id`s** encoding direction (`_R`) and short-turn service patterns (e.g., 4 Red Line routes, 6 Yellow Line routes, 4 Blue Line routes) with blank `agency_id` and `route_color`.
- Naive `route_id`-level normalization produces **36 lines**, **830 boarding nodes**, and **1,163 false interchanges** (treating two directional variants of the same line at the same station as an interchange).

`etl/gtfs/dmrc_adapter.py` solves this cleanly before data reaches `TransitGraph` or PostgreSQL.

---

## 2. Corridor-Collapse & Operator Classification Rules

1. **Corridor Prefix Extraction:** Parses the corridor prefix preceding `_` in `route_long_name` (e.g., `RED_Rithala to Dilshad Garden` → `RED`, `ORANGE/AIRPORT_...` → `ORANGE/AIRPORT`, `RAPID_...` → `RAPID`, `AQUA_...` → `AQUA`).
2. **Explicit Operator Ownership:**
   - `RED`, `YELLOW`, `BLUE`, `GREEN`, `VIOLET`, `PINK`, `MAGENTA`, `GRAY`/`GREY`, `ORANGE/AIRPORT` → `operator_id = "DMRC"` (`9` corridors)
   - `RAPID` → `operator_id = "RAPID_METRO"` (`1` corridor)
   - `AQUA` → `operator_id = "NMRC"` (`1` corridor)
3. **Explicit Operator Scoping (`include_operators`):**
   - Defaults to `("DMRC",)` so legal scoping stays strictly aligned with DMRC authorization unless the caller explicitly requests `("DMRC", "NMRC", "RAPID_METRO")` for full-archive inspection.
   - Stops belonging exclusively to excluded operators are omitted so zero orphan nodes are created.

---

## 3. Physical Metric Extraction (Zero Guessing)

- **Track Distance (`shape_dist_traveled`):**
  - Computes consecutive positive `to_dist - from_dist` deltas along every trip.
  - **Automatic Unit Verification:** Compares the median raw delta against Haversine great-circle meters (`haversine_meters`) across consecutive stop pairs:
    - Median ratio in `[0.5, 5.0]` → `meters` (scale `1.0`)
    - Median ratio in `[0.0005, 0.005]` → `kilometers` (scale `1000.0`)
    - Otherwise → `unknown` (flagged in `AdapterDiagnostics`)
  - Aggregates deterministically via **median** across valid trips per directed `(canonical_line_id, from_stop_id, to_stop_id)` edge; leaves `distance_m = None` when no positive delta exists.
- **Track Travel Time (`stop_times.txt`):**
  - Computes consecutive positive `arrival_time - departure_time` deltas (supporting post-midnight times `> 24:00:00`) and aggregates deterministically via **median** per directed edge.

---

## 4. Boarding Nodes & Honest Interchange Handling

- **Canonical Boarding Nodes:** One `GraphNode` per `(canonical_line_id, stop_id)` (`node_id = "{line_id}__{stop_id}"`). Physically distinct stops (e.g., `Sikanderpur` (`68`) vs. `Sikanderpur (Rapid Metro)` (`148`)) are **never** merged by proximity.
- **Deduplicated Interchanges:** Directed `INTERCHANGE` edges are emitted only between distinct canonical lines sharing the exact same `stop_id`.
- **No Fabricated Transfer Times:** Because `transfers.txt` is absent in `dmrc_static_gtfs_v1.zip`, auto-detected `INTERCHANGE` edges explicitly set `duration_sec=None` and `walk_distance_m=None`. This causes `validate_transit_graph()` to flag `MISSING_INTERCHANGE_DURATION` and `routing/engine.py` to raise `InvalidGraphMetricError` on cross-line queries until verified interchange timings are provided in a future milestone.
