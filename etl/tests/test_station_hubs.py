"""Unit tests for curated station hub merger & mocked Overpass OSM matcher (zero live HTTP)."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from etl.fetch_osm_amenities import match_osm_elements_to_stations
from etl.overlays.station_hub_merger import merge_station_hub_records
from snapshots.models import SnapshotAmenityRecord, SnapshotFacilityRecord


class TestStationHubs(unittest.TestCase):
    def test_merge_precedence_preserves_legacy_parking_and_enforces_osm_unknown_zone(self) -> None:
        known = {"STN_1", "STN_2"}
        legacy_fac = (
            SnapshotFacilityRecord(
                station_id="STN_1",
                has_parking=True,
                parking_details="Near Gate 1",
                raw_attributes_json=json.dumps({"toilet": "1", "gate_location": "Gate 1", "elevated": "1"}),
            ),
            SnapshotFacilityRecord(
                station_id="STN_2",
                has_parking=False,
                parking_details=None,
                raw_attributes_json=json.dumps({"toilet": "0", "elevated": "0"}),
            ),
        )
        legacy_am = (
            SnapshotAmenityRecord(
                station_id="STN_1",
                has_food_court=True,
                has_atm=True,
                has_lift=True,
                retail_hub_name="Synth OSM Mall",
                area_access="paid",  # legacy guessed value must NOT leak into OSM_DERIVED zone
            ),
            SnapshotAmenityRecord(
                station_id="STN_2",
                has_atm=True,
                has_washroom=True,
                area_access="unpaid",
            ),
        )

        with tempfile.TemporaryDirectory() as tmp:
            cur_path = Path(tmp) / "curated.json"
            cur_path.write_text(
                json.dumps(
                    {
                        "updated_at": "2026-12-20",
                        "landmarks": [
                            {
                                "landmark_id": "LM_CUR_MALL",
                                "name": "Synth Curated Mall",
                                "aliases_text": "Curated Plaza",
                                "category": "MALL",
                                "locality": "Central",
                                "lat": 28.61,
                                "lng": 77.21,
                                "popularity_score": 90,
                            }
                        ],
                        "stations": [
                            {
                                "station_id": "STN_1",
                                "facilities": [
                                    {
                                        "category": "WASHROOM",
                                        "title": "Washrooms",
                                        "availability_status": "AVAILABLE",
                                        "zone": "UNPAID",
                                        "level": "CONCOURSE",
                                    }
                                ],
                                "food_retail": [
                                    {
                                        "venue_id": "FR_CUR_1",
                                        "name": "Concourse Food Court",
                                        "venue_type": "FOOD_COURT",
                                        "zone": "BOTH",
                                    }
                                ],
                                "landmark_links": [
                                    {
                                        "landmark_id": "LM_CUR_MALL",
                                        "link_type": "DIRECT_CONCOURSE",
                                        "recommended_gate_code": "Gate No. 1",
                                        "walk_distance_m": 25,
                                        "is_primary_station": True,
                                        "display_order": 1,
                                    }
                                ],
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )

            fac_items, food_items, landmarks, links = merge_station_hub_records(
                known_stations=known,
                legacy_facilities=legacy_fac,
                legacy_amenities=legacy_am,
                curated_hubs_path=cur_path,
            )

            # Curated WASHROOM wins over DMRC_OFFICIAL toilet=1 on STN_1
            w1 = [f for f in fac_items if f.station_id == "STN_1" and f.category == "WASHROOM"]
            self.assertEqual(len(w1), 1)
            self.assertEqual(w1[0].verification_level, "VERIFIED")
            self.assertEqual(w1[0].zone, "UNPAID")

            # Legacy PARKING raw_attributes_json preserved verbatim
            p1 = [f for f in fac_items if f.station_id == "STN_1" and f.category == "PARKING"]
            self.assertEqual(len(p1), 1)
            self.assertTrue(p1[0].has_parking)
            self.assertIn('"elevated": "1"', p1[0].raw_attributes_json or "")

            # Every OSM_DERIVED row strictly has zone == UNKNOWN and zero ODbL/OSM attribution strings in copy
            for f in fac_items:
                if f.verification_level == "OSM_DERIVED":
                    self.assertEqual(f.zone, "UNKNOWN")
                    self.assertNotIn("openstreetmap", (f.details or "").lower())
                    self.assertNotIn("odbl", (f.details or "").lower())
            for v in food_items:
                if v.verification_level == "OSM_DERIVED":
                    self.assertEqual(v.zone, "UNKNOWN")
                    self.assertNotIn("openstreetmap", (v.summary or "").lower())
                    self.assertNotIn("odbl", (v.summary or "").lower())
            # STN_2 has no retail_hub_name -> must NOT emit a generic fallback snack shop card
            self.assertEqual([v for v in food_items if v.station_id == "STN_2"], [])

            # Curated FOOD_COURT kept on STN_1
            fr1 = [v for v in food_items if v.station_id == "STN_1"]
            self.assertEqual(len(fr1), 1)
            self.assertEqual(fr1[0].verification_level, "VERIFIED")
            self.assertEqual(fr1[0].zone, "BOTH")

            # Curated landmark present
            self.assertTrue(any(lm.landmark_id == "LM_CUR_MALL" for lm in landmarks))
            self.assertTrue(
                any(lk.station_id == "STN_1" and lk.link_type == "DIRECT_CONCOURSE" for lk in links)
            )

    def test_mocked_overpass_matcher_filters_noise_and_sets_unknown_zone(self) -> None:
        stations = [
            {"station_id": "S1", "station_name": "Synth Hub", "latitude": 28.6000, "longitude": 77.2000}
        ]
        cache = match_osm_elements_to_stations(
            stations,
            facility_elements=[
                {"lat": 28.6003, "lon": 77.2002, "tags": {"amenity": "atm", "name": "SBI ATM"}},
                {"lat": 28.6500, "lon": 77.2500, "tags": {"amenity": "atm", "name": "Far ATM"}},
            ],
            food_elements=[
                {"lat": 28.6004, "lon": 77.2001, "tags": {"amenity": "cafe", "name": "Cafe Synth"}},
                {"lat": 28.6004, "lon": 77.2001, "tags": {"amenity": "cafe", "name": "cafe"}},
            ],
            landmark_elements=[
                {
                    "center": {"lat": 28.6015, "lon": 77.2010},
                    "tags": {"shop": "mall", "name": "Synth Galleria"},
                },
                {
                    "center": {"lat": 28.6015, "lon": 77.2010},
                    "tags": {"shop": "mall", "name": "mall"},
                },
            ],
            fetched_date="2026-12-20",
        )
        self.assertEqual(len(cache["facilities"]), 1)
        self.assertEqual(cache["facilities"][0]["zone"], "UNKNOWN")
        self.assertEqual(cache["facilities"][0]["verification_level"], "OSM_DERIVED")
        self.assertEqual(len(cache["food_retail"]), 1)
        self.assertEqual(cache["food_retail"][0]["name"], "Cafe Synth")
        self.assertEqual(cache["food_retail"][0]["zone"], "UNKNOWN")
        self.assertEqual(len(cache["landmarks"]), 1)
        self.assertEqual(cache["landmarks"][0]["name"], "Synth Galleria")


if __name__ == "__main__":
    unittest.main()
