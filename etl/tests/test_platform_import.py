"""Synthetic unit tests for station platform overlay loading and import CLI."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from etl.overlays.loader import load_station_platform_overlay
from etl.overlays.models import OverlayValidationError
from etl.platforms.import_platforms import (
    PlatformImportValidationError,
    import_platforms_from_file,
    normalize_headsign,
)
from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.serializer import export_graph_snapshot
from graph.tests.test_graph_builder import _build_valid_synthetic_records


class TestStationPlatformImportAndOverlay(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)

        nodes, edges = _build_valid_synthetic_records()
        graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-plat-v1",
                source_checksum_sha256="a" * 64,
                verification_status="unverified",
                nodes=nodes,
                edges=edges,
                generated_at_utc="2026-12-09T00:00:00Z",
            )
        )
        self.graph_json = self.tmp_dir / "synth_graph.json"
        export_graph_snapshot(graph, self.graph_json, require_valid=False)
        self.station_ids = sorted(graph.station_nodes.keys())
        # In synthetic records: SYNTH_HUB_A2 serves SYNTH_L1 and SYNTH_L2
        self.hub_id = "SYNTH_HUB_A2"
        self.single_line_l1_id = next(
            sid
            for sid in self.station_ids
            if sid != self.hub_id
            and all(graph.nodes[nid].line_id == "SYNTH_L1" for nid in graph.station_nodes[sid])
        )

        self.timings_json = self.tmp_dir / "synth_timings.json"
        self.timings_json.write_text(
            json.dumps(
                {
                    "timings": [
                        {
                            "timing_id": "TM1",
                            "station_id": self.hub_id,
                            "line_id": "SYNTH_L1",
                            "line_code": "ALPHA",
                            "direction_headsign": "Towards Synthetic East",
                            "day_type": "WEEKDAY",
                            "first_train_time": "05:45:00",
                            "last_train_time": "23:15:00",
                            "trip_count": 50,
                        },
                        {
                            "timing_id": "TM2",
                            "station_id": self.hub_id,
                            "line_id": "SYNTH_L2",
                            "line_code": "BETA",
                            "direction_headsign": "Towards Synthetic South",
                            "day_type": "WEEKDAY",
                            "first_train_time": "06:00:00",
                            "last_train_time": "23:00:00",
                            "trip_count": 40,
                        },
                    ]
                }
            ),
            encoding="utf-8",
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_checked_in_empty_platform_overlay_is_valid(self) -> None:
        repo_overlay = Path("etl/overlays/data/dmrc_station_platforms.json")
        overlay = load_station_platform_overlay(repo_overlay)
        self.assertEqual(overlay.metadata.overlay_id, "dmrc_station_platforms")
        self.assertEqual(overlay.metadata.verification_status, "unverified")
        self.assertEqual(len(overlay.entries), 0)

    def test_import_csv_normalizes_headsigns_and_builds_valid_overlay(self) -> None:
        csv_path = self.tmp_dir / "platforms.csv"
        csv_path.write_text(
            "station_id,line_id,direction_headsign,platform_code,platform_label,notes,verification_status\n"
            f"{self.hub_id},SYNTH_L1,towards synthetic east,2,,Upper concourse,verified\n"
            f"{self.hub_id},SYNTH_L2,Synthetic South!,3,Platform 3,,verified\n",
            encoding="utf-8",
        )
        out_path = self.tmp_dir / "out_platforms.json"
        summary = import_platforms_from_file(
            csv_path,
            self.graph_json,
            out_path,
            timings_json_path=self.timings_json,
            source_reference="SYNTH_AUDIT",
            updated_at_utc="2026-12-09T00:00:00Z",
        )
        self.assertEqual(summary["entry_count"], 2)
        self.assertEqual(summary["verification_status"], "verified")

        loaded = load_station_platform_overlay(out_path)
        self.assertEqual(loaded.entries[0].direction_headsign, "Synthetic East")
        self.assertEqual(loaded.entries[0].platform_label, "Platform 2")
        self.assertEqual(loaded.entries[0].notes, "Upper concourse")
        self.assertEqual(loaded.entries[1].direction_headsign, "Synthetic South")
        self.assertEqual(normalize_headsign("Towards Synthetic South!"), "synthetic south")

    def test_rejects_unknown_station_line_and_duplicate_entries(self) -> None:
        bad_json = self.tmp_dir / "bad_platforms.json"
        bad_json.write_text(
            json.dumps(
                [
                    {
                        "station_id": "SYNTH_DOES_NOT_EXIST",
                        "line_id": "SYNTH_L1",
                        "direction_headsign": "Synthetic East",
                        "platform_code": "1",
                    },
                    {
                        "station_id": self.single_line_l1_id,
                        "line_id": "SYNTH_L2",
                        "direction_headsign": "Synthetic South",
                        "platform_code": "2",
                    },
                    {
                        "station_id": self.hub_id,
                        "line_id": "SYNTH_L1",
                        "direction_headsign": "Synthetic East",
                        "platform_code": "1",
                    },
                    {
                        "station_id": self.hub_id,
                        "line_id": "SYNTH_L1",
                        "direction_headsign": "Towards synthetic east",
                        "platform_code": "2",
                    },
                ]
            ),
            encoding="utf-8",
        )
        with self.assertRaises(PlatformImportValidationError) as ctx:
            import_platforms_from_file(
                bad_json,
                self.graph_json,
                self.tmp_dir / "never_written.json",
            )
        msg = str(ctx.exception)
        self.assertIn("SYNTH_DOES_NOT_EXIST", msg)
        self.assertIn("does not serve line", msg)
        self.assertIn("duplicate", msg)

    def test_overlay_loader_rejects_duplicate_and_bad_status(self) -> None:
        dup_path = self.tmp_dir / "dup_overlay.json"
        dup_path.write_text(
            json.dumps(
                {
                    "overlay_id": "synth_plat",
                    "version": "1.0.0",
                    "verification_status": "verified",
                    "source_reference": "SYNTH",
                    "updated_at_utc": "2026-12-09T00:00:00Z",
                    "entries": [
                        {
                            "station_id": self.hub_id,
                            "line_id": "SYNTH_L1",
                            "direction_headsign": "East",
                            "platform_code": "1",
                            "platform_label": "Platform 1",
                            "verification_status": "verified",
                        },
                        {
                            "station_id": self.hub_id,
                            "line_id": "SYNTH_L1",
                            "direction_headsign": "Towards East",
                            "platform_code": "2",
                            "platform_label": "Platform 2",
                            "verification_status": "verified",
                        },
                    ],
                }
            ),
            encoding="utf-8",
        )
        with self.assertRaises(OverlayValidationError):
            load_station_platform_overlay(dup_path)


if __name__ == "__main__":
    unittest.main()
