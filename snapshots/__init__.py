"""Delhi Transit — Offline SQLite Snapshot Compiler & Integrity Verifier."""

from .compiler import compile_sqlite_snapshot
from .models import (
    SNAPSHOT_SCHEMA_VERSION,
    SnapshotBuildError,
    SnapshotError,
    SnapshotManifest,
    SnapshotVerificationError,
    SnapshotVerificationIssue,
    SnapshotVerificationReport,
)
from .schema import REQUIRED_INDEXES, REQUIRED_TABLES, SNAPSHOT_SCHEMA_DDL
from .verifier import verify_sqlite_snapshot

__all__ = [
    "REQUIRED_INDEXES",
    "REQUIRED_TABLES",
    "SNAPSHOT_SCHEMA_DDL",
    "SNAPSHOT_SCHEMA_VERSION",
    "SnapshotBuildError",
    "SnapshotError",
    "SnapshotManifest",
    "SnapshotVerificationError",
    "SnapshotVerificationIssue",
    "SnapshotVerificationReport",
    "compile_sqlite_snapshot",
    "verify_sqlite_snapshot",
]
