# Delhi Transit — PostgreSQL Transit Database Proposal

- **Status:** Architectural Recommendation (Do not create production database in Milestone 03)
- **Target Engine:** PostgreSQL 16+ (with optional PostGIS extension for geospatial indexing)
- **Offline Sync Target:** Versioned read-only SQLite snapshot exported from PostgreSQL for `expo-sqlite` on Android/iOS.

---

## 1. Design Principles

1. **Multi-Operator Native:** Every line, station, schedule, fare rule, and alert belongs to an explicit `operator_id` (`DMRC`, `NMRC`, `GMRL_HMRTC`).
2. **Station ≠ Line Stop:** A physical station (e.g., an interchange hub) has one canonical row in `stations` and one or more rows in `station_line_memberships` for each metro line serving it.
3. **Intra-Station Interchanges vs. Walking Transfers:**
   - `interchange_connections` models transfers **between lines within the same station complex** (typically inside the paid AFC zone).
   - `walking_transfers` models pedestrian transfers **between two physically separate stations** (e.g., DMRC Noida Sector 52 ↔ NMRC Noida Sector 51 skywalk), explicitly tracking `is_paid_area_transfer`, `requires_separate_ticket`, `distance_meters`, and `verified_at`.
4. **Provenance & Data Integrity First:** Core tables include `source_name`, `source_license`, and `verified_at` fields so unverified or ODbL-derived attributes stay auditable and cleanly isolated.
5. **Flexible Fare Engine:** `fare_rules` supports both **distance-based slabs** (DMRC), **station-count slabs** (NMRC), **flat/corridor overrides** (Airport Express), **day-type variations** (Weekday vs. Sunday/National Holiday), and **payment-method discounts** (Token/QR vs. Smart Card/NCMC).

