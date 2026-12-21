"""Reproducible offline SQLite snapshot release packager (Milestone 13B).

Compiles a schema 1.1.0 `.sqlite` bundle + SHA-256 JSON manifest (with optional
fares, supplementary gates/facilities, station aliases, and HTTPS snapshot_url),
runs strict read-only `verify_sqlite_snapshot(...)`, and writes `SHA256SUMS.txt`
and `release_summary.json` into a gitignored output directory.
"""

from __future__ import annotations

import argparse
import dataclasses
import hashlib
import json
import re
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from etl.overlays.loader import (
    load_station_alias_overlay,
    load_station_amenity_overlay,
    load_station_platform_overlay,
)
from etl.overlays.models import OverlayValidationError
from etl.overlays.phase4_patcher import (
    apply_phase4_and_renames_to_graph,
    load_structured_aliases,
    merge_phase4_timings,
    normalize_renamed_headsigns,
)
from etl.overlays.station_hub_merger import merge_station_hub_records
from etl.supplementary.reconciler import normalize_station_name
from fares.loader import load_fare_rules_from_json
from graph.serializer import load_graph_snapshot

from .cli import _load_supplementary_json
from .compiler import _manifest_to_dict, compile_sqlite_snapshot
from .models import (
    SnapshotAliasRecord,
    SnapshotAmenityRecord,
    SnapshotBuildError,
    SnapshotFacilityRecord,
    SnapshotGateRecord,
    SnapshotPlatformRecord,
    SnapshotTimingRecord,
    SnapshotVerificationError,
)
from .verifier import verify_sqlite_snapshot

_SAFE_TAG_RE = re.compile(r"^[A-Za-z0-9._-]+$")


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def validate_release_tag(tag: str) -> str:
    """Validates a release tag for safe artifact filenames (rejects path traversal)."""
    cleaned = tag.strip()
    if (
        not cleaned
        or ".." in cleaned
        or "/" in cleaned
        or "\\" in cleaned
        or not _SAFE_TAG_RE.match(cleaned)
    ):
        raise SnapshotBuildError(
            f"Invalid release tag '{tag}': must match [A-Za-z0-9._-]+ with no path traversal."
        )
    return cleaned


def validate_https_url_base(raw_base: str) -> str:
    """Validates that `--snapshot-url-base` uses strict HTTPS."""
    cleaned = raw_base.strip().rstrip("/")
    parsed = urlparse(cleaned)
    if parsed.scheme != "https" or not parsed.netloc:
        raise SnapshotBuildError(
            f"Invalid --snapshot-url-base '{raw_base}': strict HTTPS URL with host is required."
        )
    return cleaned


def _load_timings_json(
    path: Path, known_stations: set[str]
) -> tuple[SnapshotTimingRecord, ...]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    items = raw.get("timings", [])
    if not isinstance(items, list):
        raise SnapshotBuildError("Timings JSON field 'timings' must be a list.")
    records: list[SnapshotTimingRecord] = []
    for item in items:
        station_id = str(item.get("station_id", "")).strip()
        if station_id not in known_stations:
            continue
        records.append(
            SnapshotTimingRecord(
                timing_id=str(item["timing_id"]),
                station_id=station_id,
                line_id=str(item["line_id"]),
                line_code=str(item["line_code"]),
                direction_headsign=str(item["direction_headsign"]),
                day_type=str(item["day_type"]),
                first_train_time=str(item["first_train_time"]),
                last_train_time=str(item["last_train_time"]),
                trip_count=int(item["trip_count"]),
            )
        )
    return tuple(records)


