"""Automated station coordinate override and geometric regression tests."""

from __future__ import annotations

import json
import math
import sqlite3
import tempfile
import unittest
from collections import defaultdict
from pathlib import Path

from etl.gtfs.dmrc_adapter import adapt_gtfs_to_graph, haversine_meters
from etl.gtfs.models import GTFSFileTable, ParsedGTFSFeed, ProvenanceMetadata
from etl.overlays.phase4_patcher import (
    apply_phase4_and_renames_to_graph,
    load_station_coordinate_overrides,
)
from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.models import EdgeType, GraphEdge, GraphNode

OVERRIDES_PATH = Path("etl/data/station_coordinate_overrides.json")
V121_SQLITE_PATH = Path("etl/reports/releases/v1.2.1/delhi_transit_v1.2.1.sqlite")


def _vec_xy(
    s1: tuple[float, float], s2: tuple[float, float]
) -> tuple[float, float]:
    lat_mid = math.radians((s1[0] + s2[0]) / 2.0)
    dx = (s2[1] - s1[1]) * 111_320.0 * math.cos(lat_mid)
    dy = (s2[0] - s1[0]) * 110_540.0
    return dx, dy


def _turn_angle_deg(
    a: tuple[float, float], b: tuple[float, float], c: tuple[float, float]
) -> float:
    v1 = _vec_xy(a, b)
    v2 = _vec_xy(b, c)
    n1 = math.hypot(*v1)
    n2 = math.hypot(*v2)
    if n1 == 0.0 or n2 == 0.0:
        return 180.0
    cos_t = max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / (n1 * n2)))
    return math.degrees(math.acos(cos_t))


