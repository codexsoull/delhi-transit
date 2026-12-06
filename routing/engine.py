"""Multi-source, multi-target Dijkstra routing engine and leg aggregator."""

from __future__ import annotations

import heapq

from graph.models import EdgeType, GraphEdge, TransitGraph

from .cost import PathMetrics, PriorityKey, advance_metrics, make_priority_key
from .models import (
    InvalidGraphMetricError,
    NoRouteFoundError,
    RouteLeg,
    RoutePreference,
    RouteRequest,
    RouteResult,
    StationNotFoundError,
)


def _aggregate_edges_to_legs(
    graph: TransitGraph,
    edges: list[GraphEdge],
) -> tuple[RouteLeg, ...]:
    """Aggregates contiguous same-line TRACK edges into single RouteLegs.

    Preserves every INTERCHANGE and WALK edge as its own explicit RouteLeg.
    """
    legs: list[RouteLeg] = []
    idx = 0
    total = len(edges)

    while idx < total:
        edge = edges[idx]

        if edge.edge_type == EdgeType.TRACK:
            group_start = idx
            line_id = edge.line_id
            while (
                idx + 1 < total
                and edges[idx + 1].edge_type == EdgeType.TRACK
                and edges[idx + 1].line_id == line_id
            ):
                idx += 1

            group = edges[group_start : idx + 1]
            first_node = graph.nodes[group[0].from_node_id]
            last_node = graph.nodes[group[-1].to_node_id]
            intermediate_ids = tuple(
                graph.nodes[e.to_node_id].station_id for e in group[:-1]
            )
            leg_duration = sum(float(e.duration_sec or 0.0) for e in group)
            leg_distance = sum(float(e.distance_m or 0.0) for e in group)

            legs.append(
                RouteLeg(
                    leg_type=EdgeType.TRACK,
                    from_station_id=first_node.station_id,
                    from_station_name=first_node.station_name,
                    to_station_id=last_node.station_id,
                    to_station_name=last_node.station_name,
                    from_node_id=first_node.node_id,
                    to_node_id=last_node.node_id,
                    line_id=first_node.line_id,
                    line_code=first_node.line_code,
                    operator_id=first_node.operator_id,
                    stop_count=len(group),
                    duration_sec=leg_duration,
                    distance_m=leg_distance,
                    walk_distance_m=0.0,
                    is_paid_area=group[0].is_paid_area,
                    requires_new_ticket=group[0].requires_new_ticket,
                    intermediate_station_ids=intermediate_ids,
                )
            )
        else:
            from_node = graph.nodes[edge.from_node_id]
            to_node = graph.nodes[edge.to_node_id]
            legs.append(
                RouteLeg(
                    leg_type=edge.edge_type,
                    from_station_id=from_node.station_id,
                    from_station_name=from_node.station_name,
                    to_station_id=to_node.station_id,
                    to_station_name=to_node.station_name,
                    from_node_id=from_node.node_id,
                    to_node_id=to_node.node_id,
                    line_id=None,
                    line_code=None,
                    operator_id=None,
                    stop_count=0,
                    duration_sec=float(edge.duration_sec or 0.0),
                    distance_m=0.0,
                    walk_distance_m=float(edge.walk_distance_m or 0.0),
                    is_paid_area=edge.is_paid_area,
                    requires_new_ticket=edge.requires_new_ticket,
                    intermediate_station_ids=(),
                )
            )

        idx += 1

    return tuple(legs)


def _build_route_result(
    graph: TransitGraph,
    origin_station_id: str,
    destination_station_id: str,
    preference: RoutePreference,
    path_edges: list[GraphEdge],
) -> RouteResult:
    """Converts a sequence of GraphEdges into a complete RouteResult with totals."""
    legs = _aggregate_edges_to_legs(graph, path_edges)
    total_duration = sum(leg.duration_sec for leg in legs)
    total_track_distance = sum(
        leg.distance_m for leg in legs if leg.leg_type == EdgeType.TRACK
    )
    total_walk_distance = sum(leg.walk_distance_m for leg in legs)
    total_stops = sum(leg.stop_count for leg in legs)
    interchange_count = sum(
        1 for leg in legs if leg.leg_type == EdgeType.INTERCHANGE
    )
    walking_transfer_count = sum(
        1 for leg in legs if leg.leg_type == EdgeType.WALK
    )
    operator_change_count = sum(1 for e in path_edges if e.is_operator_change)

    return RouteResult(
        origin_station_id=origin_station_id,
        destination_station_id=destination_station_id,
        preference=preference,
        total_duration_sec=total_duration,
        total_track_distance_m=total_track_distance,
        total_walk_distance_m=total_walk_distance,
        total_stops=total_stops,
        interchange_count=interchange_count,
        walking_transfer_count=walking_transfer_count,
        operator_change_count=operator_change_count,
        legs=legs,
        provenance=graph.metadata,
    )


