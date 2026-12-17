"""Ticket segment splitter and rule-driven Decimal fare calculation engine."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal, ROUND_HALF_UP

from graph.models import EdgeType
from routing.models import RouteLeg, RouteResult

from .loader import parse_od_override_pair
from .models import (
    DayType,
    FareCalculationResult,
    FareRequest,
    FareRule,
    FareRuleType,
    FareRuleset,
    OverallFareStatus,
    PaymentMethod,
    TicketSegmentFare,
)

ZERO_INR = Decimal("0.00")
CENT = Decimal("0.01")
HUNDRED = Decimal("100")

# Non-standard express corridors excluded from general operator distance slabs
# unless explicit CORRIDOR_OVERRIDE rules are loaded for them.
EXCLUDED_FROM_GENERAL_SLABS: frozenset[str] = frozenset(
    {"DMRC_AIRPORT", "DMRC_ORANGE"}
)

# Indian National Holidays receiving DMRC/NMRC Sunday & Holiday tariffs.
INDIAN_NATIONAL_HOLIDAY_MONTH_DAYS: frozenset[tuple[int, int]] = frozenset(
    {(1, 26), (8, 15), (10, 2)}
)


def is_indian_national_holiday(travel_date: date) -> bool:
    """Returns True on Republic Day (26 Jan), Independence Day (15 Aug), or Gandhi Jayanti (2 Oct)."""
    return (travel_date.month, travel_date.day) in INDIAN_NATIONAL_HOLIDAY_MONTH_DAYS


def resolve_default_day_type(travel_date: date) -> DayType:
    """Resolves Sunday / National Holiday vs Mon-Sat weekday tariff day type."""
    if travel_date.weekday() == 6 or is_indian_national_holiday(travel_date):
        return DayType.SUNDAY_HOLIDAY
    return DayType.WEEKDAY


@dataclass(frozen=True)
class _BillableSegment:
    operator_id: str
    line_ids: tuple[str, ...]
    from_station_id: str
    to_station_id: str
    track_distance_m: float
    stop_count: int


def _flush_segment(track_legs: list[RouteLeg]) -> _BillableSegment:
    operator_id = track_legs[0].operator_id or ""
    seen_lines: list[str] = []
    for leg in track_legs:
        if leg.line_id and leg.line_id not in seen_lines:
            seen_lines.append(leg.line_id)
    return _BillableSegment(
        operator_id=operator_id,
        line_ids=tuple(seen_lines),
        from_station_id=track_legs[0].from_station_id,
        to_station_id=track_legs[-1].to_station_id,
        track_distance_m=sum(leg.distance_m for leg in track_legs),
        stop_count=sum(leg.stop_count for leg in track_legs),
    )


def _split_billable_segments(route: RouteResult) -> list[_BillableSegment]:
    """Splits a RouteResult into billable ticket segments.

    Starts a new ticket segment whenever:
      - operator_id changes between TRACK legs, OR
      - a transfer leg has requires_new_ticket is True or is_paid_area is False.
    WALK distances are never included in track_distance_m.
    """
    segments: list[_BillableSegment] = []
    current_tracks: list[RouteLeg] = []

    for leg in route.legs:
        if leg.leg_type == EdgeType.TRACK:
            if current_tracks and leg.operator_id != current_tracks[0].operator_id:
                segments.append(_flush_segment(current_tracks))
                current_tracks = [leg]
            else:
                current_tracks.append(leg)
        else:
            # INTERCHANGE or WALK
            if (leg.requires_new_ticket is True or leg.is_paid_area is False) and current_tracks:
                segments.append(_flush_segment(current_tracks))
                current_tracks = []

    if current_tracks:
        segments.append(_flush_segment(current_tracks))

    return segments


def _is_active_on_date(rule: FareRule, travel_date: date) -> bool:
    if travel_date < rule.valid_from:
        return False
    if rule.valid_to is not None and travel_date > rule.valid_to:
        return False
    return True


def _matches_slab(rule: FareRule, value: Decimal, *, contiguous_open_upper: bool) -> bool:
    if rule.min_value is not None and value < rule.min_value:
        return False
    if rule.max_value is not None:
        if contiguous_open_upper and rule.min_value != rule.max_value:
            return value < rule.max_value
        return value <= rule.max_value
    return True


def _pick_slab_rule(candidates: list[FareRule], value: Decimal) -> FareRule | None:
    """Matches a metric value cleanly against sorted non-overlapping slabs."""
    ordered = sorted(
        candidates,
        key=lambda r: (
            r.min_value if r.min_value is not None else Decimal("-Infinity"),
            r.rule_id,
        ),
    )
    # First pass: half-open [min, max) so contiguous boundaries (e.g. 2000m) resolve cleanly
    for rule in ordered:
        if _matches_slab(rule, value, contiguous_open_upper=True):
            return rule
    # Second pass: inclusive upper bound [min, max] for discrete/closed slabs (e.g. 1..2 stops)
    for rule in ordered:
        if _matches_slab(rule, value, contiguous_open_upper=False):
            return rule
    return None


def _resolve_rule_for_segment(
    ruleset: FareRuleset,
    segment: _BillableSegment,
    travel_date: date,
    day_type: DayType,
) -> tuple[FareRule | None, str | None]:
    """Resolves the highest-precedence active FareRule for a billable segment."""
    active_op_rules = [
        rule
        for rule in ruleset.rules
        if rule.operator_id == segment.operator_id and _is_active_on_date(rule, travel_date)
    ]
    if not active_op_rules:
        return (
            None,
            f"No active fare rules for operator '{segment.operator_id}' on {travel_date.isoformat()}.",
        )

    # 1. CORRIDOR_OVERRIDE matching a line_id in this segment takes precedence
    #    (prefer exact day_type, fall back to DayType.ALL for express corridors)
    all_overrides = [
        r
        for r in active_op_rules
        if r.rule_type == FareRuleType.CORRIDOR_OVERRIDE and r.line_id in segment.line_ids
    ]
    exact_overrides = [r for r in all_overrides if r.day_type == day_type]
    overrides = exact_overrides if exact_overrides else [
        r for r in all_overrides if r.day_type == DayType.ALL
    ]
    if overrides:
        od_matches: list[FareRule] = []
        od_rule_count = 0
        non_od_overrides: list[FareRule] = []
        src_st = segment.from_station_id
        dst_st = segment.to_station_id
        for r in overrides:
            pair = parse_od_override_pair(r.rule_id)
            if pair is None:
                non_od_overrides.append(r)
                continue
            od_rule_count += 1
            if src_st == dst_st:
                if pair == ("SAME", "SAME"):
                    od_matches.append(r)
            elif {pair[0], pair[1]} == {src_st, dst_st}:
                od_matches.append(r)

        if od_rule_count > 0:
            if od_matches:
                return (sorted(od_matches, key=lambda r: r.rule_id)[0], None)
            if not non_od_overrides:
                return (
                    None,
                    f"No station-to-station fare override covers '{src_st}' -> '{dst_st}' on {segment.line_ids}.",
                )
            overrides = non_od_overrides

        if any(r.min_value is not None or r.max_value is not None for r in overrides):
            matched = _pick_slab_rule(overrides, Decimal(str(segment.track_distance_m)))
            if matched is not None:
                return (matched, None)
        else:
            return (sorted(overrides, key=lambda r: r.rule_id)[0], None)

    # 2. Protect non-standard express corridors (e.g. Airport Express) from
    #    falling back to standard operator slabs when no CORRIDOR_OVERRIDE exists.
    excluded_lines = [lid for lid in segment.line_ids if lid in EXCLUDED_FROM_GENERAL_SLABS]
    if excluded_lines:
        return (
            None,
            f"Corridor(s) {tuple(excluded_lines)} require dedicated CORRIDOR_OVERRIDE "
            f"fare rules and are excluded from standard '{segment.operator_id}' slabs.",
        )

    # 3. General operator rules (line_id is None): prefer exact day_type, fall back to ALL
    all_general = [r for r in active_op_rules if r.line_id is None]
    exact_general = [r for r in all_general if r.day_type == day_type]
    general_rules = exact_general if exact_general else [
        r for r in all_general if r.day_type == DayType.ALL
    ]
    if not general_rules:
        return (
            None,
            f"No fare rules matching day_type '{day_type.value}' for operator '{segment.operator_id}'.",
        )

    distance_slabs = [r for r in general_rules if r.rule_type == FareRuleType.DISTANCE_SLAB]
    if distance_slabs:
        if segment.track_distance_m <= 0.0:
            return (None, "Segment track_distance_m is missing or zero for DISTANCE_SLAB evaluation.")
        matched = _pick_slab_rule(distance_slabs, Decimal(str(segment.track_distance_m)))
        if matched is not None:
            return (matched, None)
        return (
            None,
            f"No DISTANCE_SLAB covers {segment.track_distance_m}m for operator '{segment.operator_id}'.",
        )

    station_slabs = [r for r in general_rules if r.rule_type == FareRuleType.STATION_COUNT_SLAB]
    if station_slabs:
        matched = _pick_slab_rule(station_slabs, Decimal(segment.stop_count))
        if matched is not None:
            return (matched, None)
        return (
            None,
            f"No STATION_COUNT_SLAB covers {segment.stop_count} stops for operator '{segment.operator_id}'.",
        )

    flat_rules = [r for r in general_rules if r.rule_type == FareRuleType.FLAT_FARE]
    if flat_rules:
        return (sorted(flat_rules, key=lambda r: r.rule_id)[0], None)

    return (
        None,
        f"No matching fare rule found for operator '{segment.operator_id}' on lines {segment.line_ids}.",
    )


def _apply_discounts(
    rule: FareRule,
    payment_method: PaymentMethod,
    is_off_peak: bool,
) -> tuple[Decimal, Decimal, Decimal]:
    """Computes (base_fare, discount_inr, final_fare) using exact Decimal math."""
    base = rule.base_fare_inr.quantize(CENT, rounding=ROUND_HALF_UP)
    total_pct = Decimal("0")
    if payment_method == PaymentMethod.SMART_CARD:
        total_pct += rule.smart_card_discount_pct
        if is_off_peak:
            total_pct += rule.off_peak_discount_pct
    if total_pct > HUNDRED:
        total_pct = HUNDRED

    discount = (base * total_pct / HUNDRED).quantize(CENT, rounding=ROUND_HALF_UP)
    final_fare = max(ZERO_INR, (base - discount).quantize(CENT, rounding=ROUND_HALF_UP))
    return (base, discount, final_fare)


def calculate_route_fare(
    ruleset: FareRuleset,
    request: FareRequest,
) -> FareCalculationResult:
    """Evaluates multi-operator ticket fares for a RouteResult against a FareRuleset."""
    if not request.route.legs:
        return FareCalculationResult(
            status="CALCULATED",
            currency="INR",
            total_base_fare_inr=ZERO_INR,
            total_discount_inr=ZERO_INR,
            total_fare_inr=ZERO_INR,
            segments=(),
            route_provenance=request.route.provenance,
            fare_provenance=ruleset.metadata,
        )

    effective_day_type = (
        request.day_type
        if request.day_type is not None
        else resolve_default_day_type(request.travel_date)
    )
    billable_segments = _split_billable_segments(request.route)
    segment_results: list[TicketSegmentFare] = []

    for idx, seg in enumerate(billable_segments, start=1):
        rule, reason = _resolve_rule_for_segment(
            ruleset,
            seg,
            request.travel_date,
            effective_day_type,
        )
        if rule is None:
            segment_results.append(
                TicketSegmentFare(
                    segment_index=idx,
                    operator_id=seg.operator_id,
                    line_ids=seg.line_ids,
                    from_station_id=seg.from_station_id,
                    to_station_id=seg.to_station_id,
                    track_distance_m=seg.track_distance_m,
                    stop_count=seg.stop_count,
                    matched_rule_id=None,
                    base_fare_inr=None,
                    discount_inr=None,
                    final_fare_inr=None,
                    status="UNAVAILABLE",
                    unavailable_reason=reason,
                )
            )
            continue

        base, discount, final = _apply_discounts(
            rule,
            request.payment_method,
            request.is_off_peak,
        )
        segment_results.append(
            TicketSegmentFare(
                segment_index=idx,
                operator_id=seg.operator_id,
                line_ids=seg.line_ids,
                from_station_id=seg.from_station_id,
                to_station_id=seg.to_station_id,
                track_distance_m=seg.track_distance_m,
                stop_count=seg.stop_count,
                matched_rule_id=rule.rule_id,
                base_fare_inr=base,
                discount_inr=discount,
                final_fare_inr=final,
                status="CALCULATED",
                unavailable_reason=None,
            )
        )

    calculated_count = sum(1 for s in segment_results if s.status == "CALCULATED")
    if calculated_count == len(segment_results) and segment_results:
        status: OverallFareStatus = "CALCULATED"
        total_base = sum(
            (s.base_fare_inr for s in segment_results if s.base_fare_inr is not None),
            ZERO_INR,
        )
        total_discount = sum(
            (s.discount_inr for s in segment_results if s.discount_inr is not None),
            ZERO_INR,
        )
        total_final = sum(
            (s.final_fare_inr for s in segment_results if s.final_fare_inr is not None),
            ZERO_INR,
        )
    elif calculated_count > 0:
        status = "PARTIAL"
        total_base = None
        total_discount = None
        total_final = None
    else:
        status = "UNAVAILABLE"
        total_base = None
        total_discount = None
        total_final = None

    return FareCalculationResult(
        status=status,
        currency="INR",
        total_base_fare_inr=total_base,
        total_discount_inr=total_discount,
        total_fare_inr=total_final,
        segments=tuple(segment_results),
        route_provenance=request.route.provenance,
        fare_provenance=ruleset.metadata,
    )
