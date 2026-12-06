"""Dry-run CLI for querying routes over a validated TransitGraph JSON snapshot."""

from __future__ import annotations

import argparse
import dataclasses
import json
from pathlib import Path
from typing import Any

from graph.serializer import load_graph_snapshot

from .engine import find_route
from .models import RoutePreference, RouteRequest, RouteResult


def _result_to_dict(result: RouteResult) -> dict[str, Any]:
    raw = dataclasses.asdict(result)
    raw["preference"] = result.preference.value
    for leg in raw["legs"]:
        leg["leg_type"] = leg["leg_type"].value if hasattr(leg["leg_type"], "value") else leg["leg_type"]
    return raw


def _format_human(result: RouteResult) -> str:
    minutes = round(result.total_duration_sec / 60.0, 1)
    lines = [
        f"Route: {result.origin_station_id} -> {result.destination_station_id} ({result.preference.value})",
        (
            f"Summary: {minutes} min ({result.total_duration_sec:.0f}s) | "
            f"{result.total_stops} stops | "
            f"{result.interchange_count} interchanges | "
            f"{result.walking_transfer_count} walking transfers | "
            f"{result.total_walk_distance_m:.0f}m walk"
        ),
        f"Provenance: version={result.provenance.dataset_version_id}, status={result.provenance.verification_status}",
        "",
    ]
    for idx, leg in enumerate(result.legs, start=1):
        if leg.leg_type.value == "TRACK":
            lines.append(
                f"  {idx}. [TRACK {leg.line_code}] {leg.from_station_name} -> {leg.to_station_name} "
                f"({leg.stop_count} stops, {leg.duration_sec:.0f}s, {leg.distance_m:.0f}m)"
            )
        else:
            ticket_note = " | separate ticket" if leg.requires_new_ticket else ""
            lines.append(
                f"  {idx}. [{leg.leg_type.value}] {leg.from_station_name} -> {leg.to_station_name} "
                f"({leg.duration_sec:.0f}s, {leg.walk_distance_m:.0f}m walk{ticket_note})"
            )
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit Core Routing Engine CLI (dry-run over validated graph snapshot)."
    )
    parser.add_argument("snapshot", type=Path, help="Path to validated TransitGraph JSON snapshot")
    parser.add_argument("--origin", required=True, help="Origin canonical station_id")
    parser.add_argument("--destination", required=True, help="Destination canonical station_id")
    parser.add_argument(
        "--preference",
        choices=[p.value for p in RoutePreference],
        default=RoutePreference.FASTEST.value,
        help="Route optimization preference",
    )
    parser.add_argument("--no-walk", action="store_true", help="Disallow inter-station WALK transfers")
    parser.add_argument("--no-operator-change", action="store_true", help="Disallow operator changes")
    parser.add_argument("--format", choices=["text", "json"], default="text", help="Output format")
    args = parser.parse_args()

    graph = load_graph_snapshot(args.snapshot)
    request = RouteRequest(
        origin_station_id=args.origin,
        destination_station_id=args.destination,
        preference=RoutePreference(args.preference),
        allow_walking_transfers=not args.no_walk,
        allow_operator_changes=not args.no_operator_change,
    )
    result = find_route(graph, request)

    if args.format == "json":
        print(json.dumps(_result_to_dict(result), indent=2, sort_keys=True))
    else:
        print(_format_human(result))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
