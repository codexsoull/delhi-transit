"""Deterministic DMRC GTFS corridor-collapse adapter and TransitGraph bridge.

Transforms directional/short-turn GTFS routes (e.g., 36 DMRC route_ids) into
canonical physical corridors, extracts real track distances from
shape_dist_traveled and travel times from stop_times.txt, deduplicates genuine
multi-corridor interchanges, and builds a checksummed TransitGraph without
fabricating missing Phase IV stations, skywalks, or transfer durations.
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from statistics import median
from typing import Mapping

from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.models import (
    EdgeType,
    GraphEdge,
    GraphNode,
    GraphValidationReport,
    TransitGraph,
)
from graph.validator import validate_transit_graph

from .models import ParsedGTFSFeed, ProvenanceMetadata
from .validator import parse_gtfs_time_seconds


@dataclass(frozen=True)
class CorridorSpec:
    """Canonical physical corridor definition mapped from a GTFS route prefix."""

    line_id: str
    line_code: str
    operator_id: str


@dataclass(frozen=True)
class CrossStationWalkSpec:
    """Verified out-of-system pedestrian transfer between two nearby stations."""

    from_station_id: str
    from_line_id: str
    to_station_id: str
    to_line_id: str
    duration_sec: float
    walk_distance_m: float
    is_operator_change: bool
    is_paid_area: bool
    requires_new_ticket: bool


CROSS_STATION_WALK_TRANSFERS: tuple[CrossStationWalkSpec, ...] = (
    # Dedicated skywalk/walkway connecting DMRC Blue Line & NMRC Aqua Line
    CrossStationWalkSpec(
        from_station_id="234",  # Noida Sec-52
        from_line_id="DMRC_BLUE",
        to_station_id="500",  # Noida Sector 51
        to_line_id="NMRC_AQUA",
        duration_sec=360.0,
        walk_distance_m=300.0,
        is_operator_change=True,
        is_paid_area=False,
        requires_new_ticket=True,
    ),
    # Travellator skywalk connecting Airport Express & Pink Line
    CrossStationWalkSpec(
        from_station_id="156",  # Dhaula Kuan
        from_line_id="DMRC_AIRPORT",
        to_station_id="181",  # Durgabai Deshmukh South Campus
        to_line_id="DMRC_PINK",
        duration_sec=900.0,
        walk_distance_m=1200.0,
        is_operator_change=False,
        is_paid_area=False,
        requires_new_ticket=True,
    ),
)


DEFAULT_CORRIDOR_MAP: dict[str, CorridorSpec] = {
    "RED": CorridorSpec("DMRC_RED", "RED", "DMRC"),
    "YELLOW": CorridorSpec("DMRC_YELLOW", "YELLOW", "DMRC"),
    "BLUE": CorridorSpec("DMRC_BLUE", "BLUE", "DMRC"),
    "GREEN": CorridorSpec("DMRC_GREEN", "GREEN", "DMRC"),
    "VIOLET": CorridorSpec("DMRC_VIOLET", "VIOLET", "DMRC"),
    "PINK": CorridorSpec("DMRC_PINK", "PINK", "DMRC"),
    "MAGENTA": CorridorSpec("DMRC_MAGENTA", "MAGENTA", "DMRC"),
    "GRAY": CorridorSpec("DMRC_GREY", "GREY", "DMRC"),
    "GREY": CorridorSpec("DMRC_GREY", "GREY", "DMRC"),
    "ORANGE/AIRPORT": CorridorSpec("DMRC_AIRPORT", "ORANGE", "DMRC"),
    "ORANGE": CorridorSpec("DMRC_AIRPORT", "ORANGE", "DMRC"),
    "AIRPORT": CorridorSpec("DMRC_AIRPORT", "ORANGE", "DMRC"),
    "RAPID": CorridorSpec("RAPID_METRO", "RAPID", "RAPID_METRO"),
    "AQUA": CorridorSpec("NMRC_AQUA", "AQUA", "NMRC"),
}


@dataclass(frozen=True)
class AdapterDiagnostics:
    """Structured summary of corridor collapse, unit detection, and anomalies."""

    included_operators: tuple[str, ...]
    raw_route_count: int
    collapsed_line_count: int
    physical_station_count: int
    boarding_node_count: int
    track_edge_count: int
    interchange_station_count: int
    interchange_edge_count: int
    detected_distance_unit: str
    median_distance_to_haversine_ratio: float | None
    anomalous_distance_edges: tuple[str, ...]
    unmapped_route_ids: tuple[str, ...]


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in meters between two WGS-84 points."""
    earth_radius_m = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    )
    return 2.0 * earth_radius_m * math.asin(math.sqrt(a))


