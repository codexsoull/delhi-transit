"""Dry-run GTFS importer CLI and library entrypoint (no production DB writes)."""

from __future__ import annotations

import argparse
import dataclasses
import json
from pathlib import Path

from .models import DryRunImportPreview, ProvenanceMetadata, ValidationReport
from .normalizer import normalize_gtfs_feed
from .parser import parse_gtfs_zip
from .validator import validate_gtfs_feed


def run_dry_run_import(
    archive_path: str | Path,
    *,
    source_id: str,
    dataset_version: str,
    license_reference: str,
    enforce_ncr_bounds: bool = True,
) -> tuple[ValidationReport, DryRunImportPreview]:
    """Parses, validates, and normalizes a GTFS ZIP archive in dry-run mode.

    Always sets verification_status='unverified' so unreviewed datasets are
    never marked production-ready automatically.
    """
    feed = parse_gtfs_zip(archive_path)
    provenance = ProvenanceMetadata(
        source_id=source_id,
        dataset_version=dataset_version,
        checksum_sha256=feed.checksum_sha256,
        license_reference=license_reference,
        verification_status="unverified",
    )
    report = validate_gtfs_feed(
        feed,
        provenance,
        enforce_ncr_bounds=enforce_ncr_bounds,
    )
    preview = normalize_gtfs_feed(
        feed,
        provenance,
        validation_passed=report.is_valid,
    )
    return report, preview


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit GTFS Dry-Run Validator & Normalizer (no DB writes)."
    )
    parser.add_argument("archive", type=Path, help="Path to static GTFS .zip archive")
    parser.add_argument("--source", required=True, help="Registered data_source code")
    parser.add_argument("--version", required=True, help="Dataset version label")
    parser.add_argument("--license", required=True, help="License reference string")
    parser.add_argument("--report-out", type=Path, help="Optional Markdown report path")
    parser.add_argument("--preview-out", type=Path, help="Optional JSON preview path")
    args = parser.parse_args()

    report, preview = run_dry_run_import(
        args.archive,
        source_id=args.source,
        dataset_version=args.version,
        license_reference=args.license,
    )

    markdown = report.to_markdown()
    if args.report_out:
        args.report_out.write_text(markdown, encoding="utf-8")
    else:
        print(markdown)

    if args.preview_out:
        args.preview_out.write_text(
            json.dumps(dataclasses.asdict(preview), indent=2),
            encoding="utf-8",
        )

    return 0 if report.is_valid else 1


if __name__ == "__main__":
    raise SystemExit(main())
