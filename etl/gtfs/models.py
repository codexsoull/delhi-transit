"""Typed data models for static GTFS parsing, validation, and dry-run import."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Literal

Severity = Literal["error", "warning", "info"]
VerificationStatus = Literal["unverified", "pending_review", "verified", "rejected"]


@dataclass(frozen=True)
class ProvenanceMetadata:
    """Tracks legal and version provenance for every GTFS dry-run or import."""

    source_id: str
    dataset_version: str
    checksum_sha256: str
    license_reference: str
    imported_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )
    verification_status: VerificationStatus = "unverified"
    published_at: str | None = None
    source_last_updated_at: str | None = None


@dataclass(frozen=True)
class GTFSFileTable:
    """Raw parsed CSV table for a single GTFS text file."""

    filename: str
    columns: tuple[str, ...]
    rows: tuple[dict[str, str], ...]


@dataclass(frozen=True)
class ParsedGTFSFeed:
    """Container holding all recognized tables parsed from a GTFS ZIP archive."""

    archive_path: str
    checksum_sha256: str
    present_files: tuple[str, ...]
    tables: dict[str, GTFSFileTable]

    def get_table(self, filename: str) -> GTFSFileTable | None:
        return self.tables.get(filename)


@dataclass(frozen=True)
class ValidationIssue:
    """Single validation finding discovered during GTFS quality checks."""

    severity: Severity
    code: str
    file: str
    message: str
    row_number: int | None = None


@dataclass
class ValidationReport:
    """Aggregated GTFS validation report with human-readable formatting."""

    provenance: ProvenanceMetadata
    present_files: tuple[str, ...]
    issues: list[ValidationIssue] = field(default_factory=list)

    @property
    def error_count(self) -> int:
        return sum(1 for item in self.issues if item.severity == "error")

    @property
    def warning_count(self) -> int:
        return sum(1 for item in self.issues if item.severity == "warning")

    @property
    def is_valid(self) -> bool:
        return self.error_count == 0

    def to_markdown(self) -> str:
        status = "PASS (Zero Errors)" if self.is_valid else "FAIL (Errors Detected)"
        lines = [
            "# GTFS Validation Report",
            "",
            f"- **Source ID:** `{self.provenance.source_id}`",
            f"- **Dataset Version:** `{self.provenance.dataset_version}`",
            f"- **SHA-256 Checksum:** `{self.provenance.checksum_sha256}`",
            f"- **License Reference:** {self.provenance.license_reference}",
            f"- **Import Timestamp (UTC):** `{self.provenance.imported_at}`",
            f"- **Verification Status:** `{self.provenance.verification_status}`",
            f"- **Validation Result:** **{status}** ({self.error_count} errors, {self.warning_count} warnings)",
            f"- **Files Present:** {', '.join(self.present_files) or 'None'}",
            "",
            "## Findings",
            "",
        ]
        if not self.issues:
            lines.append("No validation errors or warnings detected.")
        else:
            lines.append("| Severity | Code | File | Row | Message |")
            lines.append("|---|---|---|---|---|")
            for issue in self.issues:
                row_str = str(issue.row_number) if issue.row_number is not None else "—"
                lines.append(
                    f"| {issue.severity.upper()} | `{issue.code}` | `{issue.file}` | {row_str} | {issue.message} |"
                )
        return "\n".join(lines) + "\n"


@dataclass(frozen=True)
class DryRunImportPreview:
    """Normalized preview of records ready for future PostgreSQL staging."""

    provenance: ProvenanceMetadata
    validation_passed: bool
    summary_counts: dict[str, int]
    operators: list[dict[str, Any]]
    metro_lines: list[dict[str, Any]]
    stations: list[dict[str, Any]]
    station_line_memberships: list[dict[str, Any]]
    station_connections: list[dict[str, Any]]
    interchange_connections: list[dict[str, Any]]
