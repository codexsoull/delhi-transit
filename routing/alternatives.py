"""Yen's K-shortest loopless paths, corridor deduplication, and dominance pruning."""

from __future__ import annotations

import heapq

from graph.models import EdgeType, GraphEdge, TransitGraph

from .cost import PathMetrics, PriorityKey, advance_metrics, make_priority_key
from .engine import _build_route_result, _find_route_edges
from .models import (
    AlternativeRouteRequest,
    NoRouteFoundError,
    RoutePreference,
    RouteResult,
    RouteSearchResponse,
    StationNotFoundError,
)


def corridor_signature(route: RouteResult) -> tuple[str, ...]:
    """Canonical sequence of TRACK line_ids and WALK transfer station pairs."""
    tokens: list[str] = []
    for leg in route.legs:
        if leg.leg_type == EdgeType.TRACK and leg.line_id is not None:
            token = f"LINE:{leg.line_id}"
        elif leg.leg_type == EdgeType.WALK:
            token = f"WALK:{leg.from_station_id}->{leg.to_station_id}"
        else:
            continue
        if not tokens or tokens[-1] != token:
            tokens.append(token)
    return tuple(tokens)


def is_strictly_dominated(candidate: RouteResult, reference: RouteResult) -> bool:
    """True if reference is <= candidate on all 4 dimensions and strictly < on at least one."""
    ref_vec = (
        reference.total_duration_sec,
        reference.interchange_count + reference.walking_transfer_count,
        reference.total_walk_distance_m,
        reference.total_stops,
    )
    cand_vec = (
        candidate.total_duration_sec,
        candidate.interchange_count + candidate.walking_transfer_count,
        candidate.total_walk_distance_m,
        candidate.total_stops,
    )
    return all(r <= c for r, c in zip(ref_vec, cand_vec)) and any(
        r < c for r, c in zip(ref_vec, cand_vec)
    )


def _has_physical_station_loop(
    graph: TransitGraph,
    edges: list[GraphEdge],
) -> bool:
    """Checks whether an edge sequence revisits any physical station_id after leaving it."""
    if not edges:
        return False
    current_station = graph.nodes[edges[0].from_node_id].station_id
    visited_stations = {current_station}
    for edge in edges:
        next_station = graph.nodes[edge.to_node_id].station_id
        if next_station != current_station:
            if next_station in visited_stations:
                return True
            visited_stations.add(next_station)
            current_station = next_station
    return False


def _compute_path_metrics(edges: list[GraphEdge]) -> PathMetrics:
    metrics = PathMetrics()
    for edge in edges:
        metrics = advance_metrics(metrics, edge)
    return metrics


def _route_sort_key(
    route: RouteResult,
    preference: RoutePreference,
) -> tuple[PriorityKey, tuple[str, ...]]:
    metrics = PathMetrics(
        duration_sec=route.total_duration_sec,
        transfer_count=route.interchange_count + route.walking_transfer_count,
        walk_distance_m=route.total_walk_distance_m,
        stop_count=route.total_stops,
    )
    last_node = route.legs[-1].to_node_id if route.legs else route.destination_station_id
    return (make_priority_key(preference, metrics, last_node), corridor_signature(route))


