-- =============================================================================
-- Delhi Transit — Milestone 04B: Schema Integrity Hardening Migration
-- File: database/migrations/002_integrity_hardening.sql
--
-- Applies additive hardening on top of 001_initial_schema.sql without
-- rewriting previously published migrations:
--   1. Enforce walking_transfers operator consistency via composite FKs to
--      stations(id, operator_id) with ON DELETE RESTRICT.
--   2. Strictly synchronize PostGIS GEOGRAPHY(POINT, 4326) with numeric
--      latitude/longitude on stations and station_gates (preventing drift).
--   3. Prevent overlapping effective-date windows on operating_schedules
--      and overlapping slab/date windows on fare_rules using btree_gist.
--   4. Harden cascading-delete risks on station_line_memberships and
--      walking_transfers to ON DELETE RESTRICT.
-- =============================================================================

BEGIN;

-- Required for exclusion constraints combining scalar equality and range overlap
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- -----------------------------------------------------------------------------
-- 1. Supporting Composite Unique Key on stations(id, operator_id)
-- -----------------------------------------------------------------------------
ALTER TABLE stations
  ADD CONSTRAINT uq_stations_id_operator UNIQUE (id, operator_id);

-- -----------------------------------------------------------------------------
-- 2. Enforce Operator Consistency & ON DELETE RESTRICT on walking_transfers
-- -----------------------------------------------------------------------------
ALTER TABLE walking_transfers
  DROP CONSTRAINT IF EXISTS walking_transfers_from_station_id_fkey,
  DROP CONSTRAINT IF EXISTS walking_transfers_to_station_id_fkey;

ALTER TABLE walking_transfers
  ADD CONSTRAINT fk_wt_from_station_operator
    FOREIGN KEY (from_station_id, from_operator_id)
    REFERENCES stations(id, operator_id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_wt_to_station_operator
    FOREIGN KEY (to_station_id, to_operator_id)
    REFERENCES stations(id, operator_id) ON DELETE RESTRICT;

-- -----------------------------------------------------------------------------
-- 3. Harden Cascading Delete Risks on station_line_memberships
-- -----------------------------------------------------------------------------
ALTER TABLE station_line_memberships
  DROP CONSTRAINT IF EXISTS station_line_memberships_station_id_fkey,
  DROP CONSTRAINT IF EXISTS station_line_memberships_line_id_fkey;

ALTER TABLE station_line_memberships
  ADD CONSTRAINT fk_slm_station_restrict
    FOREIGN KEY (station_id) REFERENCES stations(id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_slm_line_restrict
    FOREIGN KEY (line_id) REFERENCES metro_lines(id) ON DELETE RESTRICT;

-- -----------------------------------------------------------------------------
-- 4. Strict Coordinate <-> PostGIS Geometry Synchronization
-- -----------------------------------------------------------------------------
ALTER TABLE stations
  DROP CONSTRAINT IF EXISTS chk_stations_location_sync;

ALTER TABLE stations
  ADD CONSTRAINT chk_stations_location_sync
    CHECK (
      (latitude IS NULL AND longitude IS NULL AND location IS NULL)
      OR (
        latitude IS NOT NULL
        AND longitude IS NOT NULL
        AND location IS NOT NULL
        AND ABS(ST_Y(location::geometry) - latitude) <= 0.00001
        AND ABS(ST_X(location::geometry) - longitude) <= 0.00001
      )
    );

ALTER TABLE station_gates
  DROP CONSTRAINT IF EXISTS chk_sg_location_sync;

ALTER TABLE station_gates
  ADD CONSTRAINT chk_sg_location_sync
    CHECK (
      (latitude IS NULL AND longitude IS NULL AND location IS NULL)
      OR (
        latitude IS NOT NULL
        AND longitude IS NOT NULL
        AND location IS NOT NULL
        AND ABS(ST_Y(location::geometry) - latitude) <= 0.00001
        AND ABS(ST_X(location::geometry) - longitude) <= 0.00001
      )
    );

-- -----------------------------------------------------------------------------
-- 5. Prevent Effective-Date Overlaps on Active Schedules & Fare Rules
-- -----------------------------------------------------------------------------
ALTER TABLE operating_schedules
  ADD CONSTRAINT excl_os_no_overlapping_dates
    EXCLUDE USING GIST (
      line_id WITH =,
      station_id WITH =,
      direction_terminal_station_id WITH =,
      day_type WITH =,
      daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[]') WITH &&
    )
    WHERE (verification_status <> 'deprecated');

ALTER TABLE fare_rules
  ADD CONSTRAINT excl_fare_no_overlapping_slabs
    EXCLUDE USING GIST (
      operator_id WITH =,
      COALESCE(secondary_operator_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
      COALESCE(line_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
      rule_type WITH =,
      day_type WITH =,
      payment_method WITH =,
      numrange(min_value, max_value, '[)') WITH &&,
      daterange(effective_from, COALESCE(effective_to, 'infinity'::date), '[]') WITH &&
    )
    WHERE (verification_status <> 'deprecated');

COMMIT;
