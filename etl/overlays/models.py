"""Frozen dataclasses and errors for version-controlled audited overlays."""

from __future__ import annotations

from dataclasses import dataclass


class OverlayValidationError(ValueError):
    """Raised when an overlay JSON file violates schema, provenance, or conflict rules."""


@dataclass(frozen=True)
class OverlayMetadata:
    """Provenance metadata required on every audited overlay file."""

    overlay_id: str
    overlay_version: str
    source_name: str
    verification_status: str
    checksum_sha256: str
    notes: str | None = None


@dataclass(frozen=True)
class InterchangeMetricOverlayEntry:
    """Audited transfer metrics for an intra-station interchange edge."""

    station_id: str
    from_line_id: str
    to_line_id: str
    duration_sec: int
    walk_distance_m: int | None
    is_paid_area: bool = True
    requires_new_ticket: bool = False
    bidirectional: bool = True
    source_reference: str = ""


@dataclass(frozen=True)
class StationAliasOverlayEntry:
    """Audited mapping from a raw supplementary station name/code to a canonical station_id."""

    raw_alias: str
    canonical_station_id: str
    source_reference: str


@dataclass(frozen=True)
class InterchangeOverlay:
    """Validated collection of audited interchange transfer metrics."""

    metadata: OverlayMetadata
    entries: tuple[InterchangeMetricOverlayEntry, ...]


@dataclass(frozen=True)
class StationAliasOverlay:
    """Validated collection of audited station alias mappings."""

    metadata: OverlayMetadata
    entries: tuple[StationAliasOverlayEntry, ...]


@dataclass(frozen=True)
class StationPlatformOverlayMetadata:
    """Provenance metadata for a direction-specific station platform overlay."""

    overlay_id: str
    version: str
    verification_status: str
    source_reference: str
    updated_at_utc: str
    checksum_sha256: str


@dataclass(frozen=True)
class StationPlatformOverlayEntry:
    """Validated direction-specific platform assignment for a boarding station."""

    station_id: str
    line_id: str
    direction_headsign: str
    platform_code: str
    platform_label: str
    notes: str | None = None
    verification_status: str = "unverified"


@dataclass(frozen=True)
class StationPlatformOverlay:
    """Validated collection of station platform assignments."""

    metadata: StationPlatformOverlayMetadata
    entries: tuple[StationPlatformOverlayEntry, ...]


@dataclass(frozen=True)
class StationAmenityOverlayEntry:
    """Validated station food-court, retail, and amenity record (ODbL / curated)."""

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
class StationAmenityOverlay:
    """Validated collection of station amenity & food-court entries."""

    metadata: StationPlatformOverlayMetadata
    entries: tuple[StationAmenityOverlayEntry, ...]


@dataclass(frozen=True)
class OverlayApplyReport:
    """Deterministic audit report produced when applying an interchange overlay to a TransitGraph."""

    overlay_id: str
    overlay_version: str
    overlay_checksum_sha256: str
    matched_edge_count: int
    unmatched_overlay_entries: tuple[str, ...]
    remaining_missing_duration_edges: int
    resulting_verification_status: str
    resulting_graph_checksum_sha256: str
