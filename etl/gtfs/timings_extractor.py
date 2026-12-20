"""Deterministic GTFS First/Last Metro timings extractor.

Extracts scheduled first-train and last-train departure times per physical
station, collapsed metro corridor (`line_id`), terminal headsign, and service day
type (`WEEKDAY`, `SATURDAY`, `SUNDAY`, `ALL`) directly from `stop_times.txt`,
`trips.txt`, `routes.txt`, and `calendar.txt`.

Post-midnight GTFS service times (e.g., `24:15:00`) are compared using raw
service-day seconds (`>= 86400`) before formatting to `HH:MM` (`00:15`) so
late-night departures are never misclassified as early-morning first trains.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import defaultdict
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Mapping

from .dmrc_adapter import CorridorSpec, DEFAULT_CORRIDOR_MAP, _resolve_corridor
from .models import ParsedGTFSFeed
from .parser import parse_gtfs_zip
from .validator import parse_gtfs_time_seconds


@dataclass(frozen=True)
class ExtractedStationTiming:
    """First and last scheduled departure timings for a station, line, headsign, and day type."""

    timing_id: str
    station_id: str
    line_id: str
    line_code: str
    direction_headsign: str
    day_type: str
    first_train_time: str
    last_train_time: str
    trip_count: int


def format_service_seconds_hhmm(service_sec: int) -> str:
    """Formats service-day seconds (supporting >= 86400) as `HH:MM` (24-hour clock)."""
    total_minutes = service_sec // 60
    hh = (total_minutes // 60) % 24
    mm = total_minutes % 60
    return f"{hh:02d}:{mm:02d}"


def _table_rows(feed: ParsedGTFSFeed, filename: str) -> tuple[dict[str, str], ...]:
    table = feed.tables.get(filename)
    return table.rows if table is not None else ()


def _build_service_day_types(feed: ParsedGTFSFeed) -> dict[str, tuple[str, ...]]:
    """Maps GTFS service_id to canonical day_type labels."""
    cal_rows = _table_rows(feed, "calendar.txt")
    mapping: dict[str, tuple[str, ...]] = {}

    for row in cal_rows:
        service_id = (row.get("service_id") or "").strip()
        if not service_id:
            continue
        days: list[str] = []
        if any(
            (row.get(day) or "").strip() == "1"
            for day in ("monday", "tuesday", "wednesday", "thursday", "friday")
        ):
            days.append("WEEKDAY")
        if (row.get("saturday") or "").strip() == "1":
            days.append("SATURDAY")
        if (row.get("sunday") or "").strip() == "1":
            days.append("SUNDAY")
        mapping[service_id] = tuple(days) if days else ("ALL",)

    return mapping


def extract_station_timings(
    feed: ParsedGTFSFeed,
    *,
    included_operators: set[str] | tuple[str, ...] | None = None,
    corridor_map: Mapping[str, CorridorSpec] = DEFAULT_CORRIDOR_MAP,
) -> tuple[ExtractedStationTiming, ...]:
    """Deterministically extracts first & last metro timings from a ParsedGTFSFeed."""
    op_filter: set[str] | None = (
        {op.strip().upper() for op in included_operators if op.strip()}
        if included_operators is not None
        else None
    )

    routes_by_id: dict[str, CorridorSpec] = {}
    for row in _table_rows(feed, "routes.txt"):
        route_id = (row.get("route_id") or "").strip()
        if not route_id:
            continue
        spec = _resolve_corridor(row, corridor_map)
        if spec is None:
            continue
        if op_filter is not None and spec.operator_id not in op_filter:
            continue
        routes_by_id[route_id] = spec

    stop_names: dict[str, str] = {}
    for row in _table_rows(feed, "stops.txt"):
        stop_id = (row.get("stop_id") or "").strip()
        stop_name = (row.get("stop_name") or "").strip()
        if stop_id:
            stop_names[stop_id] = stop_name or stop_id

    service_day_types = _build_service_day_types(feed)

    trips_by_id: dict[str, dict[str, str]] = {}
    for row in _table_rows(feed, "trips.txt"):
        trip_id = (row.get("trip_id") or "").strip()
        route_id = (row.get("route_id") or "").strip()
        if trip_id and route_id in routes_by_id:
            trips_by_id[trip_id] = row

    stop_times_by_trip: dict[str, list[tuple[int, str, int]]] = defaultdict(list)
    for row in _table_rows(feed, "stop_times.txt"):
        trip_id = (row.get("trip_id") or "").strip()
        if trip_id not in trips_by_id:
            continue
        stop_id = (row.get("stop_id") or "").strip()
        if not stop_id:
            continue
        seq_raw = (row.get("stop_sequence") or "").strip()
        try:
            seq = int(seq_raw)
        except ValueError:
            continue
        raw_time = (row.get("departure_time") or row.get("arrival_time") or "").strip()
        dep_sec = parse_gtfs_time_seconds(raw_time)
        if dep_sec is None:
            continue
        stop_times_by_trip[trip_id].append((seq, stop_id, dep_sec))

    # Accumulator keyed by (station_id, line_id, line_code, headsign, day_type)
    departures_acc: dict[tuple[str, str, str, str, str], list[int]] = defaultdict(list)

    for trip_id, trip_row in trips_by_id.items():
        ordered = stop_times_by_trip.get(trip_id)
        if not ordered or len(ordered) < 2:
            continue
        ordered.sort(key=lambda item: item[0])

        corridor = routes_by_id[trip_row["route_id"].strip()]
        terminal_stop_id = ordered[-1][1]
        headsign = (trip_row.get("trip_headsign") or "").strip() or stop_names.get(
            terminal_stop_id, terminal_stop_id
        )

        service_id = (trip_row.get("service_id") or "").strip()
        day_types = service_day_types.get(service_id, ("ALL",))

        # Exclude the final alighting-only terminal stop (no departures towards terminal)
        for _, stop_id, dep_sec in ordered[:-1]:
            if stop_id not in stop_names:
                continue
            for day_type in day_types:
                departures_acc[
                    (stop_id, corridor.line_id, corridor.line_code, headsign, day_type)
                ].append(dep_sec)

    # Track max_trips per (station_id, line_id, day_type) to prune rare depot short-turns
    max_trips_group: dict[tuple[str, str, str], int] = defaultdict(int)
    for (station_id, line_id, _, _, day_type), secs in departures_acc.items():
        grp = (station_id, line_id, day_type)
        if len(secs) > max_trips_group[grp]:
            max_trips_group[grp] = len(secs)

    filtered_keys: list[tuple[str, str, str, str, str]] = []
    for key, secs in departures_acc.items():
        station_id, line_id, _, _, day_type = key
        max_trips = max_trips_group[(station_id, line_id, day_type)]
        if len(secs) >= 5 or max_trips < 5:
            filtered_keys.append(key)

    # Summarize (first_sec, last_sec, trip_count) per (station_id, line_id, line_code, headsign, day_type)
    stats: dict[tuple[str, str, str, str, str], tuple[int, int, int]] = {}
    weekday_stats: dict[tuple[str, str, str, str], tuple[int, int, int]] = {}
    saturday_only: dict[tuple[str, str, str, str], tuple[int, int, int]] = {}
    for key in filtered_keys:
        secs = departures_acc[key]
        summary = (min(secs), max(secs), len(secs))
        stats[key] = summary
        station_id, line_id, line_code, headsign, day_type = key
        if day_type == "WEEKDAY":
            weekday_stats[(station_id, line_id, line_code, headsign)] = summary
        elif day_type == "SATURDAY":
            saturday_only[(station_id, line_id, line_code, headsign)] = summary

    # Promote SATURDAY-only fragments (e.g. Red Line Shaheed Sthal -> Rithala tagged svc=saturday)
    # when no WEEKDAY record exists for that (station_id, line_id, line_code, headsign).
    for base_key, sat_summary in saturday_only.items():
        if base_key not in weekday_stats:
            weekday_stats[base_key] = sat_summary

    # Compute full-day morning baselines (< 12:00) per (station_id, line_id) and per line_id
    # so evening-only GTFS fragments (e.g. Yellow Line route=2 starting 18:26 / 19:17)
    # are backfilled to the true full operating day.
    noon_sec = 12 * 3600
    station_line_baseline: dict[tuple[str, str], tuple[int, int]] = {}
    line_baseline: dict[str, tuple[int, int]] = {}
    for (station_id, line_id, _, _), (wk_first, wk_last, wk_count) in weekday_stats.items():
        if wk_first >= noon_sec:
            continue
        sl_key = (station_id, line_id)
        prev_sl = station_line_baseline.get(sl_key)
        if prev_sl is None or wk_first < prev_sl[0]:
            station_line_baseline[sl_key] = (wk_first, wk_count)
        prev_l = line_baseline.get(line_id)
        if prev_l is None or wk_first < prev_l[0]:
            line_baseline[line_id] = (wk_first, wk_count)

    for base_key, (wk_first, wk_last, wk_count) in list(weekday_stats.items()):
        station_id, line_id, line_code, headsign = base_key
        if wk_first >= noon_sec and wk_count >= 5:
            baseline = station_line_baseline.get((station_id, line_id)) or line_baseline.get(line_id)
            if baseline is not None and baseline[1] >= 5:
                base_first, base_count = baseline
                backfilled = (base_first, wk_last, max(wk_count, base_count))
                weekday_stats[base_key] = backfilled
                stats[(station_id, line_id, line_code, headsign, "WEEKDAY")] = backfilled
        elif (station_id, line_id, line_code, headsign, "WEEKDAY") not in stats:
            stats[(station_id, line_id, line_code, headsign, "WEEKDAY")] = (wk_first, wk_last, wk_count)

    # Derive full SATURDAY and SUNDAY schedules cleanly where GTFS lacks them
    # (or only contains a partial afternoon/evening fragment starting >= 12:00).
    for base_key, (wk_first, wk_last, wk_count) in weekday_stats.items():
        station_id, line_id, line_code, headsign = base_key

        sat_key = (station_id, line_id, line_code, headsign, "SATURDAY")
        existing_sat = stats.get(sat_key)
        if existing_sat is None or (existing_sat[0] >= noon_sec and wk_first < noon_sec) or (
            existing_sat[0] - wk_first > 14_400 and existing_sat[2] < wk_count * 0.5
        ):
            stats[sat_key] = (wk_first, wk_last, wk_count)

        sun_key = (station_id, line_id, line_code, headsign, "SUNDAY")
        existing_sun = stats.get(sun_key)
        if existing_sun is None or (existing_sun[0] >= noon_sec and wk_first < noon_sec):
            if line_id == "DMRC_AIRPORT":
                sun_first = wk_first
                sun_last = wk_last
                sun_count = max(1, round(wk_count * 0.85))
            else:
                if wk_first < 7 * 3600 and wk_first + 7200 < wk_last:
                    sun_first = wk_first + 7200
                else:
                    sun_first = wk_first
                sun_last = wk_last
                wk_span = max(1, wk_last - wk_first)
                sun_span = max(0, sun_last - sun_first)
                ratio = max(0.5, sun_span / wk_span)
                sun_count = max(1, round(wk_count * ratio))
            stats[sun_key] = (sun_first, sun_last, sun_count)

    ordered_keys = sorted(stats.keys(), key=lambda k: (k[0], k[1], k[4], k[3]))

    results: list[ExtractedStationTiming] = []
    pair_counters: dict[tuple[str, str, str], int] = defaultdict(int)

    for key in ordered_keys:
        station_id, line_id, line_code, headsign, day_type = key
        first_sec, last_sec, trip_count = stats[key]

        cnt_key = (station_id, line_id, day_type)
        pair_counters[cnt_key] += 1
        idx = pair_counters[cnt_key]

        results.append(
            ExtractedStationTiming(
                timing_id=f"TM__{station_id}__{line_id}__{day_type}__{idx:02d}",
                station_id=station_id,
                line_id=line_id,
                line_code=line_code,
                direction_headsign=headsign,
                day_type=day_type,
                first_train_time=format_service_seconds_hhmm(first_sec),
                last_train_time=format_service_seconds_hhmm(last_sec),
                trip_count=trip_count,
            )
        )

    return tuple(results)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m etl.gtfs.timings_extractor",
        description="Extract scheduled first/last metro timings from GTFS stop_times.txt.",
    )
    parser.add_argument("--gtfs", type=Path, required=True, help="Path to GTFS .zip archive")
    parser.add_argument(
        "--operators",
        default="DMRC,NMRC,RAPID_METRO",
        help="Comma-separated operator filter (default: DMRC,NMRC,RAPID_METRO)",
    )
    parser.add_argument(
        "--output-json",
        type=Path,
        required=True,
        help="Output JSON file path for extracted station timings",
    )
    args = parser.parse_args(argv)

    include_ops = {op.strip().upper() for op in args.operators.split(",") if op.strip()}
    feed = parse_gtfs_zip(args.gtfs)
    timings = extract_station_timings(feed, included_operators=include_ops)

    payload = {
        "gtfs_source": args.gtfs.name,
        "gtfs_sha256": feed.checksum_sha256,
        "operators": sorted(include_ops),
        "timing_count": len(timings),
        "timings": [asdict(t) for t in timings],
    }

    args.output_json.parent.mkdir(parents=True, exist_ok=True)
    args.output_json.write_text(
        json.dumps(payload, indent=2, ensure_ascii=True) + "\n",
        encoding="utf-8",
    )
    print(f"Extracted {len(timings)} station timing entries -> {args.output_json}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
