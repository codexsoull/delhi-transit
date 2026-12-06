-- =============================================================================
-- Delhi Transit — Milestone 04A: Initial PostgreSQL + PostGIS Schema
-- File: database/migrations/001_initial_schema.sql
--
-- Scope:
--   1. Delhi Metro Rail Corporation (DMRC)
--   2. Noida Metro Rail Corporation (NMRC) — Aqua Line
--   3. Gurugram Rapid Metro (HMRTC / GMRL)
--
-- Design Guarantees:
--   - Multi-operator native schema (every core entity is operator-scoped).
--   - Line-specific boarding nodes (station_line_memberships) decoupled from
--     canonical physical stations (stations).
--   - Explicit intra-station interchanges (interchange_connections) separated
--     from inter-station pedestrian transfers (walking_transfers).
--   - Full data provenance via data_sources and dataset_versions.
--   - Strict integrity constraints; ZERO fabricated transit seed rows.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 1. Required Extensions
-- -----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- -----------------------------------------------------------------------------
-- 2. Shared Utility Trigger for updated_at
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Provenance Tables: data_sources & dataset_versions
-- -----------------------------------------------------------------------------
CREATE TABLE data_sources (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  owner_organization VARCHAR(200) NOT NULL,
  source_type VARCHAR(40) NOT NULL
    CHECK (source_type IN (
      'official_portal',
      'government_open_data',
      'operator_website',
      'authorized_api',
      'community_supplementary'
    )),
  reliability_class CHAR(1) NOT NULL
    CHECK (reliability_class IN ('A', 'B', 'C', 'D')),
  base_url TEXT,
  license_name VARCHAR(200) NOT NULL,
  license_url TEXT,
  requires_attribution BOOLEAN NOT NULL DEFAULT TRUE,
  allows_commercial_use BOOLEAN,
  allows_offline_storage BOOLEAN,
  allows_redistribution BOOLEAN,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_data_sources_updated_at
  BEFORE UPDATE ON data_sources
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE dataset_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  data_source_id UUID NOT NULL REFERENCES data_sources(id) ON DELETE RESTRICT,
  version_label VARCHAR(100) NOT NULL,
  file_format VARCHAR(32) NOT NULL
    CHECK (file_format IN (
      'gtfs',
      'gtfs_rt',
      'csv',
      'json',
      'geojson',
      'shapefile',
      'api_snapshot',
      'manual_verified'
    )),
  checksum_sha256 CHAR(64)
    CHECK (checksum_sha256 IS NULL OR checksum_sha256 ~ '^[0-9a-fA-F]{64}$'),
  published_at TIMESTAMPTZ,
  source_last_updated_at TIMESTAMPTZ,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  license_reference TEXT NOT NULL,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN (
      'unverified',
      'pending_review',
      'verified',
      'deprecated',
      'rejected'
    )),
  verified_by VARCHAR(120),
  verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_dataset_versions_source_label UNIQUE (data_source_id, version_label),
  CONSTRAINT chk_dataset_versions_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from),
  CONSTRAINT chk_dataset_versions_verified_timestamp
    CHECK (verification_status <> 'verified' OR verified_at IS NOT NULL)
);

CREATE TRIGGER trg_dataset_versions_updated_at
  BEFORE UPDATE ON dataset_versions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 4. Core Network Tables: operators & metro_lines
