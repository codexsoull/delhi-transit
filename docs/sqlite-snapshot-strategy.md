# Delhi Transit — Offline SQLite Snapshot Strategy

- **Milestone:** 04B — Preparation & Architecture Specification (No production SQLite snapshot generated yet)
- **Target Mobile Runtime:** Android-first React Native + Expo (`expo-sqlite`)

---

## 1. End-to-End Pipeline

```text
PostgreSQL + PostGIS (Authoritative Backend Datastore)
        │  Filter: verification_status = 'verified' AND active effective date
        ▼
Snapshot Compiler (Python CLI / CI Release Job)
        │  Builds read-only SQLite DB + runs graph & integrity assertions
        ▼
Versioned Release Artifact (transit_v<N>.sqlite + manifest.json + SHA-256)
        │  Served over HTTPS with immutable cache headers
        ▼
Expo SQLite Mobile Client (Android / iOS)
        │  Downloads -> Verifies SHA-256 -> Opens & validates -> Atomic swap
        ▼
Offline Journey Planning & Station Explorer
```

---

## 2. Dataset & Schema Versioning

Every published SQLite snapshot includes a mandatory `snapshot_meta` table alongside a companion `manifest.json`:

| Field | Purpose |
|---|---|
| `schema_version` | Integer (e.g., `1`). Must match a version supported by the installed mobile app binary; prevents incompatible app/DB crashes. |
| `dataset_version` | Monotonic release identifier (e.g., `2026.12.1`). |
| `published_at` | UTC timestamp when the snapshot was compiled. |
| `min_app_version` | Minimum Delhi Transit mobile version compatible with this snapshot. |
| `sha256` | Full SHA-256 hex digest of the `.sqlite` file. |
| `included_operators` | Explicit list of verified operators bundled (e.g., `["DMRC"]`, later `["DMRC", "GMRL", "NMRC"]`). |
| `license_attributions` | Required legal attribution strings per bundled `data_source`. |

---

## 3. Pre-Publish Integrity Checks (Server-Side Gate)

Before a compiled `.sqlite` file is published to CDN/object storage, the exporter must assert:
1. `PRAGMA integrity_check;` returns `ok`.
2. `PRAGMA foreign_key_check;` returns zero rows.
3. Zero rows with `verification_status <> 'verified'` are exported.
4. Every `station_connections` edge connects two valid `station_line_memberships` rows on the same line.
5. Every `walking_transfers` row has explicit `requires_separate_ticket` and `is_paid_area_transfer` flags.
6. License boundary check: ODbL-derived supplementary tables (if any) are either omitted or packaged strictly per ODbL compliance policy.

---

## 4. Download Verification & Atomic Replacement on Device

To ensure commuters never lose offline routing mid-update:

1. **Manifest Check (Online Only):** App fetches `manifest.json` over HTTPS and compares `dataset_version` and `schema_version` against the currently active local snapshot.
2. **Staged Download:** New snapshot is downloaded to a temporary path (`<db_dir>/transit_v<N>.sqlite.tmp`), never overwriting the active file in place.
3. **Cryptographic & SQLite Verification:**
   - Compute SHA-256 of `.tmp` file and verify exact match against `manifest.json`.
   - Open `.tmp` read-only with `expo-sqlite` and run `PRAGMA quick_check;` + verify `snapshot_meta.schema_version`.
4. **Atomic Pointer Swap:**
   - Rename `.tmp` → `transit_v<N>.sqlite`.
   - Update the active snapshot pointer stored in the local user database (`delhi_transit.db` → `app_meta.active_transit_snapshot`).
   - Re-open the routing reader against the new file.
   - Keep the previous snapshot (`transit_v<N-1>.sqlite`) as a rollback fallback until the new snapshot completes one clean app launch.

---

## 5. Offline Update & Rollback Strategy

- **Offline-First Startup:** The app always boots immediately using the currently active local snapshot (zero blocking network calls on startup).
- **Automatic Rollback:** If opening or querying `transit_v<N>.sqlite` throws a corruption or schema error, the client automatically reverts `active_transit_snapshot` to `transit_v<N-1>.sqlite` and logs a diagnostic warning.
- **Emergency Fallback:** If no downloaded snapshot is healthy, the app gracefully degrades to the built-in placeholder/unconnected state without crashing user data (`saved_journeys` lives in a separate user-owned SQLite DB `delhi_transit.db`, never overwritten by transit snapshot swaps).
