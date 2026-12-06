"""Deterministic read-only openpyxl parsers for DMRC Gate & Parking Excel workbooks."""

from __future__ import annotations

import hashlib
import re
from pathlib import Path
from typing import Any

from .models import (
    ParsedGateRow,
    ParsedParkingRow,
    SupplementaryParseError,
    ValidationMessage,
    WorkbookParseResult,
)

# NCR coordinate bounds required by Milestone 11B
NCR_LAT_MIN = 28.0
NCR_LAT_MAX = 29.2
NCR_LON_MIN = 76.5
NCR_LON_MAX = 78.0

_COORD_RE = re.compile(r"^([+-]?\d+(?:\.\d+)?)\s*(?:°)?\s*([NSEWnsew])?$")


def compute_file_sha256(path: Path) -> str:
    """Computes lowercase hex SHA-256 digest of a file."""
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _clean_text(value: Any) -> str | None:
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    # Collapse internal newlines/tabs into single spaces for clean attributes
    text = re.sub(r"\s+", " ", text)
    return text


def _normalize_header(value: Any) -> str:
    cleaned = _clean_text(value)
    if cleaned is None:
        return ""
    return re.sub(r"[^a-z0-9]+", "_", cleaned.lower()).strip("_")


def _find_column(
    header_map: dict[str, int],
    aliases: tuple[str, ...],
) -> int | None:
    for alias in aliases:
        if alias in header_map:
            return header_map[alias]
    return None


def _parse_coordinate(
    raw_value: Any,
    *,
    axis: str,
    source_row: int,
    errors: list[ValidationMessage],
) -> float | None:
    """Parses numeric or directional-suffix coordinates (e.g. '28.7445508N') and validates NCR bounds."""
    if raw_value is None:
        return None

    coord: float | None = None
    if isinstance(raw_value, (int, float)) and not isinstance(raw_value, bool):
        coord = float(raw_value)
    else:
        text = _clean_text(raw_value)
        if text is None:
            return None
        match = _COORD_RE.match(text)
        if not match:
            errors.append(
                ValidationMessage(
                    severity="error",
                    source_row=source_row,
                    code="INVALID_COORDINATE_FORMAT",
                    message=f"Row {source_row}: unparseable {axis} coordinate '{text}'.",
                )
            )
            return None
        coord = float(match.group(1))
        hemisphere = (match.group(2) or "").upper()
        if hemisphere in ("S", "W"):
            coord = -abs(coord)

    if axis == "latitude":
        if not (NCR_LAT_MIN <= coord <= NCR_LAT_MAX):
            errors.append(
                ValidationMessage(
                    severity="error",
                    source_row=source_row,
                    code="COORDINATE_OUT_OF_NCR_BOUNDS",
                    message=(
                        f"Row {source_row}: latitude {coord} outside NCR bounds "
                        f"[{NCR_LAT_MIN}, {NCR_LAT_MAX}]."
                    ),
                )
            )
            return None
    else:
        if not (NCR_LON_MIN <= coord <= NCR_LON_MAX):
            errors.append(
                ValidationMessage(
                    severity="error",
                    source_row=source_row,
                    code="COORDINATE_OUT_OF_NCR_BOUNDS",
                    message=(
                        f"Row {source_row}: longitude {coord} outside NCR bounds "
                        f"[{NCR_LON_MIN}, {NCR_LON_MAX}]."
                    ),
                )
            )
            return None

    return round(coord, 6)


