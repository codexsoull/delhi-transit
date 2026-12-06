"""Strictly typed, Decimal-based models and exceptions for fare calculation."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from enum import Enum
from typing import Literal

from graph.models import GraphMetadata
from routing.models import RouteResult


class FareError(Exception):
    """Base exception for fare engine errors."""


class InvalidFareRuleError(FareError):
    """Raised when one or more FareRule records fail integrity or overlap validation."""


class FareRuleType(str, Enum):
    """Supported schema-aligned fare rule types."""

    DISTANCE_SLAB = "DISTANCE_SLAB"
    STATION_COUNT_SLAB = "STATION_COUNT_SLAB"
    FLAT_FARE = "FLAT_FARE"
    CORRIDOR_OVERRIDE = "CORRIDOR_OVERRIDE"


class DayType(str, Enum):
    """Tariff calendar day-type classification."""

    WEEKDAY = "WEEKDAY"
    SUNDAY_HOLIDAY = "SUNDAY_HOLIDAY"
    ALL = "ALL"


class PaymentMethod(str, Enum):
    """Commuter fare payment method."""

    TOKEN_QR = "TOKEN_QR"
    SMART_CARD = "SMART_CARD"


SegmentFareStatus = Literal["CALCULATED", "UNAVAILABLE"]
OverallFareStatus = Literal["CALCULATED", "PARTIAL", "UNAVAILABLE"]


@dataclass(frozen=True)
class FareRule:
    """Single versioned fare tariff rule loaded from PostgreSQL or JSON fixtures."""

    rule_id: str
    operator_id: str
    line_id: str | None
    rule_type: FareRuleType
    day_type: DayType
    min_value: Decimal | None
    max_value: Decimal | None
    base_fare_inr: Decimal
    smart_card_discount_pct: Decimal = Decimal("0")
    off_peak_discount_pct: Decimal = Decimal("0")
    valid_from: date = date(2020, 1, 1)
    valid_to: date | None = None
    currency: str = "INR"


@dataclass(frozen=True)
class FareRulesetMetadata:
    """Provenance metadata for a loaded FareRuleset."""

    dataset_version_id: str
    source_name: str
    verification_status: str = "unverified"
    ruleset_checksum_sha256: str = ""


@dataclass(frozen=True)
class FareRuleset:
    """Validated, checksummed collection of FareRule records."""

    metadata: FareRulesetMetadata
    rules: tuple[FareRule, ...]


@dataclass(frozen=True)
class FareRequest:
    """Fare evaluation request for a computed RouteResult."""

    route: RouteResult
    travel_date: date
    day_type: DayType = DayType.WEEKDAY
    payment_method: PaymentMethod = PaymentMethod.TOKEN_QR
    is_off_peak: bool = False


@dataclass(frozen=True)
class TicketSegmentFare:
    """Per-ticket fare breakdown for a single operator/paid-area segment."""

    segment_index: int
    operator_id: str
    line_ids: tuple[str, ...]
    from_station_id: str
    to_station_id: str
    track_distance_m: float
    stop_count: int
    matched_rule_id: str | None
    base_fare_inr: Decimal | None
    discount_inr: Decimal | None
    final_fare_inr: Decimal | None
    status: SegmentFareStatus
    unavailable_reason: str | None = None


@dataclass(frozen=True)
class FareCalculationResult:
    """Complete route fare evaluation with dual route + fare provenance."""

    status: OverallFareStatus
    currency: str
    total_base_fare_inr: Decimal | None
    total_discount_inr: Decimal | None
    total_fare_inr: Decimal | None
    segments: tuple[TicketSegmentFare, ...]
    route_provenance: GraphMetadata
    fare_provenance: FareRulesetMetadata
