"""CLI dry-run bridge: DMRC GTFS ZIP -> Corridor Collapse -> TransitGraph -> Validation."""

from __future__ import annotations

import argparse
from collections import Counter
from pathlib import Path

from etl.overlays.applier import apply_interchange_overlay
from etl.overlays.loader import load_interchange_overlay
from etl.overlays.phase4_patcher import (
    apply_phase4_and_renames_to_graph,
    load_station_coordinate_overrides,
)
from graph.serializer import export_graph_snapshot
from graph.validator import validate_transit_graph

from .dmrc_adapter import adapt_gtfs_to_graph
from .models import ProvenanceMetadata
from .parser import parse_gtfs_zip
from .validator import validate_gtfs_feed

EXPECTED_MISSING_TRANSFER_CODES: frozenset[str] = frozenset(
    {"MISSING_INTERCHANGE_DURATION", "MISSING_WALK_DURATION", "MISSING_WALK_DISTANCE"}
)


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit DMRC Corridor-Collapse & TransitGraph Dry-Run CLI."
    )
    parser.add_argument("archive", type=Path, help="Path to authorized DMRC GTFS .zip archive")
    parser.add_argument("--source", required=True, help="Registered data_source code")
    parser.add_argument("--version", required=True, help="Dataset version label")
    parser.add_argument("--license", required=True, help="License reference string")
    parser.add_argument(
        "--operators",
        default="DMRC",
        help="Comma-separated operator filter (default: DMRC; full archive: DMRC,NMRC,RAPID_METRO)",
    )
    parser.add_argument(
        "--interchange-overlay",
        type=Path,
        help="Optional audited interchange metrics overlay JSON to apply before validation/export",
    )
    parser.add_argument(
        "--phase4-patch",
        type=Path,
        help="Optional operational Phase 4 network extensions JSON patch to apply",
    )
    parser.add_argument(
        "--renames-patch",
        type=Path,
        help="Optional official station renames JSON patch to apply in-place",
    )
    parser.add_argument(
        "--coordinate-overrides",
        type=Path,
        help="Optional verified station coordinate overrides JSON applied before edge distance checks",
    )
    parser.add_argument(
        "--snapshot-out",
        type=Path,
        help="Optional local gitignored path to write dry-run TransitGraph JSON snapshot",
    )
    parser.add_argument(
        "--report-out",
        type=Path,
        help="Optional local gitignored path to write Markdown GraphValidationReport",
    )
    args = parser.parse_args()

    include_ops = tuple(op.strip().upper() for op in args.operators.split(",") if op.strip())

    feed = parse_gtfs_zip(args.archive)
    provenance = ProvenanceMetadata(
        source_id=args.source,
        dataset_version=args.version,
        checksum_sha256=feed.checksum_sha256,
        license_reference=args.license,
        verification_status="unverified",
    )
    gtfs_report = validate_gtfs_feed(feed, provenance)
    coord_overrides = (
        load_station_coordinate_overrides(args.coordinate_overrides)
        if args.coordinate_overrides
        else None
    )
    graph, diag, graph_report = adapt_gtfs_to_graph(
        feed,
        provenance,
        include_operators=include_ops,
        coordinate_overrides=coord_overrides,
    )

    overlay_report = None
    if args.interchange_overlay:
        overlay = load_interchange_overlay(args.interchange_overlay)
        graph, overlay_report = apply_interchange_overlay(graph, overlay)
        graph_report = validate_transit_graph(graph)

    if args.phase4_patch or args.renames_patch:
        graph = apply_phase4_and_renames_to_graph(
            graph,
            phase4_path=args.phase4_patch,
            renames_path=args.renames_patch,
        )
        graph_report = validate_transit_graph(graph)

    issue_counts = Counter((issue.severity, issue.code) for issue in graph_report.issues)
    structural_errors = [
        issue
        for issue in graph_report.issues
        if issue.severity == "error" and issue.code not in EXPECTED_MISSING_TRANSFER_CODES
    ]

    print("=== DMRC Corridor-Collapse & TransitGraph Dry-Run Summary ===")
    print(f"Operator scope requested : {', '.join(diag.included_operators)}")
    print(f"Operators present        : {', '.join(graph.metadata.operator_ids)}")
    print(f"GTFS validation          : {gtfs_report.error_count} errors, {gtfs_report.warning_count} warnings")
    print(f"Raw GTFS routes          : {diag.raw_route_count}")
    print(f"Canonical metro lines    : {diag.collapsed_line_count}")
    print(f"Physical stations        : {diag.physical_station_count}")
    print(f"Boarding nodes           : {diag.boarding_node_count}")
    print(f"Directed TRACK edges     : {diag.track_edge_count}")
    print(f"Interchange stations     : {diag.interchange_station_count}")
    print(f"Directed INTERCHANGE     : {diag.interchange_edge_count}")
    print(f"Detected distance unit   : {diag.detected_distance_unit} (median ratio vs Haversine: {diag.median_distance_to_haversine_ratio})")
    print(f"Anomalous distance edges : {len(diag.anomalous_distance_edges)}")
    print(f"Weakly connected comps   : {graph_report.components.weakly_connected_count}")
    print(f"Strongly connected comps : {graph_report.components.strongly_connected_count}")
    print(f"Structural graph errors  : {len(structural_errors)}")
    print(f"Total graph issues       : {graph_report.error_count} errors, {graph_report.warning_count} warnings")
    for (sev, code), count in sorted(issue_counts.items()):
        print(f"  - [{sev.upper()}] {code}: {count}")
    print(f"Graph SHA-256 checksum   : {graph.metadata.graph_checksum_sha256}")
    if overlay_report is not None:
        print(
            f"Interchange overlay      : {overlay_report.overlay_id} v{overlay_report.overlay_version} "
            f"(matched={overlay_report.matched_edge_count}, "
            f"unmatched_entries={len(overlay_report.unmatched_overlay_entries)}, "
            f"remaining_missing_duration={overlay_report.remaining_missing_duration_edges}, "
            f"status={overlay_report.resulting_verification_status})"
        )

    if args.report_out:
        args.report_out.parent.mkdir(parents=True, exist_ok=True)
        args.report_out.write_text(graph_report.to_markdown(), encoding="utf-8")

    if args.snapshot_out:
        # Allow exporting unverified dry-run preview even when transfers.txt metrics are absent
        export_graph_snapshot(graph, args.snapshot_out, require_valid=False)
        print(f"Preview snapshot written : {args.snapshot_out}")

    return 0 if (gtfs_report.is_valid and len(structural_errors) == 0) else 1


if __name__ == "__main__":
    raise SystemExit(main())
