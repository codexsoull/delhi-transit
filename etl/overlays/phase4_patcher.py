"""Deterministic Phase 4 operational network patcher, rename applier & structured alias merger."""

from __future__ import annotations

import dataclasses
import json
import math
from pathlib import Path
from typing import Any

from etl.overlays.loader import load_station_alias_overlay
from etl.supplementary.reconciler import normalize_station_name
from graph.builder import build_transit_graph
from graph.loader import load_from_records
from graph.models import EdgeType, GraphEdge, GraphNode, TransitGraph
from snapshots.models import SnapshotAliasRecord, SnapshotTimingRecord

_CURVED_TRACK_FACTOR = 1.12
_MIN_DISTANCE_RATIO = 0.75
_MAX_DISTANCE_RATIO = 1.80
_NCR_LAT_RANGE = (27.5, 29.5)
_NCR_LON_RANGE = (76.0, 78.5)


def load_station_coordinate_overrides(
    overrides_path: Path | str,
) -> dict[str, tuple[float, float]]:
    """Loads and validates verified WGS-84 station coordinate overrides from JSON."""
    doc = json.loads(Path(overrides_path).read_text(encoding="utf-8"))
    entries = doc.get("overrides", [])
    if not isinstance(entries, list):
        raise ValueError("Coordinate overrides JSON field 'overrides' must be a list.")

    result: dict[str, tuple[float, float]] = {}
    for entry in entries:
        sid = str(entry.get("station_id", "")).strip()
        if not sid:
            raise ValueError("Coordinate override entry is missing 'station_id'.")
        lat = float(entry["latitude"])
        lon = float(entry["longitude"])
        if not (math.isfinite(lat) and math.isfinite(lon)):
            raise ValueError(f"Non-finite coordinate override for station '{sid}'.")
        if not (_NCR_LAT_RANGE[0] <= lat <= _NCR_LAT_RANGE[1]) or not (
            _NCR_LON_RANGE[0] <= lon <= _NCR_LON_RANGE[1]
        ):
            raise ValueError(
                f"Coordinate override for station '{sid}' ({lat}, {lon}) is outside Delhi NCR bounds."
            )
        if sid in result:
            raise ValueError(f"Duplicate coordinate override for station_id '{sid}'.")
        result[sid] = (lat, lon)
    return result


def _needs_distance_recompute(distance_m: float | None, hav_m: float) -> bool:
    if distance_m is None or distance_m < 50.0:
        return True
    if hav_m < 50.0:
        return False
    ratio = distance_m / hav_m
    return ratio < _MIN_DISTANCE_RATIO or ratio > _MAX_DISTANCE_RATIO


def _haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_r = 6_371_000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * earth_r * math.asin(math.sqrt(a))


