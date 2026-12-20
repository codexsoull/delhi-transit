"""Synthetic unit tests for Milestone 13B reproducible snapshot release packager."""

from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.serializer import export_graph_snapshot
from graph.tests.test_graph_builder import _build_valid_synthetic_records
from snapshots.models import SNAPSHOT_SCHEMA_VERSION, SnapshotBuildError
from snapshots.release import build_release_bundle
from snapshots.verifier import verify_sqlite_snapshot


class TestSnapshotReleasePipeline(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)

        nodes, edges = _build_valid_synthetic_records()
        graph = build_transit_graph(
            load_from_records(
                dataset_version_id="synth-release-v1",
                source_checksum_sha256="e" * 64,
                verification_status="unverified",
                nodes=nodes,
                edges=edges,
                generated_at_utc="2026-12-06T12:00:00Z",
            )
        )
        self.station_ids = sorted(graph.station_nodes.keys())
        self.graph_json = self.tmp_dir / "synth_graph.json"
        export_graph_snapshot(graph, self.graph_json, require_valid=False)

        self.supp_json = self.tmp_dir / "synth_supp.json"
        self.supp_json.write_text(
            json.dumps(
                {
                    "matched_gates": [
                        {
                            "gate_id": f"{self.station_ids[0]}__row_2",
                            "station_id": self.station_ids[0],
                            "gate_name": "Gate No. 1",
                            "landmark": "Synth North Gate",
                            "latitude": 28.6105,
                            "longitude": 77.2105,
                            "is_accessible": True,
                        }
                    ],
                    "matched_facilities": [
                        {
                            "station_id": self.station_ids[0],
                            "has_parking": True,
                            "parking_details": "Near Gate 1 | car:25",
                            "raw_attributes_json": "{\"toilet\":\"1\"}",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )

        self.alias_json = self.tmp_dir / "synth_aliases.json"
        self.alias_json.write_text(
            json.dumps(
                {
                    "overlay_id": "SYNTH_REL_ALIASES",
                    "overlay_version": "1.0.0",
                    "source_name": "SYNTH_AUDIT",
                    "verification_status": "unverified",
                    "entries": [
                        {
                            "raw_alias": "Synth Station Alt",
                            "canonical_station_id": self.station_ids[0],
                            "source_reference": "SYNTH_ROW_1",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )

        self.platform_json = self.tmp_dir / "synth_platforms.json"
        self.platform_json.write_text(
            json.dumps(
                {
                    "overlay_id": "synth_platforms",
                    "version": "1.0.0",
                    "verification_status": "verified",
                    "source_reference": "SYNTH_AUDIT",
                    "updated_at_utc": "2026-12-09T00:00:00Z",
                    "entries": [
                        {
                            "station_id": "SYNTH_HUB_A2",
                            "line_id": "SYNTH_L1",
                            "direction_headsign": "Synthetic East",
                            "platform_code": "1",
                            "platform_label": "Platform 1",
                            "notes": None,
                            "verification_status": "verified",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_end_to_end_release_bundle_and_checksums(self) -> None:
        out_dir = self.tmp_dir / "release_out"
        summary = build_release_bundle(
            graph_json_path=self.graph_json,
            release_tag="v0.1.0-synth.1",
            output_dir=out_dir,
            supplementary_json_path=self.supp_json,
            alias_overlay_path=self.alias_json,
            platform_overlay_path=self.platform_json,
            snapshot_url_base="https://releases.example.org/delhi-transit/v0.1.0-synth.1/",
            compiled_at_utc="2026-12-06T12:00:00Z",
        )

        sqlite_path = out_dir / "delhi_transit_v0.1.0-synth.1.sqlite"
        manifest_path = out_dir / "delhi_transit_v0.1.0-synth.1.manifest.json"
        sums_path = out_dir / "SHA256SUMS.txt"
        summary_path = out_dir / "release_summary.json"

        self.assertTrue(sqlite_path.is_file())
        self.assertTrue(manifest_path.is_file())
        self.assertTrue(sums_path.is_file())
        self.assertTrue(summary_path.is_file())

        self.assertTrue(summary["verification_passed"])
        self.assertEqual(summary["schema_version"], SNAPSHOT_SCHEMA_VERSION)
        self.assertEqual(summary["verification_status"], "unverified")
        self.assertEqual(
            summary["snapshot_url"],
            "https://releases.example.org/delhi-transit/v0.1.0-synth.1/delhi_transit_v0.1.0-synth.1.sqlite",
        )
        self.assertEqual(summary["table_counts"]["station_gates"], 1)
        # Schema 1.5.0 maps legacy parking + toilet="1" into PARKING & WASHROOM rows.
        self.assertEqual(summary["table_counts"]["station_facilities"], 2)
        self.assertEqual(summary["table_counts"]["station_aliases"], 1)
        self.assertEqual(summary["table_counts"]["station_platforms"], 1)

        # Verify manifest JSON includes snapshot_url and passes verify_sqlite_snapshot
        manifest_doc = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.assertEqual(manifest_doc["snapshot_url"], summary["snapshot_url"])
        report = verify_sqlite_snapshot(sqlite_path, manifest_path)
        self.assertTrue(report.is_valid, f"Unexpected errors: {report.errors}")

        # Verify closed .sqlite file on disk matches manifest size, SHA-256, and leaves no WAL/SHM/tmp files
        sqlite_bytes = sqlite_path.read_bytes()
        actual_sqlite_sha = hashlib.sha256(sqlite_bytes).hexdigest()
        actual_manifest_sha = hashlib.sha256(manifest_path.read_bytes()).hexdigest()
        self.assertEqual(manifest_doc["sqlite_size_bytes"], len(sqlite_bytes))
        self.assertEqual(manifest_doc["sqlite_sha256"], actual_sqlite_sha)
        sums_lines = sums_path.read_text(encoding="utf-8").strip().splitlines()
        self.assertEqual(len(sums_lines), 2)
        self.assertIn(f"{actual_manifest_sha}  {manifest_path.name}", sums_lines)
        self.assertIn(f"{actual_sqlite_sha}  {sqlite_path.name}", sums_lines)
        leftover_names = [
            p.name
            for p in out_dir.iterdir()
            if p.name.endswith(("-wal", "-shm", "-journal", ".tmp")) or p.name.startswith(".")
        ]
        self.assertEqual(leftover_names, [])

    def test_rejects_unsafe_release_tag_and_non_https_url_base(self) -> None:
        with self.assertRaises(SnapshotBuildError):
            build_release_bundle(
                graph_json_path=self.graph_json,
                release_tag="../escape",
                output_dir=self.tmp_dir / "bad_tag",
            )

        with self.assertRaises(SnapshotBuildError):
            build_release_bundle(
                graph_json_path=self.graph_json,
                release_tag="v0.1.0-synth.2",
                output_dir=self.tmp_dir / "bad_url",
                snapshot_url_base="http://192.168.1.10:8080/releases",
            )

    def test_dataset_version_id_override_in_release_bundle(self) -> None:
        out_dir = self.tmp_dir / "release_prod"
        summary = build_release_bundle(
            graph_json_path=self.graph_json,
            release_tag="v1.0.0",
            dataset_version_id="synth_prod_v1.0.0",
            output_dir=out_dir,
        )
        self.assertEqual(summary["dataset_version_id"], "synth_prod_v1.0.0")
        manifest_doc = json.loads(
            (out_dir / "delhi_transit_v1.0.0.manifest.json").read_text(encoding="utf-8")
        )
        self.assertEqual(manifest_doc["dataset_version_id"], "synth_prod_v1.0.0")


if __name__ == "__main__":
    unittest.main()
