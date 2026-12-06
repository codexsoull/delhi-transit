"""Deterministic applier for audited interchange metric overlays onto a TransitGraph."""

from __future__ import annotations

from graph.builder import compute_graph_checksum
from graph.models import EdgeType, GraphEdge, GraphMetadata, TransitGraph

from .models import (
    InterchangeMetricOverlayEntry,
    InterchangeOverlay,
    OverlayApplyReport,
)


def apply_interchange_overlay(
    graph: TransitGraph,
    overlay: InterchangeOverlay,
) -> tuple[TransitGraph, OverlayApplyReport]:
    """Applies an `InterchangeOverlay` onto matching directed INTERCHANGE/WALK edges.

    Invariants:
    - Unmatched edges remain completely untouched (missing durations stay `None`).
    - Recomputes `GraphMetadata.graph_checksum_sha256` deterministically.
    - Honest Provenance Downgrade: if either the input `TransitGraph` or the
      applied `InterchangeOverlay` has `verification_status != "verified"`, the
      resulting `TransitGraph.metadata.verification_status` is `"unverified"`.
    """
    directed_lookup: dict[tuple[str, str, str], InterchangeMetricOverlayEntry] = {}
    for entry in overlay.entries:
        directed_lookup[(entry.station_id, entry.from_line_id, entry.to_line_id)] = entry
        if entry.bidirectional:
            directed_lookup[(entry.station_id, entry.to_line_id, entry.from_line_id)] = entry

    matched_keys: set[tuple[str, str, str]] = set()
    matched_edge_count = 0
    remaining_missing_duration_edges = 0

    new_adjacency: dict[str, tuple[GraphEdge, ...]] = {}

    for from_node_id, edges in graph.adjacency.items():
        from_node = graph.nodes[from_node_id]
        updated_edges: list[GraphEdge] = []

        for edge in edges:
            if edge.edge_type in (EdgeType.INTERCHANGE, EdgeType.WALK):
                to_node = graph.nodes[edge.to_node_id]
                key = (from_node.station_id, from_node.line_id, to_node.line_id)
                overlay_entry = directed_lookup.get(key)
                if overlay_entry is not None:
                    matched_keys.add(key)
                    matched_edge_count += 1
                    updated_edge = GraphEdge(
                        edge_id=edge.edge_id,
                        from_node_id=edge.from_node_id,
                        to_node_id=edge.to_node_id,
                        edge_type=edge.edge_type,
                        duration_sec=float(overlay_entry.duration_sec),
                        distance_m=edge.distance_m,
                        walk_distance_m=(
                            float(overlay_entry.walk_distance_m)
                            if overlay_entry.walk_distance_m is not None
                            else edge.walk_distance_m
                        ),
                        line_id=edge.line_id,
                        is_transfer=edge.is_transfer,
                        is_operator_change=edge.is_operator_change,
                        is_paid_area=overlay_entry.is_paid_area,
                        requires_new_ticket=overlay_entry.requires_new_ticket,
                    )
                    updated_edges.append(updated_edge)
                else:
                    if edge.duration_sec is None:
                        remaining_missing_duration_edges += 1
                    updated_edges.append(edge)
            else:
                updated_edges.append(edge)

        new_adjacency[from_node_id] = tuple(updated_edges)

    unmatched_overlay_entries: list[str] = []
    for entry in overlay.entries:
        fwd = (entry.station_id, entry.from_line_id, entry.to_line_id)
        rev = (entry.station_id, entry.to_line_id, entry.from_line_id)
        matched_any = fwd in matched_keys or (entry.bidirectional and rev in matched_keys)
        if not matched_any:
            unmatched_overlay_entries.append(
                f"{entry.station_id}:{entry.from_line_id}->{entry.to_line_id}"
            )

    resulting_status = (
        "verified"
        if (
            graph.metadata.verification_status == "verified"
            and overlay.metadata.verification_status == "verified"
        )
        else "unverified"
    )
    resulting_checksum = compute_graph_checksum(graph.nodes, new_adjacency)

    new_metadata = GraphMetadata(
        dataset_version_id=graph.metadata.dataset_version_id,
        source_checksum_sha256=graph.metadata.source_checksum_sha256,
        verification_status=resulting_status,
        operator_ids=graph.metadata.operator_ids,
        generated_at_utc=graph.metadata.generated_at_utc,
        graph_checksum_sha256=resulting_checksum,
    )

    updated_graph = TransitGraph(
        metadata=new_metadata,
        nodes=graph.nodes,
        adjacency=new_adjacency,
        station_nodes=graph.station_nodes,
    )

    report = OverlayApplyReport(
        overlay_id=overlay.metadata.overlay_id,
        overlay_version=overlay.metadata.overlay_version,
        overlay_checksum_sha256=overlay.metadata.checksum_sha256,
        matched_edge_count=matched_edge_count,
        unmatched_overlay_entries=tuple(sorted(unmatched_overlay_entries)),
        remaining_missing_duration_edges=remaining_missing_duration_edges,
        resulting_verification_status=resulting_status,
        resulting_graph_checksum_sha256=resulting_checksum,
    )

    return updated_graph, report
