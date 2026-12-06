# Delhi Transit — Database Integrity Rules

- **Milestone:** 04A — PostgreSQL Database Foundation
- **Schema Reference:** [database/migrations/001_initial_schema.sql](../database/migrations/001_initial_schema.sql)

This document enumerates every database-enforced integrity rule designed to prevent corrupted transit graphs, invalid coordinates, broken fares, and untraceable records.

---

## 1. Entity Identity & Uniqueness Rules

| Rule ID | Table | Constraint | Protection |
|---|---|---|---|
| **INT-01** | `data_sources` | `UNIQUE (code)` | Prevents duplicate source definitions. |
| **INT-02** | `dataset_versions` | `UNIQUE (data_source_id, version_label)` | Prevents re-importing the same version label under one source. |
| **INT-03** | `operators` | `UNIQUE (code)` | Guarantees one canonical record per operator (`DMRC`, `NMRC`, `GMRL`). |
| **INT-04** | `metro_lines` | `UNIQUE (operator_id, code)` | Prevents duplicate line codes within an operator. |
| **INT-05** | `stations` | `UNIQUE (canonical_code)` | Prevents duplicate canonical station identifiers. |
| **INT-06** | `station_aliases` | `UNIQUE (station_id, normalized_alias)` | Prevents duplicate normalized aliases on the same station. |
| **INT-07** | `station_line_memberships` | `UNIQUE (station_id, line_id, branch_code)` & `UNIQUE (line_id, branch_code, sequence_order)` & `UNIQUE (boarding_node_code)` | Prevents duplicate station-line memberships and conflicting station sequence positions along a branch. |
| **INT-08** | `station_connections` | `UNIQUE (line_id, from_membership_id, to_membership_id)` | Prevents duplicate directed track edges between the same two boarding nodes. |
| **INT-09** | `interchange_connections` | `UNIQUE (station_id, from_membership_id, to_membership_id)` | Prevents duplicate intra-station interchange edges. |
| **INT-10** | `walking_transfers` | `UNIQUE (from_station_id, to_station_id)` | Prevents duplicate directed walking transfers between the same two stations. |
| **INT-11** | `station_gates` | `UNIQUE (station_id, gate_code)` | Prevents duplicate gate codes within a station. |
| **INT-12** | `station_facilities` | `UNIQUE (station_id, facility_type, location_note)` | Prevents duplicate facility records at the same station location. |

---

## 2. Graph & Referential Integrity Rules

| Rule ID | Table | Constraint | Protection |
|---|---|---|---|
| **INT-13** | `metro_lines`, `stations`, `fare_rules`, `service_alerts`, `operating_schedules` | `NOT NULL REFERENCES operators(id) ON DELETE RESTRICT` | Prevents orphaned transit records with missing operator references. |
| **INT-14** | `station_connections` | Composite FKs `fk_sc_from_membership` & `fk_sc_to_membership` referencing `station_line_memberships(id, station_id, line_id)` | **Hard guarantee:** A track connection on Line X can *only* connect two boarding nodes that actually belong to Line X and their declared stations. |
| **INT-15** | `station_connections` | `CHECK (from_station_id <> to_station_id)` & `CHECK (from_membership_id <> to_membership_id)` | Prevents self-connections on track edges. |
| **INT-16** | `interchange_connections` | Composite FKs `fk_ic_from_membership` & `fk_ic_to_membership` referencing `station_line_memberships(id, station_id, line_id)` | **Hard guarantee:** An intra-station interchange can *only* connect two boarding nodes inside the exact same physical `station_id`. |
| **INT-17** | `interchange_connections` | `CHECK (from_line_id <> to_line_id)` & `CHECK (from_membership_id <> to_membership_id)` | Prevents nonsensical same-line interchange edges. |
| **INT-18** | `walking_transfers` | `CHECK (from_station_id <> to_station_id)` | Prevents self-transfer pedestrian links; enforces separation between physical stations. |

---

## 3. Geographic & Spatial Integrity Rules

| Rule ID | Table | Constraint | Protection |
|---|---|---|---|
| **INT-19** | `stations`, `station_gates` | `CHECK ((latitude IS NULL) = (longitude IS NULL))` | Rejects half-populated coordinate pairs. |
| **INT-20** | `stations`, `station_gates` | `latitude BETWEEN 27.500000 AND 29.500000` & `longitude BETWEEN 76.200000 AND 78.200000` | Rejects invalid WGS-84 values, `(0, 0)` placeholders, swapped lat/lon pairs, and coordinates outside the Delhi NCR bounding box. |
| **INT-21** | `stations`, `station_gates` | `chk_stations_location_sync` / `chk_sg_location_sync` | Ensures PostGIS `GEOGRAPHY(POINT, 4326)` cannot be populated without valid in-bounds `latitude` and `longitude`. |

---

## 4. Timing, Fare & Temporal Integrity Rules

| Rule ID | Table | Constraint | Protection |
|---|---|---|---|
| **INT-22** | `station_connections` | `estimated_travel_seconds > 0`, `verified_travel_seconds > 0`, and at least one non-null | Prevents zero or negative travel times and guarantees every edge has a routable weight. |
| **INT-23** | `interchange_connections` | `estimated_walk_seconds >= 0`, `verified_walk_seconds >= 0` | Prevents negative interchange transfer times. |
| **INT-24** | `walking_transfers` | `distance_meters > 0`, `estimated_walk_seconds > 0`, `verified_walk_seconds > 0` | Prevents zero/negative pedestrian distances and walk durations. |
| **INT-25** | `operating_schedules` | `peak_headway_seconds > 0`, `offpeak_headway_seconds > 0` | Prevents zero/negative train headways. |
| **INT-26** | `fare_rules` | `min_value >= 0`, `max_value IS NULL OR max_value > min_value`, `base_fare_inr >= 0`, `discount_percent BETWEEN 0 AND 100`, `final_fare_inr >= 0`, `final_fare_inr <= base_fare_inr` | Prevents inverted fare slabs, negative prices, invalid discount percentages, and final fares exceeding base fares. |
| **INT-27** | `fare_rules` | `chk_fare_inter_operator_consistency` | Enforces that `is_inter_operator = TRUE` requires a distinct `secondary_operator_id`, and `FALSE` requires `secondary_operator_id IS NULL`. |
| **INT-28** | All versioned tables | `effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from` & `active_until >= active_from` | Prevents inverted effective/alert time windows. |
| **INT-29** | `dataset_versions` | `verification_status <> 'verified' OR verified_at IS NOT NULL` | Prevents marking a dataset version as `verified` without recording when verification occurred. |

---

## 5. Non-Negotiable Data Governance Rules (Application & ETL Layer)

1. **No Proximity Auto-Merging:** ETL pipelines must never merge two stations or auto-create `walking_transfers` solely because `ST_Distance(a.location, b.location) < threshold`. Every walking transfer must be explicitly verified and sourced.
2. **Verified-Only Mobile Exports:** The future PostgreSQL → `expo-sqlite` snapshot compiler must filter exclusively for `verification_status = 'verified'` records.
3. **License Boundary Isolation:** Records sourced from `ODbL 1.0` (OpenStreetMap) must retain their `data_source_id` so share-alike boundaries are respected during public distribution.
4. **Transactional Migrations:** Every SQL migration executes inside an explicit `BEGIN; ... COMMIT;` transaction with `ON_ERROR_STOP=1`.