-- -----------------------------------------------------------------------------
CREATE TABLE operators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  short_name VARCHAR(64) NOT NULL,
  asset_owner VARCHAR(200),
  operating_entity VARCHAR(200) NOT NULL,
  operational_status VARCHAR(24) NOT NULL DEFAULT 'active'
    CHECK (operational_status IN ('active', 'transitioning', 'planned', 'suspended')),
  fare_model VARCHAR(32) NOT NULL
    CHECK (fare_model IN ('distance_slab', 'station_count', 'corridor_flat', 'hybrid')),
  website_url TEXT,
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_operators_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_operators_updated_at
  BEFORE UPDATE ON operators
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE metro_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(160) NOT NULL,
  short_name VARCHAR(64),
  color_hex CHAR(7) NOT NULL
    CHECK (color_hex ~ '^#[0-9A-Fa-f]{6}$'),
  gtfs_route_id VARCHAR(64),
  is_express_fare BOOLEAN NOT NULL DEFAULT FALSE,
  operational_status VARCHAR(24) NOT NULL DEFAULT 'active'
    CHECK (operational_status IN ('active', 'under_construction', 'partial', 'suspended')),
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_metro_lines_operator_code UNIQUE (operator_id, code),
  CONSTRAINT chk_metro_lines_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_metro_lines_updated_at
  BEFORE UPDATE ON metro_lines
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 5. Stations & Station Aliases
-- -----------------------------------------------------------------------------
CREATE TABLE stations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
  canonical_code VARCHAR(48) NOT NULL UNIQUE,
  name VARCHAR(180) NOT NULL,
  normalized_name VARCHAR(180) NOT NULL,
  gtfs_stop_id VARCHAR(64),
  latitude NUMERIC(9, 6)
    CHECK (latitude IS NULL OR (latitude BETWEEN 27.500000 AND 29.500000)),
  longitude NUMERIC(9, 6)
    CHECK (longitude IS NULL OR (longitude BETWEEN 76.200000 AND 78.200000)),
  location GEOGRAPHY(POINT, 4326),
  structure_type VARCHAR(24)
    CHECK (structure_type IS NULL OR structure_type IN ('elevated', 'underground', 'at_grade', 'mixed')),
  is_interchange BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_stations_lat_lon_pair
    CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT chk_stations_location_sync
    CHECK (
      location IS NULL
      OR (
        latitude IS NOT NULL
        AND longitude IS NOT NULL
        AND ST_Y(location::geometry) BETWEEN 27.500000 AND 29.500000
        AND ST_X(location::geometry) BETWEEN 76.200000 AND 78.200000
      )
    ),
  CONSTRAINT chk_stations_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_stations_updated_at
  BEFORE UPDATE ON stations
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE station_aliases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  alias_name VARCHAR(180) NOT NULL,
  normalized_alias VARCHAR(180) NOT NULL,
  alias_type VARCHAR(32) NOT NULL
    CHECK (alias_type IN (
      'historical',
      'colloquial',
      'abbreviated',
      'local_language',
      'sponsored',
      'external_feed'
    )),
  language_code VARCHAR(12) NOT NULL DEFAULT 'en',
  is_searchable BOOLEAN NOT NULL DEFAULT TRUE,
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_station_aliases_station_norm UNIQUE (station_id, normalized_alias),
  CONSTRAINT chk_station_aliases_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_station_aliases_updated_at
  BEFORE UPDATE ON station_aliases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 6. Line-Specific Boarding Nodes: station_line_memberships
