# Delhi Transit — Database Architecture

- **Milestone:** 04A — PostgreSQL Database Foundation
- **Migration:** [database/migrations/001_initial_schema.sql](../database/migrations/001_initial_schema.sql)
- **Target Stack:** PostgreSQL 16+ with PostGIS, `pgcrypto`, and `pg_trgm` (designed for a future FastAPI backend and versioned `expo-sqlite` offline mobile snapshots).

---

## 1. Architectural Context & Audit Constraints

This schema directly addresses the findings from Milestone 03 ([data-audit.md](./data-audit.md), [data-gap-register.md](./data-gap-register.md)):

- **Multi-operator governance:** DMRC, NMRC (Aqua Line), and Gurugram Rapid Metro (HMRTC asset owner; O&M transitioning from DMRC to GMRL) have distinct ownership, fare models, and ticketing rules.
- **No silent data assumptions:** Every transit table supports explicit source provenance, dataset versioning, effective dates, and verification states so unverified or outdated records (e.g., DMRC GTFS lagging behind Phase IV openings) can be audited before publication.
- **No live metro telemetry assumptions:** Because OTD/DTS GTFS-RT is bus-only, travel times are stored as static `estimated_travel_seconds` / `verified_travel_seconds` and schedules as timetable-based `operating_schedules`.

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    data_sources ||--o{ dataset_versions : produces

    data_sources ||--o{ operators : sourced_from
    dataset_versions ||--o{ operators : versioned_by

    operators ||--o{ metro_lines : operates
    operators ||--o{ stations : owns
    operators ||--o{ fare_rules : defines_primary
    operators ||--o{ fare_rules : defines_secondary
    operators ||--o{ service_alerts : publishes
    operators ||--o{ operating_schedules : schedules

    stations ||--o{ station_aliases : known_as
    stations ||--o{ station_line_memberships : serves
    metro_lines ||--o{ station_line_memberships : contains

    metro_lines ||--o{ station_connections : edge_on_line
    station_line_memberships ||--o{ station_connections : from_node
    station_line_memberships ||--o{ station_connections : to_node

    stations ||--o{ interchange_connections : hosts
    station_line_memberships ||--o{ interchange_connections : from_boarding_node
    station_line_memberships ||--o{ interchange_connections : to_boarding_node

    stations ||--o{ walking_transfers : from_station
    stations ||--o{ walking_transfers : to_station
    operators ||--o{ walking_transfers : from_operator
    operators ||--o{ walking_transfers : to_operator

    metro_lines ||--o{ operating_schedules : for_line
    stations ||--o{ operating_schedules : at_station
    stations ||--o{ operating_schedules : towards_terminal

    stations ||--o{ station_facilities : provides
    stations ||--o{ station_gates : accessed_via

    metro_lines ||--o{ service_alerts : affects_line
    stations ||--o{ service_alerts : affects_station
```

---

## 3. Routing-Node Model (Critical Design Decision)

A common transit-modeling flaw is treating a physical station as a single routing graph vertex. That breaks down on multi-line interchange hubs because:
1. Boarding a train on Line A vs. Line B incurs a real **interchange walking penalty** and wait time.
2. Optimizing for **Fewest Changes** or **Least Walk** requires distinguishing in-vehicle track traversal from line-transfer edges.
3. Cross-operator transfers between physically separate stations (e.g., DMRC Noida Sector 52 ↔ NMRC Noida Sector 51 ~420 m skywalk) cross an **unpaid AFC boundary** and require **separate tickets**.

### How This Schema Models the Graph

| Graph Concept | Table | Semantics |
|---|---|---|
| **Physical Station** | `stations` | Canonical commuter-facing entity (search, map pin, facilities, gates). |
| **Line-Specific Boarding Node** | `station_line_memberships` | Unique `(station_id, line_id, branch_code)` node with `boarding_node_code` and `sequence_order`. |
| **Track Traversal Edge** | `station_connections` | Directed edge between two `station_line_memberships` on the **same `line_id`**. Supports one-way loops (e.g., Rapid Metro Cyber City loop) via directed rows + `is_bidirectional`. |
| **Intra-Station Transfer Edge** | `interchange_connections` | Explicit transfer between two `station_line_memberships` within the **same `station_id`** across distinct lines. |
| **Inter-Station Walking Edge** | `walking_transfers` | Explicit pedestrian link between **two different `stations`** (`from_station_id <> to_station_id`), carrying `distance_meters`, `is_paid_area_transfer`, `requires_separate_ticket`, and operator IDs. Never auto-generated from proximity. |

---

## 4. Table Responsibilities & Keys (All 15 Entities)

| # | Table | Primary Key | Key Foreign Keys | Responsibility |
|---|---|---|---|---|
| 1 | `data_sources` | `id (UUID)` | — | Registry of official portals, operator sites, APIs, and supplementary sources with license & reliability class (`A`–`D`). |
| 2 | `dataset_versions` | `id (UUID)` | `data_source_id → data_sources` | Tracks exact imported dataset versions, SHA-256 checksums, publication date, source last-updated date, import date, license ref, and verification status. |
| 3 | `operators` | `id (UUID)` | `data_source_id`, `dataset_version_id` | Multi-operator registry (`DMRC`, `NMRC`, `GMRL`) tracking asset owner vs. operating entity, operational status, and fare model. |
| 4 | `metro_lines` | `id (UUID)` | `operator_id → operators`, provenance FKs | Corridors/lines per operator with official color hex, GTFS route mapping, and express-fare flag. |
| 5 | `stations` | `id (UUID)` | `operator_id → operators`, provenance FKs | Canonical physical stations with PostGIS `GEOGRAPHY(POINT, 4326)`, lat/lon, structure type, and active status. |
| 6 | `station_aliases` | `id (UUID)` | `station_id → stations`, provenance FKs | Historical, colloquial, abbreviated, sponsored, and multilingual names mapped to canonical stations for commuter search. |
| 7 | `station_line_memberships` | `id (UUID)` | `station_id → stations`, `line_id → metro_lines`, provenance FKs | Line-specific boarding nodes with branch codes, sequence order, and composite unique key `(id, station_id, line_id)` for strict edge FKs. |
| 8 | `station_connections` | `id (UUID)` | Composite FKs `(from/to_membership_id, from/to_station_id, line_id) → station_line_memberships` | Directed adjacent-station edges storing distance and separate `estimated_travel_seconds` vs. `verified_travel_seconds`. |
| 9 | `interchange_connections` | `id (UUID)` | Composite FKs `(from/to_membership_id, station_id, from/to_line_id) → station_line_memberships` | Intra-station transfers between lines with walk time, paid-area flag, step-free flag, and verification status. |
| 10 | `walking_transfers` | `id (UUID)` | `from/to_station_id → stations`, `from/to_operator_id → operators`, provenance FKs | Pedestrian transfers between separate stations with distance, walk time, paid-area flag, separate-ticket flag, and optional PostGIS `LINESTRING`. |
| 11 | `operating_schedules` | `id (UUID)` | `operator_id`, `line_id`, `station_id`, `direction_terminal_station_id`, provenance FKs | First/last train timings and peak/off-peak headways by day type and effective date range. |
| 12 | `fare_rules` | `id (UUID)` | `operator_id`, optional `secondary_operator_id`, optional `line_id`, provenance FKs | Operator-specific and inter-operator fare slabs (distance, station count, flat corridor, OD override), day-type tiers, smart-card discounts, and effective dates. |
| 13 | `station_facilities` | `id (UUID)` | `station_id → stations`, provenance FKs | Lifts, escalators, washrooms, parking, wheelchair gates, and accessibility notes. |
| 14 | `station_gates` | `id (UUID)` | `station_id → stations`, provenance FKs | Entry/exit gates with PostGIS coordinates, landmarks, accessibility flags, and open/closed status. |
| 15 | `service_alerts` | `id (UUID)` | `operator_id`, optional `line_id`, optional `station_id`, provenance FKs | Operational disruptions, closures, and advisories with active time windows and source URLs. |

---

## 5. Index Strategy

| Query Pattern | Index(es) | Type |
|---|---|---|
| **Fuzzy station & alias search** | `idx_stations_normalized_name_trgm`, `idx_station_aliases_norm_trgm` | GIN (`pg_trgm`) |
| **Nearby stations & gates** | `idx_stations_location_gist`, `idx_sg_location_gist`, `idx_wt_path_gist` | GiST (PostGIS `GEOGRAPHY`) |
| **Operator & line filtering** | `idx_metro_lines_operator`, `idx_stations_operator_active`, `idx_wt_operators` | B-Tree |
| **Line sequence & branch traversal** | `idx_slm_line_branch_seq`, `idx_slm_station` | B-Tree |
| **Routing graph adjacency** | `idx_sc_from_membership`, `idx_sc_to_membership`, `idx_ic_station_from`, `idx_wt_from_station` | B-Tree |
| **Fare & schedule resolution** | `idx_fare_rules_lookup`, `idx_fare_rules_inter_operator`, `idx_os_line_station_day` | B-Tree |
| **Dataset version & provenance audit** | `idx_dataset_versions_source_status`, `idx_dataset_versions_effective` | B-Tree |

---

## 6. Provenance Strategy

Every transit entity carries:
- `data_source_id` → identifies the legal owner and license terms (`DTS_License_1.0`, `ODbL_1.0`, etc.).
- `dataset_version_id` → ties the row to a specific checksummed import snapshot with `published_at`, `source_last_updated_at`, and `imported_at`.
- `verification_status` (`unverified`, `pending_review`, `verified`, `deprecated`) and `last_verified_at`.
- `effective_from` / `effective_to` → allows staging upcoming Phase IV station openings or fare revisions without overwriting currently active data.

---

## 7. Offline Synchronization Strategy (PostgreSQL → `expo-sqlite`)

The mobile app (`Delhi Transit`) will **never** connect directly to PostgreSQL. Instead:

1. **PostgreSQL** serves as the authoritative backend datastore for FastAPI, ETL validation, and editorial verification.
2. **Release Exporter** queries only `verification_status = 'verified'` and currently effective rows (filtered by license compatibility — keeping ODbL layers separated if used) to compile a compact, versioned **SQLite snapshot** (`transit_snapshot_v<N>.db`) + JSON manifest with SHA-256 checksum.
3. **Mobile Client (`expo-sqlite`)** checks the manifest when online, downloads updated snapshots in the background, verifies the checksum, and atomically swaps the local SQLite database used by the offline routing engine.
4. **Online Overlay:** `service_alerts` are fetched dynamically via the future FastAPI service and cached briefly on-device.
