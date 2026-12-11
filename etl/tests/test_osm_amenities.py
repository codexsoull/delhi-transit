"""Mocked unit tests for OSM Overpass (ODbL) station food court & amenity enrichment."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from etl.amenities.fetch_osm_amenities import (
    OSM_ATTRIBUTION,
    build_station_amenities_overlay,
    classify_osm_elements_for_stations,
    load_station_coords_from_graph,
)
from etl.overlays.loader import load_station_amenity_overlay
from etl.overlays.models import OverlayValidationError


def _write_synth_graph(path: Path) -> None:
    payload = {
        "nodes": [
            {
                "node_id": "L1__S1",
                "station_id": "S1",
                "station_name": "Nehru Place",
                "line_id": "DMRC_VIOLET",
                "line_code": "VIOLET",
                "operator_id": "DMRC",
                "sequence_order": 1,
                "latitude": 28.5515,
                "longitude": 77.2516,
            },
            {
                "node_id": "L2__S2",
                "station_id": "S2",
                "station_name": "Quiet Station",
                "line_id": "DMRC_BLUE",
                "line_code": "BLUE",
                "operator_id": "DMRC",
                "sequence_order": 2,
                "latitude": 28.6100,
                "longitude": 77.2300,
            },
            {
                "node_id": "L2__S3",
                "station_id": "S3",
                "station_name": "Empty Station",
                "line_id": "DMRC_BLUE",
                "line_code": "BLUE",
                "operator_id": "DMRC",
                "sequence_order": 3,
                "latitude": 28.7000,
                "longitude": 77.3000,
            },
        ]
    }
    path.write_text(json.dumps(payload), encoding="utf-8")


class TestOsmStationAmenities(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)
        self.graph_json = self.tmp_dir / "synth_graph.json"
        _write_synth_graph(self.graph_json)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_radius_filtering_curated_merge_and_null_semantics(self) -> None:
        stations = load_station_coords_from_graph(self.graph_json)
        self.assertEqual(len(stations), 3)

        # S2 is at (28.6100, 77.2300):
        # ~55m north (+0.0005 deg) -> toilets (within 120m -> has_washroom=True)
        # ~165m north (+0.0015 deg) -> atm (outside 120m -> must stay None), cafe (within 220m -> has_snack_shops=True)
        # ~400m north (+0.0036 deg) -> food_court (outside 220m -> ignored)
        mock_elements = [
            {
                "type": "node",
                "id": 1001,
                "lat": 28.6105,
                "lon": 77.2300,
                "tags": {"amenity": "toilets"},
            },
            {
                "type": "node",
                "id": 1002,
                "lat": 28.6115,
                "lon": 77.2300,
                "tags": {"amenity": "atm"},
            },
            {
                "type": "way",
                "id": 1003,
                "center": {"lat": 28.6115, "lon": 77.2300},
                "tags": {"amenity": "cafe", "name": "Metro Cafe"},
            },
            {
                "type": "node",
                "id": 1004,
                "lat": 28.6136,
                "lon": 77.2300,
                "tags": {"amenity": "food_court", "name": "Far Mall"},
            },
        ]

        entries = classify_osm_elements_for_stations(
            stations,
            mock_elements,
            verified_date_iso="2026-12-11",
        )
        by_station = {e["station_id"]: e for e in entries}

        # Curated Nehru Place hub merged even with no S1 OSM elements
        self.assertIn("S1", by_station)
        self.assertEqual(by_station["S1"]["retail_hub_name"], "Epicuria Food Mall")
        self.assertIs(by_station["S1"]["has_food_court"], True)
        self.assertEqual(by_station["S1"]["area_access"], "unpaid")
        self.assertIsNone(by_station["S1"]["has_atm"])  # never False when absent

        # S2 honours 120m vs 220m radii and leaves missing amenities as None
        self.assertIn("S2", by_station)
        self.assertIs(by_station["S2"]["has_washroom"], True)
        self.assertIs(by_station["S2"]["has_snack_shops"], True)
        self.assertIsNone(by_station["S2"]["has_atm"])
        self.assertIsNone(by_station["S2"]["has_food_court"])
        self.assertEqual(by_station["S2"]["source_attribution"], OSM_ATTRIBUTION)

        # S3 has zero nearby amenities and zero curated hub -> omitted cleanly
        self.assertNotIn("S3", by_station)

        out_json = self.tmp_dir / "station_amenities.json"
        summary = build_station_amenities_overlay(
            self.graph_json,
            out_json,
            elements_override=mock_elements,
            verified_date_iso="2026-12-11",
            updated_at_utc="2026-12-11T00:00:00Z",
        )
        self.assertEqual(summary["covered_stations"], 2)

        overlay = load_station_amenity_overlay(out_json)
        self.assertEqual(overlay.metadata.overlay_id, "station_amenities_retail")
        self.assertEqual(len(overlay.entries), 2)

    def test_overlay_loader_rejects_duplicate_stations_and_bad_access(self) -> None:
        bad_path = self.tmp_dir / "bad_amenities.json"
        bad_path.write_text(
            json.dumps(
                {
                    "overlay_id": "station_amenities_retail",
                    "version": "1.0.0",
                    "verification_status": "partial",
                    "source_reference": "OSM",
                    "updated_at_utc": "2026-12-11T00:00:00Z",
                    "entries": [
                        {
                            "station_id": "S1",
                            "has_washroom": True,
                            "area_access": "unknown",
                            "source_attribution": OSM_ATTRIBUTION,
                        },
                        {
                            "station_id": "S1",
                            "has_atm": True,
                            "area_access": "unknown",
                            "source_attribution": OSM_ATTRIBUTION,
                        },
                    ],
                }
            ),
            encoding="utf-8",
        )
        with self.assertRaises(OverlayValidationError):
            load_station_amenity_overlay(bad_path)

        bad_access_path = self.tmp_dir / "bad_access.json"
        bad_access_path.write_text(
            json.dumps(
                {
                    "overlay_id": "station_amenities_retail",
                    "version": "1.0.0",
                    "verification_status": "partial",
                    "source_reference": "OSM",
                    "updated_at_utc": "2026-12-11T00:00:00Z",
                    "entries": [
                        {
                            "station_id": "S1",
                            "area_access": "restricted",
                            "source_attribution": OSM_ATTRIBUTION,
                        },
                    ],
                }
            ),
            encoding="utf-8",
        )
        with self.assertRaises(OverlayValidationError):
            load_station_amenity_overlay(bad_access_path)


if __name__ == "__main__":
    unittest.main()
