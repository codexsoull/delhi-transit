"""Deterministic, atomic SQLite snapshot compiler for TransitGraph + FareRuleset."""

from __future__ import annotations

import hashlib
import json
import os
import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Sequence

from fares.models import FareRuleset
from graph.models import TransitGraph

from .models import (
    SNAPSHOT_SCHEMA_VERSION,
    SnapshotAliasRecord,
    SnapshotAmenityRecord,
    SnapshotBuildError,
    SnapshotFacilityItemRecord,
    SnapshotFacilityRecord,
    SnapshotFoodRetailRecord,
    SnapshotGateRecord,
    SnapshotLandmarkRecord,
    SnapshotManifest,
    SnapshotPlatformRecord,
    SnapshotStationLandmarkLinkRecord,
    SnapshotTimingRecord,
)
from .schema import SNAPSHOT_SCHEMA_DDL

_WS_RE = re.compile(r"\s+")


def _normalize_name(value: str) -> str:
    return _WS_RE.sub(" ", value.strip().lower())


def _compute_file_sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _bool_to_int(value: bool | None) -> int | None:
    if value is None:
        return None
    return 1 if value else 0


def _manifest_to_dict(manifest: SnapshotManifest) -> dict[str, Any]:
    return {
        "schema_version": manifest.schema_version,
        "snapshot_filename": manifest.snapshot_filename,
        "sqlite_sha256": manifest.sqlite_sha256,
        "sqlite_size_bytes": manifest.sqlite_size_bytes,
        "dataset_version_id": manifest.dataset_version_id,
        "verification_status": manifest.verification_status,
        "graph_checksum_sha256": manifest.graph_checksum_sha256,
        "ruleset_checksum_sha256": manifest.ruleset_checksum_sha256,
        "operator_ids": list(manifest.operator_ids),
        "table_counts": dict(sorted(manifest.table_counts.items())),
        "compiled_at_utc": manifest.compiled_at_utc,
    }