--
-- Routing architecture note:
--   Each row represents a distinct (station, line, branch) boarding node.
--   Composite unique constraints allow downstream edge tables to enforce
--   referential consistency across (membership, station, line).
-- -----------------------------------------------------------------------------
CREATE TABLE station_line_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  line_id UUID NOT NULL REFERENCES metro_lines(id) ON DELETE CASCADE,
  branch_code VARCHAR(32) NOT NULL DEFAULT 'main',
  sequence_order INTEGER NOT NULL CHECK (sequence_order > 0),
  boarding_node_code VARCHAR(80) NOT NULL UNIQUE,
  platform_label VARCHAR(48),
  is_terminus BOOLEAN NOT NULL DEFAULT FALSE,
  is_boarding_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_alighting_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_slm_station_line_branch UNIQUE (station_id, line_id, branch_code),
  CONSTRAINT uq_slm_line_branch_seq UNIQUE (line_id, branch_code, sequence_order),
  -- Supporting composite unique key for strict composite FKs from graph edges
  CONSTRAINT uq_slm_id_station_line UNIQUE (id, station_id, line_id),
  CONSTRAINT chk_slm_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_station_line_memberships_updated_at
  BEFORE UPDATE ON station_line_memberships
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 7. Directed Track Edges: station_connections
-- -----------------------------------------------------------------------------
CREATE TABLE station_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id UUID NOT NULL REFERENCES metro_lines(id) ON DELETE CASCADE,
  from_membership_id UUID NOT NULL,
  to_membership_id UUID NOT NULL,
  from_station_id UUID NOT NULL REFERENCES stations(id) ON DELETE RESTRICT,
  to_station_id UUID NOT NULL REFERENCES stations(id) ON DELETE RESTRICT,
  distance_meters INTEGER CHECK (distance_meters IS NULL OR distance_meters > 0),
  estimated_travel_seconds INTEGER
    CHECK (estimated_travel_seconds IS NULL OR estimated_travel_seconds > 0),
  verified_travel_seconds INTEGER
    CHECK (verified_travel_seconds IS NULL OR verified_travel_seconds > 0),
  is_bidirectional BOOLEAN NOT NULL DEFAULT TRUE,
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Composite FKs ensure both boarding nodes belong to the declared line_id and stations
  CONSTRAINT fk_sc_from_membership
    FOREIGN KEY (from_membership_id, from_station_id, line_id)
    REFERENCES station_line_memberships(id, station_id, line_id) ON DELETE CASCADE,
  CONSTRAINT fk_sc_to_membership
    FOREIGN KEY (to_membership_id, to_station_id, line_id)
    REFERENCES station_line_memberships(id, station_id, line_id) ON DELETE CASCADE,
  CONSTRAINT chk_sc_no_self_station CHECK (from_station_id <> to_station_id),
  CONSTRAINT chk_sc_no_self_membership CHECK (from_membership_id <> to_membership_id),
  CONSTRAINT chk_sc_travel_time_present
    CHECK (estimated_travel_seconds IS NOT NULL OR verified_travel_seconds IS NOT NULL),
  CONSTRAINT uq_sc_line_memberships UNIQUE (line_id, from_membership_id, to_membership_id),
  CONSTRAINT chk_sc_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_station_connections_updated_at
  BEFORE UPDATE ON station_connections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 8. Intra-Station Transfers: interchange_connections
-- -----------------------------------------------------------------------------
CREATE TABLE interchange_connections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  from_membership_id UUID NOT NULL,
  to_membership_id UUID NOT NULL,
  from_line_id UUID NOT NULL REFERENCES metro_lines(id) ON DELETE CASCADE,
  to_line_id UUID NOT NULL REFERENCES metro_lines(id) ON DELETE CASCADE,
  estimated_walk_seconds INTEGER NOT NULL CHECK (estimated_walk_seconds >= 0),
  verified_walk_seconds INTEGER
    CHECK (verified_walk_seconds IS NULL OR verified_walk_seconds >= 0),
  is_paid_area BOOLEAN NOT NULL DEFAULT TRUE,
  is_step_free BOOLEAN,
  guidance_note TEXT,
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Composite FKs guarantee both boarding nodes belong to the SAME physical station_id
  CONSTRAINT fk_ic_from_membership
    FOREIGN KEY (from_membership_id, station_id, from_line_id)
    REFERENCES station_line_memberships(id, station_id, line_id) ON DELETE CASCADE,
  CONSTRAINT fk_ic_to_membership
    FOREIGN KEY (to_membership_id, station_id, to_line_id)
    REFERENCES station_line_memberships(id, station_id, line_id) ON DELETE CASCADE,
  CONSTRAINT chk_ic_distinct_lines CHECK (from_line_id <> to_line_id),
  CONSTRAINT chk_ic_distinct_memberships CHECK (from_membership_id <> to_membership_id),
  CONSTRAINT uq_ic_station_memberships UNIQUE (station_id, from_membership_id, to_membership_id),
  CONSTRAINT chk_ic_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_interchange_connections_updated_at
  BEFORE UPDATE ON interchange_connections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 9. Inter-Station Pedestrian Transfers: walking_transfers
