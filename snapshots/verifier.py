"""Read-only SQLite snapshot integrity, manifest, and topology invariant verifier."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path

from .models import (
    SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS,
    SnapshotVerificationIssue,
    SnapshotVerificationReport,
)
from .schema import (
    REQUIRED_INDEXES,
    REQUIRED_INDEXES_V1_0,
    REQUIRED_INDEXES_V1_1,
    REQUIRED_INDEXES_V1_2,
    REQUIRED_INDEXES_V1_3,
    REQUIRED_META_KEYS,
    REQUIRED_TABLES,
    REQUIRED_TABLES_V1_0,
    REQUIRED_TABLES_V1_1,
    REQUIRED_TABLES_V1_2,
    REQUIRED_TABLES_V1_3,
)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def verify_sqlite_snapshot(
    sqlite_path: Path | str,
    manifest_path: Path | str | None = None,
) -> SnapshotVerificationReport:
    """Verifies a compiled SQLite snapshot in read-only mode against schema & manifest."""
    path = Path(sqlite_path)
    issues: list[SnapshotVerificationIssue] = []

    if not path.is_file():
        issues.append(
            SnapshotVerificationIssue("error", "MISSING_SQLITE_FILE", f"Snapshot not found: {path}")
        )
        return SnapshotVerificationReport(
            sqlite_path=str(path),
            sqlite_sha256="",
            sqlite_size_bytes=0,
            integrity_check_ok=False,
            foreign_key_check_ok=False,
            table_counts={},
            issues=issues,
        )

    actual_sha = _sha256(path)
    actual_size = path.stat().st_size

    manifest_doc: dict | None = None
    if manifest_path is not None:
        mpath = Path(manifest_path)
        if not mpath.is_file():
            issues.append(
                SnapshotVerificationIssue("error", "MISSING_MANIFEST_FILE", f"Manifest not found: {mpath}")
            )
        else:
            manifest_doc = json.loads(mpath.read_text(encoding="utf-8"))
            if manifest_doc.get("sqlite_sha256") != actual_sha:
                issues.append(
                    SnapshotVerificationIssue(
                        "error",
                        "CHECKSUM_MISMATCH",
                        f"Manifest SHA-256 '{manifest_doc.get('sqlite_sha256')}' != actual '{actual_sha}'.",
                    )
                )
            if manifest_doc.get("sqlite_size_bytes") != actual_size:
                issues.append(
                    SnapshotVerificationIssue(
                        "error",
                        "SIZE_MISMATCH",
                        f"Manifest size {manifest_doc.get('sqlite_size_bytes')} != actual {actual_size}.",
                    )
                )

    integrity_ok = False
    fk_ok = False
    table_counts: dict[str, int] = {}

    ro_uri = f"{path.resolve().as_uri()}?mode=ro"
    conn: sqlite3.Connection | None = None
    try:
        conn = sqlite3.connect(ro_uri, uri=True)
        # 1. PRAGMA integrity_check & foreign_key_check
        ic_rows = conn.execute("PRAGMA integrity_check;").fetchall()
        integrity_ok = len(ic_rows) == 1 and ic_rows[0][0] == "ok"
        if not integrity_ok:
            issues.append(
                SnapshotVerificationIssue("error", "SQLITE_INTEGRITY_FAILED", f"integrity_check: {ic_rows}")
            )

        fk_rows = conn.execute("PRAGMA foreign_key_check;").fetchall()
        fk_ok = len(fk_rows) == 0
        if not fk_ok:
            issues.append(
                SnapshotVerificationIssue(
                    "error", "SQLITE_FK_VIOLATION", f"foreign_key_check returned {len(fk_rows)} violation(s)."
                )
            )

        # 2. Required tables & indexes (schema-version aware: 1.0.0 vs 1.1.0 vs 1.2.0)
        existing_tables = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table';"
            ).fetchall()
        }
        schema_version = "1.2.0"
        if "snapshot_meta" in existing_tables:
            meta_map = dict(conn.execute("SELECT key, value FROM snapshot_meta;").fetchall())
            schema_version = meta_map.get("schema_version", "1.2.0")
            if schema_version not in SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS:
                issues.append(
                    SnapshotVerificationIssue(
                        "error",
                        "UNSUPPORTED_SCHEMA_VERSION",
                        f"Unsupported snapshot schema_version '{schema_version}'.",
                    )
                )
        else:
            meta_map = {}

        if schema_version == "1.0.0":
            req_tables = REQUIRED_TABLES_V1_0
            req_indexes = REQUIRED_INDEXES_V1_0
        elif schema_version == "1.1.0":
            req_tables = REQUIRED_TABLES_V1_1
            req_indexes = REQUIRED_INDEXES_V1_1
        elif schema_version == "1.2.0":
            req_tables = REQUIRED_TABLES_V1_2
            req_indexes = REQUIRED_INDEXES_V1_2
        elif schema_version in ("1.3.0", "1.4.0"):
            req_tables = REQUIRED_TABLES_V1_3
            req_indexes = REQUIRED_INDEXES_V1_3
        else:
            req_tables = REQUIRED_TABLES
            req_indexes = REQUIRED_INDEXES

        for req_tbl in req_tables:
            if req_tbl not in existing_tables:
                issues.append(
                    SnapshotVerificationIssue("error", "MISSING_TABLE", f"Missing required table '{req_tbl}'.")
                )
            else:
                count = conn.execute(f"SELECT COUNT(*) FROM {req_tbl};").fetchone()[0]
                table_counts[req_tbl] = int(count)

        existing_indexes = {
            row[0]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'index';"
            ).fetchall()
        }
        for req_idx in req_indexes:
            if req_idx not in existing_indexes:
                issues.append(
                    SnapshotVerificationIssue("error", "MISSING_INDEX", f"Missing required index '{req_idx}'.")
                )

        # 3. Provenance keys in snapshot_meta
        if "snapshot_meta" in existing_tables:
            for key in REQUIRED_META_KEYS:
                if not meta_map.get(key):
                    issues.append(
                        SnapshotVerificationIssue("error", "MISSING_META_KEY", f"snapshot_meta missing '{key}'.")
                    )

        # 4. Compare table_counts against manifest
        if manifest_doc is not None and isinstance(manifest_doc.get("table_counts"), dict):
            for tbl, expected_cnt in manifest_doc["table_counts"].items():
                if table_counts.get(tbl) != expected_cnt:
                    issues.append(
                        SnapshotVerificationIssue(
                            "error",
                            "TABLE_COUNT_MISMATCH",
                            f"Table '{tbl}' count {table_counts.get(tbl)} != manifest {expected_cnt}.",
                        )
                    )

        # 5. Edge taxonomy invariant checks directly in SQLite
        if "graph_edges" in existing_tables and "boarding_nodes" in existing_tables:
            self_loops = conn.execute(
                "SELECT COUNT(*) FROM graph_edges WHERE from_node_id = to_node_id;"
            ).fetchone()[0]
            if self_loops > 0:
                issues.append(
                    SnapshotVerificationIssue("error", "SELF_LOOP_EDGE", f"Found {self_loops} self-loop edge(s).")
                )

            bad_tracks = conn.execute(
                """
                SELECT COUNT(*)
                FROM graph_edges e
                JOIN boarding_nodes fn ON fn.node_id = e.from_node_id
                JOIN boarding_nodes tn ON tn.node_id = e.to_node_id
                WHERE e.edge_type = 'TRACK'
                  AND (fn.line_id <> tn.line_id OR fn.station_id = tn.station_id);
                """
            ).fetchone()[0]
            if bad_tracks > 0:
                issues.append(
                    SnapshotVerificationIssue("error", "INVALID_TRACK_EDGE", f"Found {bad_tracks} invalid TRACK edge(s).")
                )

            bad_ic = conn.execute(
                """
                SELECT COUNT(*)
                FROM graph_edges e
                JOIN boarding_nodes fn ON fn.node_id = e.from_node_id
                JOIN boarding_nodes tn ON tn.node_id = e.to_node_id
                WHERE e.edge_type = 'INTERCHANGE'
                  AND (fn.station_id <> tn.station_id OR fn.line_id = tn.line_id);
                """
            ).fetchone()[0]
            if bad_ic > 0:
                issues.append(
                    SnapshotVerificationIssue("error", "INVALID_INTERCHANGE_EDGE", f"Found {bad_ic} invalid INTERCHANGE edge(s).")
                )

            bad_walk = conn.execute(
                """
                SELECT COUNT(*)
                FROM graph_edges e
                JOIN boarding_nodes fn ON fn.node_id = e.from_node_id
                JOIN boarding_nodes tn ON tn.node_id = e.to_node_id
                WHERE e.edge_type = 'WALK'
                  AND fn.station_id = tn.station_id;
                """
            ).fetchone()[0]
            if bad_walk > 0:
                issues.append(
                    SnapshotVerificationIssue("error", "INVALID_WALK_EDGE", f"Found {bad_walk} invalid WALK edge(s).")
                )

        # 6. Schema 1.5.0+ integrity: never allow OSM_DERIVED rows with fabricated PAID/UNPAID zones
        if schema_version not in ("1.0.0", "1.1.0", "1.2.0", "1.3.0", "1.4.0"):
            if "station_facilities" in existing_tables:
                bad_osm_fac = conn.execute(
                    """
                    SELECT COUNT(*) FROM station_facilities
                    WHERE verification_level = 'OSM_DERIVED'
                      AND zone IN ('PAID', 'UNPAID', 'BOTH');
                    """
                ).fetchone()[0]
                if bad_osm_fac > 0:
                    issues.append(
                        SnapshotVerificationIssue(
                            "error",
                            "INVALID_OSM_ZONE",
                            f"Found {bad_osm_fac} OSM_DERIVED station_facilities row(s) with guessed PAID/UNPAID zone.",
                        )
                    )
            if "station_food_retail" in existing_tables:
                bad_osm_food = conn.execute(
                    """
                    SELECT COUNT(*) FROM station_food_retail
                    WHERE verification_level = 'OSM_DERIVED'
                      AND zone IN ('PAID', 'UNPAID', 'BOTH');
                    """
                ).fetchone()[0]
                if bad_osm_food > 0:
                    issues.append(
                        SnapshotVerificationIssue(
                            "error",
                            "INVALID_OSM_ZONE",
                            f"Found {bad_osm_food} OSM_DERIVED station_food_retail row(s) with guessed PAID/UNPAID zone.",
                        )
                    )

            # Never leak OSM/ODbL attribution strings into user-facing copy columns.
            leak_checks = (
                ("station_facilities", "details"),
                ("station_food_retail", "summary"),
                ("station_landmark_links", "wayfinding_note"),
            )
            for tbl, col in leak_checks:
                if tbl in existing_tables:
                    leaks = conn.execute(
                        f"""
                        SELECT COUNT(*) FROM {tbl}
                        WHERE LOWER(COALESCE({col}, '')) LIKE '%openstreetmap%'
                           OR LOWER(COALESCE({col}, '')) LIKE '%odbl%';
                        """
                    ).fetchone()[0]
                    if leaks > 0:
                        issues.append(
                            SnapshotVerificationIssue(
                                "error",
                                "ATTRIBUTION_LEAK_IN_COPY",
                                f"Found {leaks} row(s) in {tbl}.{col} containing OpenStreetMap/ODbL text.",
                            )
                        )
    except (sqlite3.DatabaseError, UnicodeDecodeError) as exc:
        integrity_ok = False
        fk_ok = False
        issues.append(
            SnapshotVerificationIssue(
                "error",
                "SQLITE_DATABASE_ERROR",
                f"SQLite read-only verification error: {exc}",
            )
        )
    finally:
        if conn is not None:
            conn.close()

    return SnapshotVerificationReport(
        sqlite_path=str(path),
        sqlite_sha256=actual_sha,
        sqlite_size_bytes=actual_size,
        integrity_check_ok=integrity_ok,
        foreign_key_check_ok=fk_ok,
        table_counts=table_counts,
        issues=issues,
    )
