"""Dry-run CLI combining routing.find_route and fares.calculate_route_fare."""

from __future__ import annotations

import argparse
import dataclasses
import json
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

from graph.serializer import load_graph_snapshot
from routing.engine import find_route
from routing.models import RoutePreference, RouteRequest

from .engine import calculate_route_fare
from .loader import load_fare_rules_from_json
from .models import DayType, FareCalculationResult, FareRequest, PaymentMethod


def _decimal_safe(obj: Any) -> Any:
    if isinstance(obj, Decimal):
        return str(obj)
    if isinstance(obj, dict):
        return {k: _decimal_safe(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_decimal_safe(v) for v in obj]
    return obj


def _format_human(result: FareCalculationResult) -> str:
    total_str = (
        f"{result.currency} {result.total_fare_inr}"
        if result.total_fare_inr is not None
        else "UNAVAILABLE"
    )
    lines = [
        f"Fare Status : {result.status}",
        f"Total Fare  : {total_str}",
        (
            f"Provenance  : route={result.route_provenance.dataset_version_id} "
            f"({result.route_provenance.verification_status}) | "
            f"fares={result.fare_provenance.dataset_version_id} "
            f"({result.fare_provenance.verification_status})"
        ),
        "",
        "Ticket Segments:",
    ]
    for seg in result.segments:
        if seg.status == "CALCULATED":
            lines.append(
                f"  {seg.segment_index}. [{seg.operator_id}] {seg.from_station_id} -> {seg.to_station_id} "
                f"| {seg.stop_count} stops, {seg.track_distance_m:.0f}m "
                f"| base={seg.base_fare_inr}, discount={seg.discount_inr}, final={seg.final_fare_inr} "
                f"(rule={seg.matched_rule_id})"
            )
        else:
            lines.append(
                f"  {seg.segment_index}. [{seg.operator_id}] {seg.from_station_id} -> {seg.to_station_id} "
                f"| UNAVAILABLE ({seg.unavailable_reason})"
            )
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit Rule-Driven Fare Engine CLI (dry-run)."
    )
    parser.add_argument("snapshot", type=Path, help="Path to validated TransitGraph JSON snapshot")
    parser.add_argument("fare_rules", type=Path, help="Path to structured fare rules JSON")
    parser.add_argument("--origin", required=True, help="Origin canonical station_id")
    parser.add_argument("--destination", required=True, help="Destination canonical station_id")
    parser.add_argument(
        "--preference",
        choices=[p.value for p in RoutePreference],
        default=RoutePreference.FASTEST.value,
    )
    parser.add_argument(
        "--date",
        dest="travel_date",
        default=date.today().isoformat(),
        help="Travel date in YYYY-MM-DD format",
    )
    parser.add_argument(
        "--day-type",
        choices=[d.value for d in DayType],
        default=DayType.WEEKDAY.value,
    )
    parser.add_argument(
        "--payment",
        choices=[p.value for p in PaymentMethod],
        default=PaymentMethod.TOKEN_QR.value,
    )
    parser.add_argument("--off-peak", action="store_true", help="Apply off-peak discount when eligible")
    parser.add_argument("--format", choices=["text", "json"], default="text")
    args = parser.parse_args()

    graph = load_graph_snapshot(args.snapshot)
    ruleset = load_fare_rules_from_json(args.fare_rules)
    route = find_route(
        graph,
        RouteRequest(
            origin_station_id=args.origin,
            destination_station_id=args.destination,
            preference=RoutePreference(args.preference),
        ),
    )
    fare_res = calculate_route_fare(
        ruleset,
        FareRequest(
            route=route,
            travel_date=date.fromisoformat(args.travel_date),
            day_type=DayType(args.day_type),
            payment_method=PaymentMethod(args.payment),
            is_off_peak=args.off_peak,
        ),
    )

    if args.format == "json":
        print(json.dumps(_decimal_safe(dataclasses.asdict(fare_res)), indent=2, sort_keys=True))
    else:
        print(_format_human(fare_res))

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
