"""Automated unit tests for Yen's K-shortest alternatives, corridor deduplication, and pruning.

SYNTHETIC TEST FIXTURES ONLY — NO REAL DELHI NCR TRANSIT DATA.
"""

from __future__ import annotations

import unittest

from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.models import EdgeType, GraphEdge, GraphNode, TransitGraph

from routing.alternatives import (
    corridor_signature,
    find_routes_with_alternatives,
    is_strictly_dominated,
)
from routing.models import (
    AlternativeRouteRequest,
    InvalidGraphMetricError,
    RoutePreference,
    RouteResult,
    StationNotFoundError,
)
from routing.tests.test_routing_engine import _build_three_way_preference_graph

SYNTH_CHECKSUM = "c" * 64


def _assert_no_physical_station_loops(test: unittest.TestCase, route: RouteResult) -> None:
    """Asserts that a RouteResult never revisits any physical station_id."""
    if not route.legs:
        return
    visited = {route.legs[0].from_station_id}
    current = route.legs[0].from_station_id
    for leg in route.legs:
        for mid in leg.intermediate_station_ids:
            test.assertNotIn(mid, visited, f"Revisited intermediate station {mid}")
            visited.add(mid)
            current = mid
        if leg.to_station_id != current:
            test.assertNotIn(leg.to_station_id, visited, f"Revisited station {leg.to_station_id}")
            visited.add(leg.to_station_id)
            current = leg.to_station_id


def _build_parallel_interchange_and_detour_graph() -> TransitGraph:
    """Synthetic network from S_START -> S_END containing:
    1. Corridor (L1 -> L2) with TWO parallel interchange hubs (H1 and H2) —
       must deduplicate to 1 representative for corridor ('LINE:L1', 'LINE:L2').
    2. Corridor (L3) — non-dominated alternative (fewer transfers, slightly slower).
    3. Corridor (L4 -> L5) — strictly dominated by L1->L2 on all 4 metrics.
    4. Corridor (L_LONG) — excessive detour exceeding max_duration_ratio=1.5.
    """
    nodes = [
        # Origin boarding nodes
        GraphNode("S_START__L1", "S_START", "Synth Start", "L1", "L1", "OP_A", 1),
        GraphNode("S_START__L3", "S_START", "Synth Start", "L3", "L3", "OP_A", 1),
        GraphNode("S_START__L4", "S_START", "Synth Start", "L4", "L4", "OP_A", 1),
        GraphNode("S_START__LLONG", "S_START", "Synth Start", "L_LONG", "LL", "OP_A", 1),
        # Corridor L1 -> L2 with two parallel transfer stations H1 and H2
        GraphNode("H1__L1", "S_H1", "Synth Hub 1", "L1", "L1", "OP_A", 2),
        GraphNode("H2__L1", "S_H2", "Synth Hub 2", "L1", "L1", "OP_A", 3),
        GraphNode("H1__L2", "S_H1", "Synth Hub 1", "L2", "L2", "OP_A", 1),
        GraphNode("H2__L2", "S_H2", "Synth Hub 2", "L2", "L2", "OP_A", 2),
        GraphNode("S_END__L2", "S_END", "Synth End", "L2", "L2", "OP_A", 3),
        # Corridor L3 (direct, 0 transfers, 520s vs 400s primary -> non-dominated)
        GraphNode("M3__L3", "S_M3", "Synth Direct Mid", "L3", "L3", "OP_A", 2),
        GraphNode("S_END__L3", "S_END", "Synth End", "L3", "L3", "OP_A", 3),
        # Corridor L4 -> L5 (strictly dominated: 500s > 400s, 1 transfer == 1, 200m > 100m walk, 4 stops > 3)
        GraphNode("D1__L4", "S_D1", "Synth Dom 1", "L4", "L4", "OP_A", 2),
        GraphNode("D2__L4", "S_D2", "Synth Dom 2", "L4", "L4", "OP_A", 3),
        GraphNode("D2__L5", "S_D2", "Synth Dom 2", "L5", "L5", "OP_A", 1),
        GraphNode("D3__L5", "S_D3", "Synth Dom 3", "L5", "L5", "OP_A", 2),
        GraphNode("S_END__L5", "S_END", "Synth End", "L5", "L5", "OP_A", 3),
        # Corridor L_LONG (excessive detour: 900s > 400s * 1.5 = 600s)
        GraphNode("S_END__LLONG", "S_END", "Synth End", "L_LONG", "LL", "OP_A", 2),
    ]

    edges = [
        # L1 -> L2 via H1 (100 + 100 + 100 + 100 = 400s, 3 stops, 100m walk)
        # L1 -> L2 via H2 (100 + 110 + 100 + 100 = 410s, 3 stops, 100m walk) — same corridor!
        GraphEdge("L1_A", "S_START__L1", "H1__L1", EdgeType.TRACK, 100, 1000, None, "L1", False, False, True, False),
        GraphEdge("L1_B", "H1__L1", "H2__L1", EdgeType.TRACK, 110, 1000, None, "L1", False, False, True, False),
        GraphEdge("L1_B_REV", "H2__L1", "H1__L1", EdgeType.TRACK, 110, 1000, None, "L1", False, False, True, False),
        GraphEdge("IC_H1", "H1__L1", "H1__L2", EdgeType.INTERCHANGE, 100, None, 100, None, True, False, True, False),
        GraphEdge("IC_H2", "H2__L1", "H2__L2", EdgeType.INTERCHANGE, 100, None, 100, None, True, False, True, False),
        GraphEdge("L2_A", "H1__L2", "H2__L2", EdgeType.TRACK, 100, 1000, None, "L2", False, False, True, False),
        GraphEdge("L2_B", "H2__L2", "S_END__L2", EdgeType.TRACK, 100, 1000, None, "L2", False, False, True, False),
        # L3 direct (520s, 0 transfers, 0m walk, 2 stops) — non-dominated!
        GraphEdge("L3_A", "S_START__L3", "M3__L3", EdgeType.TRACK, 260, 2000, None, "L3", False, False, True, False),
        GraphEdge("L3_B", "M3__L3", "S_END__L3", EdgeType.TRACK, 260, 2000, None, "L3", False, False, True, False),
        # L4 -> L5 strictly dominated by L1 -> L2 (500s, 1 transfer, 200m walk, 4 stops)
        GraphEdge("L4_A", "S_START__L4", "D1__L4", EdgeType.TRACK, 100, 1000, None, "L4", False, False, True, False),
        GraphEdge("L4_B", "D1__L4", "D2__L4", EdgeType.TRACK, 100, 1000, None, "L4", False, False, True, False),
        GraphEdge("IC_D2", "D2__L4", "D2__L5", EdgeType.INTERCHANGE, 100, None, 200, None, True, False, True, False),
        GraphEdge("L5_A", "D2__L5", "D3__L5", EdgeType.TRACK, 100, 1000, None, "L5", False, False, True, False),
        GraphEdge("L5_B", "D3__L5", "S_END__L5", EdgeType.TRACK, 100, 1000, None, "L5", False, False, True, False),
        # L_LONG excessive detour (900s, 0 transfers — pruned by max_duration_ratio=1.5 -> cap 600s)
        GraphEdge("LL_A", "S_START__LLONG", "S_END__LLONG", EdgeType.TRACK, 900, 8000, None, "L_LONG", False, False, True, False),
    ]

    return build_transit_graph(
        load_from_records(
            dataset_version_id="synth-alt-v1",
            source_checksum_sha256=SYNTH_CHECKSUM,
            verification_status="unverified",
            nodes=nodes,
            edges=edges,
            generated_at_utc="2026-12-06T00:00:00+00:00",
        )
    )


