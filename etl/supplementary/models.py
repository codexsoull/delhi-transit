"""Frozen dataclasses and enums for supplementary Excel ETL (Milestone 11B)."""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Generic, Literal, TypeVar

T = TypeVar("T")

ValidationSeverity = Literal["error", "warning"]


class SupplementaryParseError(Exception):
    """Raised when an Excel workbook is unreadable or missing required columns."""


class ReconciliationStatus(str, Enum):
    """Deterministic outcome of reconciling a supplementary row to canonical stations."""

    MATCHED = "MATCHED"
    AMBIGUOUS = "AMBIGUOUS"
    UNMATCHED = "UNMATCHED"


@dataclass(frozen=True)
class ValidationMessage:
    """Single row-level or workbook-level parse/validation finding."""

    severity: ValidationSeverity
    source_row: int | None
    code: str
    message: str


@dataclass(frozen=True)
class ParsedGateRow:
    """Raw parsed gate record targeting PostgreSQL `station_gates`."""

    source_row: int
    raw_station_name: str
    gate_number_or_name: str
    landmark_or_description: str | None
    latitude: float | None
    longitude: float | None
    is_accessible: bool | None
    raw_station_code: str | None = None


@dataclass(frozen=True)
class ParsedParkingRow:
    """Raw parsed parking/facility record targeting PostgreSQL `station_facilities`."""

    source_row: int
    raw_station_name: str
    has_parking: bool | None
    parking_details: str | None
    raw_attributes: dict[str, str]
    raw_station_code: str | None = None


@dataclass(frozen=True)
class WorkbookParseResult(Generic[T]):
    """Output of parsing a single supplementary Excel workbook."""

    filename: str
    sha256: str
    sheet_names: tuple[str, ...]
    total_rows_scanned: int
    rows: tuple[T, ...]
    errors: tuple[ValidationMessage, ...]
    warnings: tuple[ValidationMessage, ...]


@dataclass(frozen=True)
class ReconciledRecord(Generic[T]):
    """Pairs a parsed supplementary row with its canonical station reconciliation result."""

    record: T
    status: ReconciliationStatus
    matched_station_id: str | None
    matched_station_name: str | None
    match_note: str | None


@dataclass(frozen=True)
class SupplementaryDryRunReport:
    """Structured provenance, validation, and reconciliation summary for one workbook."""

    dataset_kind: str
    filename: str
    sha256: str
    sheet_names: tuple[str, ...]
    total_rows_parsed: int
    valid_rows: int
    errors: tuple[ValidationMessage, ...]
    warnings: tuple[ValidationMessage, ...]
    matched_count: int
    ambiguous_count: int
    unmatched_count: int
    distinct_unmatched_names: tuple[str, ...]
    distinct_ambiguous_names: tuple[str, ...]
