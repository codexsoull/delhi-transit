"""Normalizes validated GTFS tables into a PostgreSQL-aligned dry-run preview."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any

from .models import DryRunImportPreview, ParsedGTFSFeed, ProvenanceMetadata
from .validator import parse_gtfs_time_seconds

_WHITESPACE_RE = re.compile(r"\s+")


def normalize_text(value: str) -> str:
    """Produces a lowercase, single-spaced search-normalized string."""
    return _WHITESPACE_RE.sub(" ", value.strip().lower())


def normalize_gtfs_feed(
    feed: ParsedGTFSFeed,
    provenance: ProvenanceMetadata,
    *,
    validation_passed: bool,
) -> DryRunImportPreview:
    """Builds a normalized, provenance-tagged dry-run preview without DB writes.

    Never auto-merges separate stations based on geographic proximity and
    always keeps verification_status as provenance.verification_status
    (defaulting to 'unverified').
    """
    provenance_fields = {
        "source_id": provenance.source_id,
        "dataset_version": provenance.dataset_version,
        "verification_status": provenance.verification_status,
    }

    operators: list[dict[str, Any]] = []
    agency_table = feed.get_table("agency.txt")
    if agency_table:
        for row in agency_table.rows:
            code = row.get("agency_id") or normalize_text(row.get("agency_name", "unknown")).replace(" ", "_")
            operators.append(
                {
                    "code": code.upper(),
                    "name": row.get("agency_name", ""),
                    "website_url": row.get("agency_url") or None,
                    **provenance_fields,
                }
            )

    metro_lines: list[dict[str, Any]] = []
    routes_table = feed.get_table("routes.txt")
    if routes_table:
        for row in routes_table.rows:
            raw_color = row.get("route_color", "").lstrip("#")
            color_hex = f"#{raw_color.upper()}" if len(raw_color) == 6 else "#64748B"
            metro_lines.append(
                {
                    "gtfs_route_id": row.get("route_id", ""),
                    "operator_code": (row.get("agency_id") or (operators[0]["code"] if operators else "")).upper(),
                    "code": (row.get("route_short_name") or row.get("route_id", "")).upper(),
                    "name": row.get("route_long_name") or row.get("route_short_name") or row.get("route_id", ""),
                    "color_hex": color_hex,
                    **provenance_fields,
                }
            )

    stations: list[dict[str, Any]] = []
    stops_table = feed.get_table("stops.txt")
    if stops_table:
        for row in stops_table.rows:
            name = row.get("stop_name", "")
            stations.append(
                {
                    "canonical_code": row.get("stop_code") or row.get("stop_id", ""),
                    "gtfs_stop_id": row.get("stop_id", ""),
                    "name": name,
                    "normalized_name": normalize_text(name),
                    "latitude": float(row["stop_lat"]) if row.get("stop_lat") else None,
                    "longitude": float(row["stop_lon"]) if row.get("stop_lon") else None,
                    **provenance_fields,
                }
            )

    # Derive line-specific boarding nodes and directed adjacent edges from trips + stop_times
    trip_to_route: dict[str, str] = {}
    trips_table = feed.get_table("trips.txt")
    if trips_table:
        for row in trips_table.rows:
            trip_to_route[row.get("trip_id", "")] = row.get("route_id", "")

    trip_stops: dict[str, list[tuple[int, str, int | None, int | None]]] = defaultdict(list)
    stop_times_table = feed.get_table("stop_times.txt")
    if stop_times_table:
        for row in stop_times_table.rows:
            try:
                seq = int(row.get("stop_sequence", "0"))
            except ValueError:
                continue
            trip_stops[row.get("trip_id", "")].append(
                (
                    seq,
                    row.get("stop_id", ""),
                    parse_gtfs_time_seconds(row.get("arrival_time", "")),
                    parse_gtfs_time_seconds(row.get("departure_time", "")),
                )
            )

    seen_memberships: dict[tuple[str, str], int] = {}
    seen_connections: dict[tuple[str, str, str], int] = {}

    for trip_id, entries in trip_stops.items():
        route_id = trip_to_route.get(trip_id)
        if not route_id:
            continue
        ordered = sorted(entries, key=lambda item: item[0])
        for seq, stop_id, _, _ in ordered:
            key = (route_id, stop_id)
            if key not in seen_memberships:
                seen_memberships[key] = seq

        for i in range(len(ordered) - 1):
            _, from_stop, _, from_dep = ordered[i]
            _, to_stop, to_arr, _ = ordered[i + 1]
            if from_stop == to_stop:
                continue
            edge_key = (route_id, from_stop, to_stop)
            travel_sec = (
                max(1, to_arr - from_dep)
                if (to_arr is not None and from_dep is not None and to_arr > from_dep)
                else 120
            )
            if edge_key not in seen_connections:
                seen_connections[edge_key] = travel_sec

    station_line_memberships = [
        {
            "gtfs_route_id": route_id,
            "gtfs_stop_id": stop_id,
            "branch_code": "main",
            "sequence_order": seq,
            "boarding_node_code": f"{route_id}__{stop_id}",
            **provenance_fields,
        }
        for (route_id, stop_id), seq in sorted(
            seen_memberships.items(), key=lambda kv: (kv[0][0], kv[1])
        )
    ]

    station_connections = [
        {
            "gtfs_route_id": route_id,
            "from_boarding_node_code": f"{route_id}__{from_stop}",
            "to_boarding_node_code": f"{route_id}__{to_stop}",
            "estimated_travel_seconds": travel_sec,
            "verified_travel_seconds": None,
            **provenance_fields,
        }
        for (route_id, from_stop, to_stop), travel_sec in sorted(seen_connections.items())
    ]

    # Identify intra-station interchanges only where the SAME stop_id belongs to multiple routes
    routes_per_stop: dict[str, list[str]] = defaultdict(list)
    for route_id, stop_id in seen_memberships:
        routes_per_stop[stop_id].append(route_id)

    interchange_connections: list[dict[str, Any]] = []
    for stop_id, route_list in sorted(routes_per_stop.items()):
        if len(route_list) < 2:
            continue
        sorted_routes = sorted(route_list)
        for i, from_route in enumerate(sorted_routes):
            for to_route in sorted_routes[i + 1 :]:
                interchange_connections.append(
                    {
                        "gtfs_stop_id": stop_id,
                        "from_boarding_node_code": f"{from_route}__{stop_id}",
                        "to_boarding_node_code": f"{to_route}__{stop_id}",
                        "estimated_walk_seconds": 180,
                        "verified_walk_seconds": None,
                        **provenance_fields,
                    }
                )

    summary_counts = {
        "operators": len(operators),
        "metro_lines": len(metro_lines),
        "stations": len(stations),
        "station_line_memberships": len(station_line_memberships),
        "station_connections": len(station_connections),
        "interchange_connections": len(interchange_connections),
    }

    return DryRunImportPreview(
        provenance=provenance,
        validation_passed=validation_passed,
        summary_counts=summary_counts,
        operators=operators,
        metro_lines=metro_lines,
        stations=stations,
        station_line_memberships=station_line_memberships,
        station_connections=station_connections,
        interchange_connections=interchange_connections,
    )
