"""Automated unit tests for the DMRC corridor-collapse adapter & TransitGraph bridge.

SYNTHETIC TEST FIXTURES ONLY — NO REAL DELHI NCR TRANSIT DATA OR etl/raw/ DEPENDENCIES.
"""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from etl.gtfs.dmrc_adapter import CorridorSpec, adapt_gtfs_to_graph
from etl.gtfs.models import ProvenanceMetadata
from etl.gtfs.parser import parse_gtfs_zip
from etl.gtfs.timings_extractor import extract_station_timings
from etl.tests.fixtures.synthetic_gtfs import build_gtfs_zip
from graph.models import EdgeType

SYNTH_CORRIDOR_MAP: dict[str, CorridorSpec] = {
    "ALPHA": CorridorSpec("SYNTH_OP1_A", "ALPHA", "SYNTH_OP1"),
    "BETA": CorridorSpec("SYNTH_OP1_B", "BETA", "SYNTH_OP1"),
    "GAMMA": CorridorSpec("SYNTH_OP2_EXT", "GAMMA", "SYNTH_OP2"),
}


def _make_directional_synthetic_files(*, distance_unit: str = "meters") -> dict[str, str]:
    """Builds a synthetic GTFS dataset modeled after DMRC's directional/short-turn routes.txt."""
    scale = 1.0 if distance_unit == "meters" else 0.001
    d0 = 0.0
    d1 = 1100.0 * scale
    d2 = 2250.0 * scale
    d_b1 = 1200.0 * scale
    d_e1 = 1050.0 * scale

    return {
        "agency.txt": (
            "agency_id,agency_name,agency_url,agency_timezone\n"
            "SYNTH_OP1,Synthetic Primary Metro,https://example.invalid/op1,Asia/Kolkata\n"
        ),
        "stops.txt": (
            "stop_id,stop_code,stop_name,stop_lat,stop_lon\n"
            "S1,S1,Synthetic West,28.610000,77.200000\n"
            "S2,S2,Synthetic Hub,28.610000,77.211000\n"
            "S3,S3,Synthetic East,28.610000,77.222500\n"
            "S4,S4,Synthetic North,28.620800,77.211000\n"
            "E1,E1,Synthetic Ext One,28.630000,77.240000\n"
            "E2,E2,Synthetic Ext Two,28.630000,77.250500\n"
        ),
        # 4 directional/short-turn routes for ALPHA, 2 for BETA, 2 for GAMMA (blank agency_id)
        "routes.txt": (
            "route_id,agency_id,route_short_name,route_long_name,route_type\n"
            "0,,CA_FWD,ALPHA_West to East,1\n"
            "1,,CA_REV,ALPHA_East to West,1\n"
            "2,,CA_SHORT,ALPHA_West to Hub,1\n"
            "3,,CA_SHORT_R,ALPHA_Hub to West,1\n"
            "4,,CB_FWD,BETA_Hub to North,1\n"
            "5,,CB_REV,BETA_North to Hub,1\n"
            "6,,CE_FWD,GAMMA_Ext One to Ext Two,1\n"
            "7,,CE_REV,GAMMA_Ext Two to Ext One,1\n"
        ),
        "calendar.txt": (
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
            "WK,1,1,1,1,1,1,1,20260101,20261231\n"
        ),
        "trips.txt": (
            "route_id,service_id,trip_id\n"
            "0,WK,T_A_FWD\n"
            "1,WK,T_A_REV\n"
            "2,WK,T_A_SHORT\n"
            "3,WK,T_A_SHORT_R\n"
            "4,WK,T_B_FWD\n"
            "5,WK,T_B_REV\n"
            "6,WK,T_E_FWD\n"
            "7,WK,T_E_REV\n"
        ),
        "stop_times.txt": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence,shape_dist_traveled\n"
            # Post-midnight service-day timestamps across midnight
            f"T_A_FWD,23:58:00,23:58:30,S1,1,{d0}\n"
            f"T_A_FWD,24:01:00,24:01:30,S2,2,{d1}\n"
            f"T_A_FWD,24:04:00,24:04:00,S3,3,{d2}\n"
            f"T_A_REV,25:30:00,25:30:30,S3,1,{d0}\n"
            f"T_A_REV,25:33:00,25:33:30,S2,2,{d2 - d1}\n"
            f"T_A_REV,25:36:00,25:36:00,S1,3,{d2}\n"
            # Short-turn trip on same corridor CORR_A
            f"T_A_SHORT,06:00:00,06:00:30,S1,1,{d0}\n"
            f"T_A_SHORT,06:03:00,06:03:00,S2,2,{d1}\n"
            f"T_A_SHORT_R,06:10:00,06:10:30,S2,1,{d0}\n"
            f"T_A_SHORT_R,06:13:00,06:13:00,S1,2,{d1}\n"
            # Second corridor CORR_B sharing hub S2
            f"T_B_FWD,07:00:00,07:00:30,S2,1,{d0}\n"
            f"T_B_FWD,07:03:30,07:03:30,S4,2,{d_b1}\n"
            f"T_B_REV,07:10:00,07:10:30,S4,1,{d0}\n"
            f"T_B_REV,07:13:30,07:13:30,S2,2,{d_b1}\n"
            # Separate operator corridor CORR_EXT
            f"T_E_FWD,08:00:00,08:00:30,E1,1,{d0}\n"
            f"T_E_FWD,08:03:00,08:03:00,E2,2,{d_e1}\n"
            f"T_E_REV,08:10:00,08:10:30,E2,1,{d0}\n"
            f"T_E_REV,08:13:00,08:13:00,E1,2,{d_e1}\n"
        ),
    }


