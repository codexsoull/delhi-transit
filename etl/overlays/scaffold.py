"""Interchange overlay inspector, coverage auditor, and skeleton generator CLI.

Inspects a serialized `TransitGraph` JSON snapshot to:
1. List all intra-station `INTERCHANGE` pairs (especially those with `duration_sec=None`).
2. Audit an existing `InterchangeOverlay` JSON for coverage percentage, missing pairs,
   and stale entries that do not match any edge in the graph.
3. Emit a deterministic, schema-valid `InterchangeOverlay` skeleton JSON (always
   defaulting to `verification_status="unverified"` so unverified dev baselines are
   never mislabeled as official/verified).
"""

from __future__ import annotations

import argparse
import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from graph.models import EdgeType, TransitGraph
from graph.serializer import load_graph_snapshot

from .loader import load_interchange_overlay
from .models import InterchangeOverlay

DEFAULT_DEV_DURATION_SEC = 180
DEFAULT_DEV_WALK_DISTANCE_M = 150
DEFAULT_DEV_SOURCE_NAME = "DEV_BASELINE_TRANSFER_ESTIMATE_PENDING_OFFICIAL_AUDIT"
SEPARATE_TICKET_LINE_IDS: frozenset[str] = frozenset({"DMRC_AIRPORT", "DMRC_ORANGE"})


@dataclass(frozen=True)
class InterchangePairSpec:
    """Undirected intra-station interchange pair discovered in a TransitGraph."""

    station_id: str
    station_name: str
    from_line_id: str
    to_line_id: str
    from_operator_id: str
    to_operator_id: str
    directed_edge_count: int
    missing_duration_edge_count: int
    is_operator_change: bool


@dataclass(frozen=True)
class InterchangeAuditReport:
    """Coverage and staleness audit of an InterchangeOverlay against a TransitGraph."""

    total_interchange_pairs: int
    covered_pairs: int
    missing_pairs: tuple[InterchangePairSpec, ...]
    stale_overlay_entries: tuple[str, ...]
    coverage_pct: float


def extract_interchange_pairs(
    graph: TransitGraph,
    *,
    only_missing_duration: bool = False,
) -> tuple[InterchangePairSpec, ...]:
    """Extracts deterministically sorted undirected intra-station INTERCHANGE pairs."""
    grouped: dict[tuple[str, str, str], dict[str, Any]] = {}

    for from_node_id, edges in graph.adjacency.items():
        from_node = graph.nodes[from_node_id]
        for edge in edges:
            if edge.edge_type != EdgeType.INTERCHANGE:
                continue
            to_node = graph.nodes[edge.to_node_id]
            if from_node.station_id != to_node.station_id:
                continue
            if from_node.line_id == to_node.line_id:
                continue

            if from_node.line_id < to_node.line_id:
                line_a, line_b = from_node.line_id, to_node.line_id
                op_a, op_b = from_node.operator_id, to_node.operator_id
            else:
                line_a, line_b = to_node.line_id, from_node.line_id
                op_a, op_b = to_node.operator_id, from_node.operator_id

            pair_key = (from_node.station_id, line_a, line_b)
            acc = grouped.get(pair_key)
            if acc is None:
                acc = {
                    "station_id": from_node.station_id,
                    "station_name": from_node.station_name,
                    "from_line_id": line_a,
                    "to_line_id": line_b,
                    "from_operator_id": op_a,
                    "to_operator_id": op_b,
                    "directed_edge_count": 0,
                    "missing_duration_edge_count": 0,
                    "is_operator_change": op_a != op_b or edge.is_operator_change,
                }
                grouped[pair_key] = acc

            acc["directed_edge_count"] += 1
            if edge.duration_sec is None:
                acc["missing_duration_edge_count"] += 1
            if edge.is_operator_change or op_a != op_b:
                acc["is_operator_change"] = True

    results: list[InterchangePairSpec] = []
    for pair_key in sorted(grouped.keys()):
        acc = grouped[pair_key]
        if only_missing_duration and acc["missing_duration_edge_count"] == 0:
            continue
        results.append(
            InterchangePairSpec(
                station_id=acc["station_id"],
                station_name=acc["station_name"],
                from_line_id=acc["from_line_id"],
                to_line_id=acc["to_line_id"],
                from_operator_id=acc["from_operator_id"],
                to_operator_id=acc["to_operator_id"],
                directed_edge_count=acc["directed_edge_count"],
                missing_duration_edge_count=acc["missing_duration_edge_count"],
                is_operator_change=acc["is_operator_change"],
            )
        )
    return tuple(results)


