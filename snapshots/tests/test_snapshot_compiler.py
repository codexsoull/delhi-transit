"""Automated unit tests for offline SQLite snapshot compilation and integrity verification.

SYNTHETIC TEST FIXTURES ONLY — NO REAL DELHI NCR TRANSIT OR FARE DATA.
"""

from __future__ import annotations

import sqlite3
import tempfile
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path

from fares.loader import load_fare_rules_from_records
from fares.models import DayType, FareRule, FareRuleType
from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.tests.test_graph_builder import _build_valid_synthetic_records
from snapshots.compiler import compile_sqlite_snapshot
from snapshots.models import (
    SNAPSHOT_SCHEMA_VERSION,
    SnapshotAliasRecord,
    SnapshotAmenityRecord,
    SnapshotBuildError,
    SnapshotFacilityItemRecord,
    SnapshotFacilityRecord,
    SnapshotFoodRetailRecord,
    SnapshotGateRecord,
    SnapshotLandmarkRecord,
    SnapshotPlatformRecord,
    SnapshotStationLandmarkLinkRecord,
    SnapshotTimingRecord,
)
from snapshots.verifier import verify_sqlite_snapshot

SYNTH_CHECKSUM = "d" * 64


def _make_synthetic_graph(*, version_id: str = "synth-snap-v1", status: str = "unverified"):
    nodes, edges = _build_valid_synthetic_records()
    return build_transit_graph(
        load_from_records(
            dataset_version_id=version_id,
            source_checksum_sha256=SYNTH_CHECKSUM,
            verification_status=status,
            nodes=nodes,
            edges=edges,
            generated_at_utc="2026-12-06T00:00:00+00:00",
        )
    )


def _make_synthetic_fares():
    return load_fare_rules_from_records(
        dataset_version_id="synth-fares-snap-v1",
        source_name="SYNTH_BOARD",
        verification_status="unverified",
        rules=[
            FareRule(
                "SF_1", "SYNTH_OP_ALPHA", None, FareRuleType.DISTANCE_SLAB, DayType.WEEKDAY,
                Decimal("0"), Decimal("2000"), Decimal("15.50"), Decimal("10.00"), Decimal("5.50"),
                date(2026, 1, 1), date(2026, 12, 31),
            ),
            FareRule(
                "SF_2", "SYNTH_OP_BETA", None, FareRuleType.FLAT_FARE, DayType.ALL,
                None, None, Decimal("22.00"), Decimal("0"), Decimal("0"),
                date(2026, 1, 1), None,
            ),
        ],
    )


