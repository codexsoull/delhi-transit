# Delhi Transit — Audited Overlay Layer Architecture

- **Milestone:** 11C — Audited Overlay Layer (Interchanges & Aliases) + Mobile UI Polish
- **Package Root:** [etl/overlays/](../etl/overlays/)
- **Purpose:** Deterministically layer version-controlled, provenance-tracked JSON overlays for interchange walking metrics and station aliases without hardcoding guessed values in engine code or merging stations by GPS proximity.

---

## 1. Honest Provenance Downgrade Rule

Every overlay file declares `overlay_id`, `overlay_version`, `source_name`, `verification_status` (`"verified"` or `"unverified"`), and `entries`.

When `apply_interchange_overlay(graph, overlay)` runs:
- If **either** the base `TransitGraph` **or** the applied `InterchangeOverlay` has `verification_status != "verified"`, the resulting `TransitGraph.metadata.verification_status` is strictly `"unverified"`.
- `GraphMetadata.graph_checksum_sha256` is deterministically recomputed via `compute_graph_checksum(...)`.
- Any `INTERCHANGE` or `WALK` edge not matched by an overlay entry keeps its original `None` metrics (never silently defaulted).

---

## 2. Overlay JSON Schemas

### A. Interchange Transfer Metrics Overlay (`load_interchange_overlay`)
```json
{
  "overlay_id": "dmrc_interchanges_dev_preview",
  "overlay_version": "0.1.0",
  "source_name": "local_dev_survey",
  "verification_status": "unverified",
  "notes": "Development-only preview metrics; never mark verified without official/audited measurements.",
  "entries": [
    {
      "station_id": "123",
      "from_line_id": "DMRC_BLUE",
      "to_line_id": "DMRC_YELLOW",
      "duration_sec": 240,
      "walk_distance_m": 180,
      "is_paid_area": true,
      "requires_new_ticket": false,
      "bidirectional": true,
      "source_reference": "DEV_PREVIEW_01"
    }
  ]
}
```
**Validation Rules:**
- `duration_sec` must be a positive integer (`> 0`).
- `walk_distance_m` must be `null` or a non-negative integer (`>= 0`).
- `from_line_id != to_line_id` and `source_reference` must be non-empty.
- Duplicate directed `(station_id, from_line_id, to_line_id)` keys (including reverse keys expanded by `bidirectional: true`) raise `OverlayValidationError`.

### B. Station Alias Overlay (`load_station_alias_overlay`)
```json
{
  "overlay_id": "dmrc_excel_aliases_v1",
  "overlay_version": "1.0.0",
  "source_name": "audited_alias_curation",
  "verification_status": "verified",
  "entries": [
    {
      "raw_alias": "Central Secretariate",
      "canonical_station_id": "42",
      "source_reference": "DMRC_PARKING_XLSX_ROW_29"
    }
  ]
}
```
**Validation Rules:**
- `raw_alias` is normalized via `normalize_station_name(...)` and must be non-empty.
- Duplicate or conflicting mappings for the same normalized alias raise `OverlayValidationError`.
- In `StationReconciler`, audited aliases are checked deterministically after exact normalized matching and recorded with `match_note="matched_via_audited_alias"`.

---

## 3. CLI Usage Examples

### Apply an Interchange Overlay & Compile a Local Dev Preview `.sqlite`
```bash
# 1. Collapse DMRC GTFS + apply local interchange overlay -> preview graph JSON (gitignored)
python -m etl.gtfs.dmrc_dry_run etl/raw/dmrc_static_gtfs_v1.zip \
  --source DMRC_DTS --version dmrc_preview_v1 --license LicenceAgreement1.0.pdf \
  --operators DMRC,NMRC,RAPID_METRO \
  --interchange-overlay etl/reports/dev_interchanges_overlay.json \
  --snapshot-out etl/reports/dmrc_preview_graph.json

# 2. Compile into read-only .sqlite + SHA-256 manifest (gitignored)
python -m snapshots.cli compile \
  --graph-json etl/reports/dmrc_preview_graph.json \
  --output-sqlite etl/reports/dmrc_preview.sqlite \
  --output-manifest etl/reports/dmrc_preview.manifest.json
```

### Apply a Station Alias Overlay During Supplementary Excel Dry-Run
```bash
python -m etl.supplementary.dry_run \
  --gtfs etl/raw/dmrc_static_gtfs_v1.zip \
  --gates-xlsx etl/raw/dmrc_station_and_gate_locations.xlsx \
  --parking-xlsx etl/raw/dmrc_station_details_with_parking.xlsx \
  --alias-overlay etl/reports/dmrc_station_aliases.json
```
