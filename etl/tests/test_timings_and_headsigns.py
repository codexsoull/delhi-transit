"""Regression tests for GTFS evening-only timing backfill & renamed headsign normalization."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from etl.gtfs.models import GTFSFileTable, ParsedGTFSFeed
from etl.gtfs.timings_extractor import extract_station_timings
from etl.overlays.phase4_patcher import normalize_renamed_headsigns
from snapshots.models import SnapshotPlatformRecord, SnapshotTimingRecord


def _table(name: str, headers: tuple[str, ...], rows: list[dict[str, str]]) -> GTFSFileTable:
    return GTFSFileTable(filename=name, columns=headers, rows=tuple(rows))


class TestTimingsAndHeadsigns(unittest.TestCase):
    def test_evening_only_fragment_backfilled_and_sunday_before_0900(self) -> None:
        stop_rows = [
            {"stop_id": "S_SOUTH", "stop_name": "South End", "stop_lat": "28.50", "stop_lon": "77.20"},
            {"stop_id": "S_CS", "stop_name": "Central Secretariat", "stop_lat": "28.61", "stop_lon": "77.21"},
            {"stop_id": "S_NORTH", "stop_name": "Samaypur Badli", "stop_lat": "28.74", "stop_lon": "77.14"},
        ]
        route_rows = [
            {"route_id": "Y_FULL", "agency_id": "DMRC", "route_short_name": "Y_QV", "route_long_name": "YELLOW_South to Vishwavidyalaya", "route_type": "1"},
            {"route_id": "Y_EVEN", "agency_id": "DMRC", "route_short_name": "Y_HS", "route_long_name": "YELLOW_South to Samaypur Badli", "route_type": "1"},
        ]
        cal_rows = [
            {
                "service_id": "weekday",
                "monday": "1", "tuesday": "1", "wednesday": "1", "thursday": "1", "friday": "1",
                "saturday": "0", "sunday": "0", "start_date": "20260101", "end_date": "20261231",
            }
        ]
        trips = []
        stop_times = []
        # Full-day peer starting 05:47 at Central Secretariat
        for i in range(6):
            tid = f"TF_{i}"
            trips.append({"route_id": "Y_FULL", "service_id": "weekday", "trip_id": tid, "trip_headsign": "Vishwavidyalaya"})
            mins = 5 * 60 + 47 + i * 60
            stop_times.append({"trip_id": tid, "stop_id": "S_CS", "stop_sequence": "1", "arrival_time": f"{mins//60:02d}:{mins%60:02d}:00", "departure_time": f"{mins//60:02d}:{mins%60:02d}:00"})
            stop_times.append({"trip_id": tid, "stop_id": "S_NORTH", "stop_sequence": "2", "arrival_time": f"{(mins+30)//60:02d}:{(mins+30)%60:02d}:00", "departure_time": f"{(mins+30)//60:02d}:{(mins+30)%60:02d}:00"})
        # Evening-only fragment starting 19:17 (like real GTFS route=2)
        for i in range(6):
            tid = f"TE_{i}"
            trips.append({"route_id": "Y_EVEN", "service_id": "weekday", "trip_id": tid, "trip_headsign": "Samaypur Badli"})
            mins = 19 * 60 + 17 + i * 60
            stop_times.append({"trip_id": tid, "stop_id": "S_CS", "stop_sequence": "1", "arrival_time": f"{mins//60:02d}:{mins%60:02d}:00", "departure_time": f"{mins//60:02d}:{mins%60:02d}:00"})
            stop_times.append({"trip_id": tid, "stop_id": "S_NORTH", "stop_sequence": "2", "arrival_time": f"{(mins+30)//60:02d}:{(mins+30)%60:02d}:00", "departure_time": f"{(mins+30)//60:02d}:{(mins+30)%60:02d}:00"})

        feed = ParsedGTFSFeed(
            archive_path="<synth>",
            checksum_sha256="a" * 64,
            present_files=("agency.txt", "stops.txt", "routes.txt", "calendar.txt", "trips.txt", "stop_times.txt"),
            tables={
                "agency.txt": _table("agency.txt", ("agency_id", "agency_name"), [{"agency_id": "DMRC", "agency_name": "DMRC"}]),
                "stops.txt": _table("stops.txt", ("stop_id", "stop_name", "stop_lat", "stop_lon"), stop_rows),
                "routes.txt": _table("routes.txt", ("route_id", "agency_id", "route_short_name", "route_long_name", "route_type"), route_rows),
                "calendar.txt": _table("calendar.txt", tuple(cal_rows[0].keys()), cal_rows),
                "trips.txt": _table("trips.txt", ("route_id", "service_id", "trip_id", "trip_headsign"), trips),
                "stop_times.txt": _table("stop_times.txt", ("trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time"), stop_times),
            },
        )
        timings = extract_station_timings(feed, included_operators={"DMRC"})
        sb_sun = [t for t in timings if t.station_id == "S_CS" and t.direction_headsign == "Samaypur Badli" and t.day_type == "SUNDAY"]
        sb_wk = [t for t in timings if t.station_id == "S_CS" and t.direction_headsign == "Samaypur Badli" and t.day_type == "WEEKDAY"]
        self.assertEqual(len(sb_sun), 1)
        self.assertEqual(sb_wk[0].first_train_time, "05:47")
        self.assertEqual(sb_sun[0].first_train_time, "07:47")
        self.assertLess(sb_sun[0].first_train_time, "09:00")
        self.assertEqual(sb_sun[0].last_train_time, "00:17")

    def test_normalize_renamed_headsigns_updates_timings_and_platforms(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            rp = Path(tmp) / "renames.json"
            rp.write_text(
                json.dumps(
                    {
                        "renames": [
                            {"station_id": "71", "new_name": "Millennium City Centre Gurugram"},
                            {"station_id": "113", "new_name": "Dwarka-Kakrola"},
                        ],
                        "aliases": [
                            {"station_id": "71", "alias_name": "HUDA City Centre", "alias_type": "FORMER_NAME"},
                            {"station_id": "113", "alias_name": "Dwarka", "alias_type": "FORMER_NAME"},
                        ],
                    }
                ),
                encoding="utf-8",
            )
            timings = (
                SnapshotTimingRecord("T1", "52", "DMRC_YELLOW", "YELLOW", "Huda City Centre", "SUNDAY", "08:33", "23:58", 174),
                SnapshotTimingRecord("T2", "113", "DMRC_GREY", "GREY", "Dwarka", "WEEKDAY", "06:00", "23:00", 120),
            )
            platforms = (
                SnapshotPlatformRecord("52", "DMRC_YELLOW", "Huda City Centre", "1", "Platform 1"),
                SnapshotPlatformRecord("113", "DMRC_GREY", "Dwarka", "1", "Platform 1"),
            )
            t_out = normalize_renamed_headsigns(timings, rp)
            p_out = normalize_renamed_headsigns(platforms, rp)
            self.assertEqual(t_out[0].direction_headsign, "Millennium City Centre Gurugram")
            self.assertEqual(t_out[1].direction_headsign, "Dwarka-Kakrola")
            self.assertEqual(p_out[0].direction_headsign, "Millennium City Centre Gurugram")
            self.assertEqual(p_out[1].direction_headsign, "Dwarka-Kakrola")


if __name__ == "__main__":
    unittest.main()
