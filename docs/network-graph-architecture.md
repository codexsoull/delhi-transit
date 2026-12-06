# Delhi Transit — Network Graph Architecture

- **Milestone:** 06 — Network Graph Construction & Topology Validation
- **Package Root:** [graph/](../graph/)
- **Scope:** Deterministic, multi-operator transit graph modeling, topology validation, and checksum-verified JSON snapshot serialization. *(Routing algorithms such as Dijkstra/A* are intentionally deferred to Milestone 07.)*

---

## 1. Core Architectural Invariants

Aligned directly with [docs/database-architecture.md](./database-architecture.md) and [database/migrations/001_initial_schema.sql](../database/migrations/001_initial_schema.sql):

1. **Line-Specific Boarding Nodes ≠ Physical Stations:**
   - Each `GraphNode` corresponds to one `station_line_memberships` row (`(station_id, line_id, branch_code)`), never a collapsed multi-line station.
   - `TransitGraph.station_nodes` maps each canonical `station_id` to its sorted tuple of boarding `node_id`s so future journey planners can resolve origin/destination stations to all valid boarding platforms cleanly.
2. **Strict Transfer Taxonomy (`TRACK` vs. `INTERCHANGE` vs. `WALK`):**
   - `TRACK`: Directed in-vehicle edge between two distinct stations on the **same `line_id`**.
   - `INTERCHANGE`: Intra-station transfer between two distinct lines within the **exact same `station_id`**.
   - `WALK`: Explicit, independently verified pedestrian transfer between **two physically separate stations** (`from_node.station_id != to_node.station_id`), carrying `is_operator_change`, `is_paid_area`, and `requires_new_ticket`. Nearby stations are **never** merged by geographic proximity.
3. **Raw Multi-Attribute Physical Weights:**
   - `GraphEdge` preserves raw physical attributes (`duration_sec`, `distance_m`, `walk_distance_m`, `is_transfer`, `is_operator_change`, `is_paid_area`, `requires_new_ticket`) without collapsing them into a single scalar weight. This enables Milestone 07's multi-criteria router (**Fastest**, **Fewest Changes**, **Least Walk**) to score edges dynamically without rebuilding the graph.
   - Missing source metrics remain `None` and are flagged by the validator — never silently filled with guessed constants.
4. **Full Provenance & Determinism:**
   - Every `TransitGraph` embeds `GraphMetadata` (`dataset_version_id`, `source_checksum_sha256`, `verification_status`, `operator_ids`, `generated_at_utc`, `graph_checksum_sha256`).
   - Nodes, station-to-node lists, and adjacency tuples are canonically sorted so identical inputs always yield byte-identical JSON and identical SHA-256 checksums regardless of input ordering.

---

## 2. Package Modules

| Module | Responsibility |
|---|---|
| [graph/models.py](../graph/models.py) | Frozen dataclasses: `EdgeType`, `GraphNode`, `GraphEdge`, `GraphMetadata`, `TransitGraph`, `ComponentAnalysis`, `GraphValidationIssue`, `GraphValidationReport`. |
| [graph/loader.py](../graph/loader.py) | Dual loaders: `load_from_postgres(conn, dataset_version_id)` (DB-API 2.0 protocol querying the verified PostgreSQL schema and expanding `walking_transfers` into explicit `WALK` edges) and `load_from_records(...)` (in-memory/fixture loader for `SYNTH_*` tests and dry-run previews). |
| [graph/builder.py](../graph/builder.py) | Pure `build_transit_graph(dataset)` enforcing unique IDs, valid endpoint references, deterministic sorting, and canonical SHA-256 checksum computation. |
| [graph/validator.py](../graph/validator.py) | Structural topology validator checking provenance, orphan boarding nodes, weak/strong connected components, physical metrics, transfer separation invariants, and bidirectional symmetry. |
| [graph/serializer.py](../graph/serializer.py) | Deterministic JSON serializer (`sort_keys=True`), validated snapshot exporter (`export_graph_snapshot`), and checksum-verifying deserializer (`load_graph_snapshot` / `deserialize_graph`). |
| [graph/cli.py](../graph/cli.py) | Dry-run CLI (`python -m graph.cli`) for validating snapshots and exporting reports/snapshots to local paths outside Git. |

---

## 3. Topology Validation Rules

| Rule | Severity | Description |
|---|---|---|
| **Provenance Continuity** | `ERROR` | Rejects missing `dataset_version_id` or missing/invalid `verification_status`. |
| **Orphan Boarding Nodes** | `ERROR` | Flags any `GraphNode` with `0` incoming and `0` outgoing `TRACK` edges (`ORPHAN_BOARDING_NODE`). |
| **Transfer Separation** | `ERROR` | Enforces `INTERCHANGE` (same station, distinct lines), `WALK` (distinct stations, consistent `is_operator_change`), and `TRACK` (same line, distinct stations, matching `edge.line_id`). |
| **Physical Metric Integrity** | `ERROR` / `WARNING` | `TRACK` requires `duration_sec > 0` and positive `distance_m` when present (missing `distance_m` emits `WARNING`); `INTERCHANGE` and `WALK` require non-negative `duration_sec` and `walk_distance_m`. |
| **Bidirectional Symmetry** | `WARNING` | Flags one-way `TRACK` or `INTERCHANGE` edges lacking a reverse edge (`ONE_WAY_EDGE`). |
| **Connected Components** | `WARNING` | Computes weakly and strongly connected components; warns on disconnected subgraphs (noting distinct operators lacking a `WALK` link) and asymmetric strong components. |

---

## 4. Deterministic Snapshot JSON Format (`schema_version: 1`)

```json
{
  "schema_version": 1,
  "metadata": {
    "dataset_version_id": "<uuid-or-version-id>",
    "source_checksum_sha256": "<64-hex>",
    "verification_status": "unverified",
    "operator_ids": ["OP_A", "OP_B"],
    "generated_at_utc": "2026-12-06T00:00:00+00:00",
    "graph_checksum_sha256": "<canonical-sha256>"
  },
  "station_nodes": {
    "ST_HUB": ["ST_HUB__L1", "ST_HUB__L2"]
  },
  "nodes": [ ... ],
  "edges": [ ... ]
}
```

On load, `deserialize_graph()` rebuilds the graph and recomputes `graph_checksum_sha256` over the canonical `nodes` + `edges` payload; any tampering or corruption raises `ValueError`.
