"""CLI entry point for dry-run transit graph validation and snapshot export."""

from __future__ import annotations

import argparse
from pathlib import Path

from .serializer import export_graph_snapshot, load_graph_snapshot
from .validator import validate_transit_graph


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit Network Graph Validator & Snapshot Exporter (dry-run)."
    )
    parser.add_argument(
        "snapshot",
        type=Path,
        help="Path to an existing normalized graph JSON snapshot to validate/re-export",
    )
    parser.add_argument(
        "--report-out",
        type=Path,
        help="Optional path to write Markdown topology validation report",
    )
    parser.add_argument(
        "--snapshot-out",
        type=Path,
        help="Optional local path outside Git to write deterministic verified JSON snapshot",
    )
    args = parser.parse_args()

    graph = load_graph_snapshot(args.snapshot)
    report = validate_transit_graph(graph)

    markdown = report.to_markdown()
    if args.report_out:
        args.report_out.parent.mkdir(parents=True, exist_ok=True)
        args.report_out.write_text(markdown, encoding="utf-8")
    else:
        print(markdown)

    if args.snapshot_out:
        export_graph_snapshot(graph, args.snapshot_out, require_valid=True)

    return 0 if report.is_valid else 1


if __name__ == "__main__":
    raise SystemExit(main())