def audit_interchange_overlay(
    graph: TransitGraph,
    overlay: InterchangeOverlay,
) -> InterchangeAuditReport:
    """Audits how completely an InterchangeOverlay covers a TransitGraph's interchanges."""
    pairs = extract_interchange_pairs(graph, only_missing_duration=False)

    graph_directed_keys: set[tuple[str, str, str]] = set()
    for from_node_id, edges in graph.adjacency.items():
        from_node = graph.nodes[from_node_id]
        for edge in edges:
            if edge.edge_type in (EdgeType.INTERCHANGE, EdgeType.WALK):
                to_node = graph.nodes[edge.to_node_id]
                graph_directed_keys.add(
                    (from_node.station_id, from_node.line_id, to_node.line_id)
                )

    overlay_directed_keys: set[tuple[str, str, str]] = set()
    for entry in overlay.entries:
        overlay_directed_keys.add(
            (entry.station_id, entry.from_line_id, entry.to_line_id)
        )
        if entry.bidirectional:
            overlay_directed_keys.add(
                (entry.station_id, entry.to_line_id, entry.from_line_id)
            )

    missing_pairs: list[InterchangePairSpec] = []
    covered_count = 0
    for pair in pairs:
        fwd = (pair.station_id, pair.from_line_id, pair.to_line_id)
        rev = (pair.station_id, pair.to_line_id, pair.from_line_id)
        fwd_required = fwd in graph_directed_keys
        rev_required = rev in graph_directed_keys
        fwd_ok = (not fwd_required) or (fwd in overlay_directed_keys)
        rev_ok = (not rev_required) or (rev in overlay_directed_keys)
        if fwd_ok and rev_ok:
            covered_count += 1
        else:
            missing_pairs.append(pair)

    stale_entries: list[str] = []
    for entry in overlay.entries:
        fwd = (entry.station_id, entry.from_line_id, entry.to_line_id)
        rev = (entry.station_id, entry.to_line_id, entry.from_line_id)
        matched = fwd in graph_directed_keys or (
            entry.bidirectional and rev in graph_directed_keys
        )
        if not matched:
            stale_entries.append(
                f"{entry.station_id}:{entry.from_line_id}->{entry.to_line_id}"
            )

    total = len(pairs)
    coverage_pct = 100.0 if total == 0 else round((covered_count / total) * 100.0, 2)

    return InterchangeAuditReport(
        total_interchange_pairs=total,
        covered_pairs=covered_count,
        missing_pairs=tuple(missing_pairs),
        stale_overlay_entries=tuple(sorted(stale_entries)),
        coverage_pct=coverage_pct,
    )