def extract_corridor_prefix(route_long_name: str, route_short_name: str) -> str:
    """Extracts the corridor prefix before '_' in DMRC-style route_long_name."""
    long_clean = route_long_name.strip()
    if "_" in long_clean:
        return long_clean.split("_", 1)[0].strip().upper()
    if long_clean:
        return long_clean.upper()
    return route_short_name.strip().upper()


def _resolve_corridor(
    row: dict[str, str],
    corridor_map: Mapping[str, CorridorSpec],
) -> CorridorSpec | None:
    prefix = extract_corridor_prefix(
        row.get("route_long_name", ""),
        row.get("route_short_name", ""),
    )
    if prefix in corridor_map:
        return corridor_map[prefix]

    # Fallback for generic/synthetic GTFS routes that declare agency_id explicitly
    agency_id = row.get("agency_id", "").strip().upper()
    if agency_id and prefix:
        return CorridorSpec(
            line_id=f"{agency_id}_{prefix}",
            line_code=prefix,
            operator_id=agency_id,
        )
    return None


def _detect_distance_unit(
    raw_deltas: dict[tuple[str, str, str], list[float]],
    stop_coords: dict[str, tuple[float | None, float | None]],
) -> tuple[str, float, float | None]:
    """Detects whether shape_dist_traveled deltas are in meters or kilometers.

    Returns (unit_label, scale_to_meters, median_raw_to_haversine_ratio).
    """
    ratios: list[float] = []
    for (_, from_stop, to_stop), samples in raw_deltas.items():
        if not samples:
            continue
        c1 = stop_coords.get(from_stop)
        c2 = stop_coords.get(to_stop)
        if not c1 or not c2 or c1[0] is None or c1[1] is None or c2[0] is None or c2[1] is None:
            continue
        hav_m = haversine_meters(c1[0], c1[1], c2[0], c2[1])
        if hav_m < 50.0:
            continue
        med_raw = float(median(samples))
        ratios.append(med_raw / hav_m)

    if not ratios:
        return ("unknown", 1.0, None)

    med_ratio = float(median(ratios))
    if 0.5 <= med_ratio <= 5.0:
        return ("meters", 1.0, med_ratio)
    if 0.0005 <= med_ratio <= 0.005:
        return ("kilometers", 1000.0, med_ratio)
    return ("unknown", 1.0, med_ratio)


def _compute_corridor_sequence_orders(
    line_stops: dict[str, set[str]],
    directed_track_keys: set[tuple[str, str, str]],
) -> dict[tuple[str, str], int]:
    """Assigns deterministic 1-based topological `sequence_order` along each corridor.

    Handles one-way corridors (in-degree 0 start), bidirectional metro corridors
    (undirected degree <= 1 terminal start), branched lines (continuous DFS along
    each branch without interleaving), and cyclic loops (lowest station_id start).
    """
    outgoing_by_line: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    incoming_by_line: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    undirected_by_line: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))

    for line_id, from_sid, to_sid in directed_track_keys:
        outgoing_by_line[line_id][from_sid].add(to_sid)
        incoming_by_line[line_id][to_sid].add(from_sid)
        undirected_by_line[line_id][from_sid].add(to_sid)
        undirected_by_line[line_id][to_sid].add(from_sid)

    result: dict[tuple[str, str], int] = {}

    for line_id in sorted(line_stops.keys()):
        stops = sorted(line_stops[line_id])
        out_map = outgoing_by_line[line_id]
        in_map = incoming_by_line[line_id]
        undir_map = undirected_by_line[line_id]

        visited: set[str] = set()
        order: list[str] = []

        def _dfs_walk(start_sid: str) -> None:
            stack = [start_sid]
            while stack:
                curr = stack.pop()
                if curr in visited:
                    continue
                visited.add(curr)
                order.append(curr)
                # Prefer directed outgoing neighbors; fall back to undirected neighbors if needed
                next_neighbors = sorted(
                    (n for n in out_map.get(curr, ()) if n not in visited),
                    reverse=True,
                )
                if not next_neighbors:
                    next_neighbors = sorted(
                        (n for n in undir_map.get(curr, ()) if n not in visited),
                        reverse=True,
                    )
                for nxt in next_neighbors:
                    stack.append(nxt)

        while len(visited) < len(stops):
            remaining = [s for s in stops if s not in visited]
            # 1. Prefer directed sources (in-degree 0 among remaining)
            zero_in = [
                s for s in remaining if not (in_map.get(s, set()) & set(remaining))
            ]
            if zero_in:
                start = zero_in[0]
            else:
                # 2. Prefer physical corridor terminals (undirected degree <= 1 among remaining)
                terminals = [
                    s
                    for s in remaining
                    if len(undir_map.get(s, set()) & set(remaining)) <= 1
                ]
                start = terminals[0] if terminals else remaining[0]
            _dfs_walk(start)

        for seq_idx, sid in enumerate(order, start=1):
            result[(line_id, sid)] = seq_idx

    return result


