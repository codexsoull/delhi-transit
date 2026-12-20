"""Mobile-optimized read-only SQLite DDL for expo-sqlite offline transit snapshots."""

from __future__ import annotations

REQUIRED_TABLES_V1_0: tuple[str, ...] = (
    "snapshot_meta",
    "stations",
    "station_aliases",
    "boarding_nodes",
    "graph_edges",
    "fare_rules",
)

REQUIRED_TABLES_V1_1: tuple[str, ...] = REQUIRED_TABLES_V1_0 + (
    "station_gates",
    "station_facilities",
)

REQUIRED_TABLES_V1_2: tuple[str, ...] = REQUIRED_TABLES_V1_1 + (
    "station_timings",
    "station_platforms",
)

REQUIRED_TABLES_V1_3: tuple[str, ...] = REQUIRED_TABLES_V1_2 + (
    "station_amenities",
)

REQUIRED_TABLES: tuple[str, ...] = REQUIRED_TABLES_V1_3 + (
    "station_food_retail",
    "linked_landmarks",
    "station_landmark_links",
    "landmark_search_fts",
)

REQUIRED_INDEXES_V1_0: tuple[str, ...] = (
    "idx_stations_normalized_name",
    "idx_boarding_nodes_station",
    "idx_graph_edges_from_node",
    "idx_fare_rules_lookup",
)

REQUIRED_INDEXES_V1_1: tuple[str, ...] = REQUIRED_INDEXES_V1_0 + (
    "idx_station_gates_station",
)

REQUIRED_INDEXES_V1_2: tuple[str, ...] = REQUIRED_INDEXES_V1_1 + (
    "idx_station_timings_station",
    "idx_station_platforms_station_line",
)

REQUIRED_INDEXES_V1_3: tuple[str, ...] = REQUIRED_INDEXES_V1_2 + (
    "idx_station_aliases_station",
)

REQUIRED_INDEXES: tuple[str, ...] = REQUIRED_INDEXES_V1_3 + (
    "idx_station_facilities_station_cat",
    "idx_station_food_retail_station_type",
    "idx_station_landmark_links_station_order",
    "idx_station_landmark_links_landmark_primary",
)

REQUIRED_META_KEYS: tuple[str, ...] = (
    "schema_version",
    "dataset_version_id",
    "verification_status",
    "graph_checksum_sha256",
    "operator_ids_json",
    "compiled_at_utc",
)