class TestSQLiteSnapshotCompiler(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_compile_verify_round_trip_and_mobile_read_only_queries(self) -> None:
        graph = _make_synthetic_graph()
        fares = _make_synthetic_fares()
        sqlite_path = self.tmp_dir / "synth_transit.sqlite"
        manifest_path = self.tmp_dir / "synth_transit.manifest.json"

        manifest = compile_sqlite_snapshot(
            graph,
            sqlite_path,
            fare_ruleset=fares,
            output_manifest_path=manifest_path,
            compiled_at_utc="2026-12-06T06:00:00+00:00",
        )

        self.assertEqual(manifest.schema_version, SNAPSHOT_SCHEMA_VERSION)
        self.assertEqual(manifest.table_counts["stations"], 6)
        self.assertEqual(manifest.table_counts["boarding_nodes"], 7)
        self.assertEqual(manifest.table_counts["graph_edges"], 12)
        self.assertEqual(manifest.table_counts["fare_rules"], 2)
        self.assertEqual(manifest.ruleset_checksum_sha256, fares.metadata.ruleset_checksum_sha256)

        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertTrue(report.is_valid, [i.message for i in report.issues])
        self.assertTrue(report.integrity_check_ok)
        self.assertTrue(report.foreign_key_check_ok)

        # Simulate expo-sqlite read-only mobile queries
        conn = sqlite3.connect(f"{sqlite_path.resolve().as_uri()}?mode=ro", uri=True)
        try:
            # 1. Station search by normalized_name
            st_hits = conn.execute(
                "SELECT station_id, station_name FROM stations WHERE normalized_name LIKE ?;",
                ("%central hub%",),
            ).fetchall()
            self.assertEqual(st_hits, [("SYNTH_HUB_A2", "Synthetic Central Hub")])

            # 2. Boarding node resolution by station_id
            bn_rows = conn.execute(
                "SELECT node_id FROM boarding_nodes WHERE station_id = ? ORDER BY node_id;",
                ("SYNTH_HUB_A2",),
            ).fetchall()
            self.assertEqual([r[0] for r in bn_rows], ["SYNTH_HUB_A2__L1", "SYNTH_HUB_A2__L2"])

            # 3. Outgoing adjacency lookup by from_node_id
            adj_rows = conn.execute(
                "SELECT edge_id, edge_type, duration_sec, distance_m, walk_distance_m "
                "FROM graph_edges WHERE from_node_id = ? ORDER BY edge_id;",
                ("SYNTH_A3__L1",),
            ).fetchall()
            edge_types = {r[1] for r in adj_rows}
            self.assertEqual(edge_types, {"TRACK", "WALK"})

            # 4. Exact Decimal preservation for fare amounts and discounts
            fare_row = conn.execute(
                "SELECT base_fare_inr, smart_card_discount_pct, off_peak_discount_pct "
                "FROM fare_rules WHERE rule_id = 'SF_1';"
            ).fetchone()
            self.assertEqual(Decimal(fare_row[0]), Decimal("15.50"))
            self.assertEqual(Decimal(fare_row[1]), Decimal("10.00"))
            self.assertEqual(Decimal(fare_row[2]), Decimal("5.50"))
        finally:
            conn.close()

    def test_tamper_detection_fails_sha256_verification(self) -> None:
        graph = _make_synthetic_graph()
        sqlite_path = self.tmp_dir / "tamper.sqlite"
        manifest_path = self.tmp_dir / "tamper.manifest.json"

        compile_sqlite_snapshot(graph, sqlite_path, output_manifest_path=manifest_path)

        # Flip one byte in the compiled SQLite file
        data = bytearray(sqlite_path.read_bytes())
        data[-1] ^= 0xFF
        sqlite_path.write_bytes(bytes(data))

        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertFalse(report.is_valid)
        error_codes = {i.code for i in report.errors}
        self.assertIn("CHECKSUM_MISMATCH", error_codes)

    def test_missing_provenance_rejected_and_graph_only_compile_succeeds(self) -> None:
        bad_graph = _make_synthetic_graph(version_id="", status="unverified")
        with self.assertRaises(SnapshotBuildError):
            compile_sqlite_snapshot(bad_graph, self.tmp_dir / "bad.sqlite")

        # Graph-only compile (fare_ruleset=None) succeeds cleanly with 0 fare_rules
        valid_graph = _make_synthetic_graph()
        sqlite_path = self.tmp_dir / "graph_only.sqlite"
        manifest_path = self.tmp_dir / "graph_only.manifest.json"
        manifest = compile_sqlite_snapshot(
            valid_graph,
            sqlite_path,
            fare_ruleset=None,
            output_manifest_path=manifest_path,
        )
        self.assertEqual(manifest.table_counts["fare_rules"], 0)
        self.assertIsNone(manifest.ruleset_checksum_sha256)

        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertTrue(report.is_valid)

    def test_schema_v1_1_gates_and_facilities_and_fk_rejection(self) -> None:
        graph = _make_synthetic_graph()
        station_ids = sorted(graph.station_nodes.keys())
        self.assertGreaterEqual(len(station_ids), 2)
        stn_a, stn_b = station_ids[0], station_ids[1]

        sqlite_path = self.tmp_dir / "v1_1_with_supplementary.sqlite"
        manifest_path = self.tmp_dir / "v1_1_with_supplementary.manifest.json"

        gates = (
            SnapshotGateRecord(
                gate_id="SYNTH_GATE_1",
                station_id=stn_a,
                gate_name="Gate No. 1",
                landmark="North Concourse",
                latitude=28.6105,
                longitude=77.2105,
                is_accessible=True,
            ),
            SnapshotGateRecord(
                gate_id="SYNTH_GATE_2",
                station_id=stn_b,
                gate_name="Gate No. 2",
                landmark=None,
                latitude=None,
                longitude=None,
                is_accessible=None,
            ),
        )
        facilities = (
            SnapshotFacilityRecord(
                station_id=stn_a,
                has_parking=True,
                parking_details="Near Gate 1 | car:40",
                raw_attributes_json='{"toilet":"1"}',
            ),
        )

        manifest = compile_sqlite_snapshot(
            graph,
            sqlite_path,
            output_manifest_path=manifest_path,
            station_aliases=(
                SnapshotAliasRecord(
                    alias_id="SYNTH_ALIAS_1",
                    station_id=stn_a,
                    alias_name="Synth Alpha Alt",
                    normalized_alias="synth alpha alt",
                ),
            ),
            station_gates=gates,
            station_facilities=facilities,
        )
        self.assertEqual(manifest.schema_version, SNAPSHOT_SCHEMA_VERSION)
        self.assertEqual(manifest.schema_version, SNAPSHOT_SCHEMA_VERSION)
        self.assertEqual(manifest.table_counts["station_aliases"], 1)
        self.assertEqual(manifest.table_counts["station_gates"], 2)
        self.assertEqual(manifest.table_counts["station_facilities"], 1)

        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")
        self.assertEqual(report.table_counts["station_aliases"], 1)
        self.assertEqual(report.table_counts["station_gates"], 2)
        self.assertEqual(report.table_counts["station_facilities"], 1)

        # Foreign-key violation: gate referencing unknown station_id must raise SnapshotBuildError
        bad_gate = (
            SnapshotGateRecord(
                gate_id="SYNTH_GATE_ORPHAN",
                station_id="SYNTH_NONEXISTENT_STN",
                gate_name="Gate No. 9",
            ),
        )
        with self.assertRaises(SnapshotBuildError):
            compile_sqlite_snapshot(
                graph,
                self.tmp_dir / "bad_fk.sqlite",
                station_gates=bad_gate,
            )

    def test_schema_v1_2_station_timings_and_fk_rejection(self) -> None:
        graph = _make_synthetic_graph()
        station_ids = sorted(graph.station_nodes.keys())
        stn_a = station_ids[0]

        sqlite_path = self.tmp_dir / "v1_2_with_timings.sqlite"
        manifest_path = self.tmp_dir / "v1_2_with_timings.manifest.json"
        timings = (
            SnapshotTimingRecord(
                timing_id="SYNTH_TM_1",
                station_id=stn_a,
                line_id="SYNTH_L1",
                line_code="ALPHA",
                direction_headsign="Synth Terminal",
                day_type="WEEKDAY",
                first_train_time="05:30",
                last_train_time="00:15",
                trip_count=42,
            ),
        )
        manifest = compile_sqlite_snapshot(
            graph,
            sqlite_path,
            output_manifest_path=manifest_path,
            station_timings=timings,
        )
        self.assertEqual(manifest.schema_version, SNAPSHOT_SCHEMA_VERSION)
        self.assertEqual(manifest.table_counts["station_timings"], 1)

        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")
        self.assertEqual(report.table_counts["station_timings"], 1)

        # Foreign-key violation on station_timings raises SnapshotBuildError
        bad_timing = (
            SnapshotTimingRecord(
                timing_id="SYNTH_TM_BAD",
                station_id="SYNTH_UNKNOWN",
                line_id="SYNTH_L1",
                line_code="ALPHA",
                direction_headsign="Nowhere",
                day_type="WEEKDAY",
                first_train_time="06:00",
                last_train_time="23:00",
                trip_count=5,
            ),
        )
        with self.assertRaises(SnapshotBuildError):
            compile_sqlite_snapshot(
                graph,
                self.tmp_dir / "bad_timings_fk.sqlite",
                station_timings=bad_timing,
            )

    def test_schema_v1_2_station_platforms_and_fk_rejection(self) -> None:
        graph = _make_synthetic_graph()
        station_ids = sorted(graph.station_nodes.keys())
        hub = "SYNTH_HUB_A2" if "SYNTH_HUB_A2" in station_ids else station_ids[0]

        sqlite_path = self.tmp_dir / "v1_2_with_platforms.sqlite"
        manifest_path = self.tmp_dir / "v1_2_with_platforms.manifest.json"
        platforms = (
            SnapshotPlatformRecord(
                station_id=hub,
                line_id="SYNTH_L1",
                direction_headsign="Synthetic East",
                platform_code="2",
                platform_label="Platform 2",
                notes="Upper concourse",
                verification_status="verified",
            ),
        )
        manifest = compile_sqlite_snapshot(
            graph,
            sqlite_path,
            output_manifest_path=manifest_path,
            station_platforms=platforms,
        )
        self.assertEqual(manifest.schema_version, SNAPSHOT_SCHEMA_VERSION)
        self.assertEqual(manifest.table_counts["station_platforms"], 1)

        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")
        self.assertEqual(report.table_counts["station_platforms"], 1)

        bad_platform = (
            SnapshotPlatformRecord(
                station_id="SYNTH_UNKNOWN_STN",
                line_id="SYNTH_L1",
                direction_headsign="Nowhere",
                platform_code="1",
                platform_label="Platform 1",
                verification_status="verified",
            ),
        )
        with self.assertRaises(SnapshotBuildError):
            compile_sqlite_snapshot(
                graph,
                self.tmp_dir / "bad_platforms_fk.sqlite",
                station_platforms=bad_platform,
            )

    def test_schema_v1_3_station_amenities_and_fk_rejection(self) -> None:
        graph = _make_synthetic_graph()
        station_ids = sorted(graph.station_nodes.keys())
        stn_a = station_ids[0]

        sqlite_path = self.tmp_dir / "v1_3_with_amenities.sqlite"
        manifest_path = self.tmp_dir / "v1_3_with_amenities.manifest.json"
        amenities = (
            SnapshotAmenityRecord(
                station_id=stn_a,
                has_food_court=True,
                has_snack_shops=True,
                has_washroom=True,
                has_atm=None,
                has_lift=True,
                retail_hub_name="Synth Plaza",
                area_access="unpaid",
                source_attribution="OpenStreetMap contributors (ODbL)",
                last_verified_date="2026-12-11",
            ),
        )
        manifest = compile_sqlite_snapshot(
            graph,
            sqlite_path,
            output_manifest_path=manifest_path,
            station_amenities=amenities,
        )
        self.assertEqual(manifest.schema_version, SNAPSHOT_SCHEMA_VERSION)
        self.assertEqual(manifest.table_counts["station_amenities"], 1)

        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")
        self.assertEqual(report.table_counts["station_amenities"], 1)

        bad_amenities = (
            SnapshotAmenityRecord(
                station_id="SYNTH_UNKNOWN_STN",
                has_food_court=True,
                source_attribution="OpenStreetMap contributors (ODbL)",
            ),
        )
        with self.assertRaises(SnapshotBuildError):
            compile_sqlite_snapshot(
                graph,
                self.tmp_dir / "bad_amenities_fk.sqlite",
                station_amenities=bad_amenities,
            )

    def test_schema_v1_5_hub_tables_fts5_and_osm_zone_gate(self) -> None:
        graph = _make_synthetic_graph()
        station_ids = sorted(graph.station_nodes.keys())
        stn_a = station_ids[0]

        sqlite_path = self.tmp_dir / "v1_5_hub.sqlite"
        manifest_path = self.tmp_dir / "v1_5_hub.manifest.json"
        fac_items = (
            SnapshotFacilityItemRecord(
                facility_id=f"CUR__{stn_a}__LIFT",
                station_id=stn_a,
                category="LIFT",
                title="Lift / Elevator",
                availability_status="AVAILABLE",
                zone="BOTH",
                level="MULTI",
                is_accessible=True,
                verification_level="VERIFIED",
            ),
            SnapshotFacilityItemRecord(
                facility_id=f"OSM__{stn_a}__ATM",
                station_id=stn_a,
                category="ATM",
                title="ATMs",
                availability_status="AVAILABLE",
                zone="UNKNOWN",
                verification_level="OSM_DERIVED",
            ),
        )
        food_items = (
            SnapshotFoodRetailRecord(
                venue_id="FR_SYNTH_1",
                station_id=stn_a,
                name="Synth Food Court",
                venue_type="FOOD_COURT",
                zone="UNPAID",
                verification_level="VERIFIED",
            ),
        )
        landmarks = (
            SnapshotLandmarkRecord(
                landmark_id="LM_SYNTH_MALL",
                name="Synth Pacific Plaza",
                aliases_text="Pacific Plaza Mall",
                category="MALL",
                locality="Central",
                lat=28.61,
                lng=77.21,
                popularity_score=90,
                verification_level="VERIFIED",
            ),
        )
        links = (
            SnapshotStationLandmarkLinkRecord(
                station_id=stn_a,
                landmark_id="LM_SYNTH_MALL",
                link_type="DIRECT_CONCOURSE",
                recommended_gate_code="Gate No. 1",
                walk_distance_m=30,
                walk_time_min=1,
                is_primary_station=True,
                display_order=1,
            ),
        )
        manifest = compile_sqlite_snapshot(
            graph,
            sqlite_path,
            output_manifest_path=manifest_path,
            station_facility_items=fac_items,
            station_food_retail=food_items,
            linked_landmarks=landmarks,
            station_landmark_links=links,
        )
        self.assertEqual(manifest.schema_version, "1.5.0")
        self.assertEqual(manifest.table_counts["station_facilities"], 2)
        self.assertEqual(manifest.table_counts["station_food_retail"], 1)
        self.assertEqual(manifest.table_counts["linked_landmarks"], 1)
        self.assertEqual(manifest.table_counts["station_landmark_links"], 1)
        self.assertEqual(manifest.table_counts["landmark_search_fts"], 1)

        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertTrue(report.is_valid, [e.message for e in report.errors])

        conn = sqlite3.connect(f"{sqlite_path.resolve().as_uri()}?mode=ro", uri=True)
        try:
            hits = conn.execute(
                """
                SELECT lm.name, lk.station_id, lk.recommended_gate_code
                FROM landmark_search_fts f
                JOIN linked_landmarks lm ON lm.landmark_id = f.landmark_id
                JOIN station_landmark_links lk ON lk.landmark_id = lm.landmark_id
                WHERE landmark_search_fts MATCH 'pacific*';
                """
            ).fetchall()
            self.assertEqual(hits, [("Synth Pacific Plaza", stn_a, "Gate No. 1")])
        finally:
            conn.close()

        # Verifier must reject OSM_DERIVED rows carrying a guessed PAID zone
        bad_db = self.tmp_dir / "v1_5_bad_osm_zone.sqlite"
        compile_sqlite_snapshot(
            graph,
            bad_db,
            station_facility_items=(
                SnapshotFacilityItemRecord(
                    facility_id="OSM_BAD",
                    station_id=stn_a,
                    category="ATM",
                    title="ATMs",
                    zone="PAID",
                    verification_level="OSM_DERIVED",
                ),
            ),
        )
        bad_report = verify_sqlite_snapshot(bad_db)
        self.assertFalse(bad_report.is_valid)
        self.assertTrue(any(e.code == "INVALID_OSM_ZONE" for e in bad_report.errors))

        # Verifier must reject OSM/ODbL attribution strings leaked into user copy columns
        leak_db = self.tmp_dir / "v1_5_leak.sqlite"
        compile_sqlite_snapshot(
            graph,
            leak_db,
            station_food_retail=(
                SnapshotFoodRetailRecord(
                    venue_id="FR_LEAK",
                    station_id=stn_a,
                    name="Leak Cafe",
                    venue_type="CAFE",
                    zone="UNKNOWN",
                    summary="OpenStreetMap contributors (ODbL)",
                    verification_level="OSM_DERIVED",
                ),
            ),
        )
        leak_report = verify_sqlite_snapshot(leak_db)
        self.assertFalse(leak_report.is_valid)
        self.assertTrue(any(e.code == "ATTRIBUTION_LEAK_IN_COPY" for e in leak_report.errors))

        # If local v1.2.0 release snapshot exists, verify FTS5 landmarks, 275 stations & polish invariants
        local_v12 = Path("etl/reports/releases/v1.2.0/delhi_transit_v1.2.0.sqlite")
        if local_v12.is_file():
            lrep = verify_sqlite_snapshot(local_v12)
            self.assertTrue(lrep.is_valid, [e.message for e in lrep.errors])
            self.assertEqual(lrep.table_counts["stations"], 275)
            lconn = sqlite3.connect(f"{local_v12.resolve().as_uri()}?mode=ro", uri=True)
            try:
                for q in ("Pacific Mall", "CyberHub", "Select Citywalk", "AIIMS", "Yashobhoomi"):
                    match_q = " ".join(f"{tok}*" for tok in q.split())
                    res = lconn.execute(
                        "SELECT landmark_id, name FROM landmark_search_fts WHERE landmark_search_fts MATCH ?;",
                        (match_q,),
                    ).fetchall()
                    self.assertGreater(len(res), 0, f"Expected FTS5 match for {q}")

                # Regression: Central Secretariat Yellow Line Samaypur Badli Sunday first train < 09:00
                cs_sun = lconn.execute(
                    """
                    SELECT first_train_time FROM station_timings
                    WHERE station_id = '52' AND line_id = 'DMRC_YELLOW'
                      AND direction_headsign = 'Samaypur Badli' AND day_type = 'SUNDAY';
                    """
                ).fetchall()
                self.assertEqual(len(cs_sun), 1)
                self.assertLess(cs_sun[0][0], "09:00")

                # Regression: zero timings rows with evening-only first_train_time >= 12:00
                late_first = lconn.execute(
                    "SELECT COUNT(*) FROM station_timings WHERE first_train_time >= '12:00';"
                ).fetchone()[0]
                self.assertEqual(late_first, 0)

                # Regression: no lingering old terminus names in timings or platforms
                for tbl in ("station_timings", "station_platforms"):
                    old_cnt = lconn.execute(
                        f"SELECT COUNT(*) FROM {tbl} WHERE LOWER(direction_headsign) IN ('huda city centre', 'dwarka', 'udyog bhawan');"
                    ).fetchone()[0]
                    self.assertEqual(old_cnt, 0, f"Found old terminus headsign in {tbl}")

                # Regression: Subhash Nagar (105) -> Pacific Mall Tagore Garden uses Gate No. 2
                sub_gate = lconn.execute(
                    """
                    SELECT recommended_gate_code FROM station_landmark_links
                    WHERE station_id = '105' AND landmark_id = 'LM_PACIFIC_TAGORE';
                    """
                ).fetchone()
                self.assertEqual(sub_gate, ("Gate No. 2",))
            finally:
                lconn.close()


if __name__ == "__main__":
    unittest.main()
