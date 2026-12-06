"""Delhi Transit — Deterministic Multi-Preference Core Routing Engine."""

from .alternatives import (
    corridor_signature,
    find_routes_with_alternatives,
    is_strictly_dominated,
)
from .cost import PathMetrics, make_priority_key
from .engine import find_route
from .models import (
    AlternativeRouteRequest,
    InvalidGraphMetricError,
    NoRouteFoundError,
    RouteLeg,
    RoutePreference,
    RouteRequest,
    RouteResult,
    RouteSearchResponse,
    RoutingError,
    StationNotFoundError,
)

__all__ = [
    "AlternativeRouteRequest",
    "InvalidGraphMetricError",
    "NoRouteFoundError",
    "PathMetrics",
    "RouteLeg",
    "RoutePreference",
    "RouteRequest",
    "RouteResult",
    "RouteSearchResponse",
    "RoutingError",
    "StationNotFoundError",
    "corridor_signature",
    "find_route",
    "find_routes_with_alternatives",
    "is_strictly_dominated",
    "make_priority_key",
]
