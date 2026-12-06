# Delhi Transit — Offline Snapshot Sync & Verification Architecture

- **Milestone:** 11A — Snapshot Downloader, SHA-256 Verification Gate & On-Device Dev Loader
- **Schema Contract:** `SNAPSHOT_SCHEMA_VERSION = "1.0.0"` (Milestone 10A)
- **Modules:**
  - `services/storage/snapshotManifest.ts` — Pure-TS manifest parser, URL policy, update decisioning
  - `services/storage/snapshotDownloader.ts` — Pure-TS FIPS 180-4 SHA-256 & verification gate orchestrator
  - `services/storage/expoSnapshotAdapter.ts` — Expo-native `fetch` + `expo-sqlite` staging/install adapter
  - `services/storage/database.ts` — Atomic pointer swap, `removeActiveSnapshot()`, and live state notifications
  - `features/profile/ProfileSettingsView.tsx` — Offline Transit Data status card + `__DEV__`-only local loader

---

## 1. Manifest Contract (`services/storage/snapshotManifest.ts`)

`parseSnapshotManifest(raw)` enforces 1:1 alignment with Milestone 10A's `SnapshotManifest`:
- `schema_version` must strictly equal `"1.0.0"`.
- `sqlite_sha256` must be a 64-character lowercase hexadecimal digest (`/^[0-9a-f]{64}$/`).
- `sqlite_size_bytes` must be a positive safe integer.
- `snapshot_filename` must be a safe basename with zero path traversal (`..`, `/`, `\` rejected).
- `dataset_version_id`, `verification_status`, `graph_checksum_sha256`, `operator_ids`, `table_counts`, and `compiled_at_utc` are strictly validated.

### URL Security Policy (`validateDownloadUrl`)
- **Production (`allowInsecureLocalDev: false`):** Strictly requires `https:`. Any `http:` or non-HTTPS scheme throws `SnapshotUrlError`.
- **Local Development (`allowInsecureLocalDev: true`, gated behind `__DEV__`):** Permits `https:` plus `http:` **only** for `localhost`, `127.0.0.1`, `::1`, or RFC1918 private LAN IPs (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`). Public `http:` hosts remain blocked even in dev mode.

### Update Decisioning (`evaluateSnapshotUpdate`)
Compares current active `SnapshotMetadata` against the candidate manifest:
- `INSTALL_NEW` — No snapshot installed yet.
- `UP_TO_DATE` — Both `graph_checksum_sha256` and `ruleset_checksum_sha256` match.
- `UPDATE_AVAILABLE` — Valid newer snapshot ready to download.
- `INCOMPATIBLE_SCHEMA` — Candidate schema version differs from `"1.0.0"`.
- `VERIFICATION_DOWNGRADE_BLOCKED` — Blocks installing an `unverified` snapshot over an already `verified` snapshot unless `allowUnverifiedDowngrade: true` is explicitly passed in `__DEV__`.

---

## 2. SHA-256 Verification Gate & Failure Cleanup (`services/storage/snapshotDownloader.ts`)

`downloadAndInstallSnapshot(manifestUrl, options)` runs a deterministic 8-step lifecycle (`fetching_manifest` → `validating_manifest` → `downloading` → `verifying_checksum` → `installing` → `completed` | `up_to_date` | `failed`):

1. Validates `manifestUrl` via `validateDownloadUrl(...)`.
2. Fetches and parses manifest JSON via `parseSnapshotManifest(...)`.
3. Evaluates update policy; short-circuits cleanly on `UP_TO_DATE` and rejects downgrades.
4. Resolves and validates the `.sqlite` URL (`manifest.snapshot_url` or relative to `manifestUrl` using `snapshot_filename`).
5. Downloads `.sqlite` bytes to a unique temporary staging entry (never overwriting the active database).
6. Computes exact byte size and lowercase SHA-256 hex digest (`sha256Hex`) of the staged file. Any size or hash mismatch throws `SnapshotIntegrityError` **before** `installAtomically` is ever called.
7. Hands the verified staged file to `installSnapshotAtomically(...)`, which runs `PRAGMA quick_check`, validates all 6 Milestone 10A tables and `snapshot_meta` schema `1.0.0`, swaps the `app_meta` pointer atomically inside `delhi_transit.db`, and notifies UI subscribers (`subscribeToSnapshotChanges`).
8. In `finally`, guarantees `deleteStagedFile(stagedPath)` runs on any failure so partial or corrupt files never linger on disk and the previously active snapshot remains untouched.

---

## 3. Local Phone Testing Guide (`__DEV__` Loader)

You can compile a local gitignored preview snapshot on your workstation and test the full SHA-256 + atomic SQLite install pipeline live on a physical Android/iOS device over LAN:

### Step 1: Compile a local preview snapshot outside Git (e.g. inside gitignored `etl/reports/`)
```bash
python -m snapshots.cli compile \
  --graph-json etl/reports/dmrc_preview_graph.json \
  --output-sqlite etl/reports/dmrc_preview.sqlite \
  --output-manifest etl/reports/dmrc_preview.manifest.json
```

### Step 2: Serve the local folder on your LAN
```bash
python -m http.server 8080 --directory etl/reports
```

### Step 3: Load & verify on your phone in Expo
1. Ensure your phone and workstation are on the same Wi-Fi network and start Expo (`npx expo start`).
2. Open the **Profile** tab in the app and scroll to **LOCAL SNAPSHOT LOADER** (`DEVELOPER PREVIEW ONLY`).
3. Enter your workstation's LAN manifest URL (e.g., `http://192.168.1.42:8080/dmrc_preview.manifest.json`) and tap **Download & Verify**.
4. The app will validate the manifest, download the `.sqlite` bundle, verify its exact byte size and SHA-256 checksum, run `PRAGMA quick_check`, and atomically activate it.
5. Switch directly to the **Plan** tab — station search and offline route calculation will be active immediately without restarting the app.
6. Tap **Remove Snapshot** in **Profile** at any time to cleanly reset back to the empty state.
