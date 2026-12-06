"""Static GTFS ZIP archive parser supporting standard and optional files."""

from __future__ import annotations

import csv
import hashlib
import io
import zipfile
from pathlib import Path

from .models import GTFSFileTable, ParsedGTFSFeed

SUPPORTED_GTFS_FILES: tuple[str, ...] = (
    "agency.txt",
    "stops.txt",
    "routes.txt",
    "trips.txt",
    "stop_times.txt",
    "calendar.txt",
    "calendar_dates.txt",
    "shapes.txt",
    "transfers.txt",
    "feed_info.txt",
    "translations.txt",
)


def compute_sha256(file_path: Path) -> str:
    """Computes the hex SHA-256 checksum of an archive file."""
    digest = hashlib.sha256()
    with file_path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def parse_gtfs_zip(archive_path: str | Path) -> ParsedGTFSFeed:
    """Reads and parses supported CSV tables from a static GTFS ZIP archive.

    Optional files that are absent from the archive are omitted cleanly.
    """
    path = Path(archive_path)
    if not path.is_file():
        raise FileNotFoundError(f"GTFS archive not found: {path}")

    checksum = compute_sha256(path)
    tables: dict[str, GTFSFileTable] = {}
    present_files: list[str] = []

    with zipfile.ZipFile(path, "r") as zf:
        # Map basename -> member name to support archives wrapped in a single folder
        member_map: dict[str, str] = {}
        for info in zf.infolist():
            if info.is_dir():
                continue
            basename = Path(info.filename).name
            if basename in SUPPORTED_GTFS_FILES and basename not in member_map:
                member_map[basename] = info.filename

        for filename in SUPPORTED_GTFS_FILES:
            member = member_map.get(filename)
            if member is None:
                continue

            present_files.append(filename)
            raw_bytes = zf.read(member)
            text = raw_bytes.decode("utf-8-sig")
            reader = csv.DictReader(io.StringIO(text))
            raw_fieldnames = reader.fieldnames or []
            columns = tuple(col.strip() for col in raw_fieldnames if col is not None)

            rows: list[dict[str, str]] = []
            for raw_row in reader:
                cleaned = {
                    (k.strip() if k is not None else ""): (v.strip() if v is not None else "")
                    for k, v in raw_row.items()
                    if k is not None
                }
                if any(cleaned.values()):
                    rows.append(cleaned)

            tables[filename] = GTFSFileTable(
                filename=filename,
                columns=columns,
                rows=tuple(rows),
            )

    return ParsedGTFSFeed(
        archive_path=str(path),
        checksum_sha256=checksum,
        present_files=tuple(present_files),
        tables=tables,
    )
