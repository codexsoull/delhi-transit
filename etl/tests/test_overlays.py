"""Synthetic unit tests for Milestone 11C audited interchange & station alias overlays.

Strictly uses synthetic (`SYNTH_*`) fixtures in `tempfile.TemporaryDirectory`.
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from etl.overlays.applier import apply_interchange_overlay
from etl.overlays.loader import (
    load_interchange_overlay,
    load_station_alias_overlay,
)
from etl.overlays.models import OverlayValidationError
from etl.supplementary.models import ReconciliationStatus
from etl.supplementary.reconciler import CanonicalStationRef, StationReconciler
from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.models import EdgeType, GraphEdge, GraphNode, TransitGraph
from routing.engine import find_route
from routing.models import InvalidGraphMetricError, RoutePreference, RouteRequest


def _build_unroutable_interchange_graph(*, verification_status: str = "verified") -> TransitGraph:
    """Builds a synthetic 2-line graph whose INTERCHANGE edges have duration_sec=None."""
    nodes = [
        GraphNode("SYNTH_N_A1", "SYNTH_STN_A", "Synth Alpha", "SYNTH_L1", "RED", "SYNTH_OP", 1, 28.61, 77.21),
        GraphNode("SYNTH_N_X1", "SYNTH_STN_X", "Synth Hub", "SYNTH_L1", "RED", "SYNTH_OP", 2, 28.62, 77.22),
        GraphNode("SYNTH_N_X2", "SYNTH_STN_X", "Synth Hub", "SYNTH_L2", "BLUE", "SYNTH_OP", 1, 28.62, 77.22),
        GraphNode("SYNTH_N_B2", "SYNTH_STN_B", "Synth Beta", "SYNTH_L2", "BLUE", "SYNTH_OP", 2, 28.63, 77.23),
        # Second interchange left uncovered by overlay to prove unmatched edges stay None
        GraphNode("SYNTH_N_B3", "SYNTH_STN_B", "Synth Beta", "SYNTH_L3", "GREEN", "SYNTH_OP", 1, 28.63, 77.23),
    ]
    edges = [
        GraphEdge("E_T1", "SYNTH_N_A1", "SYNTH_N_X1", EdgeType.TRACK, 120.0, 1000.0, None, "SYNTH_L1", False, False, True, False),
        GraphEdge("E_T2", "SYNTH_N_X2", "SYNTH_N_B2", EdgeType.TRACK, 150.0, 1200.0, None, "SYNTH_L2", False, False, True, False),
        GraphEdge("E_X_FWD", "SYNTH_N_X1", "SYNTH_N_X2", EdgeType.INTERCHANGE, None, None, None, None, True, False, True, False),
        GraphEdge("E_X_REV", "SYNTH_N_X2", "SYNTH_N_X1", EdgeType.INTERCHANGE, None, None, None, None, True, False, True, False),
        GraphEdge("E_UNCOVERED", "SYNTH_N_B2", "SYNTH_N_B3", EdgeType.INTERCHANGE, None, None, None, None, True, False, True, False),
    ]
    raw = load_from_records(
        nodes=nodes,
        edges=edges,
        dataset_version_id="SYNTH_V11C",
        source_checksum_sha256="a" * 64,
        verification_status=verification_status,
        operator_ids=("SYNTH_OP",),
        generated_at_utc="2026-12-06T12:00:00Z",
    )
    return build_transit_graph(raw)


class TestAuditedOverlays(unittest.TestCase):
    def test_interchange_overlay_validation_and_checksum(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "valid_interchange.json"
            payload = {
                "overlay_id": "SYNTH_XFER_OVL",
                "overlay_version": "1.0.0",
                "source_name": "SYNTH_AUDIT",
                "verification_status": "unverified",
                "entries": [
                    {
                        "station_id": "SYNTH_STN_X",
                        "from_line_id": "SYNTH_L1",
                        "to_line_id": "SYNTH_L2",
                        "duration_sec": 180,
                        "walk_distance_m": 120,
                        "is_paid_area": True,
                        "requires_new_ticket": False,
                        "bidirectional": True,
                        "source_reference": "SYNTH_SURVEY_01",
                    }
                ],
            }
            p.write_text(json.dumps(payload), encoding="utf-8")

            ovl1 = load_interchange_overlay(p)
            ovl2 = load_interchange_overlay(p)
            self.assertEqual(len(ovl1.metadata.checksum_sha256), 64)
            self.assertEqual(ovl1.metadata.checksum_sha256, ovl2.metadata.checksum_sha256)

            # Reject non-positive duration_sec
            bad_dur = Path(tmp) / "bad_dur.json"
            bad_payload = json.loads(json.dumps(payload))
            bad_payload["entries"][0]["duration_sec"] = 0
            bad_dur.write_text(json.dumps(bad_payload), encoding="utf-8")
            with self.assertRaises(OverlayValidationError):
                load_interchange_overlay(bad_dur)

            # Reject duplicate directed keys (bidirectional collision)
            bad_dup = Path(tmp) / "bad_dup.json"
            dup_payload = json.loads(json.dumps(payload))
            dup_payload["entries"].append(
                {
                    "station_id": "SYNTH_STN_X",
                    "from_line_id": "SYNTH_L2",
                    "to_line_id": "SYNTH_L1",
                    "duration_sec": 200,
                    "walk_distance_m": 130,
                    "bidirectional": False,
                    "source_reference": "SYNTH_SURVEY_02",
                }
            )
            bad_dup.write_text(json.dumps(dup_payload), encoding="utf-8")
            with self.assertRaises(OverlayValidationError):
                load_interchange_overlay(bad_dup)

            # Reject missing source_reference
            bad_ref = Path(tmp) / "bad_ref.json"
            ref_payload = json.loads(json.dumps(payload))
            ref_payload["entries"][0]["source_reference"] = ""
            bad_ref.write_text(json.dumps(ref_payload), encoding="utf-8")
            with self.assertRaises(OverlayValidationError):
                load_interchange_overlay(bad_ref)

    def test_apply_interchange_overlay_unlocks_routing_and_downgrades_provenance(self) -> None:
        base_graph = _build_unroutable_interchange_graph(verification_status="verified")

        # Before overlay: cross-line routing fails honestly due to None duration_sec
        with self.assertRaises(InvalidGraphMetricError):
            find_route(
                base_graph,
                RouteRequest("SYNTH_STN_A", "SYNTH_STN_B", RoutePreference.FASTEST),
            )

        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "unverified_overlay.json"
            p.write_text(
                json.dumps(
                    {
                        "overlay_id": "SYNTH_DEV_XFER",
                        "overlay_version": "0.1.0",
                        "source_name": "SYNTH_DEV_ESTIMATE",
                        "verification_status": "unverified",
                        "entries": [
                            {
                                "station_id": "SYNTH_STN_X",
                                "from_line_id": "SYNTH_L1",
                                "to_line_id": "SYNTH_L2",
                                "duration_sec": 180,
                                "walk_distance_m": 120,
                                "is_paid_area": True,
                                "requires_new_ticket": False,
                                "bidirectional": True,
                                "source_reference": "SYNTH_ESTIMATE_01",
                            },
                            {
                                "station_id": "SYNTH_STN_MISSING",
                                "from_line_id": "SYNTH_L1",
                                "to_line_id": "SYNTH_L2",
                                "duration_sec": 90,
                                "walk_distance_m": 50,
                                "source_reference": "SYNTH_UNUSED",
                            },
                        ],
                    }
                ),
                encoding="utf-8",
            )
            overlay = load_interchange_overlay(p)

        updated_graph, report = apply_interchange_overlay(base_graph, overlay)

        # Bidirectional entry matched both E_X_FWD and E_X_REV
        self.assertEqual(report.matched_edge_count, 2)
        self.assertEqual(
            report.unmatched_overlay_entries,
            ("SYNTH_STN_MISSING:SYNTH_L1->SYNTH_L2",),
        )
        # E_UNCOVERED remains None (never defaulted)
        self.assertEqual(report.remaining_missing_duration_edges, 1)
        # Honest provenance downgrade: verified graph + unverified overlay -> unverified
        self.assertEqual(report.resulting_verification_status, "unverified")
        self.assertEqual(updated_graph.metadata.verification_status, "unverified")
        self.assertNotEqual(
            updated_graph.metadata.graph_checksum_sha256,
            base_graph.metadata.graph_checksum_sha256,
        )

        # Cross-line routing now succeeds deterministically
        route = find_route(
            updated_graph,
            RouteRequest("SYNTH_STN_A", "SYNTH_STN_B", RoutePreference.FASTEST),
        )
        self.assertEqual(route.total_duration_sec, 450.0)  # 120 + 180 + 150
        self.assertEqual(route.interchange_count, 1)
        self.assertEqual(route.total_walk_distance_m, 120.0)

    def test_station_alias_overlay_conflict_rejection_and_reconciliation(self) -> None:
        canonical = (
            CanonicalStationRef("SYNTH_STN_A", "Synth Alpha Sector 18", "SYNTH_OP"),
            CanonicalStationRef("SYNTH_STN_B", "Synth Beta", "SYNTH_OP"),
        )

        with tempfile.TemporaryDirectory() as tmp:
            # Valid alias overlay resolves previously UNMATCHED spelling drift
            valid_path = Path(tmp) / "aliases.json"
            valid_path.write_text(
                json.dumps(
                    {
                        "overlay_id": "SYNTH_ALIAS_OVL",
                        "overlay_version": "1.0.0",
                        "source_name": "SYNTH_CURATION",
                        "verification_status": "verified",
                        "entries": [
                            {
                                "raw_alias": "Synth Alfa Sec18",
                                "canonical_station_id": "SYNTH_STN_A",
                                "source_reference": "SYNTH_AUDIT_01",
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            alias_overlay = load_station_alias_overlay(valid_path)

            plain_reconciler = StationReconciler(canonical)
            status_before, _, _ = plain_reconciler.reconcile_name("Synth Alfa Sec18")
            self.assertEqual(status_before, ReconciliationStatus.UNMATCHED)

            aliased_reconciler = StationReconciler(canonical, alias_overlay=alias_overlay)
            status_after, ref_after, note_after = aliased_reconciler.reconcile_name(
                "Synth Alfa Sec18"
            )
            self.assertEqual(status_after, ReconciliationStatus.MATCHED)
            self.assertEqual(ref_after.station_id if ref_after else None, "SYNTH_STN_A")
            self.assertEqual(note_after, "matched_via_audited_alias")

            # Conflicting alias mapping must raise OverlayValidationError
            conflict_path = Path(tmp) / "conflict_aliases.json"
            conflict_path.write_text(
                json.dumps(
                    {
                        "overlay_id": "SYNTH_ALIAS_CONFLICT",
                        "overlay_version": "1.0.0",
                        "source_name": "SYNTH_CURATION",
                        "verification_status": "unverified",
                        "entries": [
                            {
                                "raw_alias": "Synth Hub",
                                "canonical_station_id": "SYNTH_STN_A",
                                "source_reference": "SYNTH_1",
                            },
                            {
                                "raw_alias": "synth-hub",
                                "canonical_station_id": "SYNTH_STN_B",
                                "source_reference": "SYNTH_2",
                            },
                        ],
                    }
                ),
                encoding="utf-8",
            )
            with self.assertRaises(OverlayValidationError):
                load_station_alias_overlay(conflict_path)

    def test_interchange_scaffold_extract_audit_and_emit(self) -> None:
        from etl.overlays.scaffold import (
            audit_interchange_overlay,
            emit_interchange_template,
            extract_interchange_pairs,
        )

        graph = _build_unroutable_interchange_graph()
        pairs = extract_interchange_pairs(graph, only_missing_duration=True)
        self.assertEqual(len(pairs), 2)
        self.assertEqual(pairs[0].station_id, "SYNTH_STN_B")
        self.assertEqual(pairs[0].from_line_id, "SYNTH_L2")
        self.assertEqual(pairs[0].to_line_id, "SYNTH_L3")
        self.assertEqual(pairs[0].missing_duration_edge_count, 1)
        self.assertEqual(pairs[1].station_id, "SYNTH_STN_X")
        self.assertEqual(pairs[1].from_line_id, "SYNTH_L1")
        self.assertEqual(pairs[1].to_line_id, "SYNTH_L2")
        self.assertEqual(pairs[1].missing_duration_edge_count, 2)

        with tempfile.TemporaryDirectory() as tmp:
            template_path = Path(tmp) / "synth_template.json"
            payload = emit_interchange_template(
                graph,
                template_path,
                overlay_id="SYNTH_SCAFFOLD_V1",
                default_duration_sec=180,
                default_walk_distance_m=150,
            )
            self.assertEqual(payload["verification_status"], "unverified")
            self.assertEqual(len(payload["entries"]), 2)

            overlay = load_interchange_overlay(template_path)
            report = audit_interchange_overlay(graph, overlay)
            self.assertEqual(report.total_interchange_pairs, 2)
            self.assertEqual(report.covered_pairs, 2)
            self.assertEqual(report.coverage_pct, 100.0)
            self.assertEqual(report.missing_pairs, ())
            self.assertEqual(report.stale_overlay_entries, ())

            # Audit with a stale overlay entry that does not exist in the graph
            stale_path = Path(tmp) / "synth_stale.json"
            stale_path.write_text(
                json.dumps(
                    {
                        "overlay_id": "SYNTH_STALE_V1",
                        "overlay_version": "1.0.0",
                        "source_name": "SYNTH_SOURCE",
                        "verification_status": "unverified",
                        "entries": [
                            {
                                "station_id": "SYNTH_GHOST",
                                "from_line_id": "SYNTH_L1",
                                "to_line_id": "SYNTH_L2",
                                "duration_sec": 120,
                                "walk_distance_m": 100,
                                "is_paid_area": True,
                                "requires_new_ticket": False,
                                "bidirectional": True,
                                "source_reference": "SYNTH_REF",
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            stale_overlay = load_interchange_overlay(stale_path)
            stale_report = audit_interchange_overlay(graph, stale_overlay)
            self.assertEqual(stale_report.covered_pairs, 0)
            self.assertEqual(stale_report.coverage_pct, 0.0)
            self.assertEqual(len(stale_report.missing_pairs), 2)
            self.assertEqual(
                stale_report.stale_overlay_entries,
                ("SYNTH_GHOST:SYNTH_L1->SYNTH_L2",),
            )

    def test_committed_dmrc_dev_interchange_baseline_is_valid_and_unverified(self) -> None:
        baseline_path = (
            Path(__file__).resolve().parents[1]
            / "overlays"
            / "data"
            / "dmrc_interchanges_dev_baseline.json"
        )
        overlay = load_interchange_overlay(baseline_path)
        self.assertEqual(overlay.metadata.overlay_id, "dmrc_interchanges_dev_baseline_v1")
        self.assertEqual(overlay.metadata.verification_status, "unverified")
        self.assertGreaterEqual(len(overlay.entries), 20)
        for entry in overlay.entries:
            self.assertGreater(entry.duration_sec, 0)

    def test_phase4_patcher_renames_aliases_and_timings_are_idempotent(self) -> None:
        from etl.overlays.phase4_patcher import (
            apply_phase4_and_renames_to_graph,
            load_structured_aliases,
            merge_phase4_timings,
        )

        base_graph = _build_unroutable_interchange_graph()
        with tempfile.TemporaryDirectory() as tmp:
            p4_path = Path(tmp) / "p4.json"
            p4_path.write_text(
                json.dumps(
                    {
                        "new_stations": [
                            {
                                "station_id": "SYNTH_EXT",
                                "station_name": "Synth Extension",
                                "latitude": 28.65,
                                "longitude": 77.25,
                                "operator_id": "SYNTH_OP",
                            }
                        ],
                        "new_boarding_nodes": [
                            {
                                "node_id": "SYNTH_L1__SYNTH_STN_X",
                                "station_id": "SYNTH_STN_X",
                                "line_id": "SYNTH_L1",
                                "line_code": "RED",
                                "operator_id": "SYNTH_OP",
                                "sequence_order": 98,
                            },
                            {
                                "node_id": "SYNTH_L1__SYNTH_EXT",
                                "station_id": "SYNTH_EXT",
                                "line_id": "SYNTH_L1",
                                "line_code": "RED",
                                "operator_id": "SYNTH_OP",
                                "sequence_order": 99,
                            }
                        ],
                        "track_edges": [
                            {
                                "line_id": "SYNTH_L1",
                                "from_station_id": "SYNTH_STN_X",
                                "to_station_id": "SYNTH_EXT",
                                "duration_sec": 180,
                            }
                        ],
                        "interchange_edges": [],
                        "timings": [
                            {
                                "station_id": "SYNTH_EXT",
                                "line_id": "SYNTH_L1",
                                "line_code": "L1",
                                "direction_headsign": "Synth Hub",
                                "weekday_first": "06:00:00",
                                "weekday_last": "23:00:00",
                                "weekday_trips": 120,
                                "sunday_first": "07:00:00",
                                "sunday_trips": 100,
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            ren_path = Path(tmp) / "renames.json"
            ren_path.write_text(
                json.dumps(
                    {
                        "renames": [
                            {"station_id": "SYNTH_STN_X", "new_name": "Synth Renamed Hub"}
                        ],
                        "aliases": [
                            {
                                "station_id": "SYNTH_STN_X",
                                "alias_name": "Old Synth Hub",
                                "alias_type": "FORMER_NAME",
                                "is_primary_former_name": True,
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )

            patched_once = apply_phase4_and_renames_to_graph(
                base_graph, phase4_path=p4_path, renames_path=ren_path
            )
            patched_twice = apply_phase4_and_renames_to_graph(
                patched_once, phase4_path=p4_path, renames_path=ren_path
            )
            self.assertEqual(
                patched_once.metadata.graph_checksum_sha256,
                patched_twice.metadata.graph_checksum_sha256,
            )
            self.assertEqual(
                patched_once.nodes["SYNTH_L1__SYNTH_STN_X"].station_name,
                "Synth Renamed Hub",
            )
            self.assertIn("SYNTH_EXT", patched_once.station_nodes)

            aliases = load_structured_aliases(
                known_stations=set(patched_once.station_nodes.keys()),
                renames_path=ren_path,
            )
            self.assertEqual(len(aliases), 1)
            self.assertEqual(aliases[0].alias_type, "FORMER_NAME")
            self.assertTrue(aliases[0].is_primary_former_name)

            timings = merge_phase4_timings(
                (), p4_path, set(patched_once.station_nodes.keys())
            )
            self.assertEqual(
                sorted(t.day_type for t in timings),
                ["SATURDAY", "SUNDAY", "WEEKDAY"],
            )


if __name__ == "__main__":
    unittest.main()
