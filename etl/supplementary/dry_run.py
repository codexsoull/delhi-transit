"""CLI dry-run tool for parsing and reconciling DMRC Gate & Parking Excel workbooks."""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict
from pathlib import Path
from typing import Sequence, TypeVar

from etl.gtfs.dmrc_adapter import adapt_gtfs_to_graph
from etl.gtfs.models import ProvenanceMetadata
from etl.gtfs.parser import parse_gtfs_zip
from etl.overlays.loader import load_station_alias_overlay
from graph.models import TransitGraph

from .excel_parser import parse_gate_locations_xlsx, parse_parking_details_xlsx
from .models import (
    ReconciledRecord,
    ReconciliationStatus,
    SupplementaryDryRunReport,
    WorkbookParseResult,
)
from .reconciler import CanonicalStationRef, StationReconciler

T = TypeVar("T")


def extract_canonical_stations(graph: TransitGraph) -> tuple[CanonicalStationRef, ...]:
    """Extracts unique canonical physical stations from a `TransitGraph`."""
    by_id: dict[str, CanonicalStationRef] = {}
    for node in graph.nodes.values():
        if node.station_id not in by_id:
            by_id[node.station_id] = CanonicalStationRef(
                station_id=node.station_id,
                station_name=node.station_name,
                operator_id=node.operator_id,
            )
    return tuple(sorted(by_id.values(), key=lambda s: s.station_id))


def build_dry_run_report(
    *,
    dataset_kind: str,
    parse_result: WorkbookParseResult[T],
    reconciled: Sequence[ReconciledRecord[T]],
    get_raw_name,
) -> SupplementaryDryRunReport:
    """Summarizes parse provenance, validation counts, and reconciliation results."""
    matched = 0
    ambiguous = 0
    unmatched = 0
    unmatched_names: set[str] = set()
    ambiguous_names: set[str] = set()

    for rec in reconciled:
        if rec.status == ReconciliationStatus.MATCHED:
            matched += 1
        elif rec.status == ReconciliationStatus.AMBIGUOUS:
            ambiguous += 1
            ambiguous_names.add(get_raw_name(rec.record))
        else:
            unmatched += 1
            unmatched_names.add(get_raw_name(rec.record))

    return SupplementaryDryRunReport(
        dataset_kind=dataset_kind,
        filename=parse_result.filename,
        sha256=parse_result.sha256,
        sheet_names=parse_result.sheet_names,
        total_rows_parsed=parse_result.total_rows_scanned,
        valid_rows=len(parse_result.rows),
        errors=parse_result.errors,
        warnings=parse_result.warnings,
        matched_count=matched,
        ambiguous_count=ambiguous,
        unmatched_count=unmatched,
        distinct_unmatched_names=tuple(sorted(unmatched_names)),
        distinct_ambiguous_names=tuple(sorted(ambiguous_names)),
    )


def run_supplementary_dry_run(
    *,
    gtfs_path: Path,
    gates_xlsx_path: Path | None = None,
    parking_xlsx_path: Path | None = None,
    alias_overlay_path: Path | None = None,
    include_operators: tuple[str, ...] = ("DMRC", "NMRC", "RAPID_METRO"),
) -> dict[str, object]:
    """Loads canonical stations from GTFS and dry-run reconciles both Excel workbooks."""
    feed = parse_gtfs_zip(gtfs_path)
    provenance = ProvenanceMetadata(
        source_id="LOCAL_DRY_RUN",
        dataset_version="DRY_RUN_11B",
        checksum_sha256=feed.checksum_sha256,
        license_reference="LOCAL_AUTHORIZED",
        verification_status="unverified",
    )
    graph, _, _ = adapt_gtfs_to_graph(
        feed,
        provenance,
        include_operators=include_operators,
    )
    canonical_stations = extract_canonical_stations(graph)
    alias_overlay = (
        load_station_alias_overlay(alias_overlay_path)
        if alias_overlay_path is not None
        else None
    )
    reconciler = StationReconciler(canonical_stations, alias_overlay=alias_overlay)

    reports: dict[str, SupplementaryDryRunReport] = {}
    matched_gates: list[dict[str, object]] = []
    matched_facilities: dict[str, dict[str, object]] = {}

    if gates_xlsx_path is not None:
        gate_parsed = parse_gate_locations_xlsx(gates_xlsx_path)
        gate_reconciled = reconciler.reconcile_records(
            gate_parsed.rows, lambda r: r.raw_station_name
        )
        reports["station_gates"] = build_dry_run_report(
            dataset_kind="station_gates",
            parse_result=gate_parsed,
            reconciled=gate_reconciled,
            get_raw_name=lambda r: r.raw_station_name,
        )
        for rec in gate_reconciled:
            if rec.status == ReconciliationStatus.MATCHED and rec.matched_station_id:
                row = rec.record
                matched_gates.append(
                    {
                        "gate_id": f"{rec.matched_station_id}__row_{row.source_row}",
                        "station_id": rec.matched_station_id,
                        "gate_name": row.gate_number_or_name,
                        "landmark": row.landmark_or_description,
                        "latitude": row.latitude,
                        "longitude": row.longitude,
                        "is_accessible": row.is_accessible,
                    }
                )

    if parking_xlsx_path is not None:
        parking_parsed = parse_parking_details_xlsx(parking_xlsx_path)
        parking_reconciled = reconciler.reconcile_records(
            parking_parsed.rows, lambda r: r.raw_station_name
        )
        reports["station_facilities"] = build_dry_run_report(
            dataset_kind="station_facilities",
            parse_result=parking_parsed,
            reconciled=parking_reconciled,
            get_raw_name=lambda r: r.raw_station_name,
        )
        for rec in parking_reconciled:
            if rec.status == ReconciliationStatus.MATCHED and rec.matched_station_id:
                row = rec.record
                if rec.matched_station_id not in matched_facilities:
                    matched_facilities[rec.matched_station_id] = {
                        "station_id": rec.matched_station_id,
                        "has_parking": row.has_parking,
                        "parking_details": row.parking_details,
                        "raw_attributes_json": (
                            json.dumps(row.raw_attributes, sort_keys=True)
                            if row.raw_attributes
                            else None
                        ),
                    }

    return {
        "gtfs_filename": gtfs_path.name,
        "gtfs_sha256": feed.checksum_sha256,
        "canonical_station_count": len(canonical_stations),
        "included_operators": list(include_operators),
        "reports": {k: asdict(v) for k, v in reports.items()},
        "matched_gates": sorted(matched_gates, key=lambda g: str(g["gate_id"])),
        "matched_facilities": [
            matched_facilities[sid] for sid in sorted(matched_facilities.keys())
        ],
    }


