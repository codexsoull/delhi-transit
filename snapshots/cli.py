"""CLI entry point for compiling and verifying offline SQLite transit snapshots."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from etl.overlays.loader import load_station_alias_overlay
from etl.supplementary.reconciler import normalize_station_name
from fares.loader import load_fare_rules_from_json
from graph.serializer import load_graph_snapshot

from .compiler import _manifest_to_dict, compile_sqlite_snapshot
from .models import SnapshotAliasRecord, SnapshotFacilityRecord, SnapshotGateRecord
from .verifier import verify_sqlite_snapshot


def _load_supplementary_json(
    path: Path,
) -> tuple[tuple[SnapshotGateRecord, ...], tuple[SnapshotFacilityRecord, ...]]:
    """Loads MATCHED gate and facility records from `etl.supplementary.dry_run --output-json`."""
    raw = json.loads(path.read_text(encoding="utf-8"))
    gates = tuple(
        SnapshotGateRecord(
            gate_id=str(item["gate_id"]),
            station_id=str(item["station_id"]),
            gate_name=str(item["gate_name"]),
            landmark=item.get("landmark"),
            latitude=item.get("latitude"),
            longitude=item.get("longitude"),
            is_accessible=item.get("is_accessible"),
        )
        for item in raw.get("matched_gates", [])
    )
    facilities = tuple(
        SnapshotFacilityRecord(
            station_id=str(item["station_id"]),
            has_parking=item.get("has_parking"),
            parking_details=item.get("parking_details"),
            raw_attributes_json=item.get("raw_attributes_json"),
        )
        for item in raw.get("matched_facilities", [])
    )
    return gates, facilities


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit Offline SQLite Snapshot Compiler & Verifier."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_compile = sub.add_parser(
        "compile",
        help="Compile a TransitGraph (+ optional FareRuleset & supplementary gates/facilities) to SQLite",
    )
    p_compile.add_argument("--graph-json", type=Path, required=True, help="Validated TransitGraph JSON path")
    p_compile.add_argument("--fares-json", type=Path, help="Optional structured FareRules JSON path")
    p_compile.add_argument(
        "--supplementary-json",
        type=Path,
        help="Optional reconciled supplementary JSON from `python -m etl.supplementary.dry_run --output-json`",
    )
    p_compile.add_argument(
        "--alias-overlay",
        type=Path,
        help="Optional audited station alias overlay JSON to compile into `station_aliases`",
    )
    p_compile.add_argument("--output-sqlite", type=Path, required=True, help="Target .sqlite path (outside Git)")
    p_compile.add_argument("--output-manifest", type=Path, help="Optional manifest JSON path (outside Git)")

    p_verify = sub.add_parser("verify", help="Verify an existing .sqlite snapshot (and optional manifest)")
    p_verify.add_argument("--sqlite", type=Path, required=True, help="Path to compiled .sqlite file")
    p_verify.add_argument("--manifest", type=Path, help="Optional companion manifest JSON path")

    args = parser.parse_args()

    if args.command == "compile":
        graph = load_graph_snapshot(args.graph_json)
        fare_ruleset = load_fare_rules_from_json(args.fares_json) if args.fares_json else None
        gates: tuple[SnapshotGateRecord, ...] = ()
        facilities: tuple[SnapshotFacilityRecord, ...] = ()
        aliases: tuple[SnapshotAliasRecord, ...] = ()
        if args.supplementary_json:
            gates, facilities = _load_supplementary_json(args.supplementary_json)
        if args.alias_overlay:
            alias_ovl = load_station_alias_overlay(args.alias_overlay)
            known_stations = set(graph.station_nodes.keys())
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

        manifest = compile_sqlite_snapshot(
            graph,
            args.output_sqlite,
            fare_ruleset=fare_ruleset,
            output_manifest_path=args.output_manifest,
            station_aliases=aliases,
            station_gates=gates,
            station_facilities=facilities,
        )
        report = verify_sqlite_snapshot(args.output_sqlite, args.output_manifest)
        print(json.dumps(_manifest_to_dict(manifest), indent=2, sort_keys=True))
        if not report.is_valid:
            for err in report.errors:
                print(f"[ERROR] {err.code}: {err.message}")
            return 1
        return 0

    report = verify_sqlite_snapshot(args.sqlite, args.manifest)
    status = "PASS" if report.is_valid else "FAIL"
    print(f"Verification: {status} | SHA-256={report.sqlite_sha256} | size={report.sqlite_size_bytes}B")
    for issue in report.issues:
        print(f"  [{issue.severity.upper()}] {issue.code}: {issue.message}")
    return 0 if report.is_valid else 1


if __name__ == "__main__":
    raise SystemExit(main())
