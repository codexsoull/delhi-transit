# Delhi Transit — Python GTFS Validation & Dry-Run ETL

This package provides a zero-dependency (Python 3.11+ standard library) static GTFS parser, validator, normalizer, and dry-run importer.

> **Data Integrity Rule:** This tool never writes to production PostgreSQL tables and never marks imported datasets as `verified`. All records remain `unverified` until legal clearance and human/automated QA sign-off.

## Running Automated Tests

```bash
python -m unittest discover -s etl/tests -p "test_*.py" -v
```

## Running a Dry-Run Import Preview

```bash
python -m etl.gtfs.dry_run path/to/authorized_gtfs.zip \
  --source DMRC_DTS \
  --version dmrc-gtfs-2026-q4 \
  --license "Delhi Transport Stack LicenceAgreement1.0.pdf" \
  --report-out etl/reports/validation_report.md \
  --preview-out etl/reports/import_preview.json
```