def emit_interchange_template(
    graph: TransitGraph,
    output_path: Path,
    *,
    overlay_id: str = "dmrc_interchanges_dev_baseline_v1",
    overlay_version: str = "1.0.0",
    source_name: str = DEFAULT_DEV_SOURCE_NAME,
    verification_status: str = "unverified",
    default_duration_sec: int = DEFAULT_DEV_DURATION_SEC,
    default_walk_distance_m: int = DEFAULT_DEV_WALK_DISTANCE_M,
    source_reference: str = DEFAULT_DEV_SOURCE_NAME,
    notes: str | None = None,
    only_missing_duration: bool = True,
) -> dict[str, Any]:
    """Writes a deterministic, schema-valid InterchangeOverlay JSON file."""
    if default_duration_sec <= 0:
        raise ValueError("default_duration_sec must be a positive integer (> 0).")
    if default_walk_distance_m < 0:
        raise ValueError("default_walk_distance_m must be a non-negative integer (>= 0).")

    pairs = extract_interchange_pairs(
        graph, only_missing_duration=only_missing_duration
    )

    entries: list[dict[str, Any]] = []
    for pair in pairs:
        separate_ticket = (
            pair.is_operator_change
            or pair.from_line_id in SEPARATE_TICKET_LINE_IDS
            or pair.to_line_id in SEPARATE_TICKET_LINE_IDS
        )
        entries.append(
            {
                "station_id": pair.station_id,
                "station_name": pair.station_name,
                "from_line_id": pair.from_line_id,
                "to_line_id": pair.to_line_id,
                "duration_sec": default_duration_sec,
                "walk_distance_m": default_walk_distance_m,
                "is_paid_area": not separate_ticket,
                "requires_new_ticket": separate_ticket,
                "bidirectional": True,
                "source_reference": source_reference,
            }
        )

    payload: dict[str, Any] = {
        "overlay_id": overlay_id,
        "overlay_version": overlay_version,
        "source_name": source_name,
        "verification_status": verification_status,
        "notes": notes
        or (
            "Development baseline interchange transfer estimates generated by "
            "etl.overlays.scaffold. Replace with field-audited or officially "
            "published station transfer times before marking verified."
        ),
        "entries": entries,
    }

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=True) + "\n",
        encoding="utf-8",
    )
    # Round-trip validate with the strict loader so emitted templates are guaranteed valid.
    load_interchange_overlay(output_path)
    return payload


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m etl.overlays.scaffold",
        description=(
            "Inspect missing INTERCHANGE edges in a TransitGraph snapshot, audit "
            "overlay coverage, or emit a deterministic interchange overlay skeleton."
        ),
    )
    parser.add_argument(
        "--graph-json",
        required=True,
        help="Path to a serialized TransitGraph JSON snapshot.",
    )
    parser.add_argument(
        "--audit-overlay",
        default=None,
        help="Optional path to an InterchangeOverlay JSON file to audit against the graph.",
    )
    parser.add_argument(
        "--emit-template",
        default=None,
        help="Optional output path to write a deterministic InterchangeOverlay skeleton JSON.",
    )
    parser.add_argument(
        "--overlay-id",
        default="dmrc_interchanges_dev_baseline_v1",
        help="overlay_id for --emit-template.",
    )
    parser.add_argument(
        "--overlay-version",
        default="1.0.0",
        help="overlay_version for --emit-template.",
    )
    parser.add_argument(
        "--source-name",
        default=DEFAULT_DEV_SOURCE_NAME,
        help="source_name for --emit-template.",
    )
    parser.add_argument(
        "--default-duration-sec",
        type=int,
        default=DEFAULT_DEV_DURATION_SEC,
        help="Baseline transfer duration in seconds for --emit-template (default: 180).",
    )
    parser.add_argument(
        "--default-walk-distance-m",
        type=int,
        default=DEFAULT_DEV_WALK_DISTANCE_M,
        help="Baseline transfer walk distance in meters for --emit-template (default: 150).",
    )
    parser.add_argument(
        "--source-reference",
        default=DEFAULT_DEV_SOURCE_NAME,
        help="Per-entry source_reference string for --emit-template.",
    )
    parser.add_argument(
        "--notes",
        default=None,
        help="Optional top-level notes string for --emit-template.",
    )
    parser.add_argument(
        "--include-populated",
        action="store_true",
        help="Include interchange pairs that already have duration_sec populated.",
    )
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    graph = load_graph_snapshot(Path(args.graph_json))
    all_pairs = extract_interchange_pairs(graph, only_missing_duration=False)
    missing_pairs = extract_interchange_pairs(graph, only_missing_duration=True)

    summary: dict[str, Any] = {
        "graph_dataset_version_id": graph.metadata.dataset_version_id,
        "total_interchange_pairs": len(all_pairs),
        "missing_duration_pairs": len(missing_pairs),
    }

    if args.emit_template:
        out_path = Path(args.emit_template)
        payload = emit_interchange_template(
            graph,
            out_path,
            overlay_id=args.overlay_id,
            overlay_version=args.overlay_version,
            source_name=args.source_name,
            verification_status="unverified",
            default_duration_sec=args.default_duration_sec,
            default_walk_distance_m=args.default_walk_distance_m,
            source_reference=args.source_reference,
            notes=args.notes,
            only_missing_duration=not args.include_populated,
        )
        summary["emitted_template"] = {
            "path": str(out_path),
            "overlay_id": payload["overlay_id"],
            "verification_status": payload["verification_status"],
            "entry_count": len(payload["entries"]),
        }

    if args.audit_overlay:
        overlay = load_interchange_overlay(Path(args.audit_overlay))
        report = audit_interchange_overlay(graph, overlay)
        summary["audit"] = {
            "overlay_id": overlay.metadata.overlay_id,
            "overlay_verification_status": overlay.metadata.verification_status,
            "total_interchange_pairs": report.total_interchange_pairs,
            "covered_pairs": report.covered_pairs,
            "coverage_pct": report.coverage_pct,
            "missing_pairs": [
                {
                    "station_id": p.station_id,
                    "station_name": p.station_name,
                    "from_line_id": p.from_line_id,
                    "to_line_id": p.to_line_id,
                }
                for p in report.missing_pairs
            ],
            "stale_overlay_entries": list(report.stale_overlay_entries),
        }

    if not args.emit_template and not args.audit_overlay:
        summary["pairs"] = [
            {
                "station_id": p.station_id,
                "station_name": p.station_name,
                "from_line_id": p.from_line_id,
                "to_line_id": p.to_line_id,
                "directed_edge_count": p.directed_edge_count,
                "missing_duration_edge_count": p.missing_duration_edge_count,
                "is_operator_change": p.is_operator_change,
            }
            for p in (all_pairs if args.include_populated else missing_pairs)
        ]

    print(json.dumps(summary, indent=2, ensure_ascii=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