--
-- Represents transfers between physically separate stations (e.g., cross-operator
-- skywalks such as DMRC Noida Sector 52 <-> NMRC Noida Sector 51).
-- Must be explicitly created and verified; never auto-inferred by proximity.
-- -----------------------------------------------------------------------------
CREATE TABLE walking_transfers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  from_station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  to_station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  from_operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
  to_operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
  distance_meters INTEGER NOT NULL CHECK (distance_meters > 0),
  estimated_walk_seconds INTEGER NOT NULL CHECK (estimated_walk_seconds > 0),
  verified_walk_seconds INTEGER
    CHECK (verified_walk_seconds IS NULL OR verified_walk_seconds > 0),
  transfer_type VARCHAR(32) NOT NULL
    CHECK (transfer_type IN ('skywalk', 'subway_passage', 'foot_overbridge', 'street_walk')),
  is_paid_area_transfer BOOLEAN NOT NULL DEFAULT FALSE,
  requires_separate_ticket BOOLEAN NOT NULL DEFAULT TRUE,
  is_step_free BOOLEAN,
  guidance_note TEXT,
  path_geometry GEOGRAPHY(LINESTRING, 4326),
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_wt_distinct_stations CHECK (from_station_id <> to_station_id),
  CONSTRAINT uq_wt_station_pair UNIQUE (from_station_id, to_station_id),
  CONSTRAINT chk_wt_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_walking_transfers_updated_at
  BEFORE UPDATE ON walking_transfers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 10. Operating Schedules
-- -----------------------------------------------------------------------------
CREATE TABLE operating_schedules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
  line_id UUID NOT NULL REFERENCES metro_lines(id) ON DELETE CASCADE,
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  direction_terminal_station_id UUID NOT NULL REFERENCES stations(id) ON DELETE RESTRICT,
  day_type VARCHAR(24) NOT NULL
    CHECK (day_type IN ('weekday', 'saturday', 'sunday', 'national_holiday', 'special')),
  first_train_time TIME NOT NULL,
  last_train_time TIME NOT NULL,
  peak_headway_seconds INTEGER
    CHECK (peak_headway_seconds IS NULL OR peak_headway_seconds > 0),
  offpeak_headway_seconds INTEGER
    CHECK (offpeak_headway_seconds IS NULL OR offpeak_headway_seconds > 0),
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE NOT NULL,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_os_effective_range
    CHECK (effective_to IS NULL OR effective_to >= effective_from),
  CONSTRAINT uq_os_line_station_dir_day_eff
    UNIQUE (line_id, station_id, direction_terminal_station_id, day_type, effective_from)
);

CREATE TRIGGER trg_operating_schedules_updated_at
  BEFORE UPDATE ON operating_schedules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 11. Fare Rules (Operator-Specific & Inter-Operator Support)