class TestStationCoordinateOverrides(unittest.TestCase):
    def test_committed_overrides_file_is_valid_and_complete(self) -> None:
        overrides = load_station_coordinate_overrides(OVERRIDES_PATH)
        self.assertGreaterEqual(len(overrides), 10)
        expected_ids = {"36", "37", "38", "40", "96", "97", "146", "196", "197", "205"}
        self.assertTrue(expected_ids.issubset(overrides.keys()))
        # Spot-check user-reported OSM coordinates verbatim
        self.assertEqual(overrides["40"], (28.71645, 77.17058))
        self.assertEqual(overrides["197"], (28.68524, 76.99616))
        self.assertEqual(overrides["196"], (28.68337, 77.01715))
        self.assertEqual(overrides["97"], (28.64250, 77.17828))
        self.assertEqual(overrides["96"], (28.64401, 77.18852))

    def test_rejects_out_of_ncr_override_coordinates(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            bad_path = Path(tmp) / "bad_overrides.json"
            bad_path.write_text(
                json.dumps(
                    {
                        "overrides": [
                            {"station_id": "40", "latitude": 19.076, "longitude": 72.877}
                        ]
                    }
                ),
                encoding="utf-8",
            )
            with self.assertRaises(ValueError):
                load_station_coordinate_overrides(bad_path)

    def test_patcher_applies_overrides_and_repairs_bad_track_distance(self) -> None:
        nodes = [
            GraphNode("L__A", "A", "North Stop", "L", "L", "DMRC", 1, 28.72818, 77.16124),
            GraphNode("L__B", "B", "Misplaced Stop", "L", "L", "DMRC", 2, 28.696377, 77.208809),
            GraphNode("L__C", "C", "South Stop", "L", "L", "DMRC", 3, 28.707287, 77.179863),
        ]
        edges = [
            GraphEdge("E_AB", "L__A", "L__B", EdgeType.TRACK, 130.0, 6051.0, None, "L", False, False, True, False),
            GraphEdge("E_BA", "L__B", "L__A", EdgeType.TRACK, 130.0, 6051.0, None, "L", False, False, True, False),
            GraphEdge("E_BC", "L__B", "L__C", EdgeType.TRACK, 130.0, 4217.5, None, "L", False, False, True, False),
            GraphEdge("E_CB", "L__C", "L__B", EdgeType.TRACK, 130.0, 4217.5, None, "L", False, False, True, False),
        ]
        ds = load_from_records(
            dataset_version_id="SYNTH",
            source_checksum_sha256="a" * 64,
            verification_status="unverified",
            operator_ids=["DMRC"],
            nodes=nodes,
            edges=edges,
            generated_at_utc="",
        )
        graph = build_transit_graph(ds)

        with tempfile.TemporaryDirectory() as tmp:
            ov_path = Path(tmp) / "overrides.json"
            ov_path.write_text(
                json.dumps(
                    {
                        "overrides": [
                            {"station_id": "B", "latitude": 28.71645, "longitude": 77.17058}
                        ]
                    }
                ),
                encoding="utf-8",
            )
            patched = apply_phase4_and_renames_to_graph(graph, coordinate_overrides_path=ov_path)

        self.assertEqual(patched.nodes["L__B"].latitude, 28.71645)
        self.assertEqual(patched.nodes["L__B"].longitude, 77.17058)
        e_ab = next(e for e in patched.adjacency["L__A"] if e.to_node_id == "L__B")
        expected_ab = round(haversine_meters(28.72818, 77.16124, 28.71645, 77.17058) * 1.12, 1)
        self.assertEqual(e_ab.distance_m, expected_ab)
        self.assertNotEqual(patched.metadata.graph_checksum_sha256, graph.metadata.graph_checksum_sha256)

    def test_gtfs_adapter_applies_coordinate_overrides_before_edge_distances(self) -> None:
        feed = ParsedGTFSFeed(
            archive_path="synthetic.zip",
            checksum_sha256="b" * 64,
            present_files=("routes.txt", "stops.txt", "trips.txt", "stop_times.txt"),
            tables={
                "routes.txt": GTFSFileTable(
                    filename="routes.txt",
                    columns=("route_id", "agency_id", "route_short_name", "route_long_name", "route_type"),
                    rows=({"route_id": "R1", "agency_id": "DMRC", "route_short_name": "Y", "route_long_name": "YELLOW_Main", "route_type": "1"},),
                ),
                "stops.txt": GTFSFileTable(
                    filename="stops.txt",
                    columns=("stop_id", "stop_name", "stop_lat", "stop_lon"),
                    rows=(
                        {"stop_id": "1", "stop_name": "Jahangirpuri", "stop_lat": "28.72818", "stop_lon": "77.16124"},
                        {"stop_id": "2", "stop_name": "Adarsh Nagar", "stop_lat": "28.696377", "stop_lon": "77.208809"},
                    ),
                ),
                "trips.txt": GTFSFileTable(
                    filename="trips.txt",
                    columns=("route_id", "service_id", "trip_id"),
                    rows=({"route_id": "R1", "service_id": "WD", "trip_id": "T1"},),
                ),
                "stop_times.txt": GTFSFileTable(
                    filename="stop_times.txt",
                    columns=("trip_id", "stop_sequence", "stop_id", "arrival_time", "departure_time", "shape_dist_traveled"),
                    rows=(
                        {"trip_id": "T1", "stop_sequence": "1", "stop_id": "1", "arrival_time": "06:00:00", "departure_time": "06:00:00", "shape_dist_traveled": "0"},
                        {"trip_id": "T1", "stop_sequence": "2", "stop_id": "2", "arrival_time": "06:02:13", "departure_time": "06:02:30", "shape_dist_traveled": "6051"},
                    ),
                ),
            },
        )
        prov = ProvenanceMetadata("OTD", "TEST", "b" * 64, "ODbL", "unverified")
        graph, diag, _ = adapt_gtfs_to_graph(
            feed,
            prov,
            include_operators=("DMRC",),
            coordinate_overrides={"2": (28.71645, 77.17058)},
        )
        self.assertEqual(graph.nodes["DMRC_YELLOW__2"].latitude, 28.71645)
        edge = graph.adjacency["DMRC_YELLOW__1"][0]
        expected_m = round(haversine_meters(28.72818, 77.16124, 28.71645, 77.17058) * 1.12, 1)
        self.assertEqual(edge.distance_m, expected_m)
        self.assertEqual(len(diag.anomalous_distance_edges), 0)

    @unittest.skipUnless(V121_SQLITE_PATH.is_file(), "Local v1.2.1 SQLite snapshot not present")
    def test_v121_snapshot_has_zero_unexpected_hairpins_and_correct_ordering(self) -> None:
        conn = sqlite3.connect(f"{V121_SQLITE_PATH.resolve().as_uri()}?mode=ro", uri=True)
        try:
            coords = {
                row[0]: (row[1], float(row[2]), float(row[3]))
                for row in conn.execute(
                    "SELECT station_id, station_name, latitude, longitude FROM stations;"
                ).fetchall()
            }
            nodes = {
                row[0]: (row[1], row[2])
                for row in conn.execute(
                    "SELECT node_id, station_id, line_id FROM boarding_nodes;"
                ).fetchall()
            }
            track_edges = conn.execute(
                "SELECT from_node_id, to_node_id, line_id FROM graph_edges WHERE edge_type = 'TRACK';"
            ).fetchall()
        finally:
            conn.close()

        # Build undirected adjacency per corridor
        adj: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
        for from_nid, to_nid, line_id in track_edges:
            fs = nodes[from_nid][0]
            ts = nodes[to_nid][0]
            if fs == ts:
                continue
            adj[line_id][fs].add(ts)
            adj[line_id][ts].add(fs)

        # 1. Zero duplicate (0.0 m) coordinates between adjacent rail stations
        for line_id, graph_map in sorted(adj.items()):
            for u, nbrs in sorted(graph_map.items()):
                for v in sorted(nbrs):
                    d = haversine_meters(coords[u][1], coords[u][2], coords[v][1], coords[v][2])
                    self.assertGreater(
                        d,
                        10.0,
                        f"Duplicate/zero-length edge on {line_id}: {coords[u][0]}({u}) <-> {coords[v][0]}({v}) = {d:.1f}m",
                    )

        # 2. Zero unexpected hairpin reversals (> 135 deg with dist(A,C) < dist(A,B)) on non-loop/non-branch corridors
        loop_or_branch_lines = {"RAPID_METRO"}
        hairpins: list[str] = []
        for line_id, graph_map in sorted(adj.items()):
            if line_id in loop_or_branch_lines:
                continue
            for b, nbrs in sorted(graph_map.items()):
                if len(nbrs) != 2:
                    continue
                a, c = sorted(nbrs)
                pa = (coords[a][1], coords[a][2])
                pb = (coords[b][1], coords[b][2])
                pc = (coords[c][1], coords[c][2])
                ang = _turn_angle_deg(pa, pb, pc)
                dab = haversine_meters(pa[0], pa[1], pb[0], pb[1])
                dac = haversine_meters(pa[0], pa[1], pc[0], pc[1])
                if ang > 135.0 and dac < dab:
                    hairpins.append(
                        f"{line_id}: {coords[a][0]}({a}) -> {coords[b][0]}({b}) -> {coords[c][0]}({c}) "
                        f"ang={ang:.1f}deg AB={dab:.0f}m AC={dac:.0f}m"
                    )
        self.assertEqual(hairpins, [], f"Unexpected hairpin coordinate reversals: {hairpins}")

        # 3. Explicit geographic ordering invariants across all fixed corridors
        # Yellow Line (north -> south)
        yellow_lats = [coords[sid][1] for sid in ("36", "37", "38", "39", "40", "41", "42", "43")]
        self.assertTrue(
            all(yellow_lats[i] > yellow_lats[i + 1] for i in range(len(yellow_lats) - 1)),
            f"Yellow Line N->S latitude ordering broken: {yellow_lats}",
        )
        # Green Line (west -> east): Ghevra < Mundka Industrial Area < Mundka
        self.assertLess(coords["197"][2], coords["196"][2])
        self.assertLess(coords["196"][2], coords["22"][2])
        # Blue Line (west -> east): Patel Nagar < Rajendra Place < Karol Bagh < Jhandewalan
        self.assertLess(coords["98"][2], coords["97"][2])
        self.assertLess(coords["97"][2], coords["96"][2])
        self.assertLess(coords["96"][2], coords["95"][2])
        # Pink Line (west -> east): Bhikaji Cama Place < Sarojini Nagar < Dilli Haat - INA
        self.assertLess(coords["204"][2], coords["205"][2])
        self.assertLess(coords["205"][2], coords["56"][2])


if __name__ == "__main__":
    unittest.main()
