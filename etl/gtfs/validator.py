"""Comprehensive static GTFS validator producing structured quality reports."""

from __future__ import annotations

import re
from collections import defaultdict
from datetime import datetime

from .models import (
    GTFSFileTable,
    ParsedGTFSFeed,
    ProvenanceMetadata,
    ValidationIssue,
    ValidationReport,
)

REQUIRED_FILES: tuple[str, ...] = (
    "agency.txt",
    "stops.txt",
    "routes.txt",
    "trips.txt",
    "stop_times.txt",
)

REQUIRED_COLUMNS: dict[str, tuple[str, ...]] = {
    "agency.txt": ("agency_name", "agency_url", "agency_timezone"),
    "stops.txt": ("stop_id", "stop_name", "stop_lat", "stop_lon"),
    "routes.txt": ("route_id", "route_type"),
    "trips.txt": ("route_id", "service_id", "trip_id"),
    "stop_times.txt": ("trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"),
    "calendar.txt": (
        "service_id",
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
        "start_date",
        "end_date",
    ),
    "calendar_dates.txt": ("service_id", "date", "exception_type"),
    "shapes.txt": ("shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"),
    "transfers.txt": ("from_stop_id", "to_stop_id", "transfer_type"),
    "feed_info.txt": ("feed_publisher_name", "feed_publisher_url", "feed_lang"),
}

GTFS_TIME_RE = re.compile(r"^(\d+):([0-5]\d):([0-5]\d)$")
GTFS_DATE_RE = re.compile(r"^\d{8}$")

# Delhi NCR sanity bounding box matching database/migrations/001_initial_schema.sql
NCR_LAT_MIN, NCR_LAT_MAX = 27.5, 29.5
NCR_LON_MIN, NCR_LON_MAX = 76.2, 78.2


def parse_gtfs_time_seconds(value: str) -> int | None:
    """Parses GTFS HH:MM:SS (supporting hours >= 24) into total seconds."""
    match = GTFS_TIME_RE.match(value)
    if not match:
        return None
    hours, minutes, seconds = int(match.group(1)), int(match.group(2)), int(match.group(3))
    return hours * 3600 + minutes * 60 + seconds


def parse_gtfs_date(value: str) -> datetime | None:
    """Parses GTFS YYYYMMDD date string."""
    if not GTFS_DATE_RE.match(value):
        return None
    try:
        return datetime.strptime(value, "%Y%m%d")
    except ValueError:
        return None


def _check_required_columns(
    table: GTFSFileTable, issues: list[ValidationIssue]
) -> bool:
    required = REQUIRED_COLUMNS.get(table.filename, ())
    missing = [col for col in required if col not in table.columns]
    if missing:
        issues.append(
            ValidationIssue(
                severity="error",
                code="MISSING_REQUIRED_COLUMNS",
                file=table.filename,
                message=f"Missing required column(s): {', '.join(missing)}",
            )
        )
        return False
    return True