---

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    operators ||--o{ metro_lines : operates
    operators ||--o{ stations : owns
    operators ||--o{ fare_rules : defines
    operators ||--o{ service_alerts : publishes

    metro_lines ||--o{ station_line_memberships : includes
    stations ||--o{ station_line_memberships : belongs_to

    metro_lines ||--o{ station_connections : defines_edges
    stations ||--o{ station_connections : from_station
    stations ||--o{ station_connections : to_station

    stations ||--o{ interchange_connections : hosts
    metro_lines ||--o{ interchange_connections : from_line
    metro_lines ||--o{ interchange_connections : to_line

    stations ||--o{ walking_transfers : origin_station
    stations ||--o{ walking_transfers : target_station

    metro_lines ||--o{ operating_schedules : scheduled_for
    stations ||--o{ operating_schedules : terminal_or_station

    stations ||--o{ station_facilities : has
    stations ||--o{ station_gates : has

    metro_lines ||--o{ service_alerts : affects_line
    stations ||--o{ service_alerts : affects_station
```

---

## 3. Normalized Table Specifications (12 Core Entities)

### 3.1 `operators`
Stores transit agencies operating across Delhi NCR.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | Canonical internal ID |
| `code` | `VARCHAR(32)` | `UNIQUE NOT NULL` | e.g., `DMRC`, `NMRC`, `GMRL` |
| `name` | `VARCHAR(160)` | `NOT NULL` | Full legal operator name |
| `short_name` | `VARCHAR(64)` | `NOT NULL` | Display name |
| `website_url` | `TEXT` | `NULL` | Official portal URL |
| `fare_model` | `VARCHAR(32)` | `NOT NULL` | `CHECK (fare_model IN ('distance_slab', 'station_count', 'corridor_flat', 'hybrid'))` |
| `is_active` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Operational toggle |
| `created_at` / `updated_at` | `TIMESTAMPTZ` | `NOT NULL` | Audit timestamps |

### 3.2 `metro_lines`
Represents distinct corridors/lines operated by an agency.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `operator_id` | `UUID` | `NOT NULL REFERENCES operators(id)` | Owning operator |
| `code` | `VARCHAR(32)` | `NOT NULL` | e.g., `BLUE`, `MAGENTA`, `AQUA`, `RAPID` |
| `name` | `VARCHAR(120)` | `NOT NULL` | Official line name |
| `color_hex` | `CHAR(7)` | `NOT NULL` | `CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$')` |
| `gtfs_route_id` | `VARCHAR(64)` | `NULL` | External GTFS mapping |
| `is_express_fare` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Flags separate tariff lines (e.g., Airport Express) |
| `operational_status` | `VARCHAR(24)` | `NOT NULL DEFAULT 'active'` | `CHECK (operational_status IN ('active', 'under_construction', 'suspended'))` |
| `UNIQUE (operator_id, code)` | | Table constraint | Prevents duplicate line codes per operator |

### 3.3 `stations`
Canonical physical metro stations.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | Canonical station ID |
| `operator_id` | `UUID` | `NOT NULL REFERENCES operators(id)` | Primary station custodian |
| `code` | `VARCHAR(32)` | `UNIQUE NOT NULL` | Internal short code |
| `name` | `VARCHAR(160)` | `NOT NULL` | Current official name |
| `aliases` | `TEXT[]` | `NOT NULL DEFAULT '{}'` | Previous/colloquial names for search |
| `gtfs_stop_id` | `VARCHAR(64)` | `NULL` | Upstream GTFS `stop_id` |
| `latitude` | `NUMERIC(9,6)` | `NULL` | `CHECK (latitude BETWEEN 28.0 AND 29.2)` |
| `longitude` | `NUMERIC(9,6)` | `NULL` | `CHECK (longitude BETWEEN 76.6 AND 77.9)` |
| `structure_type` | `VARCHAR(24)` | `NULL` | `elevated`, `underground`, `at_grade` |
| `is_interchange` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | Cached flag for UI badges |
| `source_name` | `VARCHAR(120)` | `NOT NULL` | Provenance record |
| `verified_at` | `TIMESTAMPTZ` | `NULL` | Independent verification date |

### 3.4 `station_line_memberships`
Join table mapping stations to one or more metro lines with ordered sequence numbers and branch support.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `station_id` | `UUID` | `NOT NULL REFERENCES stations(id) ON DELETE CASCADE` | |
| `line_id` | `UUID` | `NOT NULL REFERENCES metro_lines(id) ON DELETE CASCADE` | |
| `branch_code` | `VARCHAR(32)` | `NOT NULL DEFAULT 'main'` | Handles branching lines (e.g., Blue Line main vs. Vaishali branch; Green Line branch) |
| `sequence_order` | `INTEGER` | `NOT NULL CHECK (sequence_order > 0)` | Ordered station position along branch |
| `platform_count` | `SMALLINT` | `NULL CHECK (platform_count > 0)` | Optional platform metadata |
| `UNIQUE (line_id, branch_code, sequence_order)` | | Table constraint | Enforces strict ordering per branch |
| `UNIQUE (station_id, line_id, branch_code)` | | Table constraint | Prevents duplicate memberships |

### 3.5 `station_connections`
Directed graph edges between adjacent stations on a line (used by the future routing engine).

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `line_id` | `UUID` | `NOT NULL REFERENCES metro_lines(id) ON DELETE CASCADE` | |
| `from_station_id` | `UUID` | `NOT NULL REFERENCES stations(id)` | |
| `to_station_id` | `UUID` | `NOT NULL REFERENCES stations(id)` | |
| `distance_meters` | `INTEGER` | `NULL CHECK (distance_meters > 0)` | Track distance (used for distance-based fares) |
| `typical_travel_seconds` | `INTEGER` | `NOT NULL CHECK (typical_travel_seconds > 0)` | Scheduled inter-station runtime |
| `is_bidirectional` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Handles one-way loop segments (e.g., Rapid Metro Cyber City loop) |
| `CHECK (from_station_id <> to_station_id)` | | Table constraint | Prevents self-loops |
| `UNIQUE (line_id, from_station_id, to_station_id)` | | Table constraint | Prevents duplicate directed edges |

### 3.6 `interchange_connections`
Models transfers between two metro lines inside the **same** station complex.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `station_id` | `UUID` | `NOT NULL REFERENCES stations(id) ON DELETE CASCADE` | Hosting interchange station |
| `from_line_id` | `UUID` | `NOT NULL REFERENCES metro_lines(id)` | |
| `to_line_id` | `UUID` | `NOT NULL REFERENCES metro_lines(id)` | |
| `estimated_walk_seconds` | `INTEGER` | `NOT NULL CHECK (estimated_walk_seconds >= 0)` | Internal platform-to-platform transfer time |
| `is_paid_area` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Whether commuter stays inside AFC gates |
| `is_step_free` | `BOOLEAN` | `NULL` | `NULL` if unverified |
| `guidance_note` | `TEXT` | `NULL` | Concise transfer signage hint |
| `CHECK (from_line_id <> to_line_id)` | | Table constraint | |
| `UNIQUE (station_id, from_line_id, to_line_id)` | | Table constraint | |

### 3.7 `walking_transfers`
Models independently verified pedestrian transfers between **two physically separate stations** (including cross-operator transfers like DMRC Noida Sector 52 ↔ NMRC Noida Sector 51).

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `from_station_id` | `UUID` | `NOT NULL REFERENCES stations(id)` | |
| `to_station_id` | `UUID` | `NOT NULL REFERENCES stations(id)` | |
| `distance_meters` | `INTEGER` | `NOT NULL CHECK (distance_meters > 0)` | Verified walking distance |
| `estimated_walk_seconds` | `INTEGER` | `NOT NULL CHECK (estimated_walk_seconds > 0)` | Verified walking time |
| `transfer_type` | `VARCHAR(32)` | `NOT NULL` | `skywalk`, `subway_passage`, `street_walk` |
| `is_paid_area_transfer` | `BOOLEAN` | `NOT NULL DEFAULT FALSE` | `FALSE` for unpaid out-of-system transfers |
| `requires_separate_ticket` | `BOOLEAN` | `NOT NULL DEFAULT TRUE` | Flags additive fare calculation |
| `is_step_free` | `BOOLEAN` | `NULL` | Lift/travelator accessibility |
| `verification_source` | `VARCHAR(160)` | `NOT NULL` | Mandatory provenance — no auto-inferred links |
| `verified_at` | `TIMESTAMPTZ` | `NOT NULL` | Must be explicitly verified |
| `CHECK (from_station_id <> to_station_id)` | | Table constraint | |
| `UNIQUE (from_station_id, to_station_id)` | | Table constraint | |

### 3.8 `operating_schedules`
Stores verified first/last train timings and headway bands by line, direction, and day type.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `line_id` | `UUID` | `NOT NULL REFERENCES metro_lines(id) ON DELETE CASCADE` | |
| `station_id` | `UUID` | `NOT NULL REFERENCES stations(id) ON DELETE CASCADE` | Origin or station-level timing |
| `direction_terminal_station_id` | `UUID` | `NOT NULL REFERENCES stations(id)` | "Towards X" terminal |
| `day_type` | `VARCHAR(24)` | `NOT NULL` | `weekday`, `saturday`, `sunday_holiday` |
| `first_train_time` | `TIME` | `NOT NULL` | Local IST (`Asia/Kolkata`) |
| `last_train_time` | `TIME` | `NOT NULL` | Local IST |
| `peak_headway_seconds` | `INTEGER` | `NULL CHECK (peak_headway_seconds > 0)` | Peak frequency |
| `offpeak_headway_seconds` | `INTEGER` | `NULL CHECK (offpeak_headway_seconds > 0)` | Off-peak frequency |
| `effective_from` | `DATE` | `NOT NULL` | Schedule validity start |
| `effective_to` | `DATE` | `NULL` | Schedule validity end |

### 3.9 `fare_rules`
Versioned tariff rules supporting multi-operator fare calculation without hardcoding numbers in app code.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `operator_id` | `UUID` | `NOT NULL REFERENCES operators(id)` | |
| `line_id` | `UUID` | `NULL REFERENCES metro_lines(id)` | `NULL` = network-wide; set for express lines (e.g., Airport Express) |
| `rule_type` | `VARCHAR(24)` | `NOT NULL` | `distance_slab`, `station_count_slab`, `od_override` |
| `day_type` | `VARCHAR(24)` | `NOT NULL` | `weekday_sat`, `sunday_holiday` |
| `payment_method` | `VARCHAR(24)` | `NOT NULL` | `token_qr`, `smart_card_ncmc`, `smart_card_offpeak` |
| `min_value` | `NUMERIC(8,2)` | `NOT NULL CHECK (min_value >= 0)` | Min km or min station count |
| `max_value` | `NUMERIC(8,2)` | `NULL` | Max km or max station count (`NULL` = open upper bound) |
| `fare_inr` | `NUMERIC(8,2)` | `NOT NULL CHECK (fare_inr >= 0)` | Official fare in INR |
| `effective_from` | `DATE` | `NOT NULL` | Tariff effective date |
| `effective_to` | `DATE` | `NULL` | Superseded date |
| `source_reference` | `TEXT` | `NOT NULL` | Official tariff circular / notice reference |

### 3.10 `station_facilities`
Structured station amenities and accessibility features.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `station_id` | `UUID` | `NOT NULL REFERENCES stations(id) ON DELETE CASCADE` | |
| `facility_type` | `VARCHAR(40)` | `NOT NULL` | `lift`, `escalator`, `washroom`, `drinking_water`, `parking`, `wheelchair_gate`, `atm`, `feeder_bus` |
| `is_available` | `BOOLEAN` | `NOT NULL` | |
| `is_accessible` | `BOOLEAN` | `NULL` | Divyangjan / step-free flag |
| `location_note` | `TEXT` | `NULL` | e.g., `Concourse level near Gate 2` |
| `source_name` | `VARCHAR(120)` | `NOT NULL` | e.g., `DTS_OpenGTFSStation` |
| `verified_at` | `TIMESTAMPTZ` | `NULL` | |
| `UNIQUE (station_id, facility_type, location_note)` | | Table constraint | |

### 3.11 `station_gates`
Entry/exit gates with coordinates, accessibility, and nearby landmark descriptions.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `station_id` | `UUID` | `NOT NULL REFERENCES stations(id) ON DELETE CASCADE` | |
| `gate_code` | `VARCHAR(24)` | `NOT NULL` | e.g., `Gate 1`, `Gate 2A` |
| `latitude` | `NUMERIC(9,6)` | `NULL` | |
| `longitude` | `NUMERIC(9,6)` | `NULL` | |
| `nearby_landmarks` | `TEXT[]` | `NOT NULL DEFAULT '{}'` | |
| `has_lift` | `BOOLEAN` | `NULL` | |
| `has_escalator` | `BOOLEAN` | `NULL` | |
| `is_wheelchair_accessible` | `BOOLEAN` | `NULL` | |
| `status` | `VARCHAR(24)` | `NOT NULL DEFAULT 'open'` | `open`, `closed`, `exit_only`, `entry_only` |
| `source_license` | `VARCHAR(64)` | `NOT NULL` | Tracks `DTS_License_1.0` vs. `ODbL_1.0` separation |
| `UNIQUE (station_id, gate_code)` | | Table constraint | |

### 3.12 `service_alerts`
Operational disruptions, planned maintenance, and station/gate closures.

| Column | Type | Constraints | Notes |
|---|---|---|---|
| `id` | `UUID` | `PRIMARY KEY` | |
| `operator_id` | `UUID` | `NOT NULL REFERENCES operators(id)` | |
| `line_id` | `UUID` | `NULL REFERENCES metro_lines(id)` | Optional line scope |
| `station_id` | `UUID` | `NULL REFERENCES stations(id)` | Optional station scope |
| `severity` | `VARCHAR(24)` | `NOT NULL` | `info`, `minor_delay`, `major_delay`, `suspended`, `closure` |
| `title` | `VARCHAR(160)` | `NOT NULL` | Short headline |
| `description` | `TEXT` | `NOT NULL` | Commuter-readable details |
| `active_from` | `TIMESTAMPTZ` | `NOT NULL` | |
| `active_until` | `TIMESTAMPTZ` | `NULL` | |
| `source_url` | `TEXT` | `NULL` | Official announcement link |
| `created_at` | `TIMESTAMPTZ` | `NOT NULL DEFAULT NOW()` | |

---

## 4. Offline Mobile Sync Strategy (PostgreSQL → `expo-sqlite`)

- PostgreSQL acts as the **authoritative ingestion, QA, and publishing datastore** on the backend.
- Each validated data release compiles a **versioned, read-only SQLite bundle** (`transit_v<N>.sqlite` + SHA-256 manifest) containing core routing and station tables (`operators`, `metro_lines`, `stations`, `station_line_memberships`, `station_connections`, `interchange_connections`, `walking_transfers`, `operating_schedules`, `fare_rules`, `station_gates`, `station_facilities`).
- Any ODbL-derived supplementary tables (if used) must be packaged in accordance with ODbL license boundaries rather than silently merged into proprietary tables.
- The mobile app downloads and swaps SQLite snapshots atomically for fast offline routing, while `service_alerts` remains an online-first overlay.