def build_release_bundle(
    *,
    graph_json_path: Path | str,
    release_tag: str,
    output_dir: Path | str,
    fares_json_path: Path | str | None = None,
    supplementary_json_path: Path | str | None = None,
    alias_overlay_path: Path | str | None = None,
    timings_json_path: Path | str | None = None,
    platform_overlay_path: Path | str | None = None,
    amenities_overlay_path: Path | str | None = None,
    phase4_patch_path: Path | str | None = None,
    renames_patch_path: Path | str | None = None,
    coordinate_overrides_path: Path | str | None = None,
    curated_hubs_path: Path | str | None = None,
    osm_cache_path: Path | str | None = None,
    snapshot_url_base: str | None = None,
    dataset_version_id: str | None = None,
    compiled_at_utc: str = "",
) -> dict[str, Any]:
    """Builds, verifies, and checksums a reproducible snapshot release directory."""
    safe_tag = validate_release_tag(release_tag)
    validated_base = (
        validate_https_url_base(snapshot_url_base)
        if snapshot_url_base is not None and snapshot_url_base.strip()
        else None
    )

    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    sqlite_filename = f"delhi_transit_{safe_tag}.sqlite"
    manifest_filename = f"delhi_transit_{safe_tag}.manifest.json"
    sqlite_path = out_dir / sqlite_filename
    manifest_path = out_dir / manifest_filename
    checksums_path = out_dir / "SHA256SUMS.txt"
    summary_path = out_dir / "release_summary.json"

    graph = load_graph_snapshot(Path(graph_json_path))
    if (
        phase4_patch_path is not None
        or renames_patch_path is not None
        or coordinate_overrides_path is not None
    ):
        graph = apply_phase4_and_renames_to_graph(
            graph,
            phase4_path=phase4_patch_path,
            renames_path=renames_patch_path,
            coordinate_overrides_path=coordinate_overrides_path,
        )
    if dataset_version_id is not None and dataset_version_id.strip():
        graph = dataclasses.replace(
            graph,
            metadata=dataclasses.replace(
                graph.metadata,
                dataset_version_id=dataset_version_id.strip(),
            ),
        )
    fare_ruleset = (
        load_fare_rules_from_json(Path(fares_json_path))
        if fares_json_path is not None
        else None
    )

    gates: tuple[SnapshotGateRecord, ...] = ()
    facilities: tuple[SnapshotFacilityRecord, ...] = ()
    if supplementary_json_path is not None:
        gates, facilities = _load_supplementary_json(Path(supplementary_json_path))

    known_stations = set(graph.station_nodes.keys())
    aliases: tuple[SnapshotAliasRecord, ...] = ()
    if renames_patch_path is not None:
        aliases = load_structured_aliases(
            known_stations=known_stations,
            existing_alias_overlay_path=alias_overlay_path,
            renames_path=renames_patch_path,
        )
    elif alias_overlay_path is not None:
        alias_ovl = load_station_alias_overlay(Path(alias_overlay_path))
        aliases = tuple(
            SnapshotAliasRecord(
                alias_id=f"ALIAS__{entry.canonical_station_id}__{idx:04d}",
                station_id=entry.canonical_station_id,
                alias_name=entry.raw_alias,
                normalized_alias=normalize_station_name(entry.raw_alias),
            )
            for idx, entry in enumerate(alias_ovl.entries, start=1)
            if entry.canonical_station_id in known_stations
        )

    timings: tuple[SnapshotTimingRecord, ...] = ()
    if timings_json_path is not None:
        timings = _load_timings_json(Path(timings_json_path), known_stations)
    if phase4_patch_path is not None:
        timings = merge_phase4_timings(timings, phase4_patch_path, known_stations)
    if renames_patch_path is not None:
        timings = normalize_renamed_headsigns(timings, renames_patch_path)

    platforms: tuple[SnapshotPlatformRecord, ...] = ()
    if platform_overlay_path is not None:
        try:
            plat_ovl = load_station_platform_overlay(Path(platform_overlay_path))
        except OverlayValidationError as exc:
            raise SnapshotBuildError(f"Invalid platform overlay: {exc}") from exc
        known_station_lines = {(n.station_id, n.line_id) for n in graph.nodes.values()}
        platform_records: list[SnapshotPlatformRecord] = []
        for entry in plat_ovl.entries:
            if entry.station_id not in known_stations:
                raise SnapshotBuildError(
                    f"Platform overlay references unknown station_id '{entry.station_id}'."
                )
            if (entry.station_id, entry.line_id) not in known_station_lines:
                raise SnapshotBuildError(
                    f"Platform overlay entry ({entry.station_id}, {entry.line_id}) not served in TransitGraph."
                )
            platform_records.append(
                SnapshotPlatformRecord(
                    station_id=entry.station_id,
                    line_id=entry.line_id,
                    direction_headsign=entry.direction_headsign,
                    platform_code=entry.platform_code,
                    platform_label=entry.platform_label,
                    notes=entry.notes,
                    verification_status=entry.verification_status,
                )
            )
        platforms = tuple(platform_records)
        if renames_patch_path is not None:
            platforms = normalize_renamed_headsigns(platforms, renames_patch_path)

    amenities: tuple[SnapshotAmenityRecord, ...] = ()
    if amenities_overlay_path is not None:
        try:
            amen_ovl = load_station_amenity_overlay(Path(amenities_overlay_path))
        except OverlayValidationError as exc:
            raise SnapshotBuildError(f"Invalid amenities overlay: {exc}") from exc
        amenity_records: list[SnapshotAmenityRecord] = []
        for entry in amen_ovl.entries:
            if entry.station_id not in known_stations:
                raise SnapshotBuildError(
                    f"Amenities overlay references unknown station_id '{entry.station_id}'."
                )
            amenity_records.append(
                SnapshotAmenityRecord(
                    station_id=entry.station_id,
                    has_food_court=entry.has_food_court,
                    has_snack_shops=entry.has_snack_shops,
                    has_washroom=entry.has_washroom,
                    has_atm=entry.has_atm,
                    has_lift=entry.has_lift,
                    retail_hub_name=entry.retail_hub_name,
                    area_access=entry.area_access,
                    source_attribution=entry.source_attribution,
                    last_verified_date=entry.last_verified_date,
                )
            )
        amenities = tuple(amenity_records)

    facility_items, food_retail, landmarks, landmark_links = merge_station_hub_records(
        known_stations=known_stations,
        legacy_facilities=facilities,
        legacy_amenities=amenities,
        curated_hubs_path=curated_hubs_path,
        osm_cache_path=osm_cache_path,
    )

    manifest = compile_sqlite_snapshot(
        graph,
        sqlite_path,
        fare_ruleset=fare_ruleset,
        output_manifest_path=manifest_path,
        station_aliases=aliases,
        station_gates=gates,
        station_facilities=facilities,
        station_facility_items=facility_items,
        station_timings=timings,
        station_platforms=platforms,
        station_amenities=amenities,
        station_food_retail=food_retail,
        linked_landmarks=landmarks,
        station_landmark_links=landmark_links,
        compiled_at_utc=compiled_at_utc,
    )

    manifest_dict = _manifest_to_dict(manifest)
    snapshot_url: str | None = None
    if validated_base is not None:
        snapshot_url = f"{validated_base}/{sqlite_filename}"
        manifest_dict["snapshot_url"] = snapshot_url
        manifest_path.write_text(
            json.dumps(manifest_dict, indent=2, sort_keys=True) + "\n",
            encoding="utf-8",
        )

    # Strict post-compile verification gate
    report = verify_sqlite_snapshot(sqlite_path, manifest_path)
    if not report.is_valid:
        for artifact in (sqlite_path, manifest_path):
            if artifact.exists():
                artifact.unlink()
        error_summary = "; ".join(f"{e.code}: {e.message}" for e in report.errors)
        raise SnapshotVerificationError(
            f"Release bundle verification failed for '{safe_tag}': {error_summary}"
        )

    manifest_sha256 = _sha256_file(manifest_path)

    checksum_entries = sorted(
        [
            (manifest_filename, manifest_sha256),
            (sqlite_filename, manifest.sqlite_sha256),
        ],
        key=lambda item: item[0],
    )
    checksums_path.write_text(
        "".join(f"{digest}  {fname}\n" for fname, digest in checksum_entries),
        encoding="utf-8",
    )

    release_summary: dict[str, Any] = {
        "release_tag": safe_tag,
        "schema_version": manifest.schema_version,
        "dataset_version_id": manifest.dataset_version_id,
        "verification_status": manifest.verification_status,
        "snapshot_filename": sqlite_filename,
        "manifest_filename": manifest_filename,
        "snapshot_url": snapshot_url,
        "sqlite_size_bytes": manifest.sqlite_size_bytes,
        "sqlite_sha256": manifest.sqlite_sha256,
        "manifest_sha256": manifest_sha256,
        "table_counts": dict(sorted(manifest.table_counts.items())),
        "compiled_at_utc": manifest.compiled_at_utc,
        "verification_passed": True,
    }
    summary_path.write_text(
        json.dumps(release_summary, indent=2, sort_keys=True) + "\n",
        encoding="utf-8",
    )

    return release_summary


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit Reproducible Offline SQLite Snapshot Release Packager."
    )
    parser.add_argument("--graph-json", type=Path, required=True, help="Validated TransitGraph JSON path")
    parser.add_argument("--release-tag", required=True, help="Release tag (e.g. v0.1.0-preview.1)")
    parser.add_argument("--output-dir", type=Path, required=True, help="Gitignored local release output directory")
    parser.add_argument("--fares-json", type=Path, help="Optional structured FareRules JSON path")
    parser.add_argument("--supplementary-json", type=Path, help="Optional reconciled supplementary JSON path")
    parser.add_argument("--alias-overlay", type=Path, help="Optional audited station alias overlay JSON path")
    parser.add_argument("--timings-json", type=Path, help="Optional GTFS first/last timings JSON path")
    parser.add_argument(
        "--platform-overlay",
        type=Path,
        help="Optional audited station platform overlay JSON path",
    )
    parser.add_argument(
        "--amenities-overlay",
        type=Path,
        help="Optional station food court & amenity overlay JSON path",
    )
    parser.add_argument(
        "--phase4-patch",
        type=Path,
        help="Optional operational Phase 4 extensions JSON patch path",
    )
    parser.add_argument(
        "--renames-patch",
        type=Path,
        help="Optional official station renames & structured aliases JSON patch path",
    )
    parser.add_argument(
        "--coordinate-overrides",
        type=Path,
        help="Optional verified station coordinate overrides JSON path (applied before edge distance calculation)",
    )
    parser.add_argument(
        "--curated-hubs",
        type=Path,
        help="Optional curated Delhi NCR station hubs seed JSON path (schema 1.5.0)",
    )
    parser.add_argument(
        "--osm-cache",
        type=Path,
        help="Optional local Overpass OSM amenities cache JSON path (offline, schema 1.5.0)",
    )
    parser.add_argument(
        "--snapshot-url-base",
        help="Optional HTTPS base URL (e.g. https://github.com/<owner>/<repo>/releases/download/<tag>)",
    )
    parser.add_argument(
        "--dataset-version-id",
        help="Optional dataset_version_id override for production releases (e.g. dmrc_ncr_v1.0.0)",
    )
    args = parser.parse_args()

    try:
        summary = build_release_bundle(
            graph_json_path=args.graph_json,
            release_tag=args.release_tag,
            output_dir=args.output_dir,
            fares_json_path=args.fares_json,
            supplementary_json_path=args.supplementary_json,
            alias_overlay_path=args.alias_overlay,
            timings_json_path=args.timings_json,
            platform_overlay_path=args.platform_overlay,
            amenities_overlay_path=args.amenities_overlay,
            phase4_patch_path=args.phase4_patch,
            renames_patch_path=args.renames_patch,
            coordinate_overrides_path=args.coordinate_overrides,
            curated_hubs_path=args.curated_hubs,
            osm_cache_path=args.osm_cache,
            snapshot_url_base=args.snapshot_url_base,
            dataset_version_id=args.dataset_version_id,
        )
    except (SnapshotBuildError, SnapshotVerificationError) as exc:
        print(f"[ERROR] {exc}")
        return 1

    print(json.dumps(summary, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