def validate_gtfs_feed(
    feed: ParsedGTFSFeed,
    provenance: ProvenanceMetadata,
    *,
    enforce_ncr_bounds: bool = True,
) -> ValidationReport:
    """Validates a parsed GTFS archive and returns a structured ValidationReport."""
    issues: list[ValidationIssue] = []

    # 1. Required files check
    for req_file in REQUIRED_FILES:
        if req_file not in feed.tables:
            issues.append(
                ValidationIssue(
                    severity="error",
                    code="MISSING_REQUIRED_FILE",
                    file=req_file,
                    message=f"Required GTFS file '{req_file}' is missing from archive.",
                )
            )

    if "calendar.txt" not in feed.tables and "calendar_dates.txt" not in feed.tables:
        issues.append(
            ValidationIssue(
                severity="error",
                code="MISSING_SERVICE_CALENDAR",
                file="calendar.txt",
                message="At least one of calendar.txt or calendar_dates.txt must be present.",
            )
        )

    if "feed_info.txt" not in feed.tables:
        if "translations.txt" in feed.tables:
            issues.append(
                ValidationIssue(
                    severity="error",
                    code="MISSING_CONDITIONAL_FEED_INFO",
                    file="feed_info.txt",
                    message="feed_info.txt is conditionally required when translations.txt is present.",
                )
            )
        else:
            issues.append(
                ValidationIssue(
                    severity="warning",
                    code="MISSING_FEED_INFO",
                    file="feed_info.txt",
                    message="Recommended feed_info.txt is absent; publisher/version metadata cannot be verified from archive.",
                )
            )

    # 2. Check required columns for every present table
    valid_columns: dict[str, bool] = {}
    for filename, table in feed.tables.items():
        valid_columns[filename] = _check_required_columns(table, issues)

    # 3. Validate agency.txt
    agency_ids: set[str] = set()
    agency_table = feed.get_table("agency.txt")
    if agency_table and valid_columns.get("agency.txt"):
        if not agency_table.rows:
            issues.append(
                ValidationIssue("error", "EMPTY_TABLE", "agency.txt", "agency.txt has no rows.")
            )
        for idx, row in enumerate(agency_table.rows, start=2):
            agency_id = row.get("agency_id", "")
            if agency_id:
                if agency_id in agency_ids:
                    issues.append(
                        ValidationIssue(
                            "error",
                            "DUPLICATE_AGENCY_ID",
                            "agency.txt",
                            f"Duplicate agency_id '{agency_id}'.",
                            idx,
                        )
                    )
                agency_ids.add(agency_id)
            if not row.get("agency_name"):
                issues.append(
                    ValidationIssue("error", "MISSING_AGENCY_NAME", "agency.txt", "Missing agency_name.", idx)
                )

    # 4. Validate stops.txt
    stop_ids: set[str] = set()
    stops_table = feed.get_table("stops.txt")
    if stops_table and valid_columns.get("stops.txt"):
        if not stops_table.rows:
            issues.append(
                ValidationIssue("error", "EMPTY_TABLE", "stops.txt", "stops.txt has no stations.")
            )
        for idx, row in enumerate(stops_table.rows, start=2):
            stop_id = row.get("stop_id", "")
            stop_name = row.get("stop_name", "")
            if not stop_id:
                issues.append(
                    ValidationIssue("error", "MISSING_STOP_ID", "stops.txt", "Missing stop_id.", idx)
                )
            elif stop_id in stop_ids:
                issues.append(
                    ValidationIssue(
                        "error", "DUPLICATE_STOP_ID", "stops.txt", f"Duplicate stop_id '{stop_id}'.", idx
                    )
                )
            else:
                stop_ids.add(stop_id)

            if not stop_name:
                issues.append(
                    ValidationIssue("error", "MISSING_STOP_NAME", "stops.txt", "Missing stop_name.", idx)
                )

            try:
                lat = float(row.get("stop_lat", ""))
                lon = float(row.get("stop_lon", ""))
            except ValueError:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_COORDINATES",
                        "stops.txt",
                        f"Non-numeric coordinates for stop '{stop_id}'.",
                        idx,
                    )
                )
                continue

            if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0) or (lat == 0.0 and lon == 0.0):
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_COORDINATES",
                        "stops.txt",
                        f"Invalid WGS-84 coordinates ({lat}, {lon}) for stop '{stop_id}'.",
                        idx,
                    )
                )
            elif enforce_ncr_bounds and not (
                NCR_LAT_MIN <= lat <= NCR_LAT_MAX and NCR_LON_MIN <= lon <= NCR_LON_MAX
            ):
                issues.append(
                    ValidationIssue(
                        "error",
                        "COORDINATES_OUT_OF_NCR_BOUNDS",
                        "stops.txt",
                        f"Coordinates ({lat}, {lon}) for stop '{stop_id}' fall outside Delhi NCR bounds.",
                        idx,
                    )
                )

    # 5. Validate routes.txt
    route_ids: set[str] = set()
    routes_table = feed.get_table("routes.txt")
    if routes_table and valid_columns.get("routes.txt"):
        for idx, row in enumerate(routes_table.rows, start=2):
            route_id = row.get("route_id", "")
            if not route_id:
                issues.append(
                    ValidationIssue("error", "MISSING_ROUTE_ID", "routes.txt", "Missing route_id.", idx)
                )
            elif route_id in route_ids:
                issues.append(
                    ValidationIssue(
                        "error", "DUPLICATE_ROUTE_ID", "routes.txt", f"Duplicate route_id '{route_id}'.", idx
                    )
                )
            else:
                route_ids.add(route_id)

            if not row.get("route_short_name") and not row.get("route_long_name"):
                issues.append(
                    ValidationIssue(
                        "error",
                        "MISSING_ROUTE_NAME",
                        "routes.txt",
                        f"Route '{route_id}' must define route_short_name or route_long_name.",
                        idx,
                    )
                )

            ref_agency = row.get("agency_id", "")
            if ref_agency and agency_ids and ref_agency not in agency_ids:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_AGENCY_REFERENCE",
                        "routes.txt",
                        f"Route '{route_id}' references unknown agency_id '{ref_agency}'.",
                        idx,
                    )
                )

    # 6. Validate calendar.txt & calendar_dates.txt
    service_ids: set[str] = set()
    calendar_service_ids: set[str] = set()
    cal_dates_added_services: set[str] = set()
    cal_table = feed.get_table("calendar.txt")
    if cal_table and valid_columns.get("calendar.txt"):
        weekdays = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
        for idx, row in enumerate(cal_table.rows, start=2):
            sid = row.get("service_id", "")
            if not sid:
                issues.append(
                    ValidationIssue("error", "MISSING_SERVICE_ID", "calendar.txt", "Missing service_id.", idx)
                )
            elif sid in calendar_service_ids:
                issues.append(
                    ValidationIssue(
                        "error", "DUPLICATE_SERVICE_ID", "calendar.txt", f"Duplicate service_id '{sid}'.", idx
                    )
                )
            else:
                calendar_service_ids.add(sid)
                service_ids.add(sid)

            for day in weekdays:
                if row.get(day) not in ("0", "1"):
                    issues.append(
                        ValidationIssue(
                            "error",
                            "INVALID_CALENDAR_FLAG",
                            "calendar.txt",
                            f"Invalid {day} flag '{row.get(day)}' for service '{sid}'.",
                            idx,
                        )
                    )

            start_dt = parse_gtfs_date(row.get("start_date", ""))
            end_dt = parse_gtfs_date(row.get("end_date", ""))
            if start_dt is None or end_dt is None:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_CALENDAR_DATE",
                        "calendar.txt",
                        f"Invalid start_date/end_date for service '{sid}'.",
                        idx,
                    )
                )
            elif end_dt < start_dt:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVERTED_CALENDAR_RANGE",
                        "calendar.txt",
                        f"end_date precedes start_date for service '{sid}'.",
                        idx,
                    )
                )

    cal_dates_table = feed.get_table("calendar_dates.txt")
    if cal_dates_table and valid_columns.get("calendar_dates.txt"):
        for idx, row in enumerate(cal_dates_table.rows, start=2):
            sid = row.get("service_id", "")
            exc_type = row.get("exception_type", "")
            if not sid:
                issues.append(
                    ValidationIssue(
                        "error", "MISSING_SERVICE_ID", "calendar_dates.txt", "Missing service_id.", idx
                    )
                )
            else:
                service_ids.add(sid)
                if exc_type == "1":
                    cal_dates_added_services.add(sid)

            if parse_gtfs_date(row.get("date", "")) is None:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_CALENDAR_DATE",
                        "calendar_dates.txt",
                        f"Invalid date '{row.get('date')}' for service '{sid}'.",
                        idx,
                    )
                )
            if exc_type not in ("1", "2"):
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_EXCEPTION_TYPE",
                        "calendar_dates.txt",
                        f"Invalid exception_type '{exc_type}'.",
                        idx,
                    )
                )

    for sid in sorted(service_ids):
        if sid not in calendar_service_ids and sid not in cal_dates_added_services:
            issues.append(
                ValidationIssue(
                    "warning",
                    "SERVICE_WITHOUT_ACTIVE_DATES",
                    "calendar_dates.txt",
                    f"service_id '{sid}' appears only as removed (exception_type=2) without calendar.txt definition.",
                )
            )

    # 7. Validate trips.txt
    trip_ids: set[str] = set()
    trips_table = feed.get_table("trips.txt")
    if trips_table and valid_columns.get("trips.txt"):
        for idx, row in enumerate(trips_table.rows, start=2):
            trip_id = row.get("trip_id", "")
            route_id = row.get("route_id", "")
            service_id = row.get("service_id", "")

            if not trip_id:
                issues.append(
                    ValidationIssue("error", "MISSING_TRIP_ID", "trips.txt", "Missing trip_id.", idx)
                )
            elif trip_id in trip_ids:
                issues.append(
                    ValidationIssue(
                        "error", "DUPLICATE_TRIP_ID", "trips.txt", f"Duplicate trip_id '{trip_id}'.", idx
                    )
                )
            else:
                trip_ids.add(trip_id)

            if route_id not in route_ids:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_ROUTE_REFERENCE",
                        "trips.txt",
                        f"Trip '{trip_id}' references unknown route_id '{route_id}'.",
                        idx,
                    )
                )

            if service_id not in service_ids:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_SERVICE_REFERENCE",
                        "trips.txt",
                        f"Trip '{trip_id}' references unknown service_id '{service_id}'.",
                        idx,
                    )
                )

    # 8. Validate stop_times.txt (FKs, sequences, monotonic times)
    stop_times_table = feed.get_table("stop_times.txt")
    if stop_times_table and valid_columns.get("stop_times.txt"):
        trip_sequences: dict[str, list[tuple[int, int, int | None, int | None]]] = defaultdict(list)

        for idx, row in enumerate(stop_times_table.rows, start=2):
            trip_id = row.get("trip_id", "")
            stop_id = row.get("stop_id", "")
            if trip_id not in trip_ids:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_TRIP_REFERENCE",
                        "stop_times.txt",
                        f"stop_times references unknown trip_id '{trip_id}'.",
                        idx,
                    )
                )
            if stop_id not in stop_ids:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_STOP_REFERENCE",
                        "stop_times.txt",
                        f"stop_times references unknown stop_id '{stop_id}'.",
                        idx,
                    )
                )

            arr_sec = parse_gtfs_time_seconds(row.get("arrival_time", ""))
            dep_sec = parse_gtfs_time_seconds(row.get("departure_time", ""))
            if arr_sec is None or dep_sec is None:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_TIME_VALUE",
                        "stop_times.txt",
                        f"Invalid arrival/departure time on trip '{trip_id}'.",
                        idx,
                    )
                )
            elif dep_sec < arr_sec:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVERTED_STOP_TIME",
                        "stop_times.txt",
                        f"departure_time precedes arrival_time on trip '{trip_id}'.",
                        idx,
                    )
                )

            try:
                seq = int(row.get("stop_sequence", ""))
                if seq < 0:
                    raise ValueError
            except ValueError:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_STOP_SEQUENCE",
                        "stop_times.txt",
                        f"Invalid stop_sequence '{row.get('stop_sequence')}' on trip '{trip_id}'.",
                        idx,
                    )
                )
                continue

            trip_sequences[trip_id].append((seq, idx, arr_sec, dep_sec))

        for trip_id, entries in trip_sequences.items():
            seen_seqs: set[int] = set()
            prev_seq: int | None = None
            prev_dep: int | None = None
            for seq, row_idx, arr_sec, dep_sec in entries:
                if seq in seen_seqs:
                    issues.append(
                        ValidationIssue(
                            "error",
                            "DUPLICATE_STOP_SEQUENCE",
                            "stop_times.txt",
                            f"Duplicate stop_sequence {seq} in trip '{trip_id}'.",
                            row_idx,
                        )
                    )
                seen_seqs.add(seq)
                if prev_seq is not None and seq <= prev_seq:
                    issues.append(
                        ValidationIssue(
                            "error",
                            "NON_INCREASING_STOP_SEQUENCE",
                            "stop_times.txt",
                            f"stop_sequence {seq} is not strictly increasing after {prev_seq} in trip '{trip_id}'.",
                            row_idx,
                        )
                    )
                prev_seq = seq
                if prev_dep is not None and arr_sec is not None and arr_sec < prev_dep:
                    issues.append(
                        ValidationIssue(
                            "error",
                            "BACKWARD_TRIP_TIME",
                            "stop_times.txt",
                            f"arrival_time moves backward along trip '{trip_id}'.",
                            row_idx,
                        )
                    )
                if dep_sec is not None:
                    prev_dep = dep_sec

    # 9. Validate optional transfers.txt
    transfers_table = feed.get_table("transfers.txt")
    if transfers_table and valid_columns.get("transfers.txt"):
        for idx, row in enumerate(transfers_table.rows, start=2):
            from_stop = row.get("from_stop_id", "")
            to_stop = row.get("to_stop_id", "")
            if from_stop not in stop_ids or to_stop not in stop_ids:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVALID_TRANSFER_STOP_REFERENCE",
                        "transfers.txt",
                        f"Transfer references unknown stop_id ('{from_stop}' -> '{to_stop}').",
                        idx,
                    )
                )

    # 10. Validate optional/conditional feed_info.txt metadata
    feed_info_table = feed.get_table("feed_info.txt")
    if feed_info_table and valid_columns.get("feed_info.txt"):
        if not feed_info_table.rows:
            issues.append(
                ValidationIssue(
                    "warning",
                    "EMPTY_FEED_INFO",
                    "feed_info.txt",
                    "feed_info.txt is present but contains no metadata rows.",
                )
            )
        else:
            row = feed_info_table.rows[0]
            missing_recommended = [
                col
                for col in ("feed_start_date", "feed_end_date", "feed_version")
                if not row.get(col)
            ]
            if missing_recommended:
                issues.append(
                    ValidationIssue(
                        "warning",
                        "MISSING_RECOMMENDED_FEED_METADATA",
                        "feed_info.txt",
                        f"Recommended feed_info.txt metadata missing: {', '.join(missing_recommended)}.",
                        2,
                    )
                )
            f_start = parse_gtfs_date(row.get("feed_start_date", "")) if row.get("feed_start_date") else None
            f_end = parse_gtfs_date(row.get("feed_end_date", "")) if row.get("feed_end_date") else None
            if row.get("feed_start_date") and f_start is None:
                issues.append(
                    ValidationIssue("error", "INVALID_FEED_DATE", "feed_info.txt", "Invalid feed_start_date.", 2)
                )
            if row.get("feed_end_date") and f_end is None:
                issues.append(
                    ValidationIssue("error", "INVALID_FEED_DATE", "feed_info.txt", "Invalid feed_end_date.", 2)
                )
            if f_start and f_end and f_end < f_start:
                issues.append(
                    ValidationIssue(
                        "error",
                        "INVERTED_FEED_DATE_RANGE",
                        "feed_info.txt",
                        "feed_end_date precedes feed_start_date.",
                        2,
                    )
                )

    return ValidationReport(
        provenance=provenance,
        present_files=feed.present_files,
        issues=issues,
    )