def apply_phase4_and_renames_to_graph(
    graph: TransitGraph,
    *,
    phase4_path: Path | str | None = None,
    renames_path: Path | str | None = None,
    coordinate_overrides_path: Path | str | None = None,
) -> TransitGraph:
    """Applies coordinate overrides, operational Phase 4 stations/edges, and in-place renames.

    Preserves all existing `station_id` and `node_id` values so bookmarks, saved
    journeys, and fare rules stay valid. Recomputes inconsistent track distances on
    edges touching overridden stations before adding Phase 4 edges, and recomputes
    `graph_checksum_sha256` cleanly.
    """
    coord_overrides: dict[str, tuple[float, float]] = (
        load_station_coordinate_overrides(coordinate_overrides_path)
        if coordinate_overrides_path is not None
        else {}
    )

    rename_map: dict[str, str] = {}
    if renames_path is not None:
        doc = json.loads(Path(renames_path).read_text(encoding="utf-8"))
        for entry in doc.get("renames", []):
            sid = str(entry["station_id"]).strip()
            new_name = str(entry["new_name"]).strip()
            if sid and new_name:
                rename_map[sid] = new_name

    # Collect existing nodes with coordinate overrides and in-place station_name renames
    nodes_by_id: dict[str, GraphNode] = {}
    station_meta: dict[str, tuple[str, float | None, float | None, str]] = {}
    for node in graph.nodes.values():
        updated_name = rename_map.get(node.station_id, node.station_name)
        override_coords = coord_overrides.get(node.station_id)
        lat = override_coords[0] if override_coords is not None else node.latitude
        lon = override_coords[1] if override_coords is not None else node.longitude
        updated_node = GraphNode(
            node_id=node.node_id,
            station_id=node.station_id,
            station_name=updated_name,
            line_id=node.line_id,
            line_code=node.line_code,
            operator_id=node.operator_id,
            sequence_order=node.sequence_order,
            latitude=lat,
            longitude=lon,
        )
        nodes_by_id[updated_node.node_id] = updated_node
        if node.station_id not in station_meta:
            station_meta[node.station_id] = (
                updated_name,
                lat,
                lon,
                node.operator_id,
            )

    edges_by_id: dict[str, GraphEdge] = {}
    for adj_edges in graph.adjacency.values():
        for edge in adj_edges:
            updated_edge = edge
            if edge.edge_type == EdgeType.TRACK and coord_overrides:
                na = nodes_by_id.get(edge.from_node_id)
                nb = nodes_by_id.get(edge.to_node_id)
                if (
                    na is not None
                    and nb is not None
                    and (na.station_id in coord_overrides or nb.station_id in coord_overrides)
                    and na.latitude is not None
                    and na.longitude is not None
                    and nb.latitude is not None
                    and nb.longitude is not None
                ):
                    hav_m = _haversine_meters(
                        na.latitude, na.longitude, nb.latitude, nb.longitude
                    )
                    if _needs_distance_recompute(edge.distance_m, hav_m):
                        updated_edge = dataclasses.replace(
                            edge,
                            distance_m=round(hav_m * _CURVED_TRACK_FACTOR, 1),
                        )
            edges_by_id[updated_edge.edge_id] = updated_edge

    if phase4_path is not None:
        p4 = json.loads(Path(phase4_path).read_text(encoding="utf-8"))

        for st in p4.get("new_stations", []):
            sid = str(st["station_id"]).strip()
            sname = rename_map.get(sid, str(st["station_name"]).strip())
            lat = float(st["latitude"]) if st.get("latitude") is not None else None
            lon = float(st["longitude"]) if st.get("longitude") is not None else None
            op_id = str(st.get("operator_id", "DMRC")).strip()
            station_meta[sid] = (sname, lat, lon, op_id)

        for bn in p4.get("new_boarding_nodes", []):
            nid = str(bn["node_id"]).strip()
            sid = str(bn["station_id"]).strip()
            if nid in nodes_by_id:
                continue
            if sid not in station_meta:
                raise ValueError(f"Phase 4 boarding node '{nid}' references unknown station_id '{sid}'.")
            sname, lat, lon, _ = station_meta[sid]
            nodes_by_id[nid] = GraphNode(
                node_id=nid,
                station_id=sid,
                station_name=sname,
                line_id=str(bn["line_id"]).strip(),
                line_code=str(bn["line_code"]).strip(),
                operator_id=str(bn.get("operator_id", "DMRC")).strip(),
                sequence_order=int(bn["sequence_order"]),
                latitude=lat,
                longitude=lon,
            )

        for te in p4.get("track_edges", []):
            line_id = str(te["line_id"]).strip()
            a_sid = str(te["from_station_id"]).strip()
            b_sid = str(te["to_station_id"]).strip()
            a_nid = f"{line_id}__{a_sid}"
            b_nid = f"{line_id}__{b_sid}"
            if a_nid not in nodes_by_id or b_nid not in nodes_by_id:
                raise ValueError(f"Phase 4 track edge {a_nid} <-> {b_nid} references missing node.")

            duration_sec = float(te["duration_sec"])
            raw_dist = te.get("distance_m")
            if raw_dist is not None:
                distance_m = float(raw_dist)
            else:
                na, nb = nodes_by_id[a_nid], nodes_by_id[b_nid]
                if (
                    na.latitude is not None
                    and na.longitude is not None
                    and nb.latitude is not None
                    and nb.longitude is not None
                ):
                    distance_m = round(
                        _haversine_meters(na.latitude, na.longitude, nb.latitude, nb.longitude)
                        * _CURVED_TRACK_FACTOR,
                        1,
                    )
                else:
                    raise ValueError(f"Phase 4 track edge {a_nid} <-> {b_nid} lacks coordinates and distance_m.")

            for src_sid, dst_sid, src_nid, dst_nid in (
                (a_sid, b_sid, a_nid, b_nid),
                (b_sid, a_sid, b_nid, a_nid),
            ):
                eid = f"TRACK__{line_id}__{src_sid}__{dst_sid}"
                edges_by_id[eid] = GraphEdge(
                    edge_id=eid,
                    from_node_id=src_nid,
                    to_node_id=dst_nid,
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

        for ic in p4.get("interchange_edges", []):
            sid = str(ic["station_id"]).strip()
            l1 = str(ic["from_line_id"]).strip()
            l2 = str(ic["to_line_id"]).strip()
            dur = float(ic.get("duration_sec", 180.0))
            walk_m = float(ic.get("walk_distance_m", 150.0))
            is_paid = bool(ic.get("is_paid_area", True))
            req_ticket = bool(ic.get("requires_new_ticket", False))
            for src_l, dst_l in ((l1, l2), (l2, l1)):
                src_nid = f"{src_l}__{sid}"
                dst_nid = f"{dst_l}__{sid}"
                if src_nid not in nodes_by_id or dst_nid not in nodes_by_id:
                    continue
                is_op_change = nodes_by_id[src_nid].operator_id != nodes_by_id[dst_nid].operator_id
                eid = f"IC__{sid}__{src_l}__{dst_l}"
                edges_by_id[eid] = GraphEdge(
                    edge_id=eid,
                    from_node_id=src_nid,
                    to_node_id=dst_nid,
                    edge_type=EdgeType.INTERCHANGE,
                    duration_sec=dur,
                    distance_m=None,
                    walk_distance_m=walk_m,
                    line_id=None,
                    is_transfer=True,
                    is_operator_change=is_op_change,
                    is_paid_area=is_paid,
                    requires_new_ticket=req_ticket,
                )

    dataset = load_from_records(
        dataset_version_id=graph.metadata.dataset_version_id,
        source_checksum_sha256=graph.metadata.source_checksum_sha256,
        verification_status=graph.metadata.verification_status,
        operator_ids=graph.metadata.operator_ids,
        nodes=tuple(nodes_by_id.values()),
        edges=tuple(edges_by_id.values()),
        generated_at_utc=graph.metadata.generated_at_utc,
    )
    return build_transit_graph(dataset)


def load_structured_aliases(
    *,
    known_stations: set[str],
    existing_alias_overlay_path: Path | str | None = None,
    renames_path: Path | str | None = None,
) -> tuple[SnapshotAliasRecord, ...]:
    """Merges structured rename/former-name aliases with legacy spelling-variant aliases."""
    merged: dict[tuple[str, str], dict[str, Any]] = {}

    if existing_alias_overlay_path is not None:
        legacy = load_station_alias_overlay(Path(existing_alias_overlay_path))
        for entry in legacy.entries:
            sid = entry.canonical_station_id
            if sid not in known_stations:
                continue
            norm = normalize_station_name(entry.raw_alias)
            if not norm:
                continue
            merged[(sid, norm)] = {
                "station_id": sid,
                "alias_name": entry.raw_alias,
                "normalized_alias": norm,
                "alias_type": "SPELLING_VARIANT",
                "is_primary_former_name": False,
            }

    if renames_path is not None:
        doc = json.loads(Path(renames_path).read_text(encoding="utf-8"))
        for entry in doc.get("aliases", []):
            sid = str(entry["station_id"]).strip()
            if sid not in known_stations:
                continue
            alias_name = str(entry["alias_name"]).strip()
            norm = normalize_station_name(alias_name)
            if not norm:
                continue
            alias_type = str(entry.get("alias_type", "SPELLING_VARIANT")).strip().upper()
            if alias_type not in ("FORMER_NAME", "SPELLING_VARIANT", "LOCAL_NAME"):
                alias_type = "SPELLING_VARIANT"
            is_primary = bool(entry.get("is_primary_former_name", False))
            # Structured rename entries always win over legacy SPELLING_VARIANT defaults.
            merged[(sid, norm)] = {
                "station_id": sid,
                "alias_name": alias_name,
                "normalized_alias": norm,
                "alias_type": alias_type,
                "is_primary_former_name": is_primary,
            }

    ordered = sorted(
        merged.values(),
        key=lambda item: (item["station_id"], item["normalized_alias"]),
    )
    return tuple(
        SnapshotAliasRecord(
            alias_id=f"ALIAS__{item['station_id']}__{idx:04d}",
            station_id=item["station_id"],
            alias_name=item["alias_name"],
            normalized_alias=item["normalized_alias"],
            alias_type=item["alias_type"],
            is_primary_former_name=item["is_primary_former_name"],
        )
        for idx, item in enumerate(ordered, start=1)
    )


def merge_phase4_timings(
    existing_timings: tuple[SnapshotTimingRecord, ...],
    phase4_path: Path | str | None,
    known_stations: set[str],
) -> tuple[SnapshotTimingRecord, ...]:
    """Appends WEEKDAY, SATURDAY, and SUNDAY timings for operational Phase 4 stations."""
    if phase4_path is None:
        return existing_timings

    p4 = json.loads(Path(phase4_path).read_text(encoding="utf-8"))
    by_id: dict[str, SnapshotTimingRecord] = {t.timing_id: t for t in existing_timings}
    existing_triples = {
        (t.station_id, t.line_id, t.direction_headsign, t.day_type)
        for t in existing_timings
    }

    for entry in p4.get("timings", []):
        sid = str(entry["station_id"]).strip()
        if sid not in known_stations:
            continue
        lid = str(entry["line_id"]).strip()
        lcode = str(entry["line_code"]).strip()
        headsign = str(entry["direction_headsign"]).strip()
        wk_first = str(entry["weekday_first"]).strip()
        wk_last = str(entry["weekday_last"]).strip()
        wk_trips = int(entry["weekday_trips"])
        sun_first = str(entry.get("sunday_first", wk_first)).strip()
        sun_trips = int(entry.get("sunday_trips", max(1, round(wk_trips * 0.85))))

        slug = normalize_station_name(headsign).replace(" ", "_").upper()[:20]
        rows = (
            ("WEEKDAY", wk_first, wk_last, wk_trips),
            ("SATURDAY", wk_first, wk_last, wk_trips),
            ("SUNDAY", sun_first, wk_last, sun_trips),
        )
        for day_type, first_t, last_t, trips in rows:
            if (sid, lid, headsign, day_type) in existing_triples:
                continue
            tid = f"TM_P4__{sid}__{lid}__{day_type}__{slug}"
            by_id[tid] = SnapshotTimingRecord(
                timing_id=tid,
                station_id=sid,
                line_id=lid,
                line_code=lcode,
                direction_headsign=headsign,
                day_type=day_type,
                first_train_time=first_t,
                last_train_time=last_t,
                trip_count=trips,
            )
            existing_triples.add((sid, lid, headsign, day_type))

    return tuple(by_id[k] for k in sorted(by_id.keys()))


def build_former_to_new_name_map(renames_path: Path | str | None) -> dict[str, str]:
    """Builds a normalized map from every FORMER_NAME alias to its official new station name."""
    if renames_path is None:
        return {}
    doc = json.loads(Path(renames_path).read_text(encoding="utf-8"))
    new_name_by_id: dict[str, str] = {}
    for entry in doc.get("renames", []):
        sid = str(entry.get("station_id", "")).strip()
        new_name = str(entry.get("new_name", "")).strip()
        if sid and new_name:
            new_name_by_id[sid] = new_name

    former_map: dict[str, str] = {}
    for entry in doc.get("aliases", []):
        alias_type = str(entry.get("alias_type", "")).strip().upper()
        if alias_type != "FORMER_NAME":
            continue
        sid = str(entry.get("station_id", "")).strip()
        old_name = str(entry.get("alias_name", "")).strip()
        new_name = new_name_by_id.get(sid)
        if old_name and new_name:
            norm = normalize_station_name(old_name)
            if norm:
                former_map[norm] = new_name
    return former_map


def normalize_renamed_headsigns(
    records: tuple[Any, ...],
    renames_path: Path | str | None,
) -> tuple[Any, ...]:
    """Replaces lingering former station names in `direction_headsign` with official new names."""
    former_map = build_former_to_new_name_map(renames_path)
    if not former_map:
        return records

    updated = []
    for rec in records:
        headsign = str(rec.direction_headsign).strip()
        replacement = former_map.get(normalize_station_name(headsign))
        if replacement and replacement != headsign:
            updated.append(dataclasses.replace(rec, direction_headsign=replacement))
        else:
            updated.append(rec)
    return tuple(updated)