def _find_route_edges(
    graph: TransitGraph,
    *,
    source_node_ids: tuple[str, ...],
    destination_node_ids: set[str],
    preference: RoutePreference,
    allow_walking_transfers: bool,
    allow_operator_changes: bool,
    excluded_edge_ids: frozenset[str] = frozenset(),
    excluded_node_ids: frozenset[str] = frozenset(),
    excluded_station_ids: frozenset[str] = frozenset(),
    initial_metrics: PathMetrics | None = None,
    raise_on_skipped_unpopulated: bool = True,
) -> tuple[str, list[GraphEdge]] | None:
    """Internal multi-source Dijkstra returning (start_node_id, edge_path) or None."""
    start_metrics = initial_metrics if initial_metrics is not None else PathMetrics()
    best_key: dict[str, PriorityKey] = {}
    best_metrics: dict[str, PathMetrics] = {}
    came_from: dict[str, tuple[str, GraphEdge]] = {}
    heap: list[tuple[PriorityKey, str]] = []
    skipped_unpopulated_edge_ids: list[str] = []

    for node_id in source_node_ids:
        if node_id in excluded_node_ids:
            continue
        key = make_priority_key(preference, start_metrics, node_id)
        best_key[node_id] = key
        best_metrics[node_id] = start_metrics
        heapq.heappush(heap, (key, node_id))

    target_node_id: str | None = None

    while heap:
        current_key, current_node_id = heapq.heappop(heap)
        if current_key != best_key.get(current_node_id):
            continue

        if current_node_id in destination_node_ids:
            target_node_id = current_node_id
            break

        current_metrics = best_metrics[current_node_id]

        for edge in graph.adjacency.get(current_node_id, ()):
            if edge.edge_id in excluded_edge_ids:
                continue
            if edge.edge_type == EdgeType.WALK and not allow_walking_transfers:
                continue
            if edge.is_operator_change and not allow_operator_changes:
                continue
            if edge.from_node_id == edge.to_node_id:
                continue

            next_node_id = edge.to_node_id
            if next_node_id in excluded_node_ids:
                continue
            next_station_id = graph.nodes[next_node_id].station_id
            if next_station_id in excluded_station_ids:
                continue

            # Resilient transfer handling: skip unpopulated INTERCHANGE/WALK edges
            # during expansion rather than aborting same-line journeys.
            if (
                edge.edge_type in (EdgeType.INTERCHANGE, EdgeType.WALK)
                and edge.duration_sec is None
            ):
                skipped_unpopulated_edge_ids.append(edge.edge_id)
                continue

            next_metrics = advance_metrics(current_metrics, edge)
            next_key = make_priority_key(preference, next_metrics, next_node_id)

            existing_key = best_key.get(next_node_id)
            if existing_key is None or next_key < existing_key:
                best_key[next_node_id] = next_key
                best_metrics[next_node_id] = next_metrics
                came_from[next_node_id] = (current_node_id, edge)
                heapq.heappush(heap, (next_key, next_node_id))

    if target_node_id is None:
        if raise_on_skipped_unpopulated and skipped_unpopulated_edge_ids:
            unique_skipped = sorted(set(skipped_unpopulated_edge_ids))
            preview = ", ".join(unique_skipped[:5])
            suffix = (
                f" (+{len(unique_skipped) - 5} more)"
                if len(unique_skipped) > 5
                else ""
            )
            raise InvalidGraphMetricError(
                f"No populated route available; transfer requires unpopulated interchange/walk "
                f"edge(s) missing duration_sec: {preview}{suffix}."
            )
        return None

    path_edges: list[GraphEdge] = []
    cursor = target_node_id
    while cursor in came_from:
        prev_node_id, edge = came_from[cursor]
        path_edges.append(edge)
        cursor = prev_node_id
    path_edges.reverse()
    return (cursor, path_edges)


def find_route(graph: TransitGraph, request: RouteRequest) -> RouteResult:
    """Computes the optimal route between two canonical stations via Dijkstra."""
    origin_nodes = graph.station_nodes.get(request.origin_station_id)
    if not origin_nodes:
        raise StationNotFoundError(
            f"Origin station '{request.origin_station_id}' not found in transit graph."
        )

    destination_nodes = graph.station_nodes.get(request.destination_station_id)
    if not destination_nodes:
        raise StationNotFoundError(
            f"Destination station '{request.destination_station_id}' not found in transit graph."
        )

    if request.origin_station_id == request.destination_station_id:
        return _build_route_result(
            graph,
            request.origin_station_id,
            request.destination_station_id,
            request.preference,
            [],
        )

    found = _find_route_edges(
        graph,
        source_node_ids=origin_nodes,
        destination_node_ids=set(destination_nodes),
        preference=request.preference,
        allow_walking_transfers=request.allow_walking_transfers,
        allow_operator_changes=request.allow_operator_changes,
    )
    if found is None:
        raise NoRouteFoundError(
            f"No route found from '{request.origin_station_id}' to "
            f"'{request.destination_station_id}' under preference '{request.preference.value}'."
        )

    _, path_edges = found
    return _build_route_result(
        graph,
        request.origin_station_id,
        request.destination_station_id,
        request.preference,
        path_edges,
    )
