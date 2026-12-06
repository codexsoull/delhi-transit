"""CLI entry point for compiling and verifying offline SQLite transit snapshots."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from fares.loader import load_fare_rules_from_json
from graph.serializer import load_graph_snapshot

from .compiler import _manifest_to_dict, compile_sqlite_snapshot
from .verifier import verify_sqlite_snapshot


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Delhi Transit Offline SQLite Snapshot Compiler & Verifier."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_compile = sub.add_parser("compile", help="Compile a TransitGraph (+ optional FareRuleset) to SQLite")
    p_compile.add_argument("--graph-json", type=Path, required=True, help="Validated TransitGraph JSON path")
    p_compile.add_argument("--fares-json", type=Path, help="Optional structured FareRules JSON path")
    p_compile.add_argument("--output-sqlite", type=Path, required=True, help="Target .sqlite path (outside Git)")
    p_compile.add_argument("--output-manifest", type=Path, help="Optional manifest JSON path (outside Git)")

    p_verify = sub.add_parser("verify", help="Verify an existing .sqlite snapshot (and optional manifest)")
    p_verify.add_argument("--sqlite", type=Path, required=True, help="Path to compiled .sqlite file")
    p_verify.add_argument("--manifest", type=Path, help="Optional companion manifest JSON path")

    args = parser.parse_args()

    if args.command == "compile":
        graph = load_graph_snapshot(args.graph_json)
        fare_ruleset = load_fare_rules_from_json(args.fares_json) if args.fares_json else None
        manifest = compile_sqlite_snapshot(
            graph,
            args.output_sqlite,
            fare_ruleset=fare_ruleset,
            output_manifest_path=args.output_manifest,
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
