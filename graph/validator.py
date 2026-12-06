"""Structural topology and physical integrity validator for TransitGraph."""

from __future__ import annotations

from collections import deque

from .models import (
    ComponentAnalysis,
    EdgeType,
    GraphValidationIssue,
    GraphValidationReport,
    TransitGraph,
)

VALID_VERIFICATION_STATUSES: frozenset[str] = frozenset(
    {"unverified", "pending_review", "verified", "deprecated"}
)


def _compute_weak_components(graph: TransitGraph) -> tuple[tuple[str, ...], ...]:
    undirected: dict[str, set[str]] = {nid: set() for nid in graph.nodes}
    for from_id, edges in graph.adjacency.items():
        for edge in edges:
            undirected[from_id].add(edge.to_node_id)
            undirected[edge.to_node_id].add(from_id)

    visited: set[str] = set()
    components: list[tuple[str, ...]] = []
    for start in sorted(graph.nodes.keys()):
        if start in visited:
            continue
        comp: list[str] = []
        queue: deque[str] = deque([start])
        visited.add(start)
        while queue:
            curr = queue.popleft()
            comp.append(curr)
            for nxt in sorted(undirected[curr]):
                if nxt not in visited:
                    visited.add(nxt)
                    queue.append(nxt)
        components.append(tuple(sorted(comp)))
    return tuple(components)


def _compute_strong_components(graph: TransitGraph) -> tuple[tuple[str, ...], ...]:
    """Iterative Kosaraju strongly connected components (topology check only)."""
    visited: set[str] = set()
    finish_order: list[str] = []

    for start in sorted(graph.nodes.keys()):
        if start in visited:
            continue
        stack: list[tuple[str, int]] = [(start, 0)]
        visited.add(start)
        while stack:
            node_id, edge_idx = stack[-1]
            edges = graph.adjacency.get(node_id, ())
            if edge_idx < len(edges):
                stack[-1] = (node_id, edge_idx + 1)
                nxt = edges[edge_idx].to_node_id
                if nxt not in visited:
                    visited.add(nxt)
                    stack.append((nxt, 0))
            else:
                stack.pop()
                finish_order.append(node_id)

    reverse_adj: dict[str, list[str]] = {nid: [] for nid in graph.nodes}
    for from_id, edges in graph.adjacency.items():
        for edge in edges:
            reverse_adj[edge.to_node_id].append(from_id)

    visited.clear()
    sccs: list[tuple[str, ...]] = []
    for start in reversed(finish_order):
        if start in visited:
            continue
        comp: list[str] = []
        stack_rev: list[str] = [start]
        visited.add(start)
        while stack_rev:
            curr = stack_rev.pop()
            comp.append(curr)
            for nxt in sorted(reverse_adj[curr]):
                if nxt not in visited:
                    visited.add(nxt)
                    stack_rev.append(nxt)
        sccs.append(tuple(sorted(comp)))

    return tuple(sorted(sccs, key=lambda c: c[0]))