def _parse_optional_bool(
    raw_value: Any,
    *,
    field_name: str,
    source_row: int,
    warnings: list[ValidationMessage],
) -> bool | None:
    """Deterministically parses boolean/binary cells without guessing on ambiguous text."""
    if raw_value is None:
        return None
    if isinstance(raw_value, bool):
        return raw_value
    if isinstance(raw_value, (int, float)):
        if raw_value == 1:
            return True
        if raw_value == 0:
            return False
        warnings.append(
            ValidationMessage(
                severity="warning",
                source_row=source_row,
                code="AMBIGUOUS_BOOLEAN_VALUE",
                message=f"Row {source_row}: ambiguous numeric value '{raw_value}' for '{field_name}'.",
            )
        )
        return None

    text = _clean_text(raw_value)
    if text is None:
        return None
    lower = text.lower()
    if lower in ("1", "y", "yes", "true", "available"):
        return True
    if lower in ("0", "n", "no", "false", "unavailable", "nil", "none"):
        return False

    warnings.append(
        ValidationMessage(
            severity="warning",
            source_row=source_row,
            code="AMBIGUOUS_BOOLEAN_VALUE",
            message=f"Row {source_row}: ambiguous text value '{text}' for '{field_name}'.",
        )
    )
    return None


def _cell_at(row: tuple[Any, ...], idx: int | None) -> Any:
    if idx is None or idx >= len(row):
        return None
    return row[idx]


def _extract_station_code_lookup(
    wb: Any,
    warnings: list[ValidationMessage],
) -> dict[str, str]:
    """Builds a station_code -> station_name map from a 'stations' sheet when present."""
    station_sheet_name = next(
        (name for name in wb.sheetnames if name.strip().lower() == "stations"),
        None,
    )
    if station_sheet_name is None:
        return {}

    ws = wb[station_sheet_name]
    rows_iter = ws.iter_rows(values_only=True)
    header_row = next(rows_iter, None)
    if header_row is None:
        return {}

    header_map = {
        _normalize_header(cell): idx
        for idx, cell in enumerate(header_row)
        if _normalize_header(cell)
    }
    code_idx = _find_column(header_map, ("station_code", "code"))
    name_idx = _find_column(header_map, ("name", "station_name"))
    if code_idx is None or name_idx is None:
        return {}

    code_to_name: dict[str, str] = {}
    for row_num, row in enumerate(rows_iter, start=2):
        if all(_clean_text(cell) is None for cell in row):
            continue
        code = _clean_text(_cell_at(row, code_idx))
        name = _clean_text(_cell_at(row, name_idx))
        if not code or not name:
            continue
        code_key = code.upper()
        if code_key in code_to_name and code_to_name[code_key].lower() != name.lower():
            warnings.append(
                ValidationMessage(
                    severity="warning",
                    source_row=row_num,
                    code="DUPLICATE_STATION_CODE",
                    message=(
                        f"stations sheet row {row_num}: code '{code_key}' maps to "
                        f"'{name}' (already mapped to '{code_to_name[code_key]}')."
                    ),
                )
            )
            continue
        code_to_name[code_key] = name

    return code_to_name


