# Delhi Transit — Core Routing Engine Architecture

- **Milestone:** 07 — Core Routing Engine (Multi-Preference Dijkstra)
- **Package Root:** [routing/](../routing/)
- **Scope:** Deterministic, multi-source, multi-target Dijkstra over `TransitGraph` with three lexicographic preference profiles (`FASTEST`, `FEWEST_CHANGES`, `LEAST_WALK`), contiguous leg aggregation, and full provenance pass-through. *(Alternative route ranking is deferred to Milestone 08; fare calculation is deferred to Milestone 09.)*

---

## 1. Multi-Source, Multi-Target Search Design

Commuters specify journeys using canonical physical station IDs (`origin_station_id`, `destination_station_id`), while `TransitGraph` models line-specific boarding nodes (`station_line_memberships`):

1. **Multi-Source Seeding:** `find_route()` resolves `origin_station_id` via `graph.station_nodes[origin_station_id]` and seeds **every** boarding node at that station into the min-heap (`heapq`) at zero cost. This guarantees the commuter boards the optimal line directly without paying an artificial upfront `INTERCHANGE` penalty.
2. **Multi-Target Early Termination:** `destination_station_id` resolves to `dest_node_set = set(graph.station_nodes[destination_station_id])`. Because all edge increments are non-negative and lexicographic tuples are monotonically non-decreasing, the first popped node belonging to `dest_node_set` is guaranteed globally optimal—preventing redundant trailing transfers at the destination station.
3. **Transfer & Operator Filtering:** During edge expansion, `RouteRequest.allow_walking_transfers` gates `EdgeType.WALK` edges and `RouteRequest.allow_operator_changes` gates edges where `edge.is_operator_change is True`.
4. **Zero-Guess Metric Validation:** `advance_metrics()` raises `InvalidGraphMetricError` if any candidate edge lacks required physical metrics (`duration_sec is None`, non-positive `TRACK` duration/distance, or missing/negative `walk_distance_m` on transfer edges).

---

## 2. Deterministic Lexicographic Cost Profiles (`routing/cost.py`)

Using exact tuple ordering eliminates arbitrary floating-point scalar weights and guarantees deterministic tie-breaking via `node_id`:

| Preference | Priority Tuple `(primary, secondary, tertiary, quaternary, tie-breaker)` |
|---|---|
| `FASTEST` | `(total_duration_sec, transfer_count, total_walk_distance_m, total_stops, node_id)` |
| `FEWEST_CHANGES` | `(transfer_count, total_duration_sec, total_walk_distance_m, total_stops, node_id)` |
| `LEAST_WALK` | `(total_walk_distance_m, transfer_count, total_duration_sec, total_stops, node_id)` |

Where `transfer_count` counts both `EdgeType.INTERCHANGE` and `EdgeType.WALK` edges.

---

## 3. Contiguous Leg Aggregation (`routing/engine.py`)

After path reconstruction from `came_from`:
- Consecutive `EdgeType.TRACK` edges sharing the same `line_id` are collapsed into a single `RouteLeg` recording:
  - `from_station_id` / `from_station_name` → `to_station_id` / `to_station_name`
  - `stop_count` (number of track hops)
  - `duration_sec` and `distance_m` (summed across hops)
  - `intermediate_station_ids` (ordered tuple of passed stations strictly between endpoints)
- Every `EdgeType.INTERCHANGE` and `EdgeType.WALK` edge remains an explicit standalone `RouteLeg` (`stop_count = 0`) preserving `walk_distance_m`, `is_paid_area`, and `requires_new_ticket`.

---

## 4. Extension Points for Upcoming Milestones

- **Milestone 08 (Alternative Route Ranking / K-Shortest Paths):**
  - `find_route()` can be invoked inside Yen's K-shortest loopless paths or edge-penalization loops over the same `TransitGraph` and `make_priority_key()` profiles, with route-diversity deduplication across `RouteLeg` sequences.
- **Milestone 09 (Multi-Operator Fare Engine):**
  - `RouteResult` preserves `total_track_distance_m` separately from `total_walk_distance_m` and exposes per-leg `operator_id`, `line_id`, `stop_count`, `distance_m`, and `requires_new_ticket`—providing exact inputs for DMRC distance slabs, Airport Express overrides, NMRC station-count slabs, and additive cross-operator ticketing.