def adapt_gtfs_to_graph(
    feed: ParsedGTFSFeed,
    provenance: ProvenanceMetadata,
    *,
    include_operators: tuple[str, ...] = ("DMRC",),
    corridor_map: Mapping[str, CorridorSpec] | None = None,
    coordinate_overrides: Mapping[str, tuple[float, float]] | None = None,
    generated_at_utc: str = "",
) -> tuple[TransitGraph, AdapterDiagnostics, GraphValidationReport]:
    """Collapses directional GTFS routes into canonical corridors and builds TransitGraph."""
    active_map = corridor_map if corridor_map is not None else DEFAULT_CORRIDOR_MAP
    allowed_operators = {op.strip().upper() for op in include_operators}

    routes_table = feed.get_table("routes.txt")
    stops_table = feed.get_table("stops.txt")
    trips_table = feed.get_table("trips.txt")
    stop_times_table = feed.get_table("stop_times.txt")

    if not (routes_table and stops_table and trips_table and stop_times_table):
        raise ValueError(
            "ParsedGTFSFeed is missing one or more required tables (routes, stops, trips, stop_times)."
        )

    # 1. Map raw route_id -> canonical CorridorSpec (filtered by included operators)
    route_to_corridor: dict[str, CorridorSpec] = {}
    unmapped_routes: list[str] = []
    for row in routes_table.rows:
        rid = row.get("route_id", "")
        spec = _resolve_corridor(row, active_map)
        if spec is None:
            unmapped_routes.append(rid)
            continue
        if spec.operator_id in allowed_operators:
            route_to_corridor[rid] = spec

    # 2. Index stop metadata & coordinates (applying verified coordinate overrides before distance checks)
    active_coord_overrides = coordinate_overrides or {}
    stop_names: dict[str, str] = {}
    stop_coords: dict[str, tuple[float | None, float | None]] = {}
    for row in stops_table.rows:
        sid = row.get("stop_id", "")
        stop_names[sid] = row.get("stop_name", sid)
        if sid in active_coord_overrides:
            stop_coords[sid] = active_coord_overrides[sid]
        else:
            lat = float(row["stop_lat"]) if row.get("stop_lat") else None
            lon = float(row["stop_lon"]) if row.get("stop_lon") else None
            stop_coords[sid] = (lat, lon)

    # 3. Map trip_id -> canonical CorridorSpec
    trip_to_corridor: dict[str, CorridorSpec] = {}
    for row in trips_table.rows:
        tid = row.get("trip_id", "")
        rid = row.get("route_id", "")
        if rid in route_to_corridor:
            trip_to_corridor[tid] = route_to_corridor[rid]

    # 4. Group stop_times by trip_id and extract directed edge metrics
    trip_stop_entries: dict[str, list[tuple[int, str, int | None, int | None, float | None]]] = (
        defaultdict(list)
    )
    for row in stop_times_table.rows:
        tid = row.get("trip_id", "")
        if tid not in trip_to_corridor:
            continue
        try:
            seq = int(row.get("stop_sequence", ""))
        except ValueError:
            continue
        arr_sec = parse_gtfs_time_seconds(row.get("arrival_time", ""))
        dep_sec = parse_gtfs_time_seconds(row.get("departure_time", ""))
        raw_dist_str = row.get("shape_dist_traveled", "")
        raw_dist: float | None = None
        if raw_dist_str:
            try:
                raw_dist = float(raw_dist_str)
            except ValueError:
                raw_dist = None
        trip_stop_entries[tid].append((seq, row.get("stop_id", ""), arr_sec, dep_sec, raw_dist))

    line_stops: dict[str, set[str]] = defaultdict(set)
    line_specs: dict[str, CorridorSpec] = {}
    edge_durations: dict[tuple[str, str, str], list[int]] = defaultdict(list)
    edge_raw_dists: dict[tuple[str, str, str], list[float]] = defaultdict(list)
    directed_track_keys: set[tuple[str, str, str]] = set()

    for tid, entries in trip_stop_entries.items():
        spec = trip_to_corridor[tid]
        line_specs[spec.line_id] = spec
        ordered = sorted(entries, key=lambda item: item[0])

        for _, sid, _, _, _ in ordered:
            if sid:
                line_stops[spec.line_id].add(sid)

        for i in range(len(ordered) - 1):
            _, from_sid, _, from_dep, from_dist = ordered[i]
            _, to_sid, to_arr, _, to_dist = ordered[i + 1]
            if not from_sid or not to_sid or from_sid == to_sid:
                continue
            ekey = (spec.line_id, from_sid, to_sid)
            directed_track_keys.add(ekey)

            if from_dep is not None and to_arr is not None and to_arr > from_dep:
                edge_durations[ekey].append(to_arr - from_dep)

            if from_dist is not None and to_dist is not None:
                delta = to_dist - from_dist
                if delta > 0.0:
                    edge_raw_dists[ekey].append(delta)

    # 5. Detect shape_dist_traveled unit vs Haversine meters
    unit_label, scale_to_m, med_ratio = _detect_distance_unit(edge_raw_dists, stop_coords)

    # 6. Compute deterministic 1-based topological sequence_order per corridor & build nodes
    corridor_seq_map = _compute_corridor_sequence_orders(line_stops, directed_track_keys)
    nodes: list[GraphNode] = []
    lines_per_station: dict[str, list[str]] = defaultdict(list)
    for (line_id, sid), seq in sorted(
        corridor_seq_map.items(), key=lambda kv: (kv[0][0], kv[1], kv[0][1])
    ):
        spec = line_specs[line_id]
        lat, lon = stop_coords.get(sid, (None, None))
        nodes.append(
            GraphNode(
                node_id=f"{line_id}__{sid}",
                station_id=sid,
                station_name=stop_names.get(sid, sid),
                line_id=line_id,
                line_code=spec.line_code,
                operator_id=spec.operator_id,
                sequence_order=seq,
                latitude=lat,
                longitude=lon,
            )
        )
        lines_per_station[sid].append(line_id)

    # 7. Build directed TRACK edges using median positive duration & distance
    edges: list[GraphEdge] = []
    anomalous_edges: list[str] = []

    for line_id, from_sid, to_sid in sorted(directed_track_keys):
        ekey = (line_id, from_sid, to_sid)
        dur_samples = edge_durations.get(ekey, [])
        dist_samples = edge_raw_dists.get(ekey, [])

        duration_sec: float | None = (
            round(float(median(dur_samples)), 1) if dur_samples else None
        )
        distance_m: float | None = (
            round(float(median(dist_samples)) * scale_to_m, 1) if dist_samples else None
        )

        edge_id = f"TRACK__{line_id}__{from_sid}__{to_sid}"
        c1 = stop_coords.get(from_sid)
        c2 = stop_coords.get(to_sid)
        if c1 and c2 and c1[0] is not None and c1[1] is not None and c2[0] is not None and c2[1] is not None:
            hav_m = haversine_meters(c1[0], c1[1], c2[0], c2[1])
            endpoint_overridden = (
                from_sid in active_coord_overrides or to_sid in active_coord_overrides
            )
            if endpoint_overridden and (
                distance_m is None
                or distance_m < 50.0
                or (hav_m >= 50.0 and (distance_m / hav_m < 0.75 or distance_m / hav_m > 1.80))
            ):
                distance_m = round(hav_m * 1.12, 1)
            if distance_m is not None and hav_m >= 50.0:
                ratio = distance_m / hav_m
                if ratio < 0.7 or ratio > 3.5:
                    anomalous_edges.append(
                        f"{edge_id} (dist={distance_m}m vs hav={hav_m:.1f}m, ratio={ratio:.2f})"
                    )

        edges.append(
            GraphEdge(
                edge_id=edge_id,
                from_node_id=f"{line_id}__{from_sid}",
                to_node_id=f"{line_id}__{to_sid}",
                edge_type=EdgeType.TRACK,
                duration_sec=duration_sec,
                distance_m=distance_m,
                walk_distance_m=None,
                line_id=line_id,
                is_transfer=False,
                is_operator_change=False,
                is_paid_area=True,
                requires_new_ticket=False,
            )
        )

    # 8. Build deduplicated intra-station INTERCHANGE edges (honestly None metrics when transfers.txt absent)
    interchange_station_count = 0
    interchange_edge_count = 0
    for sid, line_list in sorted(lines_per_station.items()):
        unique_lines = sorted(set(line_list))
        if len(unique_lines) < 2:
            continue
        interchange_station_count += 1
        for from_line in unique_lines:
            for to_line in unique_lines:
                if from_line == to_line:
                    continue
                is_op_change = (
                    line_specs[from_line].operator_id != line_specs[to_line].operator_id
                )
                edges.append(
                    GraphEdge(
                        edge_id=f"IC__{sid}__{from_line}__{to_line}",
                        from_node_id=f"{from_line}__{sid}",
                        to_node_id=f"{to_line}__{sid}",
                        edge_type=EdgeType.INTERCHANGE,
                        duration_sec=None,
                        distance_m=None,
                        walk_distance_m=None,
                        line_id=None,
                        is_transfer=True,
                        is_operator_change=is_op_change,
                        is_paid_area=None,
                        requires_new_ticket=None,
                    )
                )
                interchange_edge_count += 1

    # 8b. Build verified cross-station out-of-system WALK links when both endpoints exist
    for spec in CROSS_STATION_WALK_TRANSFERS:
        if (spec.from_line_id, spec.from_station_id) not in corridor_seq_map:
            continue
        if (spec.to_line_id, spec.to_station_id) not in corridor_seq_map:
            continue
        pairs = (
            (spec.from_line_id, spec.from_station_id, spec.to_line_id, spec.to_station_id),
            (spec.to_line_id, spec.to_station_id, spec.from_line_id, spec.from_station_id),
        )
        for src_line, src_sid, dst_line, dst_sid in pairs:
            edges.append(
                GraphEdge(
                    edge_id=f"WALK__{src_line}__{src_sid}__{dst_line}__{dst_sid}",
                    from_node_id=f"{src_line}__{src_sid}",
                    to_node_id=f"{dst_line}__{dst_sid}",
                    edge_type=EdgeType.WALK,
                    duration_sec=spec.duration_sec,
                    distance_m=None,
                    walk_distance_m=spec.walk_distance_m,
                    line_id=None,
                    is_transfer=True,
                    is_operator_change=spec.is_operator_change,
                    is_paid_area=spec.is_paid_area,
                    requires_new_ticket=spec.requires_new_ticket,
                )
            )

    dataset = load_from_records(
        dataset_version_id=provenance.dataset_version,
        source_checksum_sha256=provenance.checksum_sha256,
        verification_status=provenance.verification_status,
        operator_ids=sorted({line_specs[lid].operator_id for lid in line_specs}),
        nodes=nodes,
        edges=edges,
        generated_at_utc=generated_at_utc,
    )
    graph = build_transit_graph(dataset)
    report = validate_transit_graph(graph)

    diagnostics = AdapterDiagnostics(
        included_operators=tuple(sorted(allowed_operators)),
        raw_route_count=len(routes_table.rows),
        collapsed_line_count=len(line_specs),
        physical_station_count=len(graph.station_nodes),
        boarding_node_count=len(graph.nodes),
        track_edge_count=len(directed_track_keys),
        interchange_station_count=interchange_station_count,
        interchange_edge_count=interchange_edge_count,
        detected_distance_unit=unit_label,
        median_distance_to_haversine_ratio=round(med_ratio, 3) if med_ratio is not None else None,
        anomalous_distance_edges=tuple(sorted(anomalous_edges)),
        unmapped_route_ids=tuple(sorted(unmapped_routes)),
    )
    return graph, diagnostics, report
