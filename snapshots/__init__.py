"""Offline SQLite snapshot compiler and integrity verifier (Schema v1.1.0)."""

from .compiler import compile_sqlite_snapshot
from .models import (
    SNAPSHOT_SCHEMA_VERSION,
    SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS,
    SnapshotAliasRecord,
    SnapshotAmenityRecord,
    SnapshotBuildError,
    SnapshotError,
    SnapshotFacilityRecord,
    SnapshotGateRecord,
    SnapshotManifest,
    SnapshotVerificationError,
    SnapshotVerificationIssue,
    SnapshotVerificationReport,
)
from .verifier import verify_sqlite_snapshot

__all__ = [
    "SNAPSHOT_SCHEMA_VERSION",
    "SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS",
    "SnapshotAliasRecord",
    "SnapshotAmenityRecord",
    "SnapshotBuildError",
    "SnapshotError",
    "SnapshotFacilityRecord",
    "SnapshotGateRecord",
    "SnapshotManifest",
    "SnapshotVerificationError",
    "SnapshotVerificationIssue",
    "SnapshotVerificationReport",
    "compile_sqlite_snapshot",
    "verify_sqlite_snapshot",
]