-- -----------------------------------------------------------------------------
CREATE TABLE fare_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
  secondary_operator_id UUID REFERENCES operators(id) ON DELETE RESTRICT,
  line_id UUID REFERENCES metro_lines(id) ON DELETE RESTRICT,
  rule_type VARCHAR(32) NOT NULL
    CHECK (rule_type IN (
      'distance_slab',
      'station_count_slab',
      'corridor_flat',
      'od_override',
      'inter_operator_combined',
      'inter_operator_additive'
    )),
  day_type VARCHAR(24) NOT NULL
    CHECK (day_type IN ('weekday', 'saturday', 'weekday_sat', 'sunday', 'sunday_holiday', 'all_days')),
  payment_method VARCHAR(32) NOT NULL
    CHECK (payment_method IN ('token_qr', 'smart_card', 'ncmc', 'smart_card_offpeak', 'tourist_card')),
  min_value NUMERIC(10, 2) NOT NULL CHECK (min_value >= 0),
  max_value NUMERIC(10, 2)
    CHECK (max_value IS NULL OR max_value > min_value),
  base_fare_inr NUMERIC(8, 2) NOT NULL CHECK (base_fare_inr >= 0),
  discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0.00
    CHECK (discount_percent >= 0 AND discount_percent <= 100),
  final_fare_inr NUMERIC(8, 2) NOT NULL CHECK (final_fare_inr >= 0),
  is_inter_operator BOOLEAN NOT NULL DEFAULT FALSE,
  currency_code CHAR(3) NOT NULL DEFAULT 'INR',
  source_reference TEXT,
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE NOT NULL,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_fare_inter_operator_consistency
    CHECK (
      (is_inter_operator = FALSE AND secondary_operator_id IS NULL)
      OR (is_inter_operator = TRUE AND secondary_operator_id IS NOT NULL AND secondary_operator_id <> operator_id)
    ),
  CONSTRAINT chk_fare_final_le_base CHECK (final_fare_inr <= base_fare_inr),
  CONSTRAINT chk_fare_effective_range
    CHECK (effective_to IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_fare_rules_updated_at
  BEFORE UPDATE ON fare_rules
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 12. Station Facilities & Station Gates
-- -----------------------------------------------------------------------------
CREATE TABLE station_facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  facility_type VARCHAR(40) NOT NULL
    CHECK (facility_type IN (
      'lift',
      'escalator',
      'washroom',
      'drinking_water',
      'parking',
      'wheelchair_gate',
      'first_aid',
      'atm',
      'feeder_bus',
      'locker'
    )),
  is_available BOOLEAN NOT NULL,
  is_accessible BOOLEAN,
  location_note VARCHAR(200) NOT NULL DEFAULT '',
  operational_hours VARCHAR(80),
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_station_facilities_entry UNIQUE (station_id, facility_type, location_note),
  CONSTRAINT chk_sf_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_station_facilities_updated_at
  BEFORE UPDATE ON station_facilities
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE station_gates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  station_id UUID NOT NULL REFERENCES stations(id) ON DELETE CASCADE,
  gate_code VARCHAR(32) NOT NULL,
  gate_name VARCHAR(120),
  latitude NUMERIC(9, 6)
    CHECK (latitude IS NULL OR (latitude BETWEEN 27.500000 AND 29.500000)),
  longitude NUMERIC(9, 6)
    CHECK (longitude IS NULL OR (longitude BETWEEN 76.200000 AND 78.200000)),
  location GEOGRAPHY(POINT, 4326),
  nearby_landmarks TEXT[] NOT NULL DEFAULT '{}',
  has_lift BOOLEAN,
  has_escalator BOOLEAN,
  is_wheelchair_accessible BOOLEAN,
  gate_status VARCHAR(24) NOT NULL DEFAULT 'open'
    CHECK (gate_status IN ('open', 'closed', 'entry_only', 'exit_only', 'under_maintenance')),
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  effective_from DATE,
  effective_to DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_station_gates_station_code UNIQUE (station_id, gate_code),
  CONSTRAINT chk_sg_lat_lon_pair CHECK ((latitude IS NULL) = (longitude IS NULL)),
  CONSTRAINT chk_sg_location_sync
    CHECK (
      location IS NULL
      OR (
        latitude IS NOT NULL
        AND longitude IS NOT NULL
        AND ST_Y(location::geometry) BETWEEN 27.500000 AND 29.500000
        AND ST_X(location::geometry) BETWEEN 76.200000 AND 78.200000
      )
    ),
  CONSTRAINT chk_sg_effective_range
    CHECK (effective_to IS NULL OR effective_from IS NULL OR effective_to >= effective_from)
);

CREATE TRIGGER trg_station_gates_updated_at
  BEFORE UPDATE ON station_gates
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 13. Service Alerts
-- -----------------------------------------------------------------------------
CREATE TABLE service_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE RESTRICT,
  line_id UUID REFERENCES metro_lines(id) ON DELETE SET NULL,
  station_id UUID REFERENCES stations(id) ON DELETE SET NULL,
  severity VARCHAR(24) NOT NULL
    CHECK (severity IN (
      'info',
      'minor_delay',
      'major_delay',
      'partial_suspension',
      'line_suspension',
      'station_closure',
      'gate_closure'
    )),
  cause VARCHAR(40)
    CHECK (cause IS NULL OR cause IN (
      'maintenance',
      'technical_issue',
      'security_restriction',
      'weather',
      'crowd_management',
      'special_event',
      'other'
    )),
  title VARCHAR(180) NOT NULL,
  description TEXT NOT NULL,
  active_from TIMESTAMPTZ NOT NULL,
  active_until TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  source_url TEXT,
  data_source_id UUID REFERENCES data_sources(id) ON DELETE RESTRICT,
  dataset_version_id UUID REFERENCES dataset_versions(id) ON DELETE RESTRICT,
  verification_status VARCHAR(24) NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'pending_review', 'verified', 'deprecated')),
  last_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_sa_active_window
    CHECK (active_until IS NULL OR active_until >= active_from)
);

