"""Strict CLI & Python API for importing audited metro station platform numbers.

Validates CSV or JSON platform rows against canonical `stations`, `lines`, and
optionally GTFS `direction_headsign` schedules before writing
`etl/overlays/data/dmrc_station_platforms.json`.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from etl.overlays.loader import load_station_platform_overlay, normalize_platform_headsign
from graph.models import TransitGraph
from graph.serializer import load_graph_snapshot

_WS_RE = re.compile(r"\s+")
_MULTI_PLATFORM_RE = re.compile(r"(?:&|,|/|\band\b)", re.IGNORECASE)

TEMPLATE_CSV_COLUMNS: tuple[str, ...] = (
    "station_id",
    "station_name",
    "line_id",
    "direction_headsign",
    "is_interchange",
    "platform_code",
    "platform_label",
    "notes",
    "verification_status",
)


class PlatformImportValidationError(ValueError):
    """Raised when an input platform dataset fails canonical graph/headsign validation."""


def normalize_headsign(raw: str) -> str:
    """Normalizes a direction headsign (strips leading 'Towards'/'To', case/punct tolerant)."""
    return _WS_RE.sub(" ", normalize_platform_headsign(raw)).strip()


def format_platform_label(platform_code: str) -> str:
    """Formats a display label from raw platform_code ('2' -> 'Platform 2', '1 & 2' -> 'Platforms 1 & 2')."""
    clean = _WS_RE.sub(" ", platform_code.strip())
    if _MULTI_PLATFORM_RE.search(clean):
        return f"Platforms {clean}"
    return f"Platform {clean}"


def _load_raw_rows(input_path: Path) -> list[dict[str, Any]]:
    if not input_path.is_file():
        raise PlatformImportValidationError(f"Platform input file not found: {input_path}")
    suffix = input_path.suffix.lower()
    if suffix == ".csv":
        with input_path.open("r", encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle)
            return [dict(row) for row in reader]
    if suffix == ".json":
        data = json.loads(input_path.read_text(encoding="utf-8"))
        if isinstance(data, list):
            return [dict(item) for item in data]
        if isinstance(data, dict) and isinstance(data.get("entries"), list):
            return [dict(item) for item in data["entries"]]
        raise PlatformImportValidationError(
            "JSON input must be an array of platform objects or an object with 'entries' list."
        )
    raise PlatformImportValidationError(
        f"Unsupported platform input format '{input_path.suffix}': expected .csv or .json."
    )


def _collect_known_headsigns(
    graph: TransitGraph,
    timings_json_path: Path | None,
) -> dict[str, dict[str, str]]:
    """Builds `{line_id: {normalized_headsign: canonical_headsign}}` from timings & termini."""
    known: dict[str, dict[str, str]] = defaultdict(dict)

    # 1. Line endpoints / terminal stations from boarding_nodes sequence order
    by_line: dict[str, list[tuple[int, str]]] = defaultdict(list)
    for node in graph.nodes.values():
        by_line[node.line_id].append((node.sequence_order, node.station_name))
    for line_id, items in by_line.items():
        if not items:
            continue
        items.sort()
        for terminal in (items[0][1], items[-1][1]):
            norm = normalize_headsign(terminal)
            if norm:
                known[line_id].setdefault(norm, terminal)

    # 2. GTFS direction headsigns if timings JSON provided
    if timings_json_path is not None and timings_json_path.is_file():
        raw = json.loads(timings_json_path.read_text(encoding="utf-8"))
        for item in raw.get("timings", []):
            line_id = str(item.get("line_id", "")).strip()
            headsign = str(item.get("direction_headsign", "")).strip()
            if not line_id or not headsign:
                continue
            canonical = (
                headsign[len("Towards ") :].strip()
                if headsign.lower().startswith("towards ")
                else headsign
            )
            norm = normalize_headsign(canonical)
            if norm:
                known[line_id][norm] = canonical

    return known


def _strip_towards_prefix(raw: str) -> str:
    trimmed = raw.strip()
    if trimmed.lower().startswith("towards "):
        return trimmed[len("towards ") :].strip()
    return trimmed


def export_platform_template(
    graph_json_path: Path | str,
    template_out_path: Path | str,
    *,
    timings_json_path: Path | str | None = None,
    interchanges_only: bool = False,
    existing_overlay_path: Path | str | None = None,
) -> dict[str, Any]:
    """Exports an Excel-ready UTF-8-BOM CSV template of canonical station/line/direction rows."""
    graph = load_graph_snapshot(Path(graph_json_path))
    out_path = Path(template_out_path)

    station_name_by_id: dict[str, str] = {}
    is_interchange_by_id: dict[str, bool] = {}
    seq_by_station_line: dict[tuple[str, str], int] = {}
    line_termini_names: dict[str, list[tuple[int, str]]] = defaultdict(list)

    for station_id, node_ids in graph.station_nodes.items():
        first_node = graph.nodes[node_ids[0]]
        station_name_by_id[station_id] = first_node.station_name
        is_interchange_by_id[station_id] = len(node_ids) > 1
        for nid in node_ids:
            node = graph.nodes[nid]
            pair = (node.station_id, node.line_id)
            if pair not in seq_by_station_line or node.sequence_order < seq_by_station_line[pair]:
                seq_by_station_line[pair] = node.sequence_order
            line_termini_names[node.line_id].append((node.sequence_order, node.station_name))

    unique_rows: dict[tuple[str, str, str], str] = {}
    covered_pairs: set[tuple[str, str]] = set()

    if timings_json_path is not None:
        t_path = Path(timings_json_path)
        if not t_path.is_file():
            raise PlatformImportValidationError(f"Timings JSON not found: {t_path}")
        raw_timings = json.loads(t_path.read_text(encoding="utf-8"))
        timings_items = raw_timings.get("timings", [])
        if not isinstance(timings_items, list):
            raise PlatformImportValidationError("Timings JSON field 'timings' must be a list.")
        for item in timings_items:
            station_id = str(item.get("station_id") or "").strip()
            line_id = str(item.get("line_id") or "").strip()
            if (station_id, line_id) not in seq_by_station_line:
                continue
            raw_hs = _strip_towards_prefix(str(item.get("direction_headsign") or ""))
            norm_hs = normalize_headsign(raw_hs)
            if not norm_hs:
                continue
            key = (station_id, line_id, norm_hs)
            unique_rows.setdefault(key, raw_hs)
            covered_pairs.add((station_id, line_id))

    # Fallback for any station-line present in graph with zero timing entries
    for (station_id, line_id) in sorted(seq_by_station_line.keys()):
        if (station_id, line_id) in covered_pairs:
            continue
        ordered_stops = sorted(line_termini_names.get(line_id, []))
        if not ordered_stops:
            continue
        first_name = ordered_stops[0][1]
        last_name = ordered_stops[-1][1]
        stn_name = station_name_by_id[station_id]
        candidates = []
        for term in (first_name, last_name):
            if term not in candidates and (term != stn_name or len(ordered_stops) == 1):
                candidates.append(term)
        for cand in candidates:
            norm_hs = normalize_headsign(cand)
            if norm_hs:
                unique_rows.setdefault((station_id, line_id, norm_hs), cand)

    existing_lookup: dict[tuple[str, str, str], Any] = {}
    if existing_overlay_path is not None:
        ex_path = Path(existing_overlay_path)
        if ex_path.is_file():
            overlay = load_station_platform_overlay(ex_path)
            for entry in overlay.entries:
                existing_lookup[
                    (entry.station_id, entry.line_id, normalize_headsign(entry.direction_headsign))
                ] = entry

    records: list[dict[str, Any]] = []
    prefilled_count = 0
    for (station_id, line_id, norm_hs), canonical_hs in unique_rows.items():
        is_ic = is_interchange_by_id.get(station_id, False)
        if interchanges_only and not is_ic:
            continue
        station_name = station_name_by_id[station_id]
        seq = seq_by_station_line.get((station_id, line_id), 0)
        existing = existing_lookup.get((station_id, line_id, norm_hs))
        if existing is not None:
            prefilled_count += 1
            platform_code = existing.platform_code
            platform_label = existing.platform_label
            notes = existing.notes or ""
            ver_status = existing.verification_status
        else:
            platform_code = ""
            platform_label = ""
            notes = ""
            ver_status = "unverified"

        records.append(
            {
                "_is_interchange": is_ic,
                "_seq": seq,
                "station_id": station_id,
                "station_name": station_name,
                "line_id": line_id,
                "direction_headsign": canonical_hs,
                "is_interchange": "true" if is_ic else "false",
                "platform_code": platform_code,
                "platform_label": platform_label,
                "notes": notes,
                "verification_status": ver_status,
            }
        )

    # Interchanges first alphabetically by station_name; then non-interchanges by corridor order per line_id.
    records.sort(
        key=lambda r: (
            (0, r["station_name"].lower(), r["line_id"], r["direction_headsign"].lower())
            if r["_is_interchange"]
            else (1, r["line_id"], r["_seq"], r["station_name"].lower(), r["direction_headsign"].lower())
        )
    )

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", encoding="utf-8-sig", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(TEMPLATE_CSV_COLUMNS))
        writer.writeheader()
        for rec in records:
            writer.writerow({col: rec[col] for col in TEMPLATE_CSV_COLUMNS})

    station_ids_out = {r["station_id"] for r in records}
    interchange_ids_out = {r["station_id"] for r in records if r["_is_interchange"]}
    return {
        "output_path": str(out_path),
        "row_count": len(records),
        "station_count": len(station_ids_out),
        "interchange_station_count": len(interchange_ids_out),
        "prefilled_count": prefilled_count,
    }


def import_platforms_from_file(
    input_path: Path | str,
    graph_json_path: Path | str,
    output_path: Path | str,
    *,
    timings_json_path: Path | str | None = None,
    source_reference: str = "AUDITED_PLATFORM_IMPORT",
    overlay_version: str = "1.0.0",
    verification_status: str | None = None,
    strict_headsigns: bool = False,
    skip_empty: bool = True,
    updated_at_utc: str = "",
) -> dict[str, Any]:
    """Validates CSV/JSON platform data against TransitGraph and writes platform overlay JSON."""
    in_path = Path(input_path)
    out_path = Path(output_path)
    graph = load_graph_snapshot(Path(graph_json_path))
    timings_path = Path(timings_json_path) if timings_json_path is not None else None
    known_headsigns = _collect_known_headsigns(graph, timings_path)

    known_stations = set(graph.station_nodes.keys())
    known_lines = {n.line_id for n in graph.nodes.values()}
    station_lines: set[tuple[str, str]] = {
        (n.station_id, n.line_id) for n in graph.nodes.values()
    }

    rows = _load_raw_rows(in_path)
    errors: list[str] = []
    warnings: list[str] = []
    seen_keys: set[tuple[str, str, str]] = set()
    validated_entries: list[dict[str, Any]] = []
    skipped_empty_count = 0

    for idx, row in enumerate(rows, start=1):
        ctx = f"row {idx}"
        station_id = str(row.get("station_id") or "").strip()
        line_id = str(row.get("line_id") or "").strip()
        raw_headsign = str(row.get("direction_headsign") or "").strip()
        platform_code = str(row.get("platform_code") or "").strip()
        raw_label = str(row.get("platform_label") or "").strip()
        notes_raw = row.get("notes")
        notes = str(notes_raw).strip() if notes_raw is not None and str(notes_raw).strip() else None
        entry_status = str(row.get("verification_status") or "verified").strip().lower()

        if not platform_code and skip_empty:
            skipped_empty_count += 1
            continue

        if not station_id:
            errors.append(f"{ctx}: missing station_id.")
            continue
        if station_id not in known_stations:
            errors.append(f"{ctx}: unknown station_id '{station_id}'.")
            continue

        if not line_id:
            errors.append(f"{ctx}: missing line_id.")
            continue
        if line_id not in known_lines:
            errors.append(f"{ctx}: unknown line_id '{line_id}'.")
            continue
        if (station_id, line_id) not in station_lines:
            errors.append(
                f"{ctx}: station '{station_id}' does not serve line '{line_id}'."
            )
            continue

        norm_hs = normalize_headsign(raw_headsign)
        if not norm_hs:
            errors.append(f"{ctx}: missing direction_headsign.")
            continue

        line_hs_map = known_headsigns.get(line_id, {})
        canonical_hs = line_hs_map.get(norm_hs)
        if canonical_hs is None and line_hs_map:
            msg = (
                f"{ctx}: direction_headsign '{raw_headsign}' did not match known "
                f"headsigns on '{line_id}' ({sorted(line_hs_map.values())})."
            )
            if strict_headsigns:
                errors.append(msg)
                continue
            warnings.append(msg)
            canonical_hs = (
                raw_headsign[len("Towards ") :].strip()
                if raw_headsign.lower().startswith("towards ")
                else raw_headsign
            )
        elif canonical_hs is None:
            canonical_hs = (
                raw_headsign[len("Towards ") :].strip()
                if raw_headsign.lower().startswith("towards ")
                else raw_headsign
            )

        if not platform_code:
            errors.append(f"{ctx}: missing platform_code.")
            continue
        if entry_status not in ("verified", "unverified"):
            errors.append(
                f"{ctx}: verification_status '{entry_status}' must be 'verified' or 'unverified'."
            )
            continue

        dedup_key = (station_id, line_id, norm_hs)
        if dedup_key in seen_keys:
            errors.append(
                f"{ctx}: duplicate (station_id='{station_id}', line_id='{line_id}', "
                f"direction_headsign='{canonical_hs}')."
            )
            continue
        seen_keys.add(dedup_key)

        platform_label = raw_label or format_platform_label(platform_code)
        validated_entries.append(
            {
                "station_id": station_id,
                "line_id": line_id,
                "direction_headsign": canonical_hs,
                "platform_code": platform_code,
                "platform_label": platform_label,
                "notes": notes,
                "verification_status": entry_status,
            }
        )

    if errors:
        raise PlatformImportValidationError(
            f"Platform import failed with {len(errors)} validation error(s):\n- "
            + "\n- ".join(errors)
        )

    validated_entries.sort(
        key=lambda e: (e["station_id"], e["line_id"], e["direction_headsign"])
    )

    if verification_status is None:
        if not validated_entries:
            header_status = "unverified"
        elif all(e["verification_status"] == "verified" for e in validated_entries):
            header_status = "verified"
        else:
            header_status = "partial"
    else:
        header_status = verification_status.strip().lower()

    ts = updated_at_utc or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    payload = {
        "overlay_id": "dmrc_station_platforms",
        "version": overlay_version.strip(),
        "verification_status": header_status,
        "source_reference": source_reference.strip(),
        "updated_at_utc": ts,
        "entries": validated_entries,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    # Re-read through strict overlay loader to confirm canonical schema compliance
    overlay = load_station_platform_overlay(out_path)
    return {
        "output_path": str(out_path),
        "entry_count": len(overlay.entries),
        "skipped_empty_count": skipped_empty_count,
        "verification_status": overlay.metadata.verification_status,
        "checksum_sha256": overlay.metadata.checksum_sha256,
        "warnings": warnings,
    }


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Export audit CSV templates or import audited station platform assignments into dmrc_station_platforms.json."
    )
    parser.add_argument(
        "--export-template",
        action="store_true",
        help="Export a canonical CSV audit template instead of importing",
    )
    parser.add_argument(
        "--template-out",
        type=Path,
        default=None,
        help="Output CSV path when --export-template is set",
    )
    parser.add_argument(
        "--interchanges-only",
        action="store_true",
        help="When exporting templates, include only interchange stations",
    )
    parser.add_argument(
        "--existing-overlay",
        type=Path,
        default=None,
        help="Optional existing platform overlay JSON to pre-fill verified entries during --export-template",
    )
    parser.add_argument("--input", type=Path, required=False, default=None, help="CSV or JSON platform input file")
    parser.add_argument(
        "--graph-json",
        type=Path,
        default=Path("etl/reports/dmrc_preview_graph.json"),
        help="Canonical TransitGraph JSON path",
    )
    parser.add_argument(
        "--timings-json",
        type=Path,
        default=None,
        help="Optional GTFS timings JSON path for headsign normalization/export",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("etl/overlays/data/dmrc_station_platforms.json"),
        help="Output platform overlay JSON path",
    )
    parser.add_argument(
        "--source-reference",
        default="AUDITED_DMRC_PLATFORM_DATASET",
        help="Source provenance reference string",
    )
    parser.add_argument("--overlay-version", default="1.0.0", help="Overlay version string")
    parser.add_argument(
        "--verification-status",
        choices=("verified", "partial", "unverified"),
        default=None,
        help="Explicit header verification_status (auto-derived if omitted)",
    )
    parser.add_argument(
        "--strict-headsigns",
        action="store_true",
        help="Reject rows whose direction_headsign does not match known line termini or GTFS headsigns",
    )
    parser.add_argument(
        "--skip-empty",
        dest="skip_empty",
        action="store_true",
        default=True,
        help="Skip template rows with blank platform_code during import (default)",
    )
    parser.add_argument(
        "--fail-on-empty",
        dest="skip_empty",
        action="store_false",
        help="Reject rows with blank platform_code during import",
    )
    args = parser.parse_args()

    try:
        if args.export_template:
            if args.template_out is None:
                raise PlatformImportValidationError(
                    "--template-out is required when using --export-template."
                )
            report = export_platform_template(
                args.graph_json,
                args.template_out,
                timings_json_path=args.timings_json,
                interchanges_only=args.interchanges_only,
                existing_overlay_path=args.existing_overlay,
            )
        else:
            if args.input is None:
                raise PlatformImportValidationError(
                    "--input is required unless --export-template is specified."
                )
            report = import_platforms_from_file(
                args.input,
                args.graph_json,
                args.output,
                timings_json_path=args.timings_json,
                source_reference=args.source_reference,
                overlay_version=args.overlay_version,
                verification_status=args.verification_status,
                strict_headsigns=args.strict_headsigns,
                skip_empty=args.skip_empty,
            )
    except Exception as exc:
        print(f"[ERROR] {exc}")
        return 1

    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
