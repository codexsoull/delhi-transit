# Delhi Transit — Snapshot Release & EAS Android Build Guide

- **Milestone:** 13B — Reproducible Snapshot Release Pipeline & Standalone Android APK Configuration
- **Packager:** [snapshots/release.py](../snapshots/release.py) (`python -m snapshots.release`)
- **EAS Config:** [eas.json](../eas.json) & [app.json](../app.json)

---

## 1. Compiling & Verifying a Local Release Bundle

All generated release artifacts MUST be written to a gitignored directory (such as `etl/reports/releases/<tag>`):

```bash
# 1. Build preview graph JSON (with optional --interchange-overlay)
python -m etl.gtfs.dmrc_dry_run etl/raw/dmrc_static_gtfs_v1.zip \
  --source DMRC_DTS --version v0.1.0-preview.1 --license LicenceAgreement1.0.pdf \
  --operators DMRC,NMRC,RAPID_METRO \
  --snapshot-out etl/reports/dmrc_preview_graph.json

# 2. Reconcile DMRC Excel workbooks using curated station aliases
python -m etl.supplementary.dry_run \
  --gtfs etl/raw/dmrc_static_gtfs_v1.zip \
  --gates-xlsx etl/raw/dmrc_station_and_gate_locations.xlsx \
  --parking-xlsx etl/raw/dmrc_station_details_with_parking.xlsx \
  --alias-overlay etl/overlays/data/dmrc_station_aliases.json \
  --output-json etl/reports/dmrc_supplementary_dry_run.json

# 3. Package verified schema 1.1.0 release bundle + SHA256SUMS.txt + release_summary.json
python -m snapshots.release \
  --graph-json etl/reports/dmrc_preview_graph.json \
  --supplementary-json etl/reports/dmrc_supplementary_dry_run.json \
  --alias-overlay etl/overlays/data/dmrc_station_aliases.json \
  --release-tag v0.1.0-preview.1 \
  --snapshot-url-base https://github.com/codexsoull/delhi-transit/releases/download/v0.1.0-preview.1 \
  --output-dir etl/reports/releases/v0.1.0-preview.1
```

This produces four verified files inside `etl/reports/releases/v0.1.0-preview.1/`:
1. `delhi_transit_v0.1.0-preview.1.sqlite`
2. `delhi_transit_v0.1.0-preview.1.manifest.json`
3. `SHA256SUMS.txt`
4. `release_summary.json`

---

## 2. Publishing to GitHub Releases & Enabling Official Updates

1. Create a GitHub Release tagged `v0.1.0-preview.1` (mark as pre-release if `verification_status != "verified"`).
2. Upload the `.sqlite`, `.manifest.json`, and `SHA256SUMS.txt` files as release assets.
3. Configure `EXPO_PUBLIC_SNAPSHOT_MANIFEST_URL` as an EAS environment variable (strict `https://` only) pointing to the published `.manifest.json` URL.
4. When unset or blank, `getOfficialSnapshotManifestUrl()` returns `null` and **Profile → Check for Official Updates** displays `"No official release feed configured yet"`.

---

## 3. Building a Standalone Android Preview APK via EAS Cloud

No local Android Studio or native `android/` folder is required (Continuous Native Generation):

```bash
# 1. Authenticate with Expo Application Services (EAS)
npx eas-cli@latest login

# 2. Build a standalone installable Android Preview APK in the cloud
npm run build:android:preview

# 3. (When ready for Google Play) Build a signed Android App Bundle (AAB)
npm run build:android:production
```

Once the preview build finishes, download and install the APK directly on your Android device via the EAS build QR code / download link.

---

## 4. Verification Checklist Before Promoting `unverified` → `verified`

Before marking any public release snapshot `"verification_status": "verified"`, confirm:
- [ ] All Phase IV missing corridors/stations are reconciled against an authorized official GTFS release.
- [ ] All intra-station interchange walking durations and distances come from audited official `transfers.txt` or verified station surveys (never placeholder estimates).
- [ ] Multi-operator fare slabs (DMRC, NMRC Aqua Line, Rapid Metro) match official published tariff schedules and pass exact integer-paise verification.
- [ ] `verify_sqlite_snapshot(sqlite_path, manifest_path)` reports `is_valid = True` with `0` errors and `0` foreign-key violations.