def compile_sqlite_snapshot(
    graph: TransitGraph,
    output_sqlite_path: Path | str,
    fare_ruleset: FareRuleset | None = None,
    output_manifest_path: Path | str | None = None,
    *,
    station_aliases: Sequence[SnapshotAliasRecord] = (),
    station_gates: Sequence[SnapshotGateRecord] = (),
    station_facilities: Sequence[SnapshotFacilityRecord] = (),
    station_facility_items: Sequence[SnapshotFacilityItemRecord] = (),
    station_timings: Sequence[SnapshotTimingRecord] = (),
    station_platforms: Sequence[SnapshotPlatformRecord] = (),
    station_amenities: Sequence[SnapshotAmenityRecord] = (),
    station_food_retail: Sequence[SnapshotFoodRetailRecord] = (),
    linked_landmarks: Sequence[SnapshotLandmarkRecord] = (),
    station_landmark_links: Sequence[SnapshotStationLandmarkLinkRecord] = (),
    compiled_at_utc: str = "",
) -> SnapshotManifest:
    """Compiles a TransitGraph (and optional FareRuleset) atomically into SQLite + manifest."""
    if not graph.metadata.dataset_version_id or not graph.metadata.dataset_version_id.strip():
        raise SnapshotBuildError("Cannot compile snapshot: graph metadata missing dataset_version_id.")
    if not graph.metadata.verification_status or not graph.metadata.verification_status.strip():
        raise SnapshotBuildError("Cannot compile snapshot: graph metadata missing verification_status.")
    if not graph.metadata.graph_checksum_sha256:
        raise SnapshotBuildError("Cannot compile snapshot: graph metadata missing graph_checksum_sha256.")

    target_path = Path(output_sqlite_path)
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_path.with_name(f".{target_path.name}.tmp")
    if tmp_path.exists():
        tmp_path.unlink()

    compiled_ts = compiled_at_utc or datetime.now(timezone.utc).isoformat()
    ruleset_checksum = (
        fare_ruleset.metadata.ruleset_checksum_sha256 if fare_ruleset is not None else None
    )

    # Derive canonical physical stations deterministically from sorted boarding nodes
    stations_map: dict[str, tuple[str, str, float | None, float | None, str]] = {}
    for station_id in sorted(graph.station_nodes.keys()):
        first_node = graph.nodes[graph.station_nodes[station_id][0]]
        stations_map[station_id] = (
            first_node.station_name,
            _normalize_name(first_node.station_name),
            first_node.latitude,
            first_node.longitude,
            first_node.operator_id,
        )

    all_edges = [
        edge
        for from_id in sorted(graph.adjacency.keys())
        for edge in graph.adjacency[from_id]
    ]
    ordered_edges = sorted(all_edges, key=lambda e: e.edge_id)
    ordered_nodes = [graph.nodes[nid] for nid in sorted(graph.nodes.keys())]
    ordered_rules = (
        sorted(fare_ruleset.rules, key=lambda r: r.rule_id)
        if fare_ruleset is not None
        else []
    )
    ordered_aliases = sorted(station_aliases, key=lambda a: a.alias_id)
    ordered_gates = sorted(station_gates, key=lambda g: g.gate_id)
    if station_facility_items:
        ordered_facility_items = sorted(station_facility_items, key=lambda f: f.facility_id)
    else:
        ordered_facility_items = [
            SnapshotFacilityItemRecord(
                facility_id=f"FAC__{f.station_id}__PARKING",
                station_id=f.station_id,
                category="PARKING",
                title="Parking",
                availability_status=(
                    "AVAILABLE"
                    if f.has_parking is True
                    else ("UNAVAILABLE" if f.has_parking is False else "UNKNOWN")
                ),
                zone="EXTERNAL" if f.has_parking is True else "UNKNOWN",
                level="STREET" if f.has_parking is True else None,
                nearest_gate_code=None,
                quantity=None,
                is_accessible=None,
                details=f.parking_details,
                metadata_json=f.raw_attributes_json,
                verification_level="DMRC_OFFICIAL",
                has_parking=f.has_parking,
                parking_details=f.parking_details,
                raw_attributes_json=f.raw_attributes_json,
            )
            for f in sorted(station_facilities, key=lambda f: f.station_id)
        ]
    ordered_timings = sorted(station_timings, key=lambda t: t.timing_id)
    ordered_platforms = sorted(
        station_platforms,
        key=lambda p: (p.station_id, p.line_id, p.direction_headsign),
    )
    ordered_amenities = sorted(station_amenities, key=lambda a: a.station_id)
    ordered_food_retail = sorted(station_food_retail, key=lambda v: v.venue_id)
    ordered_landmarks = sorted(linked_landmarks, key=lambda lm: lm.landmark_id)
    ordered_landmark_links = sorted(
        station_landmark_links,
        key=lambda lk: (lk.station_id, lk.display_order, lk.landmark_id),
    )

    conn: sqlite3.Connection | None = None
    try:
        conn = sqlite3.connect(str(tmp_path))
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.executescript(SNAPSHOT_SCHEMA_DDL)

        with conn:
            meta_rows = [
                ("schema_version", SNAPSHOT_SCHEMA_VERSION),
                ("dataset_version_id", graph.metadata.dataset_version_id),
                ("verification_status", graph.metadata.verification_status),
                ("graph_checksum_sha256", graph.metadata.graph_checksum_sha256),
                ("ruleset_checksum_sha256", ruleset_checksum or ""),
                ("operator_ids_json", json.dumps(list(graph.metadata.operator_ids))),
                ("compiled_at_utc", compiled_ts),
            ]
            conn.executemany(
                "INSERT INTO snapshot_meta (key, value) VALUES (?, ?);",
                meta_rows,
            )

            conn.executemany(
                """
                INSERT INTO stations (
                  station_id, station_name, normalized_name, latitude, longitude, operator_id
                ) VALUES (?, ?, ?, ?, ?, ?);
                """,
                [
                    (sid, name, norm, lat, lon, op_id)
                    for sid, (name, norm, lat, lon, op_id) in sorted(stations_map.items())
                ],
            )

            if ordered_aliases:
                conn.executemany(
                    """
                    INSERT INTO station_aliases (
                      alias_id, station_id, alias_name, normalized_alias,
                      alias_type, is_primary_former_name
                    ) VALUES (?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            a.alias_id,
                            a.station_id,
                            a.alias_name,
                            a.normalized_alias,
                            a.alias_type,
                            1 if a.is_primary_former_name else 0,
                        )
                        for a in ordered_aliases
                    ],
                )

            conn.executemany(
                """
                INSERT INTO boarding_nodes (
                  node_id, station_id, line_id, line_code, operator_id,
                  sequence_order, latitude, longitude
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);
                """,
                [
                    (
                        n.node_id,
                        n.station_id,
                        n.line_id,
                        n.line_code,
                        n.operator_id,
                        n.sequence_order,
                        n.latitude,
                        n.longitude,
                    )
                    for n in ordered_nodes
                ],
            )

            conn.executemany(
                """
                INSERT INTO graph_edges (
                  edge_id, from_node_id, to_node_id, edge_type, line_id,
                  duration_sec, distance_m, walk_distance_m,
                  is_transfer, is_operator_change, is_paid_area, requires_new_ticket
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                [
                    (
                        e.edge_id,
                        e.from_node_id,
                        e.to_node_id,
                        e.edge_type.value,
                        e.line_id,
                        e.duration_sec,
                        e.distance_m,
                        e.walk_distance_m,
                        1 if e.is_transfer else 0,
                        1 if e.is_operator_change else 0,
                        _bool_to_int(e.is_paid_area),
                        _bool_to_int(e.requires_new_ticket),
                    )
                    for e in ordered_edges
                ],
            )

            if ordered_rules:
                conn.executemany(
                    """
                    INSERT INTO fare_rules (
                      rule_id, operator_id, line_id, rule_type, day_type,
                      min_value, max_value, base_fare_inr,
                      smart_card_discount_pct, off_peak_discount_pct,
                      valid_from, valid_to, currency
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            r.rule_id,
                            r.operator_id,
                            r.line_id,
                            r.rule_type.value,
                            r.day_type.value,
                            str(r.min_value) if r.min_value is not None else None,
                            str(r.max_value) if r.max_value is not None else None,
                            str(r.base_fare_inr),
                            str(r.smart_card_discount_pct),
                            str(r.off_peak_discount_pct),
                            r.valid_from.isoformat(),
                            r.valid_to.isoformat() if r.valid_to is not None else None,
                            r.currency,
                        )
                        for r in ordered_rules
                    ],
                )

            if ordered_gates:
                conn.executemany(
                    """
                    INSERT INTO station_gates (
                      gate_id, station_id, gate_name, landmark, latitude, longitude, is_accessible
                    ) VALUES (?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            g.gate_id,
                            g.station_id,
                            g.gate_name,
                            g.landmark,
                            g.latitude,
                            g.longitude,
                            _bool_to_int(g.is_accessible),
                        )
                        for g in ordered_gates
                    ],
                )

            if ordered_facility_items:
                conn.executemany(
                    """
                    INSERT INTO station_facilities (
                      facility_id, station_id, category, title,
                      availability_status, zone, level, nearest_gate_code,
                      quantity, is_accessible, details, metadata_json,
                      verification_level, has_parking, parking_details,
                      raw_attributes_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            f.facility_id,
                            f.station_id,
                            f.category,
                            f.title,
                            f.availability_status,
                            f.zone,
                            f.level,
                            f.nearest_gate_code,
                            f.quantity,
                            _bool_to_int(f.is_accessible),
                            f.details,
                            f.metadata_json,
                            f.verification_level,
                            _bool_to_int(f.has_parking),
                            f.parking_details,
                            f.raw_attributes_json,
                        )
                        for f in ordered_facility_items
                    ],
                )

            if ordered_timings:
                conn.executemany(
                    """
                    INSERT INTO station_timings (
                      timing_id, station_id, line_id, line_code,
                      direction_headsign, day_type, first_train_time, last_train_time, trip_count
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            t.timing_id,
                            t.station_id,
                            t.line_id,
                            t.line_code,
                            t.direction_headsign,
                            t.day_type,
                            t.first_train_time,
                            t.last_train_time,
                            t.trip_count,
                        )
                        for t in ordered_timings
                    ],
                )

            if ordered_platforms:
                conn.executemany(
                    """
                    INSERT INTO station_platforms (
                      station_id, line_id, direction_headsign,
                      platform_code, platform_label, notes, verification_status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            p.station_id,
                            p.line_id,
                            p.direction_headsign,
                            p.platform_code,
                            p.platform_label,
                            p.notes,
                            p.verification_status,
                        )
                        for p in ordered_platforms
                    ],
                )

            if ordered_amenities:
                conn.executemany(
                    """
                    INSERT INTO station_amenities (
                      station_id, has_food_court, has_snack_shops,
                      has_washroom, has_atm, has_lift,
                      retail_hub_name, area_access,
                      source_attribution, last_verified_date
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            a.station_id,
                            _bool_to_int(a.has_food_court),
                            _bool_to_int(a.has_snack_shops),
                            _bool_to_int(a.has_washroom),
                            _bool_to_int(a.has_atm),
                            _bool_to_int(a.has_lift),
                            a.retail_hub_name,
                            a.area_access,
                            a.source_attribution,
                            a.last_verified_date,
                        )
                        for a in ordered_amenities
                    ],
                )

            if ordered_food_retail:
                conn.executemany(
                    """
                    INSERT INTO station_food_retail (
                      venue_id, station_id, name, venue_type, zone,
                      level, nearest_gate_code, summary, opening_hours,
                      verification_level, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            v.venue_id,
                            v.station_id,
                            v.name,
                            v.venue_type,
                            v.zone,
                            v.level,
                            v.nearest_gate_code,
                            v.summary,
                            v.opening_hours,
                            v.verification_level,
                            v.updated_at,
                        )
                        for v in ordered_food_retail
                    ],
                )

            if ordered_landmarks:
                conn.executemany(
                    """
                    INSERT INTO linked_landmarks (
                      landmark_id, name, aliases_text, category, locality,
                      lat, lng, popularity_score, external_maps_query,
                      verification_level
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            lm.landmark_id,
                            lm.name,
                            lm.aliases_text,
                            lm.category,
                            lm.locality,
                            lm.lat,
                            lm.lng,
                            lm.popularity_score,
                            lm.external_maps_query,
                            lm.verification_level,
                        )
                        for lm in ordered_landmarks
                    ],
                )
                conn.executemany(
                    """
                    INSERT INTO landmark_search_fts (
                      landmark_id, name, aliases_text, locality, category
                    ) VALUES (?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            lm.landmark_id,
                            lm.name,
                            lm.aliases_text,
                            lm.locality or "",
                            lm.category,
                        )
                        for lm in ordered_landmarks
                    ],
                )

            if ordered_landmark_links:
                conn.executemany(
                    """
                    INSERT INTO station_landmark_links (
                      station_id, landmark_id, link_type,
                      recommended_gate_code, walk_distance_m, walk_time_min,
                      wayfinding_note, is_primary_station, display_order
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    [
                        (
                            lk.station_id,
                            lk.landmark_id,
                            lk.link_type,
                            lk.recommended_gate_code,
                            lk.walk_distance_m,
                            lk.walk_time_min,
                            lk.wayfinding_note,
                            1 if lk.is_primary_station else 0,
                            lk.display_order,
                        )
                        for lk in ordered_landmark_links
                    ],
                )

        conn.execute("ANALYZE;")
        conn.execute("PRAGMA journal_mode = DELETE;")
        conn.execute("VACUUM;")
        conn.close()
        conn = None

        os.replace(tmp_path, target_path)
    except Exception as exc:
        if conn is not None:
            conn.close()
        if tmp_path.exists():
            tmp_path.unlink()
        if isinstance(exc, SnapshotBuildError):
            raise
        raise SnapshotBuildError(f"Failed to compile SQLite snapshot: {exc}") from exc

    sqlite_sha256 = _compute_file_sha256(target_path)
    sqlite_size = target_path.stat().st_size

    table_counts = {
        "snapshot_meta": len(meta_rows),
        "stations": len(stations_map),
        "station_aliases": len(ordered_aliases),
        "boarding_nodes": len(ordered_nodes),
        "graph_edges": len(ordered_edges),
        "fare_rules": len(ordered_rules),
        "station_gates": len(ordered_gates),
        "station_facilities": len(ordered_facility_items),
        "station_timings": len(ordered_timings),
        "station_platforms": len(ordered_platforms),
        "station_amenities": len(ordered_amenities),
        "station_food_retail": len(ordered_food_retail),
        "linked_landmarks": len(ordered_landmarks),
        "station_landmark_links": len(ordered_landmark_links),
        "landmark_search_fts": len(ordered_landmarks),
    }

    manifest = SnapshotManifest(
        schema_version=SNAPSHOT_SCHEMA_VERSION,
        snapshot_filename=target_path.name,
        sqlite_sha256=sqlite_sha256,
        sqlite_size_bytes=sqlite_size,
        dataset_version_id=graph.metadata.dataset_version_id,
        verification_status=graph.metadata.verification_status,
        graph_checksum_sha256=graph.metadata.graph_checksum_sha256,
        ruleset_checksum_sha256=ruleset_checksum,
        operator_ids=graph.metadata.operator_ids,
        table_counts=table_counts,
        compiled_at_utc=compiled_ts,
    )

    if output_manifest_path is not None:
        mpath = Path(output_manifest_path)
        mpath.parent.mkdir(parents=True, exist_ok=True)
        mpath.write_text(
            json.dumps(_manifest_to_dict(manifest), indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )

    return manifest