class TestAlternativeRouting(unittest.TestCase):
    def test_discovers_distinct_multi_corridor_alternatives_and_respects_preferences(self) -> None:
        graph = _build_three_way_preference_graph()

        # With max_duration_ratio=2.0, all 3 distinct corridors (420s, 600s, 720s) survive FASTEST
        res_fast = find_routes_with_alternatives(
            graph,
            AlternativeRouteRequest(
                "SYNTH_ST_START",
                "SYNTH_ST_END",
                preference=RoutePreference.FASTEST,
                max_alternatives=3,
                max_duration_ratio=2.0,
            ),
        )
        self.assertEqual(res_fast.primary_route.total_duration_sec, 420.0)
        self.assertEqual(len(res_fast.alternatives), 2)
        self.assertEqual(
            [alt.total_duration_sec for alt in res_fast.alternatives],
            [600.0, 720.0],
        )
        for route in (res_fast.primary_route, *res_fast.alternatives):
            _assert_no_physical_station_loops(self, route)

        # FEWEST_CHANGES picks 720s (1 transfer) as primary and 420s + 600s as alternatives
        res_fewest = find_routes_with_alternatives(
            graph,
            AlternativeRouteRequest(
                "SYNTH_ST_START",
                "SYNTH_ST_END",
                preference=RoutePreference.FEWEST_CHANGES,
                max_alternatives=3,
                max_duration_ratio=2.0,
            ),
        )
        self.assertEqual(res_fewest.primary_route.total_duration_sec, 720.0)
        self.assertEqual(len(res_fewest.alternatives), 2)
        self.assertEqual(res_fewest.alternatives[0].total_duration_sec, 420.0)

        # LEAST_WALK picks 600s (80m walk) as primary
        res_walk = find_routes_with_alternatives(
            graph,
            AlternativeRouteRequest(
                "SYNTH_ST_START",
                "SYNTH_ST_END",
                preference=RoutePreference.LEAST_WALK,
                max_alternatives=3,
                max_duration_ratio=2.0,
            ),
        )
        self.assertEqual(res_walk.primary_route.total_walk_distance_m, 80.0)
        self.assertGreaterEqual(len(res_walk.alternatives), 1)

    def test_corridor_deduplication_strict_dominance_and_detour_cap(self) -> None:
        graph = _build_parallel_interchange_and_detour_graph()

        response = find_routes_with_alternatives(
            graph,
            AlternativeRouteRequest(
                "S_START",
                "S_END",
                preference=RoutePreference.FASTEST,
                max_alternatives=3,
                max_duration_ratio=1.5,
            ),
        )

        # Primary: L1 -> L2 via H1 (400s)
        self.assertEqual(response.primary_route.total_duration_sec, 400.0)
        self.assertEqual(corridor_signature(response.primary_route), ("LINE:L1", "LINE:L2"))

        # Only L3 (520s, 0 transfers) should survive:
        # - L1->L2 via H2 (410s) pruned by corridor deduplication
        # - L4->L5 (500s) pruned by strict dominance
        # - L_LONG (900s) pruned by max_duration_ratio (900 > 400 * 1.5 = 600)
        self.assertEqual(len(response.alternatives), 1)
        self.assertEqual(corridor_signature(response.alternatives[0]), ("LINE:L3",))
        self.assertEqual(response.alternatives[0].total_duration_sec, 520.0)
        self.assertGreaterEqual(response.pruned_count, 3)
        self.assertGreaterEqual(response.candidate_count, 4)
        self.assertFalse(is_strictly_dominated(response.alternatives[0], response.primary_route))

    def test_filters_and_edge_cases(self) -> None:
        graph = _build_three_way_preference_graph()

        # Same origin & destination
        same = find_routes_with_alternatives(
            graph,
            AlternativeRouteRequest("SYNTH_ST_START", "SYNTH_ST_START"),
        )
        self.assertEqual(same.primary_route.total_duration_sec, 0.0)
        self.assertEqual(same.alternatives, ())

        # max_alternatives = 0
        zero_alt = find_routes_with_alternatives(
            graph,
            AlternativeRouteRequest("SYNTH_ST_START", "SYNTH_ST_END", max_alternatives=0),
        )
        self.assertEqual(zero_alt.alternatives, ())
        self.assertEqual(zero_alt.candidate_count, 0)

        # Disallowing walking transfers drops Path B (720s)
        no_walk = find_routes_with_alternatives(
            graph,
            AlternativeRouteRequest(
                "SYNTH_ST_START",
                "SYNTH_ST_END",
                preference=RoutePreference.FASTEST,
                max_alternatives=3,
                max_duration_ratio=2.0,
                allow_walking_transfers=False,
            ),
        )
        self.assertEqual(len(no_walk.alternatives), 1)
        self.assertEqual(no_walk.alternatives[0].total_duration_sec, 600.0)

        # Validation errors on request bounds
        with self.assertRaises(ValueError):
            AlternativeRouteRequest("A", "B", max_alternatives=-1)
        with self.assertRaises(ValueError):
            AlternativeRouteRequest("A", "B", max_duration_ratio=0.9)

        # Unknown station
        with self.assertRaises(StationNotFoundError):
            find_routes_with_alternatives(
                graph,
                AlternativeRouteRequest("NO_SUCH_STATION", "SYNTH_ST_END"),
            )

    def test_single_path_network_and_missing_metric_error(self) -> None:
        nodes = [
            GraphNode("N1", "ST1", "One", "L1", "L1", "OP1", 1),
            GraphNode("N2", "ST2", "Two", "L1", "L1", "OP1", 2),
        ]
        single_graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-single",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=nodes,
                edges=[GraphEdge("E1", "N1", "N2", EdgeType.TRACK, 120, 1000, None, "L1")],
            )
        )
        res = find_routes_with_alternatives(
            single_graph,
            AlternativeRouteRequest("ST1", "ST2", max_alternatives=3),
        )
        self.assertEqual(res.primary_route.total_duration_sec, 120.0)
        self.assertEqual(res.alternatives, ())

        bad_graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-bad",
                source_checksum_sha256=SYNTH_CHECKSUM,
                nodes=nodes,
                edges=[GraphEdge("E_BAD", "N1", "N2", EdgeType.TRACK, None, 1000, None, "L1")],
            )
        )
        with self.assertRaises(InvalidGraphMetricError):
            find_routes_with_alternatives(
                bad_graph,
                AlternativeRouteRequest("ST1", "ST2", max_alternatives=2),
            )

    def test_determinism_and_provenance(self) -> None:
        graph = _build_parallel_interchange_and_detour_graph()
        req = AlternativeRouteRequest("S_START", "S_END", max_alternatives=3, max_duration_ratio=1.5)
        r1 = find_routes_with_alternatives(graph, req)
        r2 = find_routes_with_alternatives(graph, req)
        self.assertEqual(r1, r2)
        self.assertEqual(r1.provenance, graph.metadata)


if __name__ == "__main__":
    unittest.main()