class TestDMRCCorridorAdapter(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_collapses_directional_routes_deduplicates_interchanges_and_filters_operators(self) -> None:
        archive = build_gtfs_zip(
            self.tmp_dir / "synth_dmrc_m.zip",
            _make_directional_synthetic_files(distance_unit="meters"),
        )
        feed = parse_gtfs_zip(archive)
        provenance = ProvenanceMetadata(
            source_id="SYNTH_DTS",
            dataset_version="synth-dmrc-v1",
            checksum_sha256=feed.checksum_sha256,
            license_reference="Synthetic Test License",
            verification_status="unverified",
        )

        # Single-operator scope (SYNTH_OP1 only)
        graph, diag, report = adapt_gtfs_to_graph(
            feed,
            provenance,
            include_operators=("SYNTH_OP1",),
            corridor_map=SYNTH_CORRIDOR_MAP,
            generated_at_utc="2026-12-06T00:00:00+00:00",
        )

        self.assertEqual(diag.raw_route_count, 8)
        self.assertEqual(diag.collapsed_line_count, 2)
        self.assertEqual(diag.physical_station_count, 4)
        self.assertEqual(diag.boarding_node_count, 5)
        self.assertEqual(diag.track_edge_count, 6)
        self.assertEqual(diag.interchange_station_count, 1)
        self.assertEqual(diag.interchange_edge_count, 2)
        self.assertEqual(diag.detected_distance_unit, "meters")
        self.assertEqual(report.components.weakly_connected_count, 1)
        self.assertEqual(report.components.strongly_connected_count, 1)
        self.assertEqual(graph.metadata.operator_ids, ("SYNTH_OP1",))

        # Verify post-midnight track duration (23:58:30 -> 24:01:00 = 150s) & distance (1100m)
        s1_edges = graph.adjacency["SYNTH_OP1_A__S1"]
        self.assertEqual(len(s1_edges), 1)
        self.assertEqual(s1_edges[0].edge_type, EdgeType.TRACK)
        self.assertEqual(s1_edges[0].duration_sec, 150.0)
        self.assertEqual(s1_edges[0].distance_m, 1100.0)

        # Verify interchange edges preserve duration_sec=None & walk_distance_m=None honestly
        ic_edges = [
            e
            for edges in graph.adjacency.values()
            for e in edges
            if e.edge_type == EdgeType.INTERCHANGE
        ]
        self.assertEqual(len(ic_edges), 2)
        self.assertTrue(all(e.duration_sec is None and e.walk_distance_m is None for e in ic_edges))
        # Validation flags only the 2 expected MISSING_INTERCHANGE_DURATION errors
        error_codes = {i.code for i in report.issues if i.severity == "error"}
        self.assertEqual(error_codes, {"MISSING_INTERCHANGE_DURATION"})

    def test_multi_operator_scope_detects_disconnected_operator_component(self) -> None:
        archive = build_gtfs_zip(
            self.tmp_dir / "synth_dmrc_multi.zip",
            _make_directional_synthetic_files(distance_unit="meters"),
        )
        feed = parse_gtfs_zip(archive)
        provenance = ProvenanceMetadata(
            source_id="SYNTH_DTS",
            dataset_version="synth-dmrc-multi",
            checksum_sha256=feed.checksum_sha256,
            license_reference="Synthetic Test License",
        )

        graph, diag, report = adapt_gtfs_to_graph(
            feed,
            provenance,
            include_operators=("SYNTH_OP1", "SYNTH_OP2"),
            corridor_map=SYNTH_CORRIDOR_MAP,
        )

        self.assertEqual(diag.collapsed_line_count, 3)
        self.assertEqual(diag.physical_station_count, 6)
        self.assertEqual(graph.metadata.operator_ids, ("SYNTH_OP1", "SYNTH_OP2"))
        self.assertEqual(report.components.weakly_connected_count, 2)
        warning_codes = {i.code for i in report.issues if i.severity == "warning"}
        self.assertIn("DISCONNECTED_SUBGRAPHS", warning_codes)

    def test_detects_and_normalizes_kilometer_shape_dist_traveled_to_meters(self) -> None:
        archive = build_gtfs_zip(
            self.tmp_dir / "synth_dmrc_km.zip",
            _make_directional_synthetic_files(distance_unit="kilometers"),
        )
        feed = parse_gtfs_zip(archive)
        provenance = ProvenanceMetadata(
            source_id="SYNTH_DTS",
            dataset_version="synth-dmrc-km",
            checksum_sha256=feed.checksum_sha256,
            license_reference="Synthetic Test License",
        )

        graph, diag, _ = adapt_gtfs_to_graph(
            feed,
            provenance,
            include_operators=("SYNTH_OP1",),
            corridor_map=SYNTH_CORRIDOR_MAP,
        )

        self.assertEqual(diag.detected_distance_unit, "kilometers")
        s1_edge = graph.adjacency["SYNTH_OP1_A__S1"][0]
        self.assertEqual(s1_edge.distance_m, 1100.0)

    def test_assigns_consecutive_topological_sequence_order_on_bidirectional_corridor(self) -> None:
        archive = build_gtfs_zip(
            self.tmp_dir / "synth_dmrc_seq.zip",
            _make_directional_synthetic_files(distance_unit="meters"),
        )
        feed = parse_gtfs_zip(archive)
        provenance = ProvenanceMetadata(
            source_id="SYNTH_DTS",
            dataset_version="synth-dmrc-seq",
            checksum_sha256=feed.checksum_sha256,
            license_reference="Synthetic Test License",
        )

        graph, _, _ = adapt_gtfs_to_graph(
            feed,
            provenance,
            include_operators=("SYNTH_OP1",),
            corridor_map=SYNTH_CORRIDOR_MAP,
        )

        line_a_nodes = sorted(
            (n for n in graph.nodes.values() if n.line_id == "SYNTH_OP1_A"),
            key=lambda n: n.sequence_order,
        )
        self.assertEqual([n.sequence_order for n in line_a_nodes], [1, 2, 3])
        self.assertEqual([n.station_id for n in line_a_nodes], ["S1", "S2", "S3"])

    def test_extracts_first_and_last_metro_timings_preserving_post_midnight_last_train(self) -> None:
        archive = build_gtfs_zip(
            self.tmp_dir / "synth_dmrc_timings.zip",
            _make_directional_synthetic_files(distance_unit="meters"),
        )
        feed = parse_gtfs_zip(archive)
        timings = extract_station_timings(
            feed,
            included_operators={"SYNTH_OP1"},
            corridor_map=SYNTH_CORRIDOR_MAP,
        )
        # Look up S1 -> Synthetic East (T_A_FWD departs S1 at 23:58:30 -> 23:58)
        s1_to_east = [
            t
            for t in timings
            if t.station_id == "S1"
            and t.line_id == "SYNTH_OP1_A"
            and t.direction_headsign == "Synthetic East"
        ]
        self.assertTrue(len(s1_to_east) >= 1)
        self.assertEqual(s1_to_east[0].first_train_time, "23:58")
        self.assertEqual(s1_to_east[0].last_train_time, "23:58")

        # S2 -> Synthetic East (T_A_FWD departs S2 at 24:01:30 -> formatted 00:01)
        s2_to_east = [
            t
            for t in timings
            if t.station_id == "S2"
            and t.line_id == "SYNTH_OP1_A"
            and t.direction_headsign == "Synthetic East"
        ]
        self.assertTrue(len(s2_to_east) >= 1)
        self.assertEqual(s2_to_east[0].last_train_time, "00:01")

    def test_cross_station_walk_transfer_links_blue_and_aqua_into_single_component(self) -> None:
        files = {
            "agency.txt": (
                "agency_id,agency_name,agency_url,agency_timezone\n"
                "DMRC,DMRC,https://example.invalid/dmrc,Asia/Kolkata\n"
            ),
            "stops.txt": (
                "stop_id,stop_code,stop_name,stop_lat,stop_lon\n"
                "233,233,Noida Sec-34,28.5802,77.3635\n"
                "234,234,Noida Sec-52,28.5868,77.3727\n"
                "500,500,Noida Sector 51,28.5855,77.3754\n"
                "518,518,Delta 1,28.4810,77.5150\n"
            ),
            "routes.txt": (
                "route_id,agency_id,route_short_name,route_long_name,route_type\n"
                "0,,BLUE_1,BLUE_34 to 52,1\n"
                "1,,BLUE_2,BLUE_52 to 34,1\n"
                "2,,AQUA_1,AQUA_51 to Delta 1,1\n"
                "3,,AQUA_2,AQUA_Delta 1 to 51,1\n"
            ),
            "calendar.txt": (
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
                "WK,1,1,1,1,1,1,1,20260101,20261231\n"
            ),
            "trips.txt": (
                "route_id,service_id,trip_id\n"
                "0,WK,TB1\n"
                "1,WK,TB2\n"
                "2,WK,TA1\n"
                "3,WK,TA2\n"
            ),
            "stop_times.txt": (
                "trip_id,arrival_time,departure_time,stop_id,stop_sequence,shape_dist_traveled\n"
                "TB1,08:00:00,08:00:30,233,1,0.0\n"
                "TB1,08:03:00,08:03:00,234,2,1200.0\n"
                "TB2,08:10:00,08:10:30,234,1,0.0\n"
                "TB2,08:13:00,08:13:00,233,2,1200.0\n"
                "TA1,08:20:00,08:20:30,500,1,0.0\n"
                "TA1,08:25:00,08:25:00,518,2,2500.0\n"
                "TA2,08:30:00,08:30:30,518,1,0.0\n"
                "TA2,08:35:00,08:35:00,500,2,2500.0\n"
            ),
        }
        archive = build_gtfs_zip(self.tmp_dir / "synth_blue_aqua.zip", files)
        feed = parse_gtfs_zip(archive)
        provenance = ProvenanceMetadata(
            source_id="SYNTH_NCR",
            dataset_version="synth-ncr-walk",
            checksum_sha256=feed.checksum_sha256,
            license_reference="Synthetic Test License",
        )

        # Both operators together -> single connected component via Noida Sec-52 <-> Sector 51 WALK
        graph, _, report = adapt_gtfs_to_graph(
            feed,
            provenance,
            include_operators=("DMRC", "NMRC"),
        )
        self.assertEqual(report.components.weakly_connected_count, 1)
        self.assertEqual(report.components.strongly_connected_count, 1)
        walk_edges = [
            e for edges in graph.adjacency.values() for e in edges if e.edge_type == EdgeType.WALK
        ]
        self.assertEqual(len(walk_edges), 2)
        for we in walk_edges:
            self.assertEqual(we.duration_sec, 360.0)
            self.assertEqual(we.walk_distance_m, 300.0)
            self.assertTrue(we.is_operator_change)
            self.assertFalse(we.is_paid_area)
            self.assertTrue(we.requires_new_ticket)

        # DMRC-only scope -> omits NMRC WALK edges without crashing
        dmrc_graph, _, dmrc_report = adapt_gtfs_to_graph(
            feed,
            provenance,
            include_operators=("DMRC",),
        )
        self.assertEqual(dmrc_report.components.weakly_connected_count, 1)
        dmrc_walks = [
            e for edges in dmrc_graph.adjacency.values() for e in edges if e.edge_type == EdgeType.WALK
        ]
        self.assertEqual(dmrc_walks, [])

    def test_weekend_schedule_derivation_covers_saturday_and_sunday_for_all_corridors(self) -> None:
        files = {
            "agency.txt": (
                "agency_id,agency_name,agency_url,agency_timezone\n"
                "DMRC,DMRC,https://example.invalid/dmrc,Asia/Kolkata\n"
            ),
            "stops.txt": (
                "stop_id,stop_code,stop_name,stop_lat,stop_lon\n"
                "S1,S1,Alpha,28.6000,77.2000\n"
                "S2,S2,Bravo,28.6100,77.2100\n"
                "A1,A1,New Delhi,28.6429,77.2223\n"
                "A2,A2,IGI Airport,28.5562,77.0867\n"
            ),
            "routes.txt": (
                "route_id,agency_id,route_short_name,route_long_name,route_type\n"
                "0,,RED_F,RED_Alpha to Bravo,1\n"
                "1,,AIR_F,ORANGE_New Delhi to IGI,1\n"
            ),
            "calendar.txt": (
                "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
                "weekday,1,1,1,1,1,0,0,20260101,20261231\n"
                "saturday,0,0,0,0,0,1,0,20260101,20261231\n"
                "sunday,0,0,0,0,0,0,1,20260101,20261231\n"
            ),
            "trips.txt": (
                "route_id,service_id,trip_id\n"
                "0,weekday,TW1\n"
                "0,weekday,TW2\n"
                "0,weekday,TW3\n"
                "0,weekday,TW4\n"
                "0,weekday,TW5\n"
                "0,saturday,TSAT_PARTIAL\n"
                "1,weekday,TA1\n"
            ),
            "stop_times.txt": (
                "trip_id,arrival_time,departure_time,stop_id,stop_sequence,shape_dist_traveled\n"
                "TW1,05:45:00,05:45:00,S1,1,0.0\n"
                "TW1,05:50:00,05:50:00,S2,2,1500.0\n"
                "TW2,08:00:00,08:00:00,S1,1,0.0\n"
                "TW2,08:05:00,08:05:00,S2,2,1500.0\n"
                "TW3,12:00:00,12:00:00,S1,1,0.0\n"
                "TW3,12:05:00,12:05:00,S2,2,1500.0\n"
                "TW4,18:00:00,18:00:00,S1,1,0.0\n"
                "TW4,18:05:00,18:05:00,S2,2,1500.0\n"
                "TW5,23:15:00,23:15:00,S1,1,0.0\n"
                "TW5,23:20:00,23:20:00,S2,2,1500.0\n"
                "TSAT_PARTIAL,16:30:00,16:30:00,S1,1,0.0\n"
                "TSAT_PARTIAL,16:35:00,16:35:00,S2,2,1500.0\n"
                "TA1,04:45:00,04:45:00,A1,1,0.0\n"
                "TA1,05:05:00,05:05:00,A2,2,20000.0\n"
            ),
        }
        archive = build_gtfs_zip(self.tmp_dir / "synth_weekend_timings.zip", files)
        feed = parse_gtfs_zip(archive)
        timings = extract_station_timings(feed, included_operators={"DMRC"})

        by_key = {(t.station_id, t.line_id, t.day_type): t for t in timings}
        # Regular Red line replaces partial 16:30 Saturday with full 05:45..23:15 & shifts Sunday to 07:45
        self.assertEqual(by_key[("S1", "DMRC_RED", "WEEKDAY")].first_train_time, "05:45")
        self.assertEqual(by_key[("S1", "DMRC_RED", "SATURDAY")].first_train_time, "05:45")
        self.assertEqual(by_key[("S1", "DMRC_RED", "SATURDAY")].trip_count, 5)
        self.assertEqual(by_key[("S1", "DMRC_RED", "SUNDAY")].first_train_time, "07:45")
        self.assertEqual(by_key[("S1", "DMRC_RED", "SUNDAY")].last_train_time, "23:15")

        # Airport Express keeps identical 04:45 early start on Saturday & Sunday
        self.assertEqual(by_key[("A1", "DMRC_AIRPORT", "SATURDAY")].first_train_time, "04:45")
        self.assertEqual(by_key[("A1", "DMRC_AIRPORT", "SUNDAY")].first_train_time, "04:45")

        # If local dmrc_timings_16.json exists, verify non-empty WEEKDAY/SATURDAY/SUNDAY
        timings_path = Path("etl/reports/dmrc_timings_16.json")
        if timings_path.is_file():
            import json as _json
            doc = _json.loads(timings_path.read_text(encoding="utf-8"))
            days_present = {t["day_type"] for t in doc["timings"]}
            self.assertEqual(days_present, {"WEEKDAY", "SATURDAY", "SUNDAY"})


if __name__ == "__main__":
    unittest.main()
