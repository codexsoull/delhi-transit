"""Automated unit tests for graph construction, topology validation, and serialization.

SYNTHETIC TEST FIXTURES ONLY — NO REAL DELHI NCR TRANSIT DATA.
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from typing import Any

from graph.builder import GraphBuildError, build_transit_graph
from graph.loader import load_from_postgres, load_from_records
from graph.models import EdgeType, GraphEdge, GraphNode
from graph.serializer import (
    deserialize_graph,
    export_graph_snapshot,
    load_graph_snapshot,
    serialize_graph,
)
from graph.validator import validate_transit_graph

SYNTH_CHECKSUM = "a" * 64


def _build_valid_synthetic_records() -> tuple[list[GraphNode], list[GraphEdge]]:
    """Multi-line, multi-operator synthetic transit network (SYNTH_* only)."""
    nodes = [
        # Operator Alpha — Line 1 (3 stations: A1 -> HUB_A2 -> A3)
        GraphNode("SYNTH_A1__L1", "SYNTH_ST_A1", "Synthetic West", "SYNTH_L1", "L1", "SYNTH_OP_ALPHA", 1, 28.610, 77.200),
        GraphNode("SYNTH_HUB_A2__L1", "SYNTH_HUB_A2", "Synthetic Central Hub", "SYNTH_L1", "L1", "SYNTH_OP_ALPHA", 2, 28.615, 77.210),
        GraphNode("SYNTH_A3__L1", "SYNTH_ST_A3", "Synthetic East Link", "SYNTH_L1", "L1", "SYNTH_OP_ALPHA", 3, 28.620, 77.220),
        # Operator Alpha — Line 2 (2 stations: HUB_A2 -> A4)
        GraphNode("SYNTH_HUB_A2__L2", "SYNTH_HUB_A2", "Synthetic Central Hub", "SYNTH_L2", "L2", "SYNTH_OP_ALPHA", 1, 28.615, 77.210),
        GraphNode("SYNTH_A4__L2", "SYNTH_ST_A4", "Synthetic North", "SYNTH_L2", "L2", "SYNTH_OP_ALPHA", 2, 28.625, 77.210),
        # Operator Beta — Line B1 (2 stations: B1 -> B2), linked to A3 via unpaid WALK
        GraphNode("SYNTH_B1__LB1", "SYNTH_ST_B1", "Synthetic Beta Gateway", "SYNTH_LB1", "LB1", "SYNTH_OP_BETA", 1, 28.621, 77.224),
        GraphNode("SYNTH_B2__LB1", "SYNTH_ST_B2", "Synthetic Beta Terminal", "SYNTH_LB1", "LB1", "SYNTH_OP_BETA", 2, 28.628, 77.235),
    ]

    edges = [
        # Bidirectional TRACK on Line 1
        GraphEdge("E_T1_FWD", "SYNTH_A1__L1", "SYNTH_HUB_A2__L1", EdgeType.TRACK, 150, 1200, None, "SYNTH_L1", False, False, True, False),
        GraphEdge("E_T1_REV", "SYNTH_HUB_A2__L1", "SYNTH_A1__L1", EdgeType.TRACK, 150, 1200, None, "SYNTH_L1", False, False, True, False),
        GraphEdge("E_T2_FWD", "SYNTH_HUB_A2__L1", "SYNTH_A3__L1", EdgeType.TRACK, 140, 1100, None, "SYNTH_L1", False, False, True, False),
        GraphEdge("E_T2_REV", "SYNTH_A3__L1", "SYNTH_HUB_A2__L1", EdgeType.TRACK, 140, 1100, None, "SYNTH_L1", False, False, True, False),
        # Bidirectional TRACK on Line 2
        GraphEdge("E_T3_FWD", "SYNTH_HUB_A2__L2", "SYNTH_A4__L2", EdgeType.TRACK, 180, 1400, None, "SYNTH_L2", False, False, True, False),
        GraphEdge("E_T3_REV", "SYNTH_A4__L2", "SYNTH_HUB_A2__L2", EdgeType.TRACK, 180, 1400, None, "SYNTH_L2", False, False, True, False),
        # Bidirectional TRACK on Operator Beta Line B1
        GraphEdge("E_T4_FWD", "SYNTH_B1__LB1", "SYNTH_B2__LB1", EdgeType.TRACK, 160, 1300, None, "SYNTH_LB1", False, False, True, False),
        GraphEdge("E_T4_REV", "SYNTH_B2__LB1", "SYNTH_B1__LB1", EdgeType.TRACK, 160, 1300, None, "SYNTH_LB1", False, False, True, False),
        # Bidirectional intra-station INTERCHANGE at SYNTH_HUB_A2
        GraphEdge("E_IC_12", "SYNTH_HUB_A2__L1", "SYNTH_HUB_A2__L2", EdgeType.INTERCHANGE, 180, None, 120, None, True, False, True, False),
        GraphEdge("E_IC_21", "SYNTH_HUB_A2__L2", "SYNTH_HUB_A2__L1", EdgeType.INTERCHANGE, 180, None, 120, None, True, False, True, False),
        # Bidirectional cross-operator unpaid WALK transfer between SYNTH_ST_A3 and SYNTH_ST_B1
        GraphEdge("E_WK_AB", "SYNTH_A3__L1", "SYNTH_B1__LB1", EdgeType.WALK, 360, None, 420, None, True, True, False, True),
        GraphEdge("E_WK_BA", "SYNTH_B1__LB1", "SYNTH_A3__L1", EdgeType.WALK, 360, None, 420, None, True, True, False, True),
    ]
    return nodes, edges


class TestNetworkGraphBuilder(unittest.TestCase):
    def test_valid_multi_operator_graph_builds_and_validates_cleanly(self) -> None:
        nodes, edges = _build_valid_synthetic_records()
        dataset = load_from_records(
            dataset_version_id="synth-ver-001",
            source_checksum_sha256=SYNTH_CHECKSUM,
            verification_status="unverified",
            nodes=nodes,
            edges=edges,
            generated_at_utc="2026-12-06T00:00:00+00:00",
        )
        graph = build_transit_graph(dataset)
        report = validate_transit_graph(graph)

        self.assertTrue(report.is_valid, report.to_markdown())
        self.assertEqual(report.error_count, 0)
        self.assertEqual(report.warning_count, 0)
        self.assertEqual(report.components.weakly_connected_count, 1)
        self.assertEqual(report.components.strongly_connected_count, 1)
        self.assertEqual(graph.metadata.operator_ids, ("SYNTH_OP_ALPHA", "SYNTH_OP_BETA"))
        # Station-to-boarding-node resolution check
        self.assertEqual(
            graph.station_nodes["SYNTH_HUB_A2"],
            ("SYNTH_HUB_A2__L1", "SYNTH_HUB_A2__L2"),
        )
        self.assertEqual(graph.station_nodes["SYNTH_ST_B1"], ("SYNTH_B1__LB1",))

    def test_rejects_duplicate_node_ids_and_broken_edge_references(self) -> None:
        nodes, edges = _build_valid_synthetic_records()
        dup_nodes = nodes + [nodes[0]]
        with self.assertRaises(GraphBuildError):
            build_transit_graph(
                load_from_records(
                    dataset_version_id="synth-dup",
                    source_checksum_sha256=SYNTH_CHECKSUM,
                    nodes=dup_nodes,
                    edges=edges,
                )
            )

        bad_edge = GraphEdge(
            "E_BROKEN", "SYNTH_A1__L1", "NON_EXISTENT_NODE", EdgeType.TRACK, 100, 900, None, "SYNTH_L1"
        )
        with self.assertRaises(GraphBuildError):
            build_transit_graph(
                load_from_records(
                    dataset_version_id="synth-broken-ref",
                    source_checksum_sha256=SYNTH_CHECKSUM,
                    nodes=nodes,
                    edges=edges + [bad_edge],
                )
            )

    def test_detects_orphan_nodes_and_disconnected_operator_components(self) -> None:
        nodes, edges = _build_valid_synthetic_records()
        orphan = GraphNode(
            "SYNTH_ORPHAN__L1", "SYNTH_ST_ORPHAN", "Synthetic Orphan", "SYNTH_L1", "L1", "SYNTH_OP_ALPHA", 99
        )
        # Remove WALK edges so Operator Alpha and Operator Beta are disconnected
        edges_no_walk = [e for e in edges if e.edge_type != EdgeType.WALK]
        graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-disc",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=nodes + [orphan],
                edges=edges_no_walk,
            )
        )
        report = validate_transit_graph(graph)
        codes = {issue.code for issue in report.issues}

        self.assertFalse(report.is_valid)
        self.assertIn("ORPHAN_BOARDING_NODE", codes)
        self.assertIn("DISCONNECTED_SUBGRAPHS", codes)
        self.assertEqual(report.components.weakly_connected_count, 3)

    def test_enforces_transfer_separation_invariants(self) -> None:
        nodes, edges = _build_valid_synthetic_records()
        bad_interchange = GraphEdge(
            "E_BAD_IC", "SYNTH_A1__L1", "SYNTH_A4__L2", EdgeType.INTERCHANGE, 120, None, 50, None, True, False
        )
        bad_walk = GraphEdge(
            "E_BAD_WALK", "SYNTH_HUB_A2__L1", "SYNTH_HUB_A2__L2", EdgeType.WALK, 120, None, 50, None, True, False
        )
        bad_track = GraphEdge(
            "E_BAD_TRACK", "SYNTH_A1__L1", "SYNTH_A4__L2", EdgeType.TRACK, 120, 1000, None, "SYNTH_L1", False, False
        )
        graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-bad-transfers",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=nodes,
                edges=edges + [bad_interchange, bad_walk, bad_track],
            )
        )
        report = validate_transit_graph(graph)
        codes = {issue.code for issue in report.issues}

        self.assertFalse(report.is_valid)
        self.assertIn("INTERCHANGE_DIFFERENT_STATIONS", codes)
        self.assertIn("WALK_SAME_STATION", codes)
        self.assertIn("TRACK_CROSS_LINE", codes)

    def test_rejects_invalid_physical_metrics_and_missing_provenance(self) -> None:
        nodes, _ = _build_valid_synthetic_records()
        bad_edges = [
            GraphEdge("E_ZERO_DUR", "SYNTH_A1__L1", "SYNTH_HUB_A2__L1", EdgeType.TRACK, 0, -50, None, "SYNTH_L1"),
            GraphEdge("E_MISSING_DUR", "SYNTH_HUB_A2__L1", "SYNTH_A1__L1", EdgeType.TRACK, None, None, None, "SYNTH_L1"),
            GraphEdge("E_NEG_WALK", "SYNTH_A3__L1", "SYNTH_B1__LB1", EdgeType.WALK, -10, None, -5, None, True, True),
        ]
        graph = build_transit_graph(
            load_from_records(
                dataset_version_id="",
                source_checksum_sha256=SYNTH_CHECKSUM,
                verification_status="",
                nodes=nodes,
                edges=bad_edges,
            )
        )
        report = validate_transit_graph(graph)
        codes = {issue.code for issue in report.issues}

        self.assertFalse(report.is_valid)
        self.assertIn("MISSING_DATASET_VERSION", codes)
        self.assertIn("INVALID_VERIFICATION_STATUS", codes)
        self.assertIn("INVALID_TRACK_DURATION", codes)
        self.assertIn("INVALID_TRACK_DISTANCE", codes)
        self.assertIn("MISSING_TRACK_DURATION", codes)
        self.assertIn("MISSING_TRACK_DISTANCE", codes)
        self.assertIn("NEGATIVE_WALK_DURATION", codes)
        self.assertIn("NEGATIVE_WALK_DISTANCE", codes)

    def test_flags_one_way_edge_symmetry_warning(self) -> None:
        nodes, edges = _build_valid_synthetic_records()
        # Drop reverse edge E_T4_REV to create a one-way TRACK edge
        asymmetric_edges = [e for e in edges if e.edge_id != "E_T4_REV"]
        graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-asym",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=nodes,
                edges=asymmetric_edges,
            )
        )
        report = validate_transit_graph(graph)
        codes = {issue.code for issue in report.issues}

        self.assertTrue(report.is_valid)
        self.assertIn("ONE_WAY_EDGE", codes)
        self.assertIn("ASYMMETRIC_STRONG_COMPONENTS", codes)

    def test_deterministic_serialization_and_round_trip_checksum(self) -> None:
        nodes, edges = _build_valid_synthetic_records()
        fixed_ts = "2026-12-06T06:00:00+00:00"

        graph_a = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-det-1",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=nodes,
                edges=edges,
                generated_at_utc=fixed_ts,
            )
        )
        graph_b = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-det-1",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=list(reversed(nodes)),
                edges=list(reversed(edges)),
                generated_at_utc=fixed_ts,
            )
        )

        json_a = serialize_graph(graph_a)
        json_b = serialize_graph(graph_b)
        self.assertEqual(json_a, json_b)
        self.assertEqual(
            graph_a.metadata.graph_checksum_sha256,
            graph_b.metadata.graph_checksum_sha256,
        )

        with tempfile.TemporaryDirectory() as tmp:
            snap_path = Path(tmp) / "synth_graph.json"
            report = export_graph_snapshot(graph_a, snap_path, require_valid=True)
            self.assertTrue(report.is_valid)

            reloaded = load_graph_snapshot(snap_path)
            self.assertEqual(reloaded, graph_a)

            # Tamper with checksum and verify rejection
            tampered_doc = json.loads(json_a)
            tampered_doc["metadata"]["graph_checksum_sha256"] = "0" * 64
            with self.assertRaises(ValueError):
                deserialize_graph(json.dumps(tampered_doc))

    def test_postgres_loader_expands_walking_transfers_without_merging_stations(self) -> None:
        class FakeCursor:
            def __init__(self) -> None:
                self._step = 0

            def execute(self, _query: str, _params: tuple[Any, ...] = ()) -> None:
                self._step += 1

            def fetchone(self) -> tuple[Any, ...] | None:
                return ("ver-pg-1", SYNTH_CHECKSUM, "verified")

            def fetchall(self) -> list[tuple[Any, ...]]:
                if self._step == 2:  # station_line_memberships
                    return [
                        ("N1", "ST1", "Synth One", "L1", "L1", "OP_A", 1, 28.61, 77.20),
                        ("N2", "ST2", "Synth Two", "L1", "L1", "OP_A", 2, 28.62, 77.21),
                        ("N3", "ST3", "Synth Beta", "LB1", "LB1", "OP_B", 1, 28.621, 77.214),
                        ("N4", "ST4", "Synth Beta 2", "LB1", "LB1", "OP_B", 2, 28.63, 77.22),
                    ]
                if self._step == 3:  # station_connections
                    return [
                        ("SC1", "N1", "N2", "L1", 120, 1000),
                        ("SC2", "N2", "N1", "L1", 120, 1000),
                        ("SC3", "N3", "N4", "LB1", 130, 1100),
                        ("SC4", "N4", "N3", "LB1", 130, 1100),
                    ]
                if self._step == 4:  # interchange_connections
                    return []
                if self._step == 5:  # walking_transfers
                    return [
                        ("WT1", "ST2", "ST3", "OP_A", "OP_B", 420, 360, False, True),
                        ("WT2", "ST3", "ST2", "OP_B", "OP_A", 420, 360, False, True),
                    ]
                return []

            def __enter__(self) -> "FakeCursor":
                return self

            def __exit__(self, _t: Any, _v: Any, _tb: Any) -> None:
                return None

        class FakeConn:
            def cursor(self) -> FakeCursor:
                return FakeCursor()

        raw = load_from_postgres(FakeConn(), "ver-pg-1")
        graph = build_transit_graph(raw)
        report = validate_transit_graph(graph)

        self.assertTrue(report.is_valid, report.to_markdown())
        self.assertEqual(len(graph.station_nodes), 4)
        walk_edges = [
            e for edges in graph.adjacency.values() for e in edges if e.edge_type == EdgeType.WALK
        ]
        self.assertEqual(len(walk_edges), 2)
        self.assertTrue(all(e.is_operator_change and e.requires_new_ticket for e in walk_edges))


if __name__ == "__main__":
    unittest.main()
