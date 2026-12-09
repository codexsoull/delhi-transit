"""Synthetic unit tests for station platform overlay loading and import CLI."""

from __future__ import annotations

import csv
import json
import tempfile
import unittest
from pathlib import Path

from etl.overlays.loader import load_station_platform_overlay
from etl.overlays.models import OverlayValidationError
from etl.platforms.import_platforms import (
    TEMPLATE_CSV_COLUMNS,
    PlatformImportValidationError,
    export_platform_template,
    format_platform_label,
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

    def test_export_template_full_interchanges_and_partial_round_trip(self) -> None:
        # Extend timings with a duplicate Saturday row for hub + a non-interchange station row
        multi_day_timings = self.tmp_dir / "multi_day_timings.json"
        multi_day_timings.write_text(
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
                            "timing_id": "TM1_SAT",
                            "station_id": self.hub_id,
                            "line_id": "SYNTH_L1",
                            "line_code": "ALPHA",
                            "direction_headsign": "Synthetic East",
                            "day_type": "SATURDAY",
                            "first_train_time": "06:00:00",
                            "last_train_time": "23:00:00",
                            "trip_count": 40,
                        },
                        {
                            "timing_id": "TM2",
                            "station_id": self.hub_id,
                            "line_id": "SYNTH_L2",
                            "line_code": "BETA",
                            "direction_headsign": "Synthetic South",
                            "day_type": "WEEKDAY",
                            "first_train_time": "06:00:00",
                            "last_train_time": "23:00:00",
                            "trip_count": 40,
                        },
                        {
                            "timing_id": "TM3",
                            "station_id": self.single_line_l1_id,
                            "line_id": "SYNTH_L1",
                            "line_code": "ALPHA",
                            "direction_headsign": "Synthetic East",
                            "day_type": "WEEKDAY",
                            "first_train_time": "05:50:00",
                            "last_train_time": "23:10:00",
                            "trip_count": 45,
                        },
                    ]
                }
            ),
            encoding="utf-8",
        )

        # Pre-existing overlay to ensure re-exporting preserves verified entries
        existing_overlay = self.tmp_dir / "existing_overlay.json"
        existing_overlay.write_text(
            json.dumps(
                {
                    "overlay_id": "dmrc_station_platforms",
                    "version": "1.0.0",
                    "verification_status": "partial",
                    "source_reference": "SYNTH_PRIOR",
                    "updated_at_utc": "2026-12-09T00:00:00Z",
                    "entries": [
                        {
                            "station_id": self.hub_id,
                            "line_id": "SYNTH_L2",
                            "direction_headsign": "Synthetic South",
                            "platform_code": "4",
                            "platform_label": "Platform 4",
                            "notes": "Lower level",
                            "verification_status": "verified",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )

        all_csv = self.tmp_dir / "all_template.csv"
        all_summary = export_platform_template(
            self.graph_json,
            all_csv,
            timings_json_path=multi_day_timings,
            interchanges_only=False,
            existing_overlay_path=existing_overlay,
        )
        self.assertEqual(all_summary["interchange_station_count"], 1)
        self.assertEqual(all_summary["prefilled_count"], 1)

        raw_bytes = all_csv.read_bytes()
        self.assertTrue(raw_bytes.startswith(b"\xef\xbb\xbf"), "CSV includes UTF-8 BOM for Excel")

        with all_csv.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            self.assertEqual(tuple(reader.fieldnames or ()), TEMPLATE_CSV_COLUMNS)
            all_rows = list(reader)

        # Deduplicated across Weekday/Saturday timings
        dup_check = [
            r
            for r in all_rows
            if r["station_id"] == self.hub_id and r["line_id"] == "SYNTH_L1" and r["direction_headsign"] == "Synthetic East"
        ]
        self.assertEqual(len(dup_check), 1)
        # First rows are interchange rows, followed by non-interchange rows
        self.assertEqual(all_rows[0]["is_interchange"], "true")
        self.assertEqual(all_rows[-1]["is_interchange"], "false")

        # Verify pre-filled row preserved
        prefilled_rows = [
            r for r in all_rows if r["station_id"] == self.hub_id and r["line_id"] == "SYNTH_L2" and r["platform_code"] == "4"
        ]
        self.assertEqual(len(prefilled_rows), 1)
        self.assertEqual(prefilled_rows[0]["verification_status"], "verified")

        # Interchanges-only export
        ic_csv = self.tmp_dir / "ic_template.csv"
        ic_summary = export_platform_template(
            self.graph_json,
            ic_csv,
            timings_json_path=multi_day_timings,
            interchanges_only=True,
        )
        with ic_csv.open("r", encoding="utf-8-sig", newline="") as handle:
            ic_rows = list(csv.DictReader(handle))
        self.assertEqual(ic_summary["row_count"], len(ic_rows))
        self.assertGreater(len(ic_rows), 0)
        self.assertTrue(all(r["is_interchange"] == "true" for r in ic_rows))

        # Partially fill 2 rows (leave remaining blank), import cleanly with blank platform_label auto-formatted
        self.assertEqual(format_platform_label("2"), "Platform 2")
        self.assertEqual(format_platform_label("1 & 2"), "Platforms 1 & 2")

        for r in all_rows:
            if r["station_id"] == self.hub_id and r["line_id"] == "SYNTH_L1" and r["direction_headsign"] == "Synthetic East":
                r["platform_code"] = "1 & 2"
                r["verification_status"] = "verified"

        partial_csv = self.tmp_dir / "partial_filled.csv"
        with partial_csv.open("w", encoding="utf-8-sig", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(TEMPLATE_CSV_COLUMNS))
            writer.writeheader()
            writer.writerows(all_rows)

        out_overlay = self.tmp_dir / "partial_overlay.json"
        imp_summary = import_platforms_from_file(
            partial_csv,
            self.graph_json,
            out_overlay,
            timings_json_path=multi_day_timings,
            skip_empty=True,
        )
        self.assertEqual(imp_summary["entry_count"], 2)
        self.assertEqual(imp_summary["skipped_empty_count"], len(all_rows) - 2)

        loaded = load_station_platform_overlay(out_overlay)
        dual = next(
            e for e in loaded.entries if e.station_id == self.hub_id and e.line_id == "SYNTH_L1"
        )
        self.assertEqual(dual.platform_label, "Platforms 1 & 2")

        # Strict mode (--fail-on-empty / skip_empty=False) rejects blank rows
        with self.assertRaises(PlatformImportValidationError):
            import_platforms_from_file(
                partial_csv,
                self.graph_json,
                self.tmp_dir / "should_fail.json",
                skip_empty=False,
            )


if __name__ == "__main__":
    unittest.main()
