"""Strictly typed dataclasses and exceptions for offline SQLite snapshots."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Literal

SNAPSHOT_SCHEMA_VERSION = "1.5.0"
SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS: tuple[str, ...] = ("1.0.0", "1.1.0", "1.2.0", "1.3.0", "1.4.0", "1.5.0")

SnapshotIssueSeverity = Literal["error", "warning"]


class SnapshotError(Exception):
    """Base exception for offline SQLite snapshot operations."""


class SnapshotBuildError(SnapshotError):
    """Raised when snapshot compilation fails validation or provenance checks."""


class SnapshotVerificationError(SnapshotError):
    """Raised when snapshot verification encounters an unrecoverable error."""


@dataclass(frozen=True)
class SnapshotAliasRecord:
    """Station search alias record compiled into SQLite `station_aliases`."""

    alias_id: str
    station_id: str
    alias_name: str
    normalized_alias: str
    alias_type: str = "SPELLING_VARIANT"
    is_primary_former_name: bool = False


@dataclass(frozen=True)
class SnapshotGateRecord:
    """Reconciled station exit gate record for SQLite schema 1.1.0."""

    gate_id: str
    station_id: str
    gate_name: str
    landmark: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    is_accessible: bool | None = None


@dataclass(frozen=True)
class SnapshotFacilityRecord:
    """Reconciled station parking & facility record for SQLite schema 1.1.0."""

    station_id: str
    has_parking: bool | None = None
    parking_details: str | None = None
    raw_attributes_json: str | None = None


@dataclass(frozen=True)
class SnapshotTimingRecord:
    """First and last scheduled train timing record for SQLite schema 1.2.0."""

    timing_id: str
    station_id: str
    line_id: str
    line_code: str
    direction_headsign: str
    day_type: str
    first_train_time: str
    last_train_time: str
    trip_count: int


@dataclass(frozen=True)
class SnapshotPlatformRecord:
    """Direction-specific boarding platform assignment for SQLite schema 1.2.0."""

    station_id: str
    line_id: str
    direction_headsign: str
    platform_code: str
    platform_label: str
    notes: str | None = None
    verification_status: str = "unverified"


@dataclass(frozen=True)
class SnapshotAmenityRecord:
    """Station food-court, retail hub & amenity availability for SQLite schema 1.3.0."""

    station_id: str
    has_food_court: bool | None = None
    has_snack_shops: bool | None = None
    has_washroom: bool | None = None
    has_atm: bool | None = None
    has_lift: bool | None = None
    retail_hub_name: str | None = None
    area_access: str = "unknown"
    source_attribution: str = "OpenStreetMap contributors (ODbL)"
    last_verified_date: str | None = None


@dataclass(frozen=True)
class SnapshotFacilityItemRecord:
    """Normalized multi-category station facility item for SQLite schema 1.5.0."""

    facility_id: str
    station_id: str
    category: str
    title: str
    availability_status: str = "AVAILABLE"
    zone: str = "UNKNOWN"
    level: str | None = None
    nearest_gate_code: str | None = None
    quantity: int | None = None
    is_accessible: bool | None = None
    details: str | None = None
    metadata_json: str | None = None
    verification_level: str = "DMRC_OFFICIAL"
    has_parking: bool | None = None
    parking_details: str | None = None
    raw_attributes_json: str | None = None


@dataclass(frozen=True)
class SnapshotFoodRetailRecord:
    """Station food-court, cafe, convenience & retail venue for SQLite schema 1.5.0."""

    venue_id: str
    station_id: str
    name: str
    venue_type: str
    zone: str = "UNKNOWN"
    level: str | None = None
    nearest_gate_code: str | None = None
    summary: str | None = None
    opening_hours: str | None = None
    verification_level: str = "VERIFIED"
    updated_at: str | None = None


@dataclass(frozen=True)
class SnapshotLandmarkRecord:
    """Canonical linked mall/landmark record for SQLite schema 1.5.0 & FTS5 search."""

    landmark_id: str
    name: str
    aliases_text: str = ""
    category: str = "MALL"
    locality: str | None = None
    lat: float | None = None
    lng: float | None = None
    popularity_score: int = 50
    external_maps_query: str | None = None
    verification_level: str = "VERIFIED"


@dataclass(frozen=True)
class SnapshotStationLandmarkLinkRecord:
    """Many-to-many link connecting a station to a mall or landmark (schema 1.5.0)."""

    station_id: str
    landmark_id: str
    link_type: str = "SHORT_WALK"
    recommended_gate_code: str | None = None
    walk_distance_m: int | None = None
    walk_time_min: int | None = None
    wayfinding_note: str | None = None
    is_primary_station: bool = False
    display_order: int = 100


@dataclass(frozen=True)
class SnapshotManifest:
    """Cryptographic and provenance manifest paired with a compiled .sqlite file."""

    schema_version: str
    snapshot_filename: str
    sqlite_sha256: str
    sqlite_size_bytes: int
    dataset_version_id: str
    verification_status: str
    graph_checksum_sha256: str
    ruleset_checksum_sha256: str | None
    operator_ids: tuple[str, ...]
    table_counts: dict[str, int]
    compiled_at_utc: str


@dataclass(frozen=True)
class SnapshotVerificationIssue:
    """Single integrity or manifest discrepancy discovered during verification."""

    severity: SnapshotIssueSeverity
    code: str
    message: str


@dataclass
class SnapshotVerificationReport:
    """Result of verifying a compiled SQLite snapshot (and optional manifest)."""

    sqlite_path: str
    sqlite_sha256: str
    sqlite_size_bytes: int
    integrity_check_ok: bool
    foreign_key_check_ok: bool
    table_counts: dict[str, int]
    issues: list[SnapshotVerificationIssue] = field(default_factory=list)

    @property
    def errors(self) -> list[SnapshotVerificationIssue]:
        return [i for i in self.issues if i.severity == "error"]

    @property
    def warnings(self) -> list[SnapshotVerificationIssue]:
        return [i for i in self.issues if i.severity == "warning"]

    @property
    def is_valid(self) -> bool:
        return (
            self.integrity_check_ok
            and self.foreign_key_check_ok
            and len(self.errors) == 0
        )
