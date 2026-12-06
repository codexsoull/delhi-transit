"""Pure, deterministic builder for TransitGraph instances."""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

from .loader import RawGraphDataset
from .models import GraphEdge, GraphMetadata, GraphNode, TransitGraph


class GraphBuildError(ValueError):
    """Raised when structural prerequisites for building a TransitGraph fail."""


def _node_to_canonical_dict(node: GraphNode) -> dict[str, Any]:
    return {
        "node_id": node.node_id,
        "station_id": node.station_id,
        "station_name": node.station_name,
        "line_id": node.line_id,
        "line_code": node.line_code,
        "operator_id": node.operator_id,
        "sequence_order": node.sequence_order,
        "latitude": node.latitude,
        "longitude": node.longitude,
    }


def _edge_to_canonical_dict(edge: GraphEdge) -> dict[str, Any]:
    return {
        "edge_id": edge.edge_id,
        "from_node_id": edge.from_node_id,
        "to_node_id": edge.to_node_id,
        "edge_type": edge.edge_type.value,
        "duration_sec": edge.duration_sec,
        "distance_m": edge.distance_m,
        "walk_distance_m": edge.walk_distance_m,
        "line_id": edge.line_id,
        "is_transfer": edge.is_transfer,
        "is_operator_change": edge.is_operator_change,
        "is_paid_area": edge.is_paid_area,
        "requires_new_ticket": edge.requires_new_ticket,
    }


def compute_graph_checksum(
    nodes: dict[str, GraphNode],
    adjacency: dict[str, tuple[GraphEdge, ...]],
) -> str:
    """Computes a deterministic SHA-256 digest over canonical nodes and edges."""
    canonical_nodes = [
        _node_to_canonical_dict(nodes[nid]) for nid in sorted(nodes.keys())
    ]
    canonical_edges: list[dict[str, Any]] = []
    for from_id in sorted(adjacency.keys()):
        for edge in adjacency[from_id]:
            canonical_edges.append(_edge_to_canonical_dict(edge))

    payload = json.dumps(
        {"nodes": canonical_nodes, "edges": canonical_edges},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def build_transit_graph(dataset: RawGraphDataset) -> TransitGraph:
    """Builds a deterministic, immutable TransitGraph from a RawGraphDataset.

    Rejects duplicate node_ids, duplicate edge_ids, and edges pointing to
    non-existent boarding nodes.
    """
    nodes_by_id: dict[str, GraphNode] = {}
    for node in dataset.nodes:
        if node.node_id in nodes_by_id:
            raise GraphBuildError(f"Duplicate node_id detected: '{node.node_id}'")
        nodes_by_id[node.node_id] = node

    sorted_nodes: dict[str, GraphNode] = {
        nid: nodes_by_id[nid] for nid in sorted(nodes_by_id.keys())
    }

    station_buckets: dict[str, list[str]] = defaultdict(list)
    for nid, node in sorted_nodes.items():
        station_buckets[node.station_id].append(nid)

    station_nodes: dict[str, tuple[str, ...]] = {
        sid: tuple(sorted(nids)) for sid, nids in sorted(station_buckets.items())
    }

    seen_edge_ids: set[str] = set()
    outgoing_buckets: dict[str, list[GraphEdge]] = {nid: [] for nid in sorted_nodes}

    for edge in dataset.edges:
        if edge.edge_id in seen_edge_ids:
            raise GraphBuildError(f"Duplicate edge_id detected: '{edge.edge_id}'")
        if edge.from_node_id not in sorted_nodes:
            raise GraphBuildError(
                f"Edge '{edge.edge_id}' references unknown from_node_id '{edge.from_node_id}'"
            )
        if edge.to_node_id not in sorted_nodes:
            raise GraphBuildError(
                f"Edge '{edge.edge_id}' references unknown to_node_id '{edge.to_node_id}'"
            )
        seen_edge_ids.add(edge.edge_id)
        outgoing_buckets[edge.from_node_id].append(edge)

    adjacency: dict[str, tuple[GraphEdge, ...]] = {
        nid: tuple(
            sorted(
                edges,
                key=lambda e: (e.edge_type.value, e.to_node_id, e.edge_id),
            )
        )
        for nid, edges in outgoing_buckets.items()
    }

    operator_set = set(dataset.operator_ids) | {
        node.operator_id for node in sorted_nodes.values() if node.operator_id
    }
    generated_at = dataset.generated_at_utc or datetime.now(timezone.utc).isoformat()
    graph_checksum = compute_graph_checksum(sorted_nodes, adjacency)

    metadata = GraphMetadata(
        dataset_version_id=dataset.dataset_version_id,
        source_checksum_sha256=dataset.source_checksum_sha256,
        verification_status=dataset.verification_status,
        operator_ids=tuple(sorted(operator_set)),
        generated_at_utc=generated_at,
        graph_checksum_sha256=graph_checksum,
    )

    return TransitGraph(
        metadata=metadata,
        nodes=sorted_nodes,
        adjacency=adjacency,
        station_nodes=station_nodes,
    )
