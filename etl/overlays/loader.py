"""Strict JSON loaders and validators for audited interchange and station alias overlays."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

from etl.supplementary.reconciler import normalize_station_name

from .models import (
    InterchangeMetricOverlayEntry,
    InterchangeOverlay,
    OverlayMetadata,
    OverlayValidationError,
    StationAliasOverlay,
    StationAliasOverlayEntry,
    StationAmenityOverlay,
    StationAmenityOverlayEntry,
    StationPlatformOverlay,
    StationPlatformOverlayEntry,
    StationPlatformOverlayMetadata,
)

VALID_VERIFICATION_STATUSES: frozenset[str] = frozenset({"verified", "unverified"})
VALID_PLATFORM_HEADER_STATUSES: frozenset[str] = frozenset({"verified", "partial", "unverified"})
VALID_AMENITY_AREA_ACCESS: frozenset[str] = frozenset({"paid", "unpaid", "both", "unknown"})


def _require_non_empty_str(obj: dict[str, Any], field: str, context: str) -> str:
    val = obj.get(field)
    if not isinstance(val, str) or not val.strip():
        raise OverlayValidationError(f"{context}: field '{field}' must be a non-empty string.")
    return val.strip()


def _require_bool(obj: dict[str, Any], field: str, default: bool, context: str) -> bool:
    val = obj.get(field, default)
    if not isinstance(val, bool):
        raise OverlayValidationError(f"{context}: field '{field}' must be a boolean.")
    return val


def _canonical_sha256(payload: dict[str, Any]) -> str:
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode(
        "utf-8"
    )
    return hashlib.sha256(encoded).hexdigest()


def _parse_metadata(raw: dict[str, Any], canonical_payload: dict[str, Any]) -> OverlayMetadata:
    overlay_id = _require_non_empty_str(raw, "overlay_id", "overlay metadata")
    overlay_version = _require_non_empty_str(raw, "overlay_version", "overlay metadata")
    source_name = _require_non_empty_str(raw, "source_name", "overlay metadata")
    verification_status = _require_non_empty_str(
        raw, "verification_status", "overlay metadata"
    ).lower()
    if verification_status not in VALID_VERIFICATION_STATUSES:
        raise OverlayValidationError(
            f"overlay metadata: verification_status '{verification_status}' must be one of "
            f"{sorted(VALID_VERIFICATION_STATUSES)}."
        )

    notes_raw = raw.get("notes")
    notes: str | None = None
    if notes_raw is not None:
        if not isinstance(notes_raw, str):
            raise OverlayValidationError("overlay metadata: 'notes' must be a string or null.")
        notes = notes_raw.strip() or None

    return OverlayMetadata(
        overlay_id=overlay_id,
        overlay_version=overlay_version,
        source_name=source_name,
        verification_status=verification_status,
        checksum_sha256=_canonical_sha256(canonical_payload),
        notes=notes,
    )


def _read_json_object(path: Path) -> dict[str, Any]:
    if not path.is_file():
        raise OverlayValidationError(f"Overlay file not found: {path}")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        raise OverlayValidationError(f"Invalid JSON in overlay file '{path.name}': {exc}") from exc
    if not isinstance(data, dict):
        raise OverlayValidationError(f"Overlay file '{path.name}' root must be a JSON object.")
    return data


def load_interchange_overlay(path: Path) -> InterchangeOverlay:
    """Loads and strictly validates an interchange transfer metrics overlay JSON file."""
    raw = _read_json_object(path)
    raw_entries = raw.get("entries")
    if not isinstance(raw_entries, list):
        raise OverlayValidationError("Interchange overlay field 'entries' must be a list.")

    entries: list[InterchangeMetricOverlayEntry] = []
    seen_directed_keys: set[tuple[str, str, str]] = set()
    canonical_entries: list[dict[str, Any]] = []

    for idx, item in enumerate(raw_entries):
        ctx = f"interchange entry[{idx}]"
        if not isinstance(item, dict):
            raise OverlayValidationError(f"{ctx}: must be a JSON object.")

        station_id = _require_non_empty_str(item, "station_id", ctx)
        from_line_id = _require_non_empty_str(item, "from_line_id", ctx)
        to_line_id = _require_non_empty_str(item, "to_line_id", ctx)
        if from_line_id == to_line_id:
            raise OverlayValidationError(
                f"{ctx}: from_line_id and to_line_id cannot be identical ('{from_line_id}')."
            )

        duration_sec = item.get("duration_sec")
        if isinstance(duration_sec, bool) or not isinstance(duration_sec, int) or duration_sec <= 0:
            raise OverlayValidationError(
                f"{ctx}: duration_sec must be a positive integer (> 0), got {duration_sec!r}."
            )

        walk_distance_m = item.get("walk_distance_m")
        if walk_distance_m is not None:
            if (
                isinstance(walk_distance_m, bool)
                or not isinstance(walk_distance_m, int)
                or walk_distance_m < 0
            ):
                raise OverlayValidationError(
                    f"{ctx}: walk_distance_m must be a non-negative integer or null, got {walk_distance_m!r}."
                )

        is_paid_area = _require_bool(item, "is_paid_area", True, ctx)
        requires_new_ticket = _require_bool(item, "requires_new_ticket", False, ctx)
        bidirectional = _require_bool(item, "bidirectional", True, ctx)
        source_reference = _require_non_empty_str(item, "source_reference", ctx)

        directed_keys = [(station_id, from_line_id, to_line_id)]
        if bidirectional:
            directed_keys.append((station_id, to_line_id, from_line_id))

        for key in directed_keys:
            if key in seen_directed_keys:
                raise OverlayValidationError(
                    f"{ctx}: duplicate directed interchange key {key}."
                )
            seen_directed_keys.add(key)

        entry = InterchangeMetricOverlayEntry(
            station_id=station_id,
            from_line_id=from_line_id,
            to_line_id=to_line_id,
            duration_sec=duration_sec,
            walk_distance_m=walk_distance_m,
            is_paid_area=is_paid_area,
            requires_new_ticket=requires_new_ticket,
            bidirectional=bidirectional,
            source_reference=source_reference,
        )
        entries.append(entry)
        canonical_entries.append(
            {
                "station_id": station_id,
                "from_line_id": from_line_id,
                "to_line_id": to_line_id,
                "duration_sec": duration_sec,
                "walk_distance_m": walk_distance_m,
                "is_paid_area": is_paid_area,
                "requires_new_ticket": requires_new_ticket,
                "bidirectional": bidirectional,
                "source_reference": source_reference,
            }
        )

    canonical_entries.sort(
        key=lambda e: (e["station_id"], e["from_line_id"], e["to_line_id"])
    )
    canonical_payload = {
        "overlay_id": str(raw.get("overlay_id", "")).strip(),
        "overlay_version": str(raw.get("overlay_version", "")).strip(),
        "source_name": str(raw.get("source_name", "")).strip(),
        "verification_status": str(raw.get("verification_status", "")).strip().lower(),
        "entries": canonical_entries,
    }
    metadata = _parse_metadata(raw, canonical_payload)
    sorted_entries = tuple(
        sorted(entries, key=lambda e: (e.station_id, e.from_line_id, e.to_line_id))
    )
    return InterchangeOverlay(metadata=metadata, entries=sorted_entries)


def load_station_alias_overlay(path: Path) -> StationAliasOverlay:
    """Loads and strictly validates a station alias overlay JSON file."""
    raw = _read_json_object(path)
    raw_entries = raw.get("entries")
    if not isinstance(raw_entries, list):
        raise OverlayValidationError("Station alias overlay field 'entries' must be a list.")

    entries: list[StationAliasOverlayEntry] = []
    seen_normalized: dict[str, str] = {}
    canonical_entries: list[dict[str, Any]] = []

    for idx, item in enumerate(raw_entries):
        ctx = f"alias entry[{idx}]"
        if not isinstance(item, dict):
            raise OverlayValidationError(f"{ctx}: must be a JSON object.")

        raw_alias = _require_non_empty_str(item, "raw_alias", ctx)
        canonical_station_id = _require_non_empty_str(item, "canonical_station_id", ctx)
        source_reference = _require_non_empty_str(item, "source_reference", ctx)

        norm_alias = normalize_station_name(raw_alias)
        if not norm_alias:
            raise OverlayValidationError(
                f"{ctx}: raw_alias '{raw_alias}' normalized to an empty string."
            )

        existing_target = seen_normalized.get(norm_alias)
        if existing_target is not None:
            if existing_target != canonical_station_id:
                raise OverlayValidationError(
                    f"{ctx}: conflicting alias '{raw_alias}' (normalized '{norm_alias}') maps to "
                    f"'{canonical_station_id}', already mapped to '{existing_target}'."
                )
            raise OverlayValidationError(
                f"{ctx}: duplicate alias '{raw_alias}' (normalized '{norm_alias}')."
            )
        seen_normalized[norm_alias] = canonical_station_id

        entry = StationAliasOverlayEntry(
            raw_alias=raw_alias,
            canonical_station_id=canonical_station_id,
            source_reference=source_reference,
        )
        entries.append(entry)
        canonical_entries.append(
            {
                "raw_alias": raw_alias,
                "normalized_alias": norm_alias,
                "canonical_station_id": canonical_station_id,
                "source_reference": source_reference,
            }
        )

    canonical_entries.sort(key=lambda e: (e["normalized_alias"], e["canonical_station_id"]))
    canonical_payload = {
        "overlay_id": str(raw.get("overlay_id", "")).strip(),
        "overlay_version": str(raw.get("overlay_version", "")).strip(),
        "source_name": str(raw.get("source_name", "")).strip(),
        "verification_status": str(raw.get("verification_status", "")).strip().lower(),
        "entries": canonical_entries,
    }
    metadata = _parse_metadata(raw, canonical_payload)
    sorted_entries = tuple(
        sorted(entries, key=lambda e: (normalize_station_name(e.raw_alias), e.canonical_station_id))
    )
    return StationAliasOverlay(metadata=metadata, entries=sorted_entries)


def normalize_platform_headsign(raw: str) -> str:
    """Normalizes a direction headsign for deterministic key deduplication."""
    cleaned = " ".join(raw.strip().lower().split())
    if cleaned.startswith("towards "):
        cleaned = cleaned[len("towards ") :].strip()
    elif cleaned.startswith("to "):
        cleaned = cleaned[len("to ") :].strip()
    return "".join(ch if ch.isalnum() or ch.isspace() else " " for ch in cleaned).strip()


def load_station_platform_overlay(path: Path) -> StationPlatformOverlay:
    """Loads and strictly validates a direction-specific station platform overlay JSON file."""
    raw = _read_json_object(path)
    overlay_id = _require_non_empty_str(raw, "overlay_id", "platform overlay metadata")
    version = _require_non_empty_str(raw, "version", "platform overlay metadata")
    source_reference = _require_non_empty_str(
        raw, "source_reference", "platform overlay metadata"
    )
    updated_at_utc = _require_non_empty_str(
        raw, "updated_at_utc", "platform overlay metadata"
    )
    header_status = _require_non_empty_str(
        raw, "verification_status", "platform overlay metadata"
    ).lower()
    if header_status not in VALID_PLATFORM_HEADER_STATUSES:
        raise OverlayValidationError(
            f"platform overlay metadata: verification_status '{header_status}' must be one of "
            f"{sorted(VALID_PLATFORM_HEADER_STATUSES)}."
        )

    raw_entries = raw.get("entries")
    if not isinstance(raw_entries, list):
        raise OverlayValidationError("Platform overlay field 'entries' must be a list.")

    entries: list[StationPlatformOverlayEntry] = []
    seen_keys: set[tuple[str, str, str]] = set()
    canonical_entries: list[dict[str, Any]] = []

    for idx, item in enumerate(raw_entries):
        ctx = f"platform entry[{idx}]"
        if not isinstance(item, dict):
            raise OverlayValidationError(f"{ctx}: must be a JSON object.")

        station_id = _require_non_empty_str(item, "station_id", ctx)
        line_id = _require_non_empty_str(item, "line_id", ctx)
        direction_headsign = _require_non_empty_str(item, "direction_headsign", ctx)
        platform_code = _require_non_empty_str(item, "platform_code", ctx)
        platform_label = _require_non_empty_str(item, "platform_label", ctx)

        notes_raw = item.get("notes")
        notes: str | None = None
        if notes_raw is not None:
            if not isinstance(notes_raw, str):
                raise OverlayValidationError(f"{ctx}: 'notes' must be a string or null.")
            notes = notes_raw.strip() or None

        entry_status = _require_non_empty_str(item, "verification_status", ctx).lower()
        if entry_status not in VALID_VERIFICATION_STATUSES:
            raise OverlayValidationError(
                f"{ctx}: verification_status '{entry_status}' must be one of "
                f"{sorted(VALID_VERIFICATION_STATUSES)}."
            )

        norm_headsign = " ".join(normalize_platform_headsign(direction_headsign).split())
        if not norm_headsign:
            raise OverlayValidationError(
                f"{ctx}: direction_headsign '{direction_headsign}' normalized to empty."
            )

        dedup_key = (station_id, line_id, norm_headsign)
        if dedup_key in seen_keys:
            raise OverlayValidationError(
                f"{ctx}: duplicate platform entry for ({station_id}, {line_id}, '{direction_headsign}')."
            )
        seen_keys.add(dedup_key)

        entries.append(
            StationPlatformOverlayEntry(
                station_id=station_id,
                line_id=line_id,
                direction_headsign=direction_headsign,
                platform_code=platform_code,
                platform_label=platform_label,
                notes=notes,
                verification_status=entry_status,
            )
        )
        canonical_entries.append(
            {
                "station_id": station_id,
                "line_id": line_id,
                "direction_headsign": direction_headsign,
                "platform_code": platform_code,
                "platform_label": platform_label,
                "notes": notes,
                "verification_status": entry_status,
            }
        )

    canonical_entries.sort(
        key=lambda e: (e["station_id"], e["line_id"], e["direction_headsign"])
    )
    canonical_payload = {
        "overlay_id": overlay_id,
        "version": version,
        "verification_status": header_status,
        "source_reference": source_reference,
        "updated_at_utc": updated_at_utc,
        "entries": canonical_entries,
    }
    metadata = StationPlatformOverlayMetadata(
        overlay_id=overlay_id,
        version=version,
        verification_status=header_status,
        source_reference=source_reference,
        updated_at_utc=updated_at_utc,
        checksum_sha256=_canonical_sha256(canonical_payload),
    )
    sorted_entries = tuple(
        sorted(entries, key=lambda e: (e.station_id, e.line_id, e.direction_headsign))
    )
    return StationPlatformOverlay(metadata=metadata, entries=sorted_entries)


def _optional_bool(item: dict[str, Any], field: str, ctx: str) -> bool | None:
    value = item.get(field)
    if value is None:
        return None
    if isinstance(value, bool):
        return value
    raise OverlayValidationError(f"{ctx}: '{field}' must be a boolean or null.")


def load_station_amenity_overlay(path: Path) -> StationAmenityOverlay:
    """Loads and validates a station amenity & retail overlay JSON file."""
    raw = _read_json_object(path)
    overlay_id = _require_non_empty_str(raw, "overlay_id", "amenity overlay metadata")
    version = _require_non_empty_str(raw, "version", "amenity overlay metadata")
    source_reference = _require_non_empty_str(
        raw, "source_reference", "amenity overlay metadata"
    )
    updated_at_utc = _require_non_empty_str(
        raw, "updated_at_utc", "amenity overlay metadata"
    )
    header_status = _require_non_empty_str(
        raw, "verification_status", "amenity overlay metadata"
    ).lower()
    if header_status not in VALID_PLATFORM_HEADER_STATUSES:
        raise OverlayValidationError(
            f"amenity overlay metadata: verification_status '{header_status}' must be one of "
            f"{sorted(VALID_PLATFORM_HEADER_STATUSES)}."
        )

    raw_entries = raw.get("entries")
    if not isinstance(raw_entries, list):
        raise OverlayValidationError("Amenity overlay field 'entries' must be a list.")

    entries: list[StationAmenityOverlayEntry] = []
    seen_stations: set[str] = set()
    canonical_entries: list[dict[str, Any]] = []

    for idx, item in enumerate(raw_entries):
        ctx = f"amenity entry[{idx}]"
        if not isinstance(item, dict):
            raise OverlayValidationError(f"{ctx}: must be a JSON object.")

        station_id = _require_non_empty_str(item, "station_id", ctx)
        if station_id in seen_stations:
            raise OverlayValidationError(
                f"{ctx}: duplicate amenity entry for station_id '{station_id}'."
            )
        seen_stations.add(station_id)

        has_food_court = _optional_bool(item, "has_food_court", ctx)
        has_snack_shops = _optional_bool(item, "has_snack_shops", ctx)
        has_washroom = _optional_bool(item, "has_washroom", ctx)
        has_atm = _optional_bool(item, "has_atm", ctx)
        has_lift = _optional_bool(item, "has_lift", ctx)

        hub_raw = item.get("retail_hub_name")
        if hub_raw is not None and not isinstance(hub_raw, str):
            raise OverlayValidationError(
                f"{ctx}: 'retail_hub_name' must be a string or null."
            )
        retail_hub_name = (
            hub_raw.strip() if isinstance(hub_raw, str) and hub_raw.strip() else None
        )

        area_access_raw = item.get("area_access", "unknown")
        if (
            not isinstance(area_access_raw, str)
            or area_access_raw.strip().lower() not in VALID_AMENITY_AREA_ACCESS
        ):
            raise OverlayValidationError(
                f"{ctx}: 'area_access' must be one of {sorted(VALID_AMENITY_AREA_ACCESS)}."
            )
        area_access = area_access_raw.strip().lower()

        source_attribution = _require_non_empty_str(item, "source_attribution", ctx)
        verified_raw = item.get("last_verified_date")
        if verified_raw is not None and not isinstance(verified_raw, str):
            raise OverlayValidationError(
                f"{ctx}: 'last_verified_date' must be a string or null."
            )
        last_verified_date = (
            verified_raw.strip()
            if isinstance(verified_raw, str) and verified_raw.strip()
            else None
        )

        entries.append(
            StationAmenityOverlayEntry(
                station_id=station_id,
                has_food_court=has_food_court,
                has_snack_shops=has_snack_shops,
                has_washroom=has_washroom,
                has_atm=has_atm,
                has_lift=has_lift,
                retail_hub_name=retail_hub_name,
                area_access=area_access,
                source_attribution=source_attribution,
                last_verified_date=last_verified_date,
            )
        )
        canonical_entries.append(
            {
                "station_id": station_id,
                "has_food_court": has_food_court,
                "has_snack_shops": has_snack_shops,
                "has_washroom": has_washroom,
                "has_atm": has_atm,
                "has_lift": has_lift,
                "retail_hub_name": retail_hub_name,
                "area_access": area_access,
                "source_attribution": source_attribution,
                "last_verified_date": last_verified_date,
            }
        )

    canonical_entries.sort(key=lambda e: e["station_id"])
    canonical_payload = {
        "overlay_id": overlay_id,
        "version": version,
        "verification_status": header_status,
        "source_reference": source_reference,
        "updated_at_utc": updated_at_utc,
        "entries": canonical_entries,
    }
    metadata = StationPlatformOverlayMetadata(
        overlay_id=overlay_id,
        version=version,
        verification_status=header_status,
        source_reference=source_reference,
        updated_at_utc=updated_at_utc,
        checksum_sha256=_canonical_sha256(canonical_payload),
    )
    sorted_entries = tuple(sorted(entries, key=lambda e: e.station_id))
    return StationAmenityOverlay(metadata=metadata, entries=sorted_entries)
