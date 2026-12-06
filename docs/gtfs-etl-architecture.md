# Delhi Transit — GTFS ETL & Validation Architecture

- **Milestone:** 04B — Database Verification & ETL Foundation
- **Package Root:** [etl/](../etl/)
- **Runtime:** Python 3.11+ standard library (zero mandatory external dependencies for core parsing/validation/normalization).

---

## 1. Pipeline Stages (Dry-Run Foundation)

```text
Static GTFS (.zip)
       │
       ▼
1. parser.py          ──► Computes SHA-256 checksum; parses standard & optional CSV files
       │
       ▼
2. validator.py       ──► Validates schema, FKs, coordinates, sequences, times, calendars, feed_info
       │
       ▼
   ValidationReport   ──► Human-readable Markdown report + machine-readable issue list
       │
       ▼
3. normalizer.py      ──► Maps GTFS entities -> PostgreSQL-aligned preview (boarding nodes, edges, interchanges)
       │
       ▼
4. dry_run.py         ──► Emits provenance-tagged JSON preview (verification_status = 'unverified'; NO DB writes)
```

---

## 2. Module Responsibilities

| Module | Responsibility |
|---|---|
| [etl/gtfs/models.py](../etl/gtfs/models.py) | Strictly typed dataclasses: `ProvenanceMetadata`, `GTFSFileTable`, `ParsedGTFSFeed`, `ValidationIssue`, `ValidationReport`, `DryRunImportPreview`. |
| [etl/gtfs/parser.py](../etl/gtfs/parser.py) | Parses all 10 standard GTFS files (`agency.txt`, `stops.txt`, `routes.txt`, `trips.txt`, `stop_times.txt`, `calendar.txt`, `calendar_dates.txt`, `shapes.txt`, `transfers.txt`, `feed_info.txt`), gracefully skips absent optional files, handles UTF-8 BOM, and computes archive SHA-256. |
| [etl/gtfs/validator.py](../etl/gtfs/validator.py) | Validates required files, required columns, duplicate/missing IDs, FK references, WGS-84 & Delhi NCR bounding-box coordinates, strictly increasing stop sequences, monotonic GTFS `HH:MM:SS` times (including `>= 24:00:00`), calendar ranges/flags, and missing `feed_info.txt`. |
| [etl/gtfs/normalizer.py](../etl/gtfs/normalizer.py) | Produces normalized `operators`, `metro_lines`, `stations`, line-specific `station_line_memberships`, directed `station_connections`, and intra-station `interchange_connections` (never auto-merges separate stations by proximity). |
| [etl/gtfs/dry_run.py](../etl/gtfs/dry_run.py) | CLI and library entrypoint coordinating parsing, validation, report export, and dry-run JSON preview generation without writing to production tables. |

---

## 3. Data Provenance & Safety Controls

Every dry-run execution attaches `ProvenanceMetadata`:
- `source_id`
- `dataset_version`
- `checksum_sha256`
- `imported_at` (UTC ISO-8601)
- `license_reference`
- `verification_status` — **always initialized to `'unverified'`** so unreviewed datasets can never be promoted to production automatically.

---

## 4. Synthetic Fixture Testing

- [etl/tests/fixtures/synthetic_gtfs.py](../etl/tests/fixtures/synthetic_gtfs.py) builds strictly fictional GTFS ZIP archives (`SYNTH_OP_ALPHA`, `SYNTH_L1`, `SYNTH_L2`, `SYNTH_ST_01`–`SYNTH_ST_04`) — zero Delhi Metro, NMRC, or Rapid Metro names or schedules.
- [etl/tests/test_gtfs_etl.py](../etl/tests/test_gtfs_etl.py) verifies valid feed parsing/normalization, optional-file handling, duplicate/invalid coordinate rejection, broken FK/sequence/time detection, inverted calendar detection, and Markdown report generation.
