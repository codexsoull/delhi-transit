"""Deterministic JSON serialization and checksum-verified deserialization for TransitGraph."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from .builder import (
    _edge_to_canonical_dict,
    _node_to_canonical_dict,
    build_transit_graph,
    compute_graph_checksum,
)
from .loader import load_from_records
from .models import EdgeType, GraphEdge, GraphNode, GraphValidationReport, TransitGraph
from .validator import validate_transit_graph

SNAPSHOT_SCHEMA_VERSION = 1


def serialize_graph(graph: TransitGraph) -> str:
    """Serializes a TransitGraph into a deterministic, canonical JSON string."""
    nodes_payload = [
        _node_to_canonical_dict(graph.nodes[nid])
        for nid in sorted(graph.nodes.keys())
    ]
    edges_payload = [
        _edge_to_canonical_dict(edge)
        for nid in sorted(graph.adjacency.keys())
        for edge in graph.adjacency[nid]
    ]
    station_nodes_payload = {
        sid: list(nids) for sid, nids in sorted(graph.station_nodes.items())
    }

    document: dict[str, Any] = {
        "schema_version": SNAPSHOT_SCHEMA_VERSION,
        "metadata": {
            "dataset_version_id": graph.metadata.dataset_version_id,
            "source_checksum_sha256": graph.metadata.source_checksum_sha256,
            "verification_status": graph.metadata.verification_status,
            "operator_ids": list(graph.metadata.operator_ids),
            "generated_at_utc": graph.metadata.generated_at_utc,
            "graph_checksum_sha256": graph.metadata.graph_checksum_sha256,
        },
        "station_nodes": station_nodes_payload,
        "nodes": nodes_payload,
        "edges": edges_payload,
    }
    return json.dumps(document, sort_keys=True, indent=2, ensure_ascii=True) + "\n"


def deserialize_graph(payload: str) -> TransitGraph:
    """Deserializes a JSON graph snapshot and verifies its SHA-256 integrity checksum."""
    doc = json.loads(payload)
    meta = doc["metadata"]

    nodes = [
        GraphNode(
            node_id=item["node_id"],
            station_id=item["station_id"],
            station_name=item["station_name"],
            line_id=item["line_id"],
            line_code=item["line_code"],
            operator_id=item["operator_id"],
            sequence_order=int(item["sequence_order"]),
            latitude=item.get("latitude"),
            longitude=item.get("longitude"),
        )
        for item in doc["nodes"]
    ]
    edges = [
        GraphEdge(
            edge_id=item["edge_id"],
            from_node_id=item["from_node_id"],
            to_node_id=item["to_node_id"],
            edge_type=EdgeType(item["edge_type"]),
            duration_sec=item.get("duration_sec"),
            distance_m=item.get("distance_m"),
            walk_distance_m=item.get("walk_distance_m"),
            line_id=item.get("line_id"),
            is_transfer=bool(item.get("is_transfer", False)),
            is_operator_change=bool(item.get("is_operator_change", False)),
            is_paid_area=item.get("is_paid_area"),
            requires_new_ticket=item.get("requires_new_ticket"),
        )
        for item in doc["edges"]
    ]

    dataset = load_from_records(
        dataset_version_id=meta["dataset_version_id"],
        source_checksum_sha256=meta["source_checksum_sha256"],
        verification_status=meta["verification_status"],
        operator_ids=meta.get("operator_ids", ()),
        generated_at_utc=meta.get("generated_at_utc", ""),
        nodes=nodes,
        edges=edges,
    )
    rebuilt = build_transit_graph(dataset)

    expected_checksum = meta.get("graph_checksum_sha256", "")
    actual_checksum = compute_graph_checksum(rebuilt.nodes, rebuilt.adjacency)
    if expected_checksum != actual_checksum:
        raise ValueError(
            f"Graph snapshot checksum mismatch: expected '{expected_checksum}', got '{actual_checksum}'"
        )
    return rebuilt


def export_graph_snapshot(
    graph: TransitGraph,
    output_path: str | Path,
    *,
    require_valid: bool = True,
) -> GraphValidationReport:
    """Validates and writes a deterministic JSON graph snapshot to disk."""
    report = validate_transit_graph(graph)
    if require_valid and not report.is_valid:
        raise ValueError(
            f"Cannot export invalid transit graph ({report.error_count} error(s))."
        )
    path = Path(output_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(serialize_graph(graph), encoding="utf-8")
    return report


def load_graph_snapshot(input_path: str | Path) -> TransitGraph:
    """Loads and checksum-verifies a TransitGraph from a JSON snapshot file."""
    path = Path(input_path)
    return deserialize_graph(path.read_text(encoding="utf-8"))