def find_routes_with_alternatives(
    graph: TransitGraph,
    request: AlternativeRouteRequest,
) -> RouteSearchResponse:
    """Finds primary optimal route plus deduplicated, non-dominated alternatives via Yen's algorithm."""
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
        primary = _build_route_result(
            graph,
            request.origin_station_id,
            request.destination_station_id,
            request.preference,
            [],
        )
        return RouteSearchResponse(
            origin_station_id=request.origin_station_id,
            destination_station_id=request.destination_station_id,
            preference=request.preference,
            primary_route=primary,
            alternatives=(),
            candidate_count=0,
            pruned_count=0,
            provenance=graph.metadata,
        )

    dest_node_set = set(destination_nodes)
    first_found = _find_route_edges(
        graph,
        source_node_ids=origin_nodes,
        destination_node_ids=dest_node_set,
        preference=request.preference,
        allow_walking_transfers=request.allow_walking_transfers,
        allow_operator_changes=request.allow_operator_changes,
    )
    if first_found is None:
        raise NoRouteFoundError(
            f"No route found from '{request.origin_station_id}' to "
            f"'{request.destination_station_id}' under preference '{request.preference.value}'."
        )

    primary_start, primary_edges = first_found
    primary_route = _build_route_result(
        graph,
        request.origin_station_id,
        request.destination_station_id,
        request.preference,
        primary_edges,
    )

    if request.max_alternatives == 0:
        return RouteSearchResponse(
            origin_station_id=request.origin_station_id,
            destination_station_id=request.destination_station_id,
            preference=request.preference,
            primary_route=primary_route,
            alternatives=(),
            candidate_count=0,
            pruned_count=0,
            provenance=graph.metadata,
        )

    # Bounded raw Yen's K-shortest loopless paths
    max_raw_paths = max(request.max_alternatives * 6, 12)
    accepted_raw: list[tuple[str, list[GraphEdge]]] = [(primary_start, primary_edges)]
    seen_edge_tuples: set[tuple[str, ...]] = {tuple(e.edge_id for e in primary_edges)}
    candidate_heap: list[tuple[PriorityKey, tuple[str, ...], str, list[GraphEdge]]] = []

    while len(accepted_raw) < max_raw_paths:
        prev_start, prev_edges = accepted_raw[-1]

        for spur_idx in range(len(prev_edges)):
            root_edges = prev_edges[:spur_idx]
            root_edge_ids = tuple(e.edge_id for e in root_edges)

            blocked_edges: set[str] = set()
            if spur_idx == 0:
                # Multi-source spur at origin: block first edge of every previously accepted path
                for _, existing_edges in accepted_raw:
                    if existing_edges:
                        blocked_edges.add(existing_edges[0].edge_id)
                spur_sources = origin_nodes
                excluded_nodes: frozenset[str] = frozenset()
                excluded_stations: frozenset[str] = frozenset()
                root_metrics = PathMetrics()
            else:
                spur_node_id = root_edges[-1].to_node_id
                spur_station_id = graph.nodes[spur_node_id].station_id
                for _, existing_edges in accepted_raw:
                    if (
                        len(existing_edges) > spur_idx
                        and tuple(e.edge_id for e in existing_edges[:spur_idx]) == root_edge_ids
                    ):
                        blocked_edges.add(existing_edges[spur_idx].edge_id)

                root_node_ids = [prev_start] + [e.to_node_id for e in root_edges[:-1]]
                excluded_nodes = frozenset(root_node_ids)
                excluded_stations = frozenset(
                    graph.nodes[nid].station_id
                    for nid in root_node_ids
                    if graph.nodes[nid].station_id != spur_station_id
                )
                spur_sources = (spur_node_id,)
                root_metrics = _compute_path_metrics(root_edges)

            spur_found = _find_route_edges(
                graph,
                source_node_ids=spur_sources,
                destination_node_ids=dest_node_set,
                preference=request.preference,
                allow_walking_transfers=request.allow_walking_transfers,
                allow_operator_changes=request.allow_operator_changes,
                excluded_edge_ids=frozenset(blocked_edges),
                excluded_node_ids=excluded_nodes,
                excluded_station_ids=excluded_stations,
                initial_metrics=root_metrics,
                raise_on_skipped_unpopulated=False,
            )
            if spur_found is None:
                continue

            spur_start, spur_edges = spur_found
            total_edges = root_edges + spur_edges
            if not total_edges:
                continue

            edge_tuple = tuple(e.edge_id for e in total_edges)
            if edge_tuple in seen_edge_tuples:
                continue
            if _has_physical_station_loop(graph, total_edges):
                continue

            seen_edge_tuples.add(edge_tuple)
            total_metrics = _compute_path_metrics(total_edges)
            end_node_id = total_edges[-1].to_node_id
            total_start = prev_start if spur_idx > 0 else spur_start
            priority = make_priority_key(request.preference, total_metrics, end_node_id)
            heapq.heappush(candidate_heap, (priority, edge_tuple, total_start, total_edges))

        if not candidate_heap:
            break

        _, _, next_start, next_edges = heapq.heappop(candidate_heap)
        accepted_raw.append((next_start, next_edges))

    # Filter raw alternatives: corridor deduplication, detour cap, strict dominance
    raw_candidates = [
        _build_route_result(
            graph,
            request.origin_station_id,
            request.destination_station_id,
            request.preference,
            edges,
        )
        for _, edges in accepted_raw[1:]
    ]

    max_allowed_duration = primary_route.total_duration_sec * request.max_duration_ratio
    accepted_routes: list[RouteResult] = [primary_route]
    seen_corridors: set[tuple[str, ...]] = {corridor_signature(primary_route)}
    alternatives: list[RouteResult] = []
    pruned_count = 0

    for candidate in raw_candidates:
        sig = corridor_signature(candidate)
        if sig in seen_corridors:
            pruned_count += 1
            continue
        if candidate.total_duration_sec > max_allowed_duration:
            pruned_count += 1
            continue
        if any(is_strictly_dominated(candidate, ref) for ref in accepted_routes):
            pruned_count += 1
            continue

        seen_corridors.add(sig)
        accepted_routes.append(candidate)
        alternatives.append(candidate)
        if len(alternatives) >= request.max_alternatives:
            break

    alternatives.sort(key=lambda r: _route_sort_key(r, request.preference))

    return RouteSearchResponse(
        origin_station_id=request.origin_station_id,
        destination_station_id=request.destination_station_id,
        preference=request.preference,
        primary_route=primary_route,
        alternatives=tuple(alternatives),
        candidate_count=len(raw_candidates),
        pruned_count=pruned_count,
        provenance=graph.metadata,
    )