SNAPSHOT_SCHEMA_DDL = """
CREATE TABLE snapshot_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE stations (
  station_id TEXT PRIMARY KEY NOT NULL,
  station_name TEXT NOT NULL,
  normalized_name TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  operator_id TEXT NOT NULL
);

CREATE TABLE station_aliases (
  alias_id TEXT PRIMARY KEY NOT NULL,
  station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  alias_name TEXT NOT NULL,
  normalized_alias TEXT NOT NULL,
  alias_type TEXT NOT NULL DEFAULT 'SPELLING_VARIANT' CHECK (alias_type IN ('FORMER_NAME', 'SPELLING_VARIANT', 'LOCAL_NAME')),
  is_primary_former_name INTEGER NOT NULL DEFAULT 0 CHECK (is_primary_former_name IN (0, 1))
);

CREATE TABLE boarding_nodes (
  node_id TEXT PRIMARY KEY NOT NULL,
  station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  line_id TEXT NOT NULL,
  line_code TEXT NOT NULL,
  operator_id TEXT NOT NULL,
  sequence_order INTEGER NOT NULL CHECK (sequence_order >= 0),
  latitude REAL,
  longitude REAL
);

CREATE TABLE graph_edges (
  edge_id TEXT PRIMARY KEY NOT NULL,
  from_node_id TEXT NOT NULL REFERENCES boarding_nodes(node_id) ON DELETE RESTRICT,
  to_node_id TEXT NOT NULL REFERENCES boarding_nodes(node_id) ON DELETE RESTRICT,
  edge_type TEXT NOT NULL CHECK (edge_type IN ('TRACK', 'INTERCHANGE', 'WALK')),
  line_id TEXT,
  duration_sec REAL,
  distance_m REAL,
  walk_distance_m REAL,
  is_transfer INTEGER NOT NULL CHECK (is_transfer IN (0, 1)),
  is_operator_change INTEGER NOT NULL CHECK (is_operator_change IN (0, 1)),
  is_paid_area INTEGER CHECK (is_paid_area IS NULL OR is_paid_area IN (0, 1)),
  requires_new_ticket INTEGER CHECK (requires_new_ticket IS NULL OR requires_new_ticket IN (0, 1))
);

CREATE TABLE fare_rules (
  rule_id TEXT PRIMARY KEY NOT NULL,
  operator_id TEXT NOT NULL,
  line_id TEXT,
  rule_type TEXT NOT NULL CHECK (rule_type IN ('DISTANCE_SLAB', 'STATION_COUNT_SLAB', 'FLAT_FARE', 'CORRIDOR_OVERRIDE')),
  day_type TEXT NOT NULL CHECK (day_type IN ('WEEKDAY', 'SUNDAY_HOLIDAY', 'ALL')),
  min_value TEXT,
  max_value TEXT,
  base_fare_inr TEXT NOT NULL,
  smart_card_discount_pct TEXT NOT NULL,
  off_peak_discount_pct TEXT NOT NULL,
  valid_from TEXT NOT NULL,
  valid_to TEXT,
  currency TEXT NOT NULL DEFAULT 'INR'
);

CREATE TABLE station_gates (
  gate_id TEXT PRIMARY KEY NOT NULL,
  station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  gate_name TEXT NOT NULL,
  landmark TEXT,
  latitude REAL,
  longitude REAL,
  is_accessible INTEGER CHECK (is_accessible IS NULL OR is_accessible IN (0, 1))
);

CREATE TABLE station_facilities (
  facility_id TEXT PRIMARY KEY NOT NULL,
  station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  category TEXT NOT NULL CHECK (category IN (
    'LIFT', 'ESCALATOR', 'ATM', 'WASHROOM', 'PARKING', 'WATER',
    'LOCKER', 'FIRST_AID', 'FEEDING_ROOM', 'WHEELCHAIR',
    'EV_CHARGING', 'SKYWALK_TRAVELATOR'
  )),
  title TEXT NOT NULL,
  availability_status TEXT NOT NULL DEFAULT 'AVAILABLE' CHECK (availability_status IN (
    'AVAILABLE', 'LIMITED', 'UNAVAILABLE', 'UNKNOWN'
  )),
  zone TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (zone IN (
    'PAID', 'UNPAID', 'BOTH', 'EXTERNAL', 'UNKNOWN'
  )),
  level TEXT CHECK (level IS NULL OR level IN ('STREET', 'CONCOURSE', 'PLATFORM', 'MULTI')),
  nearest_gate_code TEXT,
  quantity INTEGER,
  is_accessible INTEGER CHECK (is_accessible IS NULL OR is_accessible IN (0, 1)),
  details TEXT,
  metadata_json TEXT,
  verification_level TEXT NOT NULL DEFAULT 'DMRC_OFFICIAL' CHECK (verification_level IN (
    'VERIFIED', 'DMRC_OFFICIAL', 'OSM_DERIVED', 'COMMUNITY'
  )),
  has_parking INTEGER CHECK (has_parking IS NULL OR has_parking IN (0, 1)),
  parking_details TEXT,
  raw_attributes_json TEXT
);

CREATE TABLE station_timings (
  timing_id TEXT PRIMARY KEY NOT NULL,
  station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  line_id TEXT NOT NULL,
  line_code TEXT NOT NULL,
  direction_headsign TEXT NOT NULL,
  day_type TEXT NOT NULL CHECK (day_type IN ('WEEKDAY', 'SATURDAY', 'SUNDAY', 'ALL')),
  first_train_time TEXT NOT NULL,
  last_train_time TEXT NOT NULL,
  trip_count INTEGER NOT NULL CHECK (trip_count > 0)
);

CREATE TABLE station_platforms (
  station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  line_id TEXT NOT NULL,
  direction_headsign TEXT NOT NULL,
  platform_code TEXT NOT NULL,
  platform_label TEXT NOT NULL,
  notes TEXT,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified', 'unverified')),
  PRIMARY KEY (station_id, line_id, direction_headsign)
);

CREATE TABLE station_amenities (
  station_id TEXT PRIMARY KEY NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  has_food_court INTEGER CHECK (has_food_court IS NULL OR has_food_court IN (0, 1)),
  has_snack_shops INTEGER CHECK (has_snack_shops IS NULL OR has_snack_shops IN (0, 1)),
  has_washroom INTEGER CHECK (has_washroom IS NULL OR has_washroom IN (0, 1)),
  has_atm INTEGER CHECK (has_atm IS NULL OR has_atm IN (0, 1)),
  has_lift INTEGER CHECK (has_lift IS NULL OR has_lift IN (0, 1)),
  retail_hub_name TEXT,
  area_access TEXT NOT NULL DEFAULT 'unknown' CHECK (area_access IN ('paid', 'unpaid', 'both', 'unknown')),
  source_attribution TEXT NOT NULL,
  last_verified_date TEXT
);

CREATE TABLE station_food_retail (
  venue_id TEXT PRIMARY KEY NOT NULL,
  station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  venue_type TEXT NOT NULL CHECK (venue_type IN (
    'FOOD_COURT', 'CAFE', 'QUICK_BITES', 'KIOSK',
    'CONVENIENCE', 'PHARMACY', 'RETAIL'
  )),
  zone TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (zone IN ('PAID', 'UNPAID', 'BOTH', 'UNKNOWN')),
  level TEXT,
  nearest_gate_code TEXT,
  summary TEXT,
  opening_hours TEXT,
  verification_level TEXT NOT NULL DEFAULT 'VERIFIED' CHECK (verification_level IN (
    'VERIFIED', 'DMRC_OFFICIAL', 'OSM_DERIVED', 'COMMUNITY'
  )),
  updated_at TEXT
);

CREATE TABLE linked_landmarks (
  landmark_id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  aliases_text TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL CHECK (category IN (
    'MALL', 'MARKET', 'HOSPITAL', 'COLLEGE', 'OFFICE_HUB', 'MONUMENT',
    'RAILWAY', 'AIRPORT', 'BUS_TERMINAL', 'STADIUM', 'GOVERNMENT',
    'PARK', 'RELIGIOUS', 'HOTEL_HUB'
  )),
  locality TEXT,
  lat REAL,
  lng REAL,
  popularity_score INTEGER NOT NULL DEFAULT 50 CHECK (popularity_score BETWEEN 1 AND 100),
  external_maps_query TEXT,
  verification_level TEXT NOT NULL DEFAULT 'VERIFIED' CHECK (verification_level IN (
    'VERIFIED', 'DMRC_OFFICIAL', 'OSM_DERIVED', 'COMMUNITY'
  ))
);

CREATE TABLE station_landmark_links (
  station_id TEXT NOT NULL REFERENCES stations(station_id) ON DELETE RESTRICT,
  landmark_id TEXT NOT NULL REFERENCES linked_landmarks(landmark_id) ON DELETE RESTRICT,
  link_type TEXT NOT NULL CHECK (link_type IN (
    'DIRECT_CONCOURSE', 'SKYWALK', 'BASEMENT_LINK', 'SHORT_WALK', 'LAST_MILE'
  )),
  recommended_gate_code TEXT,
  walk_distance_m INTEGER,
  walk_time_min INTEGER,
  wayfinding_note TEXT,
  is_primary_station INTEGER NOT NULL DEFAULT 0 CHECK (is_primary_station IN (0, 1)),
  display_order INTEGER NOT NULL DEFAULT 100,
  PRIMARY KEY (station_id, landmark_id)
);

CREATE VIRTUAL TABLE landmark_search_fts USING fts5(
  landmark_id UNINDEXED,
  name,
  aliases_text,
  locality,
  category,
  tokenize='unicode61 remove_diacritics 2'
);

CREATE INDEX idx_stations_normalized_name
  ON stations (normalized_name);

CREATE INDEX idx_station_aliases_station
  ON station_aliases (station_id);

CREATE INDEX idx_boarding_nodes_station
  ON boarding_nodes (station_id);

CREATE INDEX idx_graph_edges_from_node
  ON graph_edges (from_node_id);

CREATE INDEX idx_fare_rules_lookup
  ON fare_rules (operator_id, line_id, day_type);

CREATE INDEX idx_station_gates_station
  ON station_gates (station_id);

CREATE INDEX idx_station_timings_station
  ON station_timings (station_id, line_id);

CREATE INDEX idx_station_platforms_station_line
  ON station_platforms (station_id, line_id);

CREATE INDEX idx_station_facilities_station_cat
  ON station_facilities (station_id, category);

CREATE INDEX idx_station_food_retail_station_type
  ON station_food_retail (station_id, venue_type);

CREATE INDEX idx_station_landmark_links_station_order
  ON station_landmark_links (station_id, display_order);

CREATE INDEX idx_station_landmark_links_landmark_primary
  ON station_landmark_links (landmark_id, is_primary_station DESC, walk_distance_m ASC);
"""