CREATE TRIGGER trg_service_alerts_updated_at
  BEFORE UPDATE ON service_alerts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- -----------------------------------------------------------------------------
-- 14. Indexes (Search, Geospatial, Operator, Graph Lookups, Provenance)
-- -----------------------------------------------------------------------------

-- Provenance & dataset version retrieval
CREATE INDEX idx_dataset_versions_source_status
  ON dataset_versions (data_source_id, verification_status, imported_at DESC);
CREATE INDEX idx_dataset_versions_effective
  ON dataset_versions (effective_from, effective_to);

-- Operator & metro line lookups
CREATE INDEX idx_metro_lines_operator
  ON metro_lines (operator_id, operational_status);
CREATE INDEX idx_metro_lines_gtfs_route
  ON metro_lines (gtfs_route_id) WHERE gtfs_route_id IS NOT NULL;

-- Station search (exact, prefix, and fuzzy trigram) & operator/geo queries
CREATE INDEX idx_stations_operator_active
  ON stations (operator_id, is_active);
CREATE INDEX idx_stations_gtfs_stop
  ON stations (gtfs_stop_id) WHERE gtfs_stop_id IS NOT NULL;
CREATE INDEX idx_stations_normalized_name_trgm
  ON stations USING GIN (normalized_name gin_trgm_ops);
CREATE INDEX idx_stations_location_gist
  ON stations USING GIST (location) WHERE location IS NOT NULL;

-- Station alias search
CREATE INDEX idx_station_aliases_station
  ON station_aliases (station_id);
CREATE INDEX idx_station_aliases_norm_trgm
  ON station_aliases USING GIN (normalized_alias gin_trgm_ops)
  WHERE is_searchable = TRUE;

-- Station-line membership & sequence lookups
CREATE INDEX idx_slm_station
  ON station_line_memberships (station_id);
CREATE INDEX idx_slm_line_branch_seq
  ON station_line_memberships (line_id, branch_code, sequence_order);

-- Graph connection lookups (routing engine read paths)
CREATE INDEX idx_sc_from_membership
  ON station_connections (from_membership_id);
CREATE INDEX idx_sc_to_membership
  ON station_connections (to_membership_id);
CREATE INDEX idx_sc_line_from_station
  ON station_connections (line_id, from_station_id);

-- Intra-station interchange lookups
CREATE INDEX idx_ic_station_from
  ON interchange_connections (station_id, from_membership_id);
CREATE INDEX idx_ic_from_membership
  ON interchange_connections (from_membership_id);

-- Inter-station walking transfer lookups
CREATE INDEX idx_wt_from_station
  ON walking_transfers (from_station_id);
CREATE INDEX idx_wt_to_station
  ON walking_transfers (to_station_id);
CREATE INDEX idx_wt_operators
  ON walking_transfers (from_operator_id, to_operator_id);
CREATE INDEX idx_wt_path_gist
  ON walking_transfers USING GIST (path_geometry) WHERE path_geometry IS NOT NULL;

-- Schedule, fare, gate, facility & alert lookups
CREATE INDEX idx_os_line_station_day
  ON operating_schedules (line_id, station_id, day_type, effective_from DESC);
CREATE INDEX idx_fare_rules_lookup
  ON fare_rules (operator_id, line_id, rule_type, day_type, payment_method, effective_from DESC);
CREATE INDEX idx_fare_rules_inter_operator
  ON fare_rules (operator_id, secondary_operator_id) WHERE is_inter_operator = TRUE;
CREATE INDEX idx_sf_station_type
  ON station_facilities (station_id, facility_type);
CREATE INDEX idx_sg_station
  ON station_gates (station_id, gate_status);
CREATE INDEX idx_sg_location_gist
  ON station_gates USING GIST (location) WHERE location IS NOT NULL;
CREATE INDEX idx_sa_active_operator
  ON service_alerts (operator_id, is_active, active_from DESC);
CREATE INDEX idx_sa_line_station
  ON service_alerts (line_id, station_id) WHERE is_active = TRUE;

COMMIT;
