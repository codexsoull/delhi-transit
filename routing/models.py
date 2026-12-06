"""Strictly typed, immutable models and exceptions for the routing engine."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum

from graph.models import EdgeType, GraphMetadata


class RoutingError(Exception):
    """Base exception for routing engine failures."""


class StationNotFoundError(RoutingError):
    """Raised when an origin or destination station_id is absent from the graph."""


class NoRouteFoundError(RoutingError):
    """Raised when no valid path exists under the requested constraints."""


class InvalidGraphMetricError(RoutingError):
    """Raised when a required physical metric on a candidate edge is missing or invalid."""


class RoutePreference(str, Enum):
    """Supported deterministic optimization profiles."""

    FASTEST = "fastest"
    FEWEST_CHANGES = "fewest_changes"
    LEAST_WALK = "least_walk"


@dataclass(frozen=True)
class RouteRequest:
    """Commuter route query expressed in canonical physical station IDs."""

    origin_station_id: str
    destination_station_id: str
    preference: RoutePreference = RoutePreference.FASTEST
    allow_walking_transfers: bool = True
    allow_operator_changes: bool = True


@dataclass(frozen=True)
class RouteLeg:
    """Contiguous in-vehicle travel on a single line or an explicit transfer step."""

    leg_type: EdgeType
    from_station_id: str
    from_station_name: str
    to_station_id: str
    to_station_name: str
    from_node_id: str
    to_node_id: str
    line_id: str | None
    line_code: str | None
    operator_id: str | None
    stop_count: int
    duration_sec: float
    distance_m: float
    walk_distance_m: float
    is_paid_area: bool | None
    requires_new_ticket: bool | None
    intermediate_station_ids: tuple[str, ...]


@dataclass(frozen=True)
class RouteResult:
    """Optimal route itinerary with separated physical totals and full provenance."""

    origin_station_id: str
    destination_station_id: str
    preference: RoutePreference
    total_duration_sec: float
    total_track_distance_m: float
    total_walk_distance_m: float
    total_stops: int
    interchange_count: int
    walking_transfer_count: int
    operator_change_count: int
    legs: tuple[RouteLeg, ...]
    provenance: GraphMetadata
