"""Strictly typed, immutable data models for the Delhi Transit network graph."""

from __future__ import annotations

from dataclasses import dataclass, field
from enum import Enum
from typing import Literal

ValidationSeverity = Literal["error", "warning", "info"]


class EdgeType(str, Enum):
    """Directed graph edge taxonomy matching PostgreSQL edge tables."""

    TRACK = "TRACK"
    INTERCHANGE = "INTERCHANGE"
    WALK = "WALK"


@dataclass(frozen=True)
class GraphNode:
    """Line-specific boarding node (maps to station_line_memberships)."""

    node_id: str
    station_id: str
    station_name: str
    line_id: str
    line_code: str
    operator_id: str
    sequence_order: int
    latitude: float | None = None
    longitude: float | None = None


@dataclass(frozen=True)
class GraphEdge:
    """Directed multi-attribute transit edge (no collapsed single cost)."""

    edge_id: str
    from_node_id: str
    to_node_id: str
    edge_type: EdgeType
    duration_sec: int | float | None = None
    distance_m: int | float | None = None
    walk_distance_m: int | float | None = None
    line_id: str | None = None
    is_transfer: bool = False
    is_operator_change: bool = False
    is_paid_area: bool | None = None
    requires_new_ticket: bool | None = None


@dataclass(frozen=True)
class GraphMetadata:
    """Dataset provenance and integrity metadata for a compiled TransitGraph."""

    dataset_version_id: str
    source_checksum_sha256: str
    verification_status: str = "unverified"
    operator_ids: tuple[str, ...] = ()
    generated_at_utc: str = ""
    graph_checksum_sha256: str = ""


@dataclass(frozen=True)
class TransitGraph:
    """Immutable, deterministically ordered multi-operator transit network graph."""

    metadata: GraphMetadata
    nodes: dict[str, GraphNode]
    adjacency: dict[str, tuple[GraphEdge, ...]]
    station_nodes: dict[str, tuple[str, ...]]


@dataclass(frozen=True)
class GraphValidationIssue:
    """Single topology or integrity finding produced by validate_transit_graph."""

    severity: ValidationSeverity
    code: str
    message: str
    entity_id: str | None = None


@dataclass(frozen=True)
class ComponentAnalysis:
    """Weakly and strongly connected component breakdown of the transit graph."""

    weakly_connected_count: int
    strongly_connected_count: int
    weak_components: tuple[tuple[str, ...], ...]
    strong_components: tuple[tuple[str, ...], ...]


@dataclass
class GraphValidationReport:
    """Structured topology validation report separating hard errors from warnings."""

    dataset_version_id: str
    verification_status: str
    node_count: int
    edge_count: int
    components: ComponentAnalysis
    issues: list[GraphValidationIssue] = field(default_factory=list)

    @property
    def error_count(self) -> int:
        return sum(1 for item in self.issues if item.severity == "error")

    @property
    def warning_count(self) -> int:
        return sum(1 for item in self.issues if item.severity == "warning")

    @property
    def is_valid(self) -> bool:
        return self.error_count == 0

    def to_markdown(self) -> str:
        status = "PASS (Zero Errors)" if self.is_valid else "FAIL (Errors Detected)"
        lines = [
            "# Transit Network Graph Validation Report",
            "",
            f"- **Dataset Version ID:** `{self.dataset_version_id or 'MISSING'}`",
            f"- **Verification Status:** `{self.verification_status or 'MISSING'}`",
            f"- **Boarding Nodes:** {self.node_count}",
            f"- **Directed Edges:** {self.edge_count}",
            f"- **Weakly Connected Components:** {self.components.weakly_connected_count}",
            f"- **Strongly Connected Components:** {self.components.strongly_connected_count}",
            f"- **Result:** **{status}** ({self.error_count} errors, {self.warning_count} warnings)",
            "",
            "## Findings",
            "",
        ]
        if not self.issues:
            lines.append("No topology errors or warnings detected.")
        else:
            lines.append("| Severity | Code | Entity | Message |")
            lines.append("|---|---|---|---|")
            for issue in self.issues:
                entity = f"`{issue.entity_id}`" if issue.entity_id else "—"
                lines.append(
                    f"| {issue.severity.upper()} | `{issue.code}` | {entity} | {issue.message} |"
                )
        return "\n".join(lines) + "\n"
