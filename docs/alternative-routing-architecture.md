# Delhi Transit — Alternative Route Optimization Architecture

- **Milestone:** 08 — Alternative Route Optimization (K-Shortest Paths & Corridor Deduplication)
- **Modules:** [routing/alternatives.py](../routing/alternatives.py), [routing/engine.py](../routing/engine.py), [routing/models.py](../routing/models.py), [routing/cli.py](../routing/cli.py)
- **Purpose:** Discover, deduplicate, prune, and rank genuinely distinct alternative metro routes powering the mobile **"Other routes"** (`AlternativeRouteCard`) experience.

---

## 1. Multi-Source Yen's K-Shortest Loopless Paths

`find_routes_with_alternatives(graph, request)` builds on `_find_route_edges(...)` in `routing/engine.py` with three critical transit-specific adaptations:

1. **Multi-Source Origin Branching (`spur_idx == 0`):**
   - Because `origin_station_id` maps to multiple line-specific boarding nodes (`graph.station_nodes[origin_station_id]`), branching at `spur_idx == 0` searches from **all** origin boarding nodes while blocking the first edge of every previously accepted path. This allows discovering alternative corridors starting on a different metro line directly at the origin station without artificial upfront `INTERCHANGE` penalties.
2. **Physical-Station Loop Prevention:**
   - At any spur node `spur_idx > 0`, the search blocks:
     - All `node_id`s in the root prefix (`excluded_node_ids`).
     - All physical `station_id`s already visited strictly before the spur station (`excluded_station_ids`), while still allowing a valid intra-station `INTERCHANGE` at the spur station itself.
     - Edges already taken from the spur node by prior paths sharing the exact same root prefix (`excluded_edge_ids`).
   - Concatenated candidate paths are additionally verified by `_has_physical_station_loop()` so no returned route can ever revisit a physical station via another line.
3. **Bounded Deterministic Candidate Search:**
   - Raw candidate generation is capped at `max(max_alternatives * 6, 12)` and uses a deterministic `heapq` keyed by `(make_priority_key(preference, metrics, end_node_id), edge_id_tuple)` so identical inputs always yield identical rankings.

---

## 2. Corridor Deduplication & Pruning Pipeline

Raw Yen's candidates pass through three strict filters before inclusion in `RouteSearchResponse.alternatives`:

| Filter | Rule | Commuter Benefit |
|---|---|---|
| **1. Corridor Signature Deduplication** | Computes `corridor_signature(route)` as the sequence of `LINE:<line_id>` and `WALK:<from_st>-><to_st>` tokens. Candidates matching `primary_route` or an already-accepted alternative are discarded. | Collapses near-duplicate transfer variations (e.g., transferring one station earlier between the same two lines) into one optimal representative per corridor. |
| **2. Detour Cap** | Discards any candidate with `total_duration_sec > primary_route.total_duration_sec * request.max_duration_ratio` (default `1.5`). | Prevents surfacing absurdly slow detours just to fill the alternatives list. |
| **3. Strict Dominance Pruning** | Discards any candidate where `primary_route` or an accepted alternative is `<=` on all four dimensions `(duration_sec, transfer_count, walk_distance_m, total_stops)` and strictly `<` on at least one. | Guarantees every shown alternative offers a genuine trade-off (e.g., fewer transfers, less walking, or fewer stops). |

---

## 3. Mapping to the Mobile Route Results UI (`RouteResultsView`)

| `RouteSearchResponse` Field | Mobile UI Component |
|---|---|
| `primary_route` | `RouteHeader`, `JourneySummary`, `RouteTimeline` (`MetroLineSegment` + `InterchangeIndicator`) |
| `alternatives` | `"Other routes"` section (`AlternativeRouteCard` rows — tapping promotes the selected alternative to primary) |
| `preference` | `RoutePreferenceSelector` (`Fastest`, `Fewest Changes`, `Least Walk`) |
| `provenance` | Dataset version & verification metadata (plus future Milestone 09 fare layer attached per `RouteResult`) |