def validate_transit_graph(graph: TransitGraph) -> GraphValidationReport:
    """Validates topology, transfer invariants, physical metrics, and provenance."""
    issues: list[GraphValidationIssue] = []

    # 1. Provenance Continuity (Error)
    if not graph.metadata.dataset_version_id or not graph.metadata.dataset_version_id.strip():
        issues.append(
            GraphValidationIssue(
                severity="error",
                code="MISSING_DATASET_VERSION",
                message="Graph metadata is missing dataset_version_id.",
            )
        )
    if (
        not graph.metadata.verification_status
        or graph.metadata.verification_status not in VALID_VERIFICATION_STATUSES
    ):
        issues.append(
            GraphValidationIssue(
                severity="error",
                code="INVALID_VERIFICATION_STATUS",
                message=f"Invalid or missing verification_status '{graph.metadata.verification_status}'.",
            )
        )

    track_in_degree: dict[str, int] = {nid: 0 for nid in graph.nodes}
    track_out_degree: dict[str, int] = {nid: 0 for nid in graph.nodes}
    directed_pairs: set[tuple[str, str, EdgeType]] = set()
    all_edges = []

    for from_id, edges in graph.adjacency.items():
        for edge in edges:
            all_edges.append(edge)
            directed_pairs.add((edge.from_node_id, edge.to_node_id, edge.edge_type))

            from_node = graph.nodes.get(edge.from_node_id)
            to_node = graph.nodes.get(edge.to_node_id)
            if from_node is None or to_node is None:
                issues.append(
                    GraphValidationIssue(
                        severity="error",
                        code="MISSING_ENDPOINT_NODE",
                        message=f"Edge '{edge.edge_id}' references a missing node.",
                        entity_id=edge.edge_id,
                    )
                )
                continue

            if edge.from_node_id == edge.to_node_id:
                issues.append(
                    GraphValidationIssue(
                        severity="error",
                        code="SELF_LOOP_EDGE",
                        message=f"Edge '{edge.edge_id}' connects node '{edge.from_node_id}' to itself.",
                        entity_id=edge.edge_id,
                    )
                )

            # 2. Transfer Separation Invariants & 3. Physical Metric Integrity
            if edge.edge_type == EdgeType.TRACK:
                track_out_degree[edge.from_node_id] += 1
                track_in_degree[edge.to_node_id] += 1

                if from_node.line_id != to_node.line_id:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="TRACK_CROSS_LINE",
                            message=f"TRACK edge '{edge.edge_id}' connects different lines ('{from_node.line_id}' -> '{to_node.line_id}').",
                            entity_id=edge.edge_id,
                        )
                    )
                if from_node.station_id == to_node.station_id:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="TRACK_SAME_STATION",
                            message=f"TRACK edge '{edge.edge_id}' connects nodes within the same station '{from_node.station_id}'.",
                            entity_id=edge.edge_id,
                        )
                    )
                if edge.line_id != from_node.line_id:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="TRACK_LINE_MISMATCH",
                            message=f"TRACK edge '{edge.edge_id}' line_id '{edge.line_id}' does not match endpoint line '{from_node.line_id}'.",
                            entity_id=edge.edge_id,
                        )
                    )
                if edge.duration_sec is None:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="MISSING_TRACK_DURATION",
                            message=f"TRACK edge '{edge.edge_id}' is missing duration_sec.",
                            entity_id=edge.edge_id,
                        )
                    )
                elif edge.duration_sec <= 0:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="INVALID_TRACK_DURATION",
                            message=f"TRACK edge '{edge.edge_id}' has non-positive duration_sec ({edge.duration_sec}).",
                            entity_id=edge.edge_id,
                        )
                    )
                if edge.distance_m is None:
                    issues.append(
                        GraphValidationIssue(
                            severity="warning",
                            code="MISSING_TRACK_DISTANCE",
                            message=f"TRACK edge '{edge.edge_id}' is missing distance_m (not defaulted).",
                            entity_id=edge.edge_id,
                        )
                    )
                elif edge.distance_m <= 0:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="INVALID_TRACK_DISTANCE",
                            message=f"TRACK edge '{edge.edge_id}' has non-positive distance_m ({edge.distance_m}).",
                            entity_id=edge.edge_id,
                        )
                    )

            elif edge.edge_type == EdgeType.INTERCHANGE:
                if from_node.station_id != to_node.station_id:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="INTERCHANGE_DIFFERENT_STATIONS",
                            message=(
                                f"INTERCHANGE edge '{edge.edge_id}' must connect boarding nodes at the same station "
                                f"('{from_node.station_id}' != '{to_node.station_id}')."
                            ),
                            entity_id=edge.edge_id,
                        )
                    )
                if from_node.line_id == to_node.line_id:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="INTERCHANGE_SAME_LINE",
                            message=f"INTERCHANGE edge '{edge.edge_id}' connects nodes on the same line '{from_node.line_id}'.",
                            entity_id=edge.edge_id,
                        )
                    )
                if edge.duration_sec is None:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="MISSING_INTERCHANGE_DURATION",
                            message=f"INTERCHANGE edge '{edge.edge_id}' is missing duration_sec.",
                            entity_id=edge.edge_id,
                        )
                    )
                elif edge.duration_sec < 0:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="NEGATIVE_INTERCHANGE_DURATION",
                            message=f"INTERCHANGE edge '{edge.edge_id}' has negative duration_sec ({edge.duration_sec}).",
                            entity_id=edge.edge_id,
                        )
                    )
                if edge.walk_distance_m is not None and edge.walk_distance_m < 0:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="NEGATIVE_WALK_DISTANCE",
                            message=f"INTERCHANGE edge '{edge.edge_id}' has negative walk_distance_m ({edge.walk_distance_m}).",
                            entity_id=edge.edge_id,
                        )
                    )

            elif edge.edge_type == EdgeType.WALK:
                if from_node.station_id == to_node.station_id:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="WALK_SAME_STATION",
                            message=(
                                f"WALK edge '{edge.edge_id}' must connect physically distinct stations "
                                f"(both endpoints are '{from_node.station_id}')."
                            ),
                            entity_id=edge.edge_id,
                        )
                    )
                expected_op_change = from_node.operator_id != to_node.operator_id
                if edge.is_operator_change != expected_op_change:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="WALK_OPERATOR_CHANGE_MISMATCH",
                            message=(
                                f"WALK edge '{edge.edge_id}' has is_operator_change={edge.is_operator_change} "
                                f"but endpoints belong to '{from_node.operator_id}' and '{to_node.operator_id}'."
                            ),
                            entity_id=edge.edge_id,
                        )
                    )
                if edge.duration_sec is None:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="MISSING_WALK_DURATION",
                            message=f"WALK edge '{edge.edge_id}' is missing duration_sec.",
                            entity_id=edge.edge_id,
                        )
                    )
                elif edge.duration_sec < 0:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="NEGATIVE_WALK_DURATION",
                            message=f"WALK edge '{edge.edge_id}' has negative duration_sec ({edge.duration_sec}).",
                            entity_id=edge.edge_id,
                        )
                    )
                if edge.walk_distance_m is None:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="MISSING_WALK_DISTANCE",
                            message=f"WALK edge '{edge.edge_id}' is missing walk_distance_m.",
                            entity_id=edge.edge_id,
                        )
                    )
                elif edge.walk_distance_m < 0:
                    issues.append(
                        GraphValidationIssue(
                            severity="error",
                            code="NEGATIVE_WALK_DISTANCE",
                            message=f"WALK edge '{edge.edge_id}' has negative walk_distance_m ({edge.walk_distance_m}).",
                            entity_id=edge.edge_id,
                        )
                    )

    # 4. Orphan Boarding Nodes (zero incoming AND zero outgoing TRACK edges)
    for nid in sorted(graph.nodes.keys()):
        if track_in_degree[nid] == 0 and track_out_degree[nid] == 0:
            issues.append(
                GraphValidationIssue(
                    severity="error",
                    code="ORPHAN_BOARDING_NODE",
                    message=f"Boarding node '{nid}' has zero incoming and zero outgoing TRACK edges.",
                    entity_id=nid,
                )
            )

    # 5. Bidirectional Symmetry Check (Warning)
    for edge in all_edges:
        if edge.edge_type in (EdgeType.TRACK, EdgeType.INTERCHANGE):
            reverse_key = (edge.to_node_id, edge.from_node_id, edge.edge_type)
            if reverse_key not in directed_pairs:
                issues.append(
                    GraphValidationIssue(
                        severity="warning",
                        code="ONE_WAY_EDGE",
                        message=(
                            f"{edge.edge_type.value} edge '{edge.edge_id}' "
                            f"({edge.from_node_id} -> {edge.to_node_id}) has no reverse edge."
                        ),
                        entity_id=edge.edge_id,
                    )
                )

    # 6. Connected Components Analysis
    weak_comps = _compute_weak_components(graph)
    strong_comps = _compute_strong_components(graph)
    comp_analysis = ComponentAnalysis(
        weakly_connected_count=len(weak_comps),
        strongly_connected_count=len(strong_comps),
        weak_components=weak_comps,
        strong_components=strong_comps,
    )

    if len(weak_comps) > 1:
        comp_operators = [
            sorted({graph.nodes[nid].operator_id for nid in comp})
            for comp in weak_comps
        ]
        distinct_operator_sets = len({tuple(ops) for ops in comp_operators}) > 1
        note = (
            " Subgraphs belong to distinct operators without a verified WALK link."
            if distinct_operator_sets
            else ""
        )
        issues.append(
            GraphValidationIssue(
                severity="warning",
                code="DISCONNECTED_SUBGRAPHS",
                message=f"Graph has {len(weak_comps)} weakly connected components.{note}",
            )
        )

    if len(strong_comps) > len(weak_comps):
        issues.append(
            GraphValidationIssue(
                severity="warning",
                code="ASYMMETRIC_STRONG_COMPONENTS",
                message=(
                    f"Graph has {len(strong_comps)} strongly connected components "
                    f"vs {len(weak_comps)} weakly connected components (one-way edges present)."
                ),
            )
        )

    return GraphValidationReport(
        dataset_version_id=graph.metadata.dataset_version_id,
        verification_status=graph.metadata.verification_status,
        node_count=len(graph.nodes),
        edge_count=len(all_edges),
        components=comp_analysis,
        issues=issues,
    )
