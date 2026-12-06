-- =============================================================================
-- Delhi Transit — Automated Database Integrity & Constraint Test Suite
-- File: database/tests/02_test_integrity_constraints.sql
--
-- Uses strictly synthetic fictional fixtures (SYNTH_*) inside an explicit
-- transaction that ALWAYS rolls back at the end.
-- Must ONLY be executed against an isolated test database.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  v_source_id UUID;
  v_version_id UUID;
  v_op_a UUID;
  v_op_b UUID;
  v_line_a1 UUID;
  v_line_a2 UUID;
  v_line_b1 UUID;
  v_st_a1 UUID;
  v_st_a2 UUID;
  v_st_b1 UUID;
  v_m_a1_l1 UUID;
  v_m_a2_l1 UUID;
  v_m_a1_l2 UUID;
  v_m_b1_l1 UUID;
  v_dist_m DOUBLE PRECISION;
  v_failed BOOLEAN;
BEGIN
  -- ---------------------------------------------------------------------------
  -- Setup: Synthetic Provenance, Operators, Lines, Stations, Boarding Nodes
  -- ---------------------------------------------------------------------------
  INSERT INTO data_sources (
    code, name, owner_organization, source_type, reliability_class, license_name
  ) VALUES (
    'SYNTH_TEST_SRC', 'Synthetic Test Source', 'Test Org', 'official_portal', 'A', 'Synthetic Test License'
  ) RETURNING id INTO v_source_id;

  INSERT INTO dataset_versions (
    data_source_id, version_label, file_format, license_reference, verification_status, verified_at
  ) VALUES (
    v_source_id, 'synth-v1.0', 'gtfs', 'Synthetic Test License', 'verified', NOW()
  ) RETURNING id INTO v_version_id;

  INSERT INTO operators (
    code, name, short_name, operating_entity, fare_model, data_source_id, dataset_version_id
  ) VALUES (
    'SYNTH_OP_A', 'Synthetic Operator Alpha', 'Alpha', 'Alpha Corp', 'distance_slab', v_source_id, v_version_id
  ) RETURNING id INTO v_op_a;

  INSERT INTO operators (
    code, name, short_name, operating_entity, fare_model, data_source_id, dataset_version_id
  ) VALUES (
    'SYNTH_OP_B', 'Synthetic Operator Beta', 'Beta', 'Beta Corp', 'station_count', v_source_id, v_version_id
  ) RETURNING id INTO v_op_b;

  INSERT INTO metro_lines (operator_id, code, name, color_hex)
  VALUES (v_op_a, 'SYNTH_L1', 'Synthetic Line 1', '#2563EB') RETURNING id INTO v_line_a1;

  INSERT INTO metro_lines (operator_id, code, name, color_hex)
  VALUES (v_op_a, 'SYNTH_L2', 'Synthetic Line 2', '#C026D3') RETURNING id INTO v_line_a2;

  INSERT INTO metro_lines (operator_id, code, name, color_hex)
  VALUES (v_op_b, 'SYNTH_LB1', 'Synthetic Beta Line', '#0891B2') RETURNING id INTO v_line_b1;

  INSERT INTO stations (
    operator_id, canonical_code, name, normalized_name, latitude, longitude, location
  ) VALUES (
    v_op_a, 'SYNTH_ST_1', 'Synthetic Station One', 'synthetic station one',
    28.613900, 77.209000, ST_SetSRID(ST_MakePoint(77.209000, 28.613900), 4326)::geography
  ) RETURNING id INTO v_st_a1;

  INSERT INTO stations (
    operator_id, canonical_code, name, normalized_name, latitude, longitude, location
  ) VALUES (
    v_op_a, 'SYNTH_ST_2', 'Synthetic Station Two', 'synthetic station two',
    28.620000, 77.215000, ST_SetSRID(ST_MakePoint(77.215000, 28.620000), 4326)::geography
  ) RETURNING id INTO v_st_a2;

  INSERT INTO stations (
    operator_id, canonical_code, name, normalized_name, latitude, longitude, location
  ) VALUES (
    v_op_b, 'SYNTH_ST_B1', 'Synthetic Beta Station', 'synthetic beta station',
    28.621000, 77.218000, ST_SetSRID(ST_MakePoint(77.218000, 28.621000), 4326)::geography
  ) RETURNING id INTO v_st_b1;

  INSERT INTO station_line_memberships (
    station_id, line_id, branch_code, sequence_order, boarding_node_code
  ) VALUES (v_st_a1, v_line_a1, 'main', 1, 'SYNTH_ST1_L1') RETURNING id INTO v_m_a1_l1;

  INSERT INTO station_line_memberships (
    station_id, line_id, branch_code, sequence_order, boarding_node_code
  ) VALUES (v_st_a2, v_line_a1, 'main', 2, 'SYNTH_ST2_L1') RETURNING id INTO v_m_a2_l1;

  INSERT INTO station_line_memberships (
    station_id, line_id, branch_code, sequence_order, boarding_node_code
  ) VALUES (v_st_a1, v_line_a2, 'main', 1, 'SYNTH_ST1_L2') RETURNING id INTO v_m_a1_l2;

  INSERT INTO station_line_memberships (
    station_id, line_id, branch_code, sequence_order, boarding_node_code
  ) VALUES (v_st_b1, v_line_b1, 'main', 1, 'SYNTH_STB1_LB1') RETURNING id INTO v_m_b1_l1;

  -- ---------------------------------------------------------------------------
  -- TEST GROUP 1: UNIQUENESS
  -- ---------------------------------------------------------------------------
  v_failed := FALSE;
  BEGIN
    INSERT INTO stations (operator_id, canonical_code, name, normalized_name)
    VALUES (v_op_a, 'SYNTH_ST_1', 'Duplicate Code', 'duplicate code');
  EXCEPTION WHEN unique_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Duplicate station canonical_code was not rejected'; END IF;

  v_failed := FALSE;
  BEGIN
    INSERT INTO station_line_memberships (station_id, line_id, branch_code, sequence_order, boarding_node_code)
    VALUES (v_st_a1, v_line_a1, 'main', 99, 'SYNTH_DUP_SLM');
  EXCEPTION WHEN unique_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Duplicate station-line membership was not rejected'; END IF;

  INSERT INTO station_aliases (station_id, alias_name, normalized_alias, alias_type)
  VALUES (v_st_a1, 'Old Station One', 'old station one', 'historical');

  v_failed := FALSE;
  BEGIN
    INSERT INTO station_aliases (station_id, alias_name, normalized_alias, alias_type)
    VALUES (v_st_a1, 'OLD STATION ONE', 'old station one', 'colloquial');
  EXCEPTION WHEN unique_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Duplicate station alias was not rejected'; END IF;

  -- ---------------------------------------------------------------------------
  -- TEST GROUP 2: RELATIONSHIPS & COMPOSITE FOREIGN KEYS
  -- ---------------------------------------------------------------------------
  v_failed := FALSE;
  BEGIN
    INSERT INTO metro_lines (operator_id, code, name, color_hex)
    VALUES ('00000000-0000-0000-0000-000000000000', 'BAD_OP', 'Orphan Line', '#16A34A');
  EXCEPTION WHEN foreign_key_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Missing operator FK was not rejected'; END IF;

  v_failed := FALSE;
  BEGIN
    INSERT INTO station_line_memberships (station_id, line_id, branch_code, sequence_order, boarding_node_code)
    VALUES (v_st_a1, '00000000-0000-0000-0000-000000000000', 'main', 1, 'BAD_LINE');
  EXCEPTION WHEN foreign_key_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Missing line FK was not rejected'; END IF;

  -- Invalid station_connection (membership belongs to line_a2, declared as line_a1)
  v_failed := FALSE;
  BEGIN
    INSERT INTO station_connections (
      line_id, from_membership_id, to_membership_id, from_station_id, to_station_id, estimated_travel_seconds
    ) VALUES (v_line_a1, v_m_a1_l2, v_m_a2_l1, v_st_a1, v_st_a2, 120);
  EXCEPTION WHEN foreign_key_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Invalid cross-line station_connection was not rejected'; END IF;

  -- Intra-station interchange across different physical stations must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO interchange_connections (
      station_id, from_membership_id, to_membership_id, from_line_id, to_line_id, estimated_walk_seconds
    ) VALUES (v_st_a1, v_m_a1_l1, v_m_b1_l1, v_line_a1, v_line_b1, 180);
  EXCEPTION WHEN foreign_key_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Cross-station interchange_connection was not rejected'; END IF;

  -- ---------------------------------------------------------------------------
  -- TEST GROUP 3: GEOGRAPHICAL INTEGRITY & POSTGIS
  -- ---------------------------------------------------------------------------
  v_failed := FALSE;
  BEGIN
    INSERT INTO stations (operator_id, canonical_code, name, normalized_name, latitude, longitude, location)
    VALUES (v_op_a, 'SYNTH_BAD_GEO', 'Bad Geo', 'bad geo', 0.0, 0.0,
            ST_SetSRID(ST_MakePoint(0.0, 0.0), 4326)::geography);
  EXCEPTION WHEN check_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Out-of-bounds coordinates were not rejected'; END IF;

  -- Desynchronized PostGIS point vs numeric lat/lon must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO stations (operator_id, canonical_code, name, normalized_name, latitude, longitude, location)
    VALUES (v_op_a, 'SYNTH_DRIFT_GEO', 'Drift Geo', 'drift geo', 28.613900, 77.209000,
            ST_SetSRID(ST_MakePoint(77.250000, 28.650000), 4326)::geography);
  EXCEPTION WHEN check_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Desynchronized lat/lon and PostGIS point were not rejected'; END IF;

  -- Verify PostGIS ST_Distance computes a realistic meter value between st_a1 and st_a2
  SELECT ST_Distance(a.location, b.location) INTO v_dist_m
  FROM stations a, stations b
  WHERE a.id = v_st_a1 AND b.id = v_st_a2;

  IF v_dist_m IS NULL OR v_dist_m < 500 OR v_dist_m > 1500 THEN
    RAISE EXCEPTION 'FAIL: Unexpected PostGIS ST_Distance result: % meters', v_dist_m;
  END IF;

  -- ---------------------------------------------------------------------------
  -- TEST GROUP 4: TRANSFERS & OPERATOR CONSISTENCY
  -- ---------------------------------------------------------------------------
  -- Self-connection on station_connections must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO station_connections (
      line_id, from_membership_id, to_membership_id, from_station_id, to_station_id, estimated_travel_seconds
    ) VALUES (v_line_a1, v_m_a1_l1, v_m_a1_l1, v_st_a1, v_st_a1, 90);
  EXCEPTION WHEN check_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Self station_connection was not rejected'; END IF;

  -- Walking transfer to same station must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO walking_transfers (
      from_station_id, to_station_id, from_operator_id, to_operator_id,
      distance_meters, estimated_walk_seconds, transfer_type
    ) VALUES (v_st_a1, v_st_a1, v_op_a, v_op_a, 100, 90, 'skywalk');
  EXCEPTION WHEN check_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Self walking_transfer was not rejected'; END IF;

  -- Walking transfer with mismatched operator_id vs station's operator_id must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO walking_transfers (
      from_station_id, to_station_id, from_operator_id, to_operator_id,
      distance_meters, estimated_walk_seconds, transfer_type
    ) VALUES (v_st_a2, v_st_b1, v_op_b, v_op_b, 420, 360, 'skywalk');
  EXCEPTION WHEN foreign_key_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Walking transfer operator mismatch was not rejected'; END IF;

  -- Valid cross-operator walking transfer must succeed
  INSERT INTO walking_transfers (
    from_station_id, to_station_id, from_operator_id, to_operator_id,
    distance_meters, estimated_walk_seconds, transfer_type,
    is_paid_area_transfer, requires_separate_ticket
  ) VALUES (v_st_a2, v_st_b1, v_op_a, v_op_b, 420, 360, 'skywalk', FALSE, TRUE);

  -- ---------------------------------------------------------------------------
  -- TEST GROUP 5: TIMING, FARES, DISCOUNTS & EFFECTIVE-DATE OVERLAPS
  -- ---------------------------------------------------------------------------
  -- Negative travel time must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO station_connections (
      line_id, from_membership_id, to_membership_id, from_station_id, to_station_id, estimated_travel_seconds
    ) VALUES (v_line_a1, v_m_a1_l1, v_m_a2_l1, v_st_a1, v_st_a2, -30);
  EXCEPTION WHEN check_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Negative travel time was not rejected'; END IF;

  -- Invalid fare range (max_value <= min_value) must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO fare_rules (
      operator_id, rule_type, day_type, payment_method,
      min_value, max_value, base_fare_inr, discount_percent, final_fare_inr, effective_from
    ) VALUES (v_op_a, 'distance_slab', 'weekday_sat', 'token_qr', 10, 5, 30, 0, 30, '2026-01-01');
  EXCEPTION WHEN check_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Inverted fare range was not rejected'; END IF;

  -- Invalid discount (> 100%) must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO fare_rules (
      operator_id, rule_type, day_type, payment_method,
      min_value, max_value, base_fare_inr, discount_percent, final_fare_inr, effective_from
    ) VALUES (v_op_a, 'distance_slab', 'weekday_sat', 'smart_card', 0, 2, 10, 120, 0, '2026-01-01');
  EXCEPTION WHEN check_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Invalid discount (>100%%) was not rejected'; END IF;

  -- Invalid effective date range (effective_to < effective_from) must fail
  v_failed := FALSE;
  BEGIN
    INSERT INTO fare_rules (
      operator_id, rule_type, day_type, payment_method,
      min_value, max_value, base_fare_inr, discount_percent, final_fare_inr,
      effective_from, effective_to
    ) VALUES (v_op_a, 'distance_slab', 'weekday_sat', 'token_qr', 0, 2, 10, 0, 10, '2026-06-01', '2026-01-01');
  EXCEPTION WHEN check_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Invalid effective date range was not rejected'; END IF;

  -- Overlapping operating_schedules for the same line/station/dir/day must fail
  INSERT INTO operating_schedules (
    operator_id, line_id, station_id, direction_terminal_station_id,
    day_type, first_train_time, last_train_time, effective_from, effective_to
  ) VALUES (v_op_a, v_line_a1, v_st_a1, v_st_a2, 'weekday', '06:00', '23:00', '2026-01-01', '2026-12-31');

  v_failed := FALSE;
  BEGIN
    INSERT INTO operating_schedules (
      operator_id, line_id, station_id, direction_terminal_station_id,
      day_type, first_train_time, last_train_time, effective_from, effective_to
    ) VALUES (v_op_a, v_line_a1, v_st_a1, v_st_a2, 'weekday', '05:30', '23:30', '2026-06-01', '2027-01-01');
  EXCEPTION WHEN exclusion_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: Overlapping operating_schedules were not rejected'; END IF;

  -- ---------------------------------------------------------------------------
  -- TEST GROUP 6: ON DELETE RESTRICT PROTECTION
  -- ---------------------------------------------------------------------------
  v_failed := FALSE;
  BEGIN
    DELETE FROM operators WHERE id = v_op_a;
  EXCEPTION WHEN foreign_key_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: ON DELETE RESTRICT did not block operator deletion'; END IF;

  v_failed := FALSE;
  BEGIN
    DELETE FROM stations WHERE id = v_st_a2;
  EXCEPTION WHEN foreign_key_violation THEN v_failed := TRUE;
  END;
  IF NOT v_failed THEN RAISE EXCEPTION 'FAIL: ON DELETE RESTRICT did not block station deletion with active transfers/memberships'; END IF;

  RAISE NOTICE 'PASS: All integrity, geospatial, transfer, fare, overlap, and RESTRICT tests succeeded (ST_Distance = % m).',
    ROUND(v_dist_m::numeric, 2);
END;
$$;

-- Always roll back synthetic fixtures so test database stays clean
ROLLBACK;
