"""Automated unit tests for multi-preference Dijkstra routing and leg aggregation.

SYNTHETIC TEST FIXTURES ONLY — NO REAL DELHI NCR TRANSIT DATA.
"""

from __future__ import annotations

import unittest

from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.models import EdgeType, GraphEdge, GraphNode, TransitGraph

from routing.engine import find_route
from routing.models import (
    InvalidGraphMetricError,
    NoRouteFoundError,
    RoutePreference,
    RouteRequest,
    StationNotFoundError,
)

SYNTH_CHECKSUM = "b" * 64


def _build_three_way_preference_graph() -> TransitGraph:
    """Synthetic multi-line, multi-operator network from SYNTH_ST_START -> SYNTH_ST_END
    where FASTEST, FEWEST_CHANGES, and LEAST_WALK each select a distinct optimal path:

      Path A (FASTEST):
        L_FAST (START -> H1 -> H2) + IC(150m, 60s) + L_EXP (H2 -> H3) + IC(150m, 60s) + L_FINAL (H3 -> END)
        Totals: duration = 420s, transfers = 2, walk = 300m, stops = 4

      Path B (FEWEST_CHANGES):
        L_SLOW (START -> B_MID -> B_LINK) + WALK(450m, 180s, cross-operator) + L_BETA (B_GATE -> END)
        Totals: duration = 720s, transfers = 1, walk = 450m, stops = 3

      Path C (LEAST_WALK):
        L_COMPACT_1 (START -> C1) + IC(40m, 40s) + L_COMPACT_2 (C1 -> C2) + IC(40m, 40s) + L_COMPACT_3 (C2 -> END)
        Totals: duration = 600s, transfers = 2, walk = 80m, stops = 3
    """
    nodes = [
        # Origin boarding nodes (3 lines serve SYNTH_ST_START)
        GraphNode("START__L_FAST", "SYNTH_ST_START", "Synthetic Start", "SYNTH_L_FAST", "LF", "SYNTH_OP_A", 1),
        GraphNode("START__L_SLOW", "SYNTH_ST_START", "Synthetic Start", "SYNTH_L_SLOW", "LS", "SYNTH_OP_A", 1),
        GraphNode("START__L_C1", "SYNTH_ST_START", "Synthetic Start", "SYNTH_L_C1", "LC1", "SYNTH_OP_A", 1),
        # Path A nodes
        GraphNode("H1__L_FAST", "SYNTH_ST_H1", "Synthetic Fast Mid", "SYNTH_L_FAST", "LF", "SYNTH_OP_A", 2),
        GraphNode("H2__L_FAST", "SYNTH_ST_H2", "Synthetic Fast Hub 1", "SYNTH_L_FAST", "LF", "SYNTH_OP_A", 3),
        GraphNode("H2__L_EXP", "SYNTH_ST_H2", "Synthetic Fast Hub 1", "SYNTH_L_EXP", "LE", "SYNTH_OP_A", 1),
        GraphNode("H3__L_EXP", "SYNTH_ST_H3", "Synthetic Fast Hub 2", "SYNTH_L_EXP", "LE", "SYNTH_OP_A", 2),
        GraphNode("H3__L_FIN", "SYNTH_ST_H3", "Synthetic Fast Hub 2", "SYNTH_L_FIN", "LFIN", "SYNTH_OP_A", 1),
        GraphNode("END__L_FIN", "SYNTH_ST_END", "Synthetic End", "SYNTH_L_FIN", "LFIN", "SYNTH_OP_A", 2),
        # Path B nodes (cross-operator WALK via Operator B)
        GraphNode("BMID__L_SLOW", "SYNTH_ST_BMID", "Synthetic Slow Mid", "SYNTH_L_SLOW", "LS", "SYNTH_OP_A", 2),
        GraphNode("BLINK__L_SLOW", "SYNTH_ST_BLINK", "Synthetic Walk Origin", "SYNTH_L_SLOW", "LS", "SYNTH_OP_A", 3),
        GraphNode("BGATE__L_BETA", "SYNTH_ST_BGATE", "Synthetic Beta Gate", "SYNTH_L_BETA", "LB", "SYNTH_OP_B", 1),
        GraphNode("END__L_BETA", "SYNTH_ST_END", "Synthetic End", "SYNTH_L_BETA", "LB", "SYNTH_OP_B", 2),
        # Path C nodes (compact low-walk interchanges)
        GraphNode("C1__L_C1", "SYNTH_ST_C1", "Synthetic Compact 1", "SYNTH_L_C1", "LC1", "SYNTH_OP_A", 2),
        GraphNode("C1__L_C2", "SYNTH_ST_C1", "Synthetic Compact 1", "SYNTH_L_C2", "LC2", "SYNTH_OP_A", 1),
        GraphNode("C2__L_C2", "SYNTH_ST_C2", "Synthetic Compact 2", "SYNTH_L_C2", "LC2", "SYNTH_OP_A", 2),
        GraphNode("C2__L_C3", "SYNTH_ST_C2", "Synthetic Compact 2", "SYNTH_L_C3", "LC3", "SYNTH_OP_A", 1),
        GraphNode("END__L_C3", "SYNTH_ST_END", "Synthetic End", "SYNTH_L_C3", "LC3", "SYNTH_OP_A", 2),
        # Disconnected island node
        GraphNode("ISLAND__L_ISO", "SYNTH_ST_ISLAND", "Synthetic Island", "SYNTH_L_ISO", "LI", "SYNTH_OP_C", 1),
    ]

    edges = [
        # Upfront interchanges at START (must NOT be chosen unnecessarily due to multi-source seeding)
        GraphEdge("IC_START_1", "START__L_FAST", "START__L_SLOW", EdgeType.INTERCHANGE, 90, None, 100, None, True, False, True, False),
        GraphEdge("IC_START_2", "START__L_SLOW", "START__L_C1", EdgeType.INTERCHANGE, 90, None, 100, None, True, False, True, False),
        # Path A (total: 80+70 + 60 + 80 + 60 + 70 = 420s, 2 transfers, 300m walk, 4 stops)
        GraphEdge("A1", "START__L_FAST", "H1__L_FAST", EdgeType.TRACK, 80, 1000, None, "SYNTH_L_FAST", False, False, True, False),
        GraphEdge("A2", "H1__L_FAST", "H2__L_FAST", EdgeType.TRACK, 70, 900, None, "SYNTH_L_FAST", False, False, True, False),
        GraphEdge("A_IC1", "H2__L_FAST", "H2__L_EXP", EdgeType.INTERCHANGE, 60, None, 150, None, True, False, True, False),
        GraphEdge("A3", "H2__L_EXP", "H3__L_EXP", EdgeType.TRACK, 80, 1100, None, "SYNTH_L_EXP", False, False, True, False),
        GraphEdge("A_IC2", "H3__L_EXP", "H3__L_FIN", EdgeType.INTERCHANGE, 60, None, 150, None, True, False, True, False),
        GraphEdge("A4", "H3__L_FIN", "END__L_FIN", EdgeType.TRACK, 70, 850, None, "SYNTH_L_FIN", False, False, True, False),
        # Path B (total: 180+180 + 180 + 180 = 720s, 1 WALK transfer, 450m walk, 3 stops, 1 operator change)
        GraphEdge("B1", "START__L_SLOW", "BMID__L_SLOW", EdgeType.TRACK, 180, 2000, None, "SYNTH_L_SLOW", False, False, True, False),
        GraphEdge("B2", "BMID__L_SLOW", "BLINK__L_SLOW", EdgeType.TRACK, 180, 2100, None, "SYNTH_L_SLOW", False, False, True, False),
        GraphEdge("B_WK", "BLINK__L_SLOW", "BGATE__L_BETA", EdgeType.WALK, 180, None, 450, None, True, True, False, True),
        GraphEdge("B3", "BGATE__L_BETA", "END__L_BETA", EdgeType.TRACK, 180, 1900, None, "SYNTH_L_BETA", False, False, True, False),
        # Path C (total: 180 + 40 + 170 + 40 + 170 = 600s, 2 transfers, 80m walk, 3 stops)
        GraphEdge("C1", "START__L_C1", "C1__L_C1", EdgeType.TRACK, 180, 1500, None, "SYNTH_L_C1", False, False, True, False),
        GraphEdge("C_IC1", "C1__L_C1", "C1__L_C2", EdgeType.INTERCHANGE, 40, None, 40, None, True, False, True, False),
        GraphEdge("C2", "C1__L_C2", "C2__L_C2", EdgeType.TRACK, 170, 1400, None, "SYNTH_L_C2", False, False, True, False),
        GraphEdge("C_IC2", "C2__L_C2", "C2__L_C3", EdgeType.INTERCHANGE, 40, None, 40, None, True, False, True, False),
        GraphEdge("C3", "C2__L_C3", "END__L_C3", EdgeType.TRACK, 170, 1300, None, "SYNTH_L_C3", False, False, True, False),
    ]

    return build_transit_graph(
        load_from_records(
            dataset_version_id="synth-routing-v1",
            source_checksum_sha256=SYNTH_CHECKSUM,
            verification_status="unverified",
            nodes=nodes,
            edges=edges,
            generated_at_utc="2026-12-06T00:00:00+00:00",
        )
    )


class TestCoreRoutingEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.graph = _build_three_way_preference_graph()

    def test_three_preferences_select_three_distinct_optimal_paths(self) -> None:
        fastest = find_route(
            self.graph,
            RouteRequest("SYNTH_ST_START", "SYNTH_ST_END", RoutePreference.FASTEST),
        )
        fewest = find_route(
            self.graph,
            RouteRequest("SYNTH_ST_START", "SYNTH_ST_END", RoutePreference.FEWEST_CHANGES),
        )
        least_walk = find_route(
            self.graph,
            RouteRequest("SYNTH_ST_START", "SYNTH_ST_END", RoutePreference.LEAST_WALK),
        )

        # Path A wins FASTEST (420s)
        self.assertEqual(fastest.total_duration_sec, 420.0)
        self.assertEqual(fastest.interchange_count, 2)
        self.assertEqual(fastest.walking_transfer_count, 0)
        self.assertEqual(fastest.total_walk_distance_m, 300.0)
        self.assertEqual(fastest.legs[0].line_id, "SYNTH_L_FAST")

        # Path B wins FEWEST_CHANGES (1 transfer, 720s, 450m walk, 1 operator change)
        self.assertEqual(fewest.total_duration_sec, 720.0)
        self.assertEqual(fewest.interchange_count, 0)
        self.assertEqual(fewest.walking_transfer_count, 1)
        self.assertEqual(fewest.operator_change_count, 1)
        self.assertEqual(fewest.total_walk_distance_m, 450.0)
        self.assertEqual(fewest.legs[0].line_id, "SYNTH_L_SLOW")

        # Path C wins LEAST_WALK (80m walk, 600s, 2 interchanges)
        self.assertEqual(least_walk.total_duration_sec, 600.0)
        self.assertEqual(least_walk.interchange_count, 2)
        self.assertEqual(least_walk.walking_transfer_count, 0)
        self.assertEqual(least_walk.total_walk_distance_m, 80.0)
        self.assertEqual(least_walk.legs[0].line_id, "SYNTH_L_C1")

    def test_multi_source_avoids_redundant_origin_interchange_and_aggregates_legs(self) -> None:
        result = find_route(
            self.graph,
            RouteRequest("SYNTH_ST_START", "SYNTH_ST_END", RoutePreference.FASTEST),
        )
        # First leg must be TRACK directly on SYNTH_L_FAST (no upfront INTERCHANGE)
        self.assertEqual(result.legs[0].leg_type, EdgeType.TRACK)
        self.assertEqual(result.legs[0].stop_count, 2)
        self.assertEqual(result.legs[0].duration_sec, 150.0)
        self.assertEqual(result.legs[0].distance_m, 1900.0)
        self.assertEqual(result.legs[0].intermediate_station_ids, ("SYNTH_ST_H1",))

        # Separate track distance vs walk distance
        self.assertEqual(result.total_track_distance_m, 3850.0)
        self.assertEqual(result.total_stops, 4)
        self.assertEqual(
            [leg.leg_type for leg in result.legs],
            [
                EdgeType.TRACK,
                EdgeType.INTERCHANGE,
                EdgeType.TRACK,
                EdgeType.INTERCHANGE,
                EdgeType.TRACK,
            ],
        )

    def test_transfer_and_operator_change_filters(self) -> None:
        # Disallowing walking transfers eliminates Path B; FEWEST_CHANGES falls back to Path A (420s vs 600s)
        no_walk = find_route(
            self.graph,
            RouteRequest(
                "SYNTH_ST_START",
                "SYNTH_ST_END",
                RoutePreference.FEWEST_CHANGES,
                allow_walking_transfers=False,
            ),
        )
        self.assertEqual(no_walk.walking_transfer_count, 0)
        self.assertEqual(no_walk.legs[0].line_id, "SYNTH_L_FAST")

        # Disallowing operator changes prevents reaching SYNTH_ST_BGATE (Operator B only via WALK)
        with self.assertRaises(NoRouteFoundError):
            find_route(
                self.graph,
                RouteRequest(
                    "SYNTH_ST_START",
                    "SYNTH_ST_BGATE",
                    RoutePreference.FASTEST,
                    allow_operator_changes=False,
                ),
            )

    def test_same_origin_destination_and_error_cases(self) -> None:
        same = find_route(
            self.graph,
            RouteRequest("SYNTH_ST_START", "SYNTH_ST_START", RoutePreference.FASTEST),
        )
        self.assertEqual(same.total_duration_sec, 0.0)
        self.assertEqual(same.legs, ())
        self.assertEqual(same.provenance, self.graph.metadata)

        with self.assertRaises(StationNotFoundError):
            find_route(self.graph, RouteRequest("UNKNOWN_ST", "SYNTH_ST_END"))

        with self.assertRaises(StationNotFoundError):
            find_route(self.graph, RouteRequest("SYNTH_ST_START", "UNKNOWN_ST"))

        with self.assertRaises(NoRouteFoundError):
            find_route(self.graph, RouteRequest("SYNTH_ST_START", "SYNTH_ST_ISLAND"))

    def test_missing_edge_metric_raises_invalid_graph_metric_error(self) -> None:
        nodes = [
            GraphNode("N1", "ST1", "One", "L1", "L1", "OP1", 1),
            GraphNode("N2", "ST2", "Two", "L1", "L1", "OP1", 2),
        ]
        bad_edge = GraphEdge(
            "E_NO_DUR", "N1", "N2", EdgeType.TRACK, None, 1000, None, "L1"
        )
        graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-bad-metric",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=nodes,
                edges=[bad_edge],
            )
        )
        with self.assertRaises(InvalidGraphMetricError):
            find_route(graph, RouteRequest("ST1", "ST2"))

    def test_determinism_and_provenance_preservation(self) -> None:
        req = RouteRequest("SYNTH_ST_START", "SYNTH_ST_END", RoutePreference.LEAST_WALK)
        run_1 = find_route(self.graph, req)
        run_2 = find_route(self.graph, req)
        self.assertEqual(run_1, run_2)
        self.assertEqual(run_1.provenance.dataset_version_id, "synth-routing-v1")
        self.assertEqual(run_1.provenance.verification_status, "unverified")
        self.assertEqual(
            run_1.provenance.graph_checksum_sha256,
            self.graph.metadata.graph_checksum_sha256,
        )

    def test_resilient_null_interchange_allows_same_line_and_rejects_required_cross_line(
        self,
    ) -> None:
        nodes = [
            GraphNode("SYNTH_N_A1", "SYNTH_A", "Alpha", "SYNTH_L1", "L1", "SYNTH_OP", 1),
            GraphNode("SYNTH_N_X1", "SYNTH_X", "Hub", "SYNTH_L1", "L1", "SYNTH_OP", 2),
            GraphNode("SYNTH_N_C1", "SYNTH_C", "Gamma", "SYNTH_L1", "L1", "SYNTH_OP", 3),
            GraphNode("SYNTH_N_X2", "SYNTH_X", "Hub", "SYNTH_L2", "L2", "SYNTH_OP", 1),
            GraphNode("SYNTH_N_B2", "SYNTH_B", "Beta", "SYNTH_L2", "L2", "SYNTH_OP", 2),
        ]
        edges = [
            GraphEdge("E_T1", "SYNTH_N_A1", "SYNTH_N_X1", EdgeType.TRACK, 120.0, 1000.0, None, "SYNTH_L1"),
            GraphEdge("E_T2", "SYNTH_N_X1", "SYNTH_N_C1", EdgeType.TRACK, 130.0, 1100.0, None, "SYNTH_L1"),
            GraphEdge("E_T3", "SYNTH_N_X2", "SYNTH_N_B2", EdgeType.TRACK, 140.0, 1200.0, None, "SYNTH_L2"),
            # Unpopulated INTERCHANGE at intermediate Hub
            GraphEdge("E_IC_NULL", "SYNTH_N_X1", "SYNTH_N_X2", EdgeType.INTERCHANGE, None, None, None, None, True, False, None, None),
        ]
        graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-null-ic",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=nodes,
                edges=edges,
            )
        )

        # Same-line route past Hub succeeds despite E_IC_NULL
        same_line = find_route(graph, RouteRequest("SYNTH_A", "SYNTH_C"))
        self.assertEqual(same_line.total_duration_sec, 250.0)
        self.assertEqual(same_line.interchange_count, 0)

        # Cross-line route requiring E_IC_NULL fails honestly with InvalidGraphMetricError
        with self.assertRaises(InvalidGraphMetricError) as ctx:
            find_route(graph, RouteRequest("SYNTH_A", "SYNTH_B"))
        self.assertIn("E_IC_NULL", str(ctx.exception))

    def test_cross_operator_walk_transfer_routes_and_preserves_separate_ticket_metadata(self) -> None:
        from datetime import date
        from decimal import Decimal
        from pathlib import Path
        from fares.engine import calculate_route_fare
        from fares.loader import load_fare_rules_from_json
        from fares.models import DayType, FareRequest, PaymentMethod

        route = find_route(
            self.graph,
            RouteRequest("SYNTH_ST_START", "SYNTH_ST_END", RoutePreference.FEWEST_CHANGES),
        )
        self.assertEqual(route.walking_transfer_count, 1)
        self.assertEqual(route.operator_change_count, 1)
        walk_legs = [leg for leg in route.legs if leg.leg_type == EdgeType.WALK]
        self.assertEqual(len(walk_legs), 1)
        self.assertTrue(walk_legs[0].requires_new_ticket)
        self.assertFalse(walk_legs[0].is_paid_area)

        # If the compiled NCR preview graph exists locally (non-CI dev workspace),
        # verify full 275-station single-component invariant, Phase 4 corridors, and cross-operator routes.
        preview_path = Path("etl/reports/dmrc_preview_14a_graph.json")
        fares_path = Path("fares/data/dmrc_fare_rules_2025.json")
        if preview_path.is_file() and fares_path.is_file():
            from graph.serializer import load_graph_snapshot
            from graph.validator import validate_transit_graph

            ncr_graph = load_graph_snapshot(preview_path)
            ncr_report = validate_transit_graph(ncr_graph)
            self.assertEqual(len(ncr_graph.station_nodes), 275)
            self.assertEqual(ncr_report.components.weakly_connected_count, 1)
            self.assertEqual(ncr_report.components.strongly_connected_count, 1)

            # Verify bypassed Soorghat is absent and Magenta middle gap (608 <-> 612) is not directly connected.
            all_names = {n.station_name.lower() for n in ncr_graph.nodes.values()}
            self.assertFalse(any("soorghat" in name for name in all_names))
            direct_gap = any(
                (edge.from_node_id.endswith("__608") and edge.to_node_id.endswith("__612"))
                or (edge.from_node_id.endswith("__612") and edge.to_node_id.endswith("__608"))
                for adj in ncr_graph.adjacency.values()
                for edge in adj
            )
            self.assertFalse(direct_gap)

            ruleset = load_fare_rules_from_json(fares_path)
            for orig, dst in (("137", "518"), ("50", "516")):
                res = find_route(ncr_graph, RouteRequest(orig, dst, RoutePreference.FASTEST))
                self.assertEqual(res.walking_transfer_count, 1)
                self.assertEqual(res.operator_change_count, 1)
                fare = calculate_route_fare(
                    ruleset,
                    FareRequest(
                        route=res,
                        travel_date=date(2026, 12, 14),
                        day_type=DayType.WEEKDAY,
                        payment_method=PaymentMethod.TOKEN_QR,
                    ),
                )
                self.assertEqual(fare.status, "CALCULATED")
                self.assertIsNotNone(fare.total_fare_inr)
                self.assertGreater(fare.total_fare_inr or Decimal("0"), Decimal("0"))
                self.assertEqual(len(fare.segments), 2)

            # Phase 4 operational corridors: Pink Ring, Magenta B, Magenta A, and Airport Express extension.
            pink_ring = find_route(ncr_graph, RouteRequest("173", "607", RoutePreference.FASTEST))
            self.assertEqual(pink_ring.interchange_count, 0)
            self.assertEqual(pink_ring.total_stops, 7)

            magenta_b_direct = find_route(ncr_graph, RouteRequest("612", "173", RoutePreference.FASTEST))
            self.assertEqual(magenta_b_direct.interchange_count, 0)
            self.assertEqual(magenta_b_direct.total_stops, 6)

            magenta_b_central = find_route(ncr_graph, RouteRequest("612", "50", RoutePreference.FASTEST))
            self.assertGreater(magenta_b_central.total_stops, 0)

            magenta_a = find_route(ncr_graph, RouteRequest("608", "59", RoutePreference.FASTEST))
            self.assertEqual(magenta_a.interchange_count, 0)
            self.assertEqual(magenta_a.total_stops, 12)

            yash_checks = (
                ("49", "YASHOBHOOMI_DWARKA_25", Decimal("75.00"), Decimal("67.50")),
                ("121", "YASHOBHOOMI_DWARKA_25", Decimal("21.00"), Decimal("18.90")),
            )
            for orig, dst, expected_tok, expected_card in yash_checks:
                res = find_route(ncr_graph, RouteRequest(orig, dst, RoutePreference.FASTEST))
                self.assertEqual(res.interchange_count, 0)
                tok = calculate_route_fare(
                    ruleset,
                    FareRequest(res, date(2026, 12, 14), DayType.WEEKDAY, PaymentMethod.TOKEN_QR),
                )
                card = calculate_route_fare(
                    ruleset,
                    FareRequest(res, date(2026, 12, 14), DayType.WEEKDAY, PaymentMethod.SMART_CARD),
                )
                self.assertEqual(tok.status, "CALCULATED")
                self.assertEqual(tok.total_fare_inr, expected_tok)
                self.assertEqual(card.total_fare_inr, expected_card)


if __name__ == "__main__":
    unittest.main()
