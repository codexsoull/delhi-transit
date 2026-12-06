"""Synthetic fictional GTFS ZIP builders for unit testing ONLY.

SYNTHETIC TEST FIXTURES — NOT REAL DELHI NCR TRANSIT DATA.
All operators, lines, stations, coordinates, and schedules here are generic
fictional placeholders created solely to test parsing, validation, and
normalization behavior.
"""

from __future__ import annotations

import zipfile
from pathlib import Path

VALID_SYNTHETIC_GTFS_FILES: dict[str, str] = {
    "agency.txt": (
        "agency_id,agency_name,agency_url,agency_timezone\n"
        "SYNTH_OP_ALPHA,Synthetic Transit Alpha,https://example.invalid/alpha,Asia/Kolkata\n"
    ),
    "stops.txt": (
        "stop_id,stop_code,stop_name,stop_lat,stop_lon\n"
        "SYNTH_ST_01,S01,Synthetic West Station,28.610000,77.200000\n"
        "SYNTH_HUB_02,S02,Synthetic Central Hub,28.615000,77.210000\n"
        "SYNTH_ST_03,S03,Synthetic East Station,28.620000,77.220000\n"
        "SYNTH_ST_04,S04,Synthetic North Station,28.625000,77.210000\n"
    ),
    "routes.txt": (
        "route_id,agency_id,route_short_name,route_long_name,route_type,route_color\n"
        "SYNTH_L1,SYNTH_OP_ALPHA,L1,Synthetic Line One,1,2563EB\n"
        "SYNTH_L2,SYNTH_OP_ALPHA,L2,Synthetic Line Two,1,C026D3\n"
    ),
    "calendar.txt": (
        "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
        "SYNTH_WKDAY,1,1,1,1,1,1,0,20260101,20261231\n"
    ),
    "trips.txt": (
        "route_id,service_id,trip_id,trip_headsign\n"
        "SYNTH_L1,SYNTH_WKDAY,SYNTH_TRIP_1,Synthetic East Station\n"
        "SYNTH_L2,SYNTH_WKDAY,SYNTH_TRIP_2,Synthetic North Station\n"
    ),
    "stop_times.txt": (
        "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
        "SYNTH_TRIP_1,06:00:00,06:00:30,SYNTH_ST_01,1\n"
        "SYNTH_TRIP_1,06:03:00,06:03:30,SYNTH_HUB_02,2\n"
        "SYNTH_TRIP_1,06:06:00,06:06:00,SYNTH_ST_03,3\n"
        "SYNTH_TRIP_2,06:05:00,06:05:30,SYNTH_HUB_02,1\n"
        "SYNTH_TRIP_2,06:09:00,06:09:00,SYNTH_ST_04,2\n"
    ),
    "transfers.txt": (
        "from_stop_id,to_stop_id,transfer_type,min_transfer_time\n"
        "SYNTH_HUB_02,SYNTH_HUB_02,2,180\n"
    ),
    "feed_info.txt": (
        "feed_publisher_name,feed_publisher_url,feed_lang,feed_start_date,feed_end_date,feed_version\n"
        "Synthetic Test Publisher,https://example.invalid,en,20260101,20261231,synth-2026.1\n"
    ),
}


def build_gtfs_zip(target_path: Path, files: dict[str, str]) -> Path:
    """Writes a dictionary of GTFS CSV strings into a ZIP archive."""
    with zipfile.ZipFile(target_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content.encode("utf-8"))
    return target_path
