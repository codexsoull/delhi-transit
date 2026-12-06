# DMRC Fare Ruleset & Interchange Overlay Guide

This guide documents how **DELHI TRANSIT** packages DMRC's distance-slab fare ruleset (`fares/data/dmrc_fare_rules_2025.json`), scaffolds and audits interchange transfer overlays (`etl/overlays/scaffold.py`), and exposes on-device fare controls without violating zero-guess or honest-provenance invariants.

---

## 1. DMRC August 2025 Distance-Slab Fare Ruleset

- **File:** `fares/data/dmrc_fare_rules_2025.json`
- **Effective Date:** `2025-08-25` (`valid_from: "2025-08-25"`, `valid_to: null`)
- **Provenance:** `verification_status: "unverified"` (compiled from publicly published DMRC fare tables; mark `"verified"` only after an official machine-readable DMRC tariff feed is ingested and signed off).
- **Precision:** All currency values (`base_fare_inr`, `smart_card_discount_pct`, `off_peak_discount_pct`) and distance bounds (`min_value`, `max_value` in meters) are stored as exact strings and parsed with Python `Decimal` and TypeScript `BigInt` integer paise (`1 INR = 100 paise`).

| Distance Slab (meters) | Mon–Sat (`WEEKDAY`) | Sun / National Holiday (`SUNDAY_HOLIDAY`) | Smart Card Discount | Off-Peak Discount |
| :--- | :---: | :---: | :---: | :---: |
| `0 – 2000` (0–2 km) | ₹11.00 | ₹11.00 | 10% | 10% |
| `2000 – 5000` (2–5 km) | ₹21.00 | ₹11.00 | 10% | 10% |
| `5000 – 12000` (5–12 km) | ₹32.00 | ₹21.00 | 10% | 10% |
| `12000 – 21000` (12–21 km) | ₹43.00 | ₹32.00 | 10% | 10% |
| `21000 – 32000` (21–32 km) | ₹54.00 | ₹43.00 | 10% | 10% |
| `32000+` (>32 km) | ₹64.00 | ₹54.00 | 10% | 10% |

### Corridor & Operator Exclusion Guardrails

Both the Python fare engine (`fares/engine.py`) and the on-device TypeScript fare engine (`services/fares/engine.ts`) enforce `EXCLUDED_FROM_GENERAL_SLABS = {"DMRC_AIRPORT", "DMRC_ORANGE"}`:

- **Airport Express (`DMRC_AIRPORT` / `DMRC_ORANGE`):** Never inherits general `operator_id = "DMRC"` distance slabs. Until a dedicated `CORRIDOR_OVERRIDE` or station-to-station Airport Express fare table is added, pure Airport Express routes report `UNAVAILABLE` (`totalFare = null`) and mixed standard DMRC + Airport Express routes report `PARTIAL` (`"Partial fare"` in the UI).
- **NMRC (Aqua Line) & Rapid Metro:** Separate operators (`NMRC`, `RAPID_METRO`) have no rules in `dmrc_fare_rules_2025.json`, so their ticket segments also report `UNAVAILABLE` / `PARTIAL` honestly.

---

## 2. Interchange Overlay Scaffolder CLI (`etl.overlays.scaffold`)

Because DMRC's static GTFS feed does not publish intra-station transfer walking times, `etl/gtfs/dmrc_adapter.py` leaves `duration_sec = None` on all `INTERCHANGE` edges. The scaffolder CLI inspects a graph snapshot, audits overlay coverage, and emits deterministic skeleton overlays:

```bash
# 1. Inspect missing INTERCHANGE pairs in a base graph snapshot
python -m etl.overlays.scaffold \
  --graph-json etl/reports/dmrc_base_graph.json

# 2. Emit a deterministic unverified dev-baseline overlay (default 180s / 150m)
python -m etl.overlays.scaffold \
  --graph-json etl/reports/dmrc_base_graph.json \
  --emit-template etl/overlays/data/dmrc_interchanges_dev_baseline.json

# 3. Audit an existing overlay for coverage % and stale entries
python -m etl.overlays.scaffold \
  --graph-json etl/reports/dmrc_base_graph.json \
  --audit-overlay etl/overlays/data/dmrc_interchanges_dev_baseline.json
```

### Committed Dev Baseline (`etl/overlays/data/dmrc_interchanges_dev_baseline.json`)

- **Overlay ID:** `dmrc_interchanges_dev_baseline_v1`
- **Verification Status:** `"unverified"` (never labeled `"verified"`; applying it automatically propagates `verification_status: "unverified"` to the resulting graph and SQLite snapshot).
- **Source Name:** `DEV_BASELINE_TRANSFER_ESTIMATE_PENDING_OFFICIAL_AUDIT`
- **Coverage:** 25/25 undirected interchange pairs (50/50 directed `INTERCHANGE` edges, 100.0% coverage, 0 stale entries).
- **Ticket Boundaries:** Cross-operator transfers (`Sikanderpur`: `DMRC_YELLOW ↔ RAPID_METRO`) and Airport Express transfers (`New Delhi`: `DMRC_AIRPORT ↔ DMRC_YELLOW`, `Dwarka Sector - 21`: `DMRC_AIRPORT ↔ DMRC_BLUE`) are explicitly flagged `is_paid_area: false`, `requires_new_ticket: true`.

---

## 3. Compiling a Complete Local Preview Release Snapshot

```bash
# Step 1: Build corridor graph with dev interchange baseline
python -m etl.gtfs.dmrc_dry_run etl/raw/dmrc_static_gtfs_v1.zip \
  --source DMRC_DTS --version dmrc_preview_14a \
  --license LicenceAgreement1.0.pdf \
  --operators DMRC,NMRC,RAPID_METRO \
  --interchange-overlay etl/overlays/data/dmrc_interchanges_dev_baseline.json \
  --snapshot-out etl/reports/dmrc_preview_14a_graph.json

# Step 2: Reconcile gates & parking with curated station aliases
python -m etl.supplementary.dry_run \
  --gtfs etl/raw/dmrc_static_gtfs_v1.zip \
  --gates-xlsx etl/raw/dmrc_station_and_gate_locations.xlsx \
  --parking-xlsx etl/raw/dmrc_station_details_with_parking.xlsx \
  --alias-overlay etl/overlays/data/dmrc_station_aliases.json \
  --output-json etl/reports/dmrc_supplementary_14a.json

# Step 3: Package verified schema 1.1.0 SQLite + manifest + SHA256SUMS
python -m snapshots.release \
  --graph-json etl/reports/dmrc_preview_14a_graph.json \
  --fares-json fares/data/dmrc_fare_rules_2025.json \
  --supplementary-json etl/reports/dmrc_supplementary_14a.json \
  --alias-overlay etl/overlays/data/dmrc_station_aliases.json \
  --release-tag v0.1.0-preview.1 \
  --output-dir etl/reports/releases/v0.1.0-preview.1
```

---

## 4. On-Device Fare Controls

In `features/route-results/RouteResultsView.tsx`, real offline routes render compact dark-themed pill toggles below the route preference selector:

- **Payment Method:** `Token / QR` (`TOKEN`) | `Smart Card` (`SMART_CARD`, applies 10% discount)
- **Day Type:** `Mon–Sat` (`WEEKDAY`) | `Sun / Holiday` (`SUNDAY_HOLIDAY`, defaults from device calendar day)

Toggling either control recalculates `calculateRouteFare(...)` immediately in-memory without re-running Dijkstra or querying SQLite.
