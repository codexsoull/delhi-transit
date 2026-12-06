-- =============================================================================
-- Delhi Transit — Automated Schema & Extension Verification
-- File: database/tests/01_verify_schema.sql
--
-- Verifies that migrations 001_initial_schema.sql and 002_integrity_hardening.sql
-- created all required extensions, tables, triggers, constraints, and indexes.
-- Fails immediately via RAISE EXCEPTION on any missing object.
-- =============================================================================

DO $$
DECLARE
  expected_extensions TEXT[] := ARRAY['pgcrypto', 'postgis', 'pg_trgm', 'btree_gist'];
  expected_tables TEXT[] := ARRAY[
    'data_sources',
    'dataset_versions',
    'operators',
    'metro_lines',
    'stations',
    'station_aliases',
    'station_line_memberships',
    'station_connections',
    'interchange_connections',
    'walking_transfers',
    'operating_schedules',
    'fare_rules',
    'station_facilities',
    'station_gates',
    'service_alerts'
  ];
  item TEXT;
  trigger_count INTEGER;
  index_count INTEGER;
  fk_count INTEGER;
BEGIN
  -- 1. Verify required extensions
  FOREACH item IN ARRAY expected_extensions LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = item) THEN
      RAISE EXCEPTION 'Missing required PostgreSQL extension: %', item;
    END IF;
  END LOOP;

  -- 2. Verify all 15 required tables
  FOREACH item IN ARRAY expected_tables LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
        AND table_name = item
    ) THEN
      RAISE EXCEPTION 'Missing expected table: %', item;
    END IF;
  END LOOP;

  -- 3. Verify updated_at triggers exist on all 15 tables
  SELECT COUNT(*) INTO trigger_count
  FROM information_schema.triggers
  WHERE trigger_schema = 'public'
    AND trigger_name LIKE 'trg_%_updated_at';

  IF trigger_count < 15 THEN
    RAISE EXCEPTION 'Expected at least 15 updated_at triggers, found %', trigger_count;
  END IF;

  -- 4. Verify key custom indexes exist
  SELECT COUNT(*) INTO index_count
  FROM pg_indexes
  WHERE schemaname = 'public'
    AND indexname LIKE 'idx_%';

  IF index_count < 25 THEN
    RAISE EXCEPTION 'Expected at least 25 custom idx_* indexes, found %', index_count;
  END IF;

  -- 5. Verify foreign-key constraints exist
  SELECT COUNT(*) INTO fk_count
  FROM information_schema.table_constraints
  WHERE constraint_schema = 'public'
    AND constraint_type = 'FOREIGN KEY';

  IF fk_count < 30 THEN
    RAISE EXCEPTION 'Expected at least 30 foreign-key constraints, found %', fk_count;
  END IF;

  -- 6. Verify hardening constraints from 002_integrity_hardening.sql
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_wt_from_station_operator'
  ) THEN
    RAISE EXCEPTION 'Missing hardening FK: fk_wt_from_station_operator';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'excl_os_no_overlapping_dates'
  ) THEN
    RAISE EXCEPTION 'Missing exclusion constraint: excl_os_no_overlapping_dates';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'excl_fare_no_overlapping_slabs'
  ) THEN
    RAISE EXCEPTION 'Missing exclusion constraint: excl_fare_no_overlapping_slabs';
  END IF;

  RAISE NOTICE 'PASS: All extensions, 15 tables, % triggers, % indexes, and % FKs verified.',
    trigger_count, index_count, fk_count;
END;
$$;