def _print_report(report_dict: dict[str, object]) -> None:
    print(f"\n--- {report_dict['dataset_kind']} ({report_dict['filename']}) ---")
    print(f"SHA-256         : {report_dict['sha256']}")
    print(f"Sheets          : {', '.join(report_dict['sheet_names'])}")  # type: ignore[arg-type]
    print(f"Rows scanned    : {report_dict['total_rows_parsed']}")
    print(f"Valid rows      : {report_dict['valid_rows']}")
    print(
        f"Validation      : {len(report_dict['errors'])} errors, "  # type: ignore[arg-type]
        f"{len(report_dict['warnings'])} warnings"  # type: ignore[arg-type]
    )
    print(
        f"Reconciliation  : MATCHED={report_dict['matched_count']}, "
        f"AMBIGUOUS={report_dict['ambiguous_count']}, "
        f"UNMATCHED={report_dict['unmatched_count']}"
    )
    ambiguous = report_dict["distinct_ambiguous_names"]
    unmatched = report_dict["distinct_unmatched_names"]
    if ambiguous:
        print(f"Ambiguous ({len(ambiguous)}): {', '.join(ambiguous)}")  # type: ignore[arg-type]
    if unmatched:
        print(f"Unmatched ({len(unmatched)}): {', '.join(unmatched)}")  # type: ignore[arg-type]


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit Supplementary DMRC Gate & Parking Excel Dry-Run CLI."
    )
    parser.add_argument("--gtfs", type=Path, required=True, help="Path to authorized GTFS .zip")
    parser.add_argument("--gates-xlsx", type=Path, help="Path to gate locations .xlsx workbook")
    parser.add_argument("--parking-xlsx", type=Path, help="Path to parking/station details .xlsx workbook")
    parser.add_argument(
        "--alias-overlay",
        type=Path,
        help="Optional audited station alias overlay JSON to apply during reconciliation",
    )
    parser.add_argument(
        "--operators",
        default="DMRC,NMRC,RAPID_METRO",
        help="Comma-separated operator filter for canonical stations (default: DMRC,NMRC,RAPID_METRO)",
    )
    parser.add_argument(
        "--output-json",
        type=Path,
        help="Optional local gitignored JSON path under etl/reports/ for full dry-run output",
    )
    args = parser.parse_args()

    include_ops = tuple(op.strip().upper() for op in args.operators.split(",") if op.strip())
    summary = run_supplementary_dry_run(
        gtfs_path=args.gtfs,
        gates_xlsx_path=args.gates_xlsx,
        parking_xlsx_path=args.parking_xlsx,
        alias_overlay_path=args.alias_overlay,
        include_operators=include_ops,
    )

    print("=== Supplementary DMRC Excel Dry-Run Summary ===")
    print(f"GTFS source        : {summary['gtfs_filename']} (SHA-256: {summary['gtfs_sha256']})")
    print(f"Canonical stations : {summary['canonical_station_count']} ({', '.join(include_ops)})")
    reports = summary["reports"]
    assert isinstance(reports, dict)
    for rep in reports.values():
        _print_report(rep)

    if args.output_json is not None:
        args.output_json.parent.mkdir(parents=True, exist_ok=True)
        args.output_json.write_text(
            json.dumps(summary, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )
        print(f"\nWrote dry-run JSON summary to: {args.output_json}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