def parse_gate_locations_xlsx(path: Path) -> WorkbookParseResult[ParsedGateRow]:
    """Parses a DMRC or synthetic station gate locations Excel workbook."""
    import openpyxl

    if not path.is_file():
        raise SupplementaryParseError(f"Gate locations workbook not found: {path}")

    sha256 = compute_file_sha256(path)
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        sheet_names = tuple(wb.sheetnames)
        if not sheet_names:
            raise SupplementaryParseError(f"Workbook '{path.name}' contains no sheets.")

        errors: list[ValidationMessage] = []
        warnings: list[ValidationMessage] = []

        # Build station_code -> station_name lookup if the workbook includes a 'stations' sheet
        code_to_name = _extract_station_code_lookup(wb, warnings)

        target_sheet_name = next(
            (name for name in sheet_names if "gate" in name.strip().lower()),
            sheet_names[0],
        )
        ws = wb[target_sheet_name]
        rows_iter = ws.iter_rows(values_only=True)
        header_row = next(rows_iter, None)
        if header_row is None:
            raise SupplementaryParseError(
                f"Sheet '{target_sheet_name}' in '{path.name}' is empty."
            )

        header_map = {
            _normalize_header(cell): idx
            for idx, cell in enumerate(header_row)
            if _normalize_header(cell)
        }

        station_code_idx = _find_column(
            header_map, ("station_code_name", "station_code")
        )
        station_name_idx = _find_column(
            header_map, ("station_name", "name", "station")
        )
        gate_idx = _find_column(
            header_map, ("gate_name", "gate_number_or_name", "gate_no", "gate")
        )

        if (station_code_idx is None and station_name_idx is None) or gate_idx is None:
            raise SupplementaryParseError(
                f"Gate workbook '{path.name}' sheet '{target_sheet_name}' is missing required "
                f"columns (need station identifier and gate name; found headers: {sorted(header_map.keys())})."
            )

        landmark_idx = _find_column(
            header_map, ("location", "landmark", "landmark_or_description", "description")
        )
        lat_idx = _find_column(header_map, ("latitude_of_gate", "latitude", "lat"))
        lon_idx = _find_column(header_map, ("longitude_of_gate", "longitude", "lon", "lng"))
        accessible_idx = _find_column(
            header_map, ("is_accessible", "accessible", "wheelchair_accessible")
        )

        parsed_rows: list[ParsedGateRow] = []
        total_scanned = 0

        for row_num, row in enumerate(rows_iter, start=2):
            if all(_clean_text(cell) is None for cell in row):
                continue
            total_scanned += 1

            raw_code = _clean_text(_cell_at(row, station_code_idx))
            explicit_name = _clean_text(_cell_at(row, station_name_idx))
            gate_name = _clean_text(_cell_at(row, gate_idx))

            resolved_name = explicit_name
            if resolved_name is None and raw_code is not None:
                resolved_name = code_to_name.get(raw_code.upper(), raw_code)

            if not resolved_name or not gate_name:
                errors.append(
                    ValidationMessage(
                        severity="error",
                        source_row=row_num,
                        code="MISSING_REQUIRED_FIELD",
                        message=f"Row {row_num}: missing station identifier or gate name.",
                    )
                )
                continue

            lat = _parse_coordinate(
                _cell_at(row, lat_idx),
                axis="latitude",
                source_row=row_num,
                errors=errors,
            )
            lon = _parse_coordinate(
                _cell_at(row, lon_idx),
                axis="longitude",
                source_row=row_num,
                errors=errors,
            )

            # Enforce lat/lon pair consistency (matching PostgreSQL chk_sg_lat_lon_pair)
            if (lat is None) != (lon is None):
                errors.append(
                    ValidationMessage(
                        severity="error",
                        source_row=row_num,
                        code="INCOMPLETE_COORDINATE_PAIR",
                        message=f"Row {row_num}: incomplete latitude/longitude pair cleared to NULL.",
                    )
                )
                lat = None
                lon = None

            is_accessible = _parse_optional_bool(
                _cell_at(row, accessible_idx),
                field_name="is_accessible",
                source_row=row_num,
                warnings=warnings,
            )

            parsed_rows.append(
                ParsedGateRow(
                    source_row=row_num,
                    raw_station_name=resolved_name,
                    raw_station_code=raw_code,
                    gate_number_or_name=gate_name,
                    landmark_or_description=_clean_text(_cell_at(row, landmark_idx)),
                    latitude=lat,
                    longitude=lon,
                    is_accessible=is_accessible,
                )
            )

        return WorkbookParseResult(
            filename=path.name,
            sha256=sha256,
            sheet_names=sheet_names,
            total_rows_scanned=total_scanned,
            rows=tuple(parsed_rows),
            errors=tuple(errors),
            warnings=tuple(warnings),
        )
    finally:
        wb.close()


