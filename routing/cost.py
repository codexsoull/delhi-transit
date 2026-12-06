"""Deterministic lexicographic cost profiles for multi-preference Dijkstra."""

from __future__ import annotations

from dataclasses import dataclass

from graph.models import EdgeType, GraphEdge

from .models import InvalidGraphMetricError, RoutePreference

PriorityKey = tuple[float | int, float | int, float | int, int, str]


@dataclass(frozen=True)
class PathMetrics:
    """Cumulative physical metrics along a partial path."""

    duration_sec: float = 0.0
    transfer_count: int = 0
    walk_distance_m: float = 0.0
    stop_count: int = 0


def make_priority_key(
    preference: RoutePreference,
    metrics: PathMetrics,
    node_id: str,
) -> PriorityKey:
    """Builds a deterministic lexicographic priority tuple for heapq."""
    if preference == RoutePreference.FASTEST:
        return (
            metrics.duration_sec,
            metrics.transfer_count,
            metrics.walk_distance_m,
            metrics.stop_count,
            node_id,
        )
    if preference == RoutePreference.FEWEST_CHANGES:
        return (
            metrics.transfer_count,
            metrics.duration_sec,
            metrics.walk_distance_m,
            metrics.stop_count,
            node_id,
        )
    if preference == RoutePreference.LEAST_WALK:
        return (
            metrics.walk_distance_m,
            metrics.transfer_count,
            metrics.duration_sec,
            metrics.stop_count,
            node_id,
        )
    raise ValueError(f"Unsupported RoutePreference: {preference}")


def advance_metrics(current: PathMetrics, edge: GraphEdge) -> PathMetrics:
    """Validates edge physical metrics and returns updated PathMetrics.

    Never fills missing required metrics with guessed constants.
    """
    if edge.duration_sec is None:
        raise InvalidGraphMetricError(
            f"Edge '{edge.edge_id}' ({edge.edge_type.value}) is missing duration_sec."
        )

    duration = float(edge.duration_sec)
    if edge.edge_type == EdgeType.TRACK:
        if duration <= 0.0:
            raise InvalidGraphMetricError(
                f"TRACK edge '{edge.edge_id}' has non-positive duration_sec ({edge.duration_sec})."
            )
        if edge.distance_m is not None and float(edge.distance_m) <= 0.0:
            raise InvalidGraphMetricError(
                f"TRACK edge '{edge.edge_id}' has non-positive distance_m ({edge.distance_m})."
            )
        return PathMetrics(
            duration_sec=current.duration_sec + duration,
            transfer_count=current.transfer_count,
            walk_distance_m=current.walk_distance_m,
            stop_count=current.stop_count + 1,
        )

    # Transfer edges (INTERCHANGE or WALK)
    if duration < 0.0:
        raise InvalidGraphMetricError(
            f"{edge.edge_type.value} edge '{edge.edge_id}' has negative duration_sec ({edge.duration_sec})."
        )
    if edge.walk_distance_m is None:
        raise InvalidGraphMetricError(
            f"{edge.edge_type.value} edge '{edge.edge_id}' is missing walk_distance_m."
        )
    walk_dist = float(edge.walk_distance_m)
    if walk_dist < 0.0:
        raise InvalidGraphMetricError(
            f"{edge.edge_type.value} edge '{edge.edge_id}' has negative walk_distance_m ({edge.walk_distance_m})."
        )

    return PathMetrics(
        duration_sec=current.duration_sec + duration,
        transfer_count=current.transfer_count + 1,
        walk_distance_m=current.walk_distance_m + walk_dist,
        stop_count=current.stop_count,
    )
