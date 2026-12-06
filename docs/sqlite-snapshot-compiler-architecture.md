# Delhi Transit — Offline SQLite Snapshot Compiler Architecture

- **Milestone:** 10A — Offline SQLite Snapshot Compiler & Integrity Verifier
- **Package Root:** [snapshots/](../snapshots/)
- **Schema Version:** `1.0.0` (`SNAPSHOT_SCHEMA_VERSION`)
- **Purpose:** Deterministically compile a validated `TransitGraph` and optional `FareRuleset` into a compact, read-only `.sqlite` bundle + SHA-256 JSON manifest ready for Milestone 10B (`expo-sqlite`) offline consumption on Android/iOS.

---

## 1. Mobile-Optimized SQLite Schema (`snapshots/schema.py`)

| Table | Purpose | Key Columns & Constraints |
|---|---|---|
| `snapshot_meta` | Provenance & schema version | `key TEXT PRIMARY KEY`, `value TEXT` (`schema_version`, `dataset_version_id`, `verification_status`, `graph_checksum_sha256`, `ruleset_checksum_sha256`, `operator_ids_json`, `compiled_at_utc`) |
| `stations` | Canonical physical stations | `station_id` PK, `station_name`, `normalized_name`, `latitude`, `longitude`, `operator_id` |
| `station_aliases` | Search aliases | `alias_id` PK, `station_id` FK (`ON DELETE RESTRICT`), `alias_name`, `normalized_alias` |
| `boarding_nodes` | Line-specific boarding platforms | `node_id` PK, `station_id` FK, `line_id`, `line_code`, `operator_id`, `sequence_order`, `latitude`, `longitude` |
| `graph_edges` | Directed `TRACK` / `INTERCHANGE` / `WALK` edges | `edge_id` PK, `from_node_id` FK, `to_node_id` FK, `edge_type`, `line_id`, `duration_sec`, `distance_m`, `walk_distance_m`, `is_transfer`, `is_operator_change`, `is_paid_area`, `requires_new_ticket` *(NULLs preserved honestly)* |
| `fare_rules` | Versioned tariff rules | `rule_id` PK, `operator_id`, `line_id`, `rule_type`, `day_type`, `min_value`, `max_value`, `base_fare_inr`, `smart_card_discount_pct`, `off_peak_discount_pct`, `valid_from`, `valid_to`, `currency` *(all monetary/decimal fields stored as exact `TEXT` to eliminate floating-point drift)* |

### Mobile Indexes
- `idx_stations_normalized_name` on `stations(normalized_name)` — fast prefix/substring station search.
- `idx_boarding_nodes_station` on `boarding_nodes(station_id)` — O(log N) station-to-platform resolution.
- `idx_graph_edges_from_node` on `graph_edges(from_node_id)` — fast adjacency expansion for on-device Dijkstra.
- `idx_fare_rules_lookup` on `fare_rules(operator_id, line_id, day_type)` — fast rule lookup per billable ticket segment.

---

## 2. Deterministic Atomic Compilation (`snapshots/compiler.py`)

1. **Provenance Gate:** Rejects any `TransitGraph` missing `dataset_version_id`, `verification_status`, or `graph_checksum_sha256` (`SnapshotBuildError`).
2. **Staged Atomic Write:** Compiles into `.{filename}.tmp` in the target directory, enables `PRAGMA foreign_keys = ON;`, inserts all rows in deterministic primary-key order, runs `ANALYZE;`, switches to `PRAGMA journal_mode = DELETE;` (no `-wal`/`-shm` sidecar files), runs `VACUUM;`, closes the connection, and atomically replaces the target file via `os.replace()`. Cleans up `.tmp` on any failure.
3. **Manifest Generation:** Computes `sqlite_sha256` and `sqlite_size_bytes` on the finalized `.sqlite` file and emits canonical JSON (`sort_keys=True`).

---

## 3. Read-Only Verification (`snapshots/verifier.py`)

`verify_sqlite_snapshot(sqlite_path, manifest_path)` opens the file with SQLite read-only URI mode (`?mode=ro`) and verifies:
1. Exact SHA-256 checksum & file size against the manifest (immediately detecting byte tampering or partial downloads).
2. `PRAGMA integrity_check;` (`ok`) and `PRAGMA foreign_key_check;` (`0` rows).
3. Presence of all 6 required tables, 4 required indexes, and 6 required `snapshot_meta` provenance keys.
4. Exact match of all `table_counts` against the manifest.
5. Direct SQL assertions confirming zero self-loops and valid `TRACK` / `INTERCHANGE` / `WALK` endpoint station/line invariants.

---

## 4. Handoff to Milestone 10B (`expo-sqlite` Mobile Reader)

In Milestone 10B, the Expo app will:
1. Download the manifest + `.sqlite` to a `.tmp` file inside the app's document directory.
2. Verify `sqlite_sha256`, `sqlite_size_bytes`, and `schema_version == "1.0.0"`.
3. Run `PRAGMA quick_check;` in `expo-sqlite`, atomically update the `active_transit_snapshot` pointer inside the separate user-owned `delhi_transit.db` (never touching `saved_journeys`), and keep the previous snapshot as an automatic rollback fallback.