def parse_parking_details_xlsx(path: Path) -> WorkbookParseResult[ParsedParkingRow]:
    """Parses a DMRC or synthetic station details & parking Excel workbook."""
    import openpyxl

    if not path.is_file():
        raise SupplementaryParseError(f"Parking workbook not found: {path}")

    sha256 = compute_file_sha256(path)
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    try:
        sheet_names = tuple(wb.sheetnames)
        if not sheet_names:
            raise SupplementaryParseError(f"Workbook '{path.name}' contains no sheets.")

        errors: list[ValidationMessage] = []
        warnings: list[ValidationMessage] = []

        target_sheet_name = sheet_names[0]
        ws = wb[target_sheet_name]
        rows_iter = ws.iter_rows(values_only=True)
        header_row = next(rows_iter, None)
        if header_row is None:
            raise SupplementaryParseError(
                f"Sheet '{target_sheet_name}' in '{path.name}' is empty."
            )

        raw_headers = [_normalize_header(cell) for cell in header_row]
        header_map = {h: idx for idx, h in enumerate(raw_headers) if h}

        station_name_idx = _find_column(header_map, ("station_name", "name", "station"))
        parking_idx = _find_column(
            header_map, ("parking_available", "has_parking", "parking")
        )
        if station_name_idx is None or parking_idx is None:
            raise SupplementaryParseError(
                f"Parking workbook '{path.name}' sheet '{target_sheet_name}' is missing required "
                f"columns (need station_name and parking_available; found headers: {sorted(header_map.keys())})."
            )

        station_code_idx = _find_column(header_map, ("station_code", "code"))
        gate_loc_idx = _find_column(header_map, ("gate_location", "parking_location", "parking_details"))
        cycle_idx = _find_column(header_map, ("parking_cycle",))
        moto_idx = _find_column(header_map, ("parking_motorcycle",))
        car_idx = _find_column(header_map, ("parking_car",))

        parsed_rows: list[ParsedParkingRow] = []
        total_scanned = 0

        for row_num, row in enumerate(rows_iter, start=2):
            if all(_clean_text(cell) is None for cell in row):
                continue
            total_scanned += 1

            station_name = _clean_text(_cell_at(row, station_name_idx))
            if not station_name:
                errors.append(
                    ValidationMessage(
                        severity="error",
                        source_row=row_num,
                        code="MISSING_STATION_NAME",
                        message=f"Row {row_num}: missing station_name.",
                    )
                )
                continue

            has_parking = _parse_optional_bool(
                _cell_at(row, parking_idx),
                field_name="parking_available",
                source_row=row_num,
                warnings=warnings,
            )

            detail_parts: list[str] = []
            gate_loc = _clean_text(_cell_at(row, gate_loc_idx))
            if gate_loc:
                detail_parts.append(gate_loc)
            if has_parking is True:
                cap_parts: list[str] = []
                for label, idx in (("cycle", cycle_idx), ("motorcycle", moto_idx), ("car", car_idx)):
                    val = _clean_text(_cell_at(row, idx))
                    if val and val != "0":
                        cap_parts.append(f"{label}:{val}")
                if cap_parts:
                    detail_parts.append(", ".join(cap_parts))

            raw_attributes: dict[str, str] = {}
            for idx, header_key in enumerate(raw_headers):
                if not header_key:
                    continue
                cleaned = _clean_text(_cell_at(row, idx))
                if cleaned is not None:
                    raw_attributes[header_key] = cleaned

            parsed_rows.append(
                ParsedParkingRow(
                    source_row=row_num,
                    raw_station_name=station_name,
                    raw_station_code=_clean_text(_cell_at(row, station_code_idx)),
                    has_parking=has_parking,
                    parking_details=" | ".join(detail_parts) if detail_parts else None,
                    raw_attributes=raw_attributes,
                )
            )

        return WorkbookParseResult(
            filename=path.name,
            sha256=sha256,
            sheet_names=sheet_names,
            total_rows_scanned=total_scanned,
            rows=tuple(parsed_rows),
            errors=tuple(errors),
            warnings=tuple(warnings),
        )
    finally:
        wb.close()
