# DMRC Static GTFS — Data Authorization Checklist

- **Project:** Delhi Transit (Android-first React Native + Expo)
- **Milestone:** 05B — Authorized DMRC Data Acquisition & Validation
- **Checklist Prepared:** `2026-12-06`
- **Authorization Status:** **OWNER SIGNED OFF (`2026-12-06`) — AUTHORIZED FOR DRY-RUN VALIDATION & STAGING PREP**

> **Git Hygiene Verification (`2026-12-06`):** Confirmed via `git check-ignore -v etl/raw/` that `.gitignore:68:etl/raw/` strictly excludes all downloaded raw archives from Git tracking. Zero raw archives are staged or committed.

---

## 1. Official DMRC Data Portals Reviewed

| Portal | URL | Managing Authority | Relevant Datasets | Governing Legal Documents |
|---|---|---|---|---|
| **Delhi Transport Stack (DTS)** *(Selected)* | `https://delhi.transportstack.in/data-services` | Transport Department, GNCTD (with IIIT-Delhi / JICA DXLab) | `dmrc_static_gtfs_v1.zip`, `dmrc_station_and_gate_locations.xlsx`, `dmrc_station_details_with_parking.xlsx` | **Delhi Transport Stack Terms of Use**, Privacy Policy, and **`LicenceAgreement1.0.pdf`** |
| **Open Transit Data (OTD) Delhi** *(Secondary / Legacy Mirror)* | `https://otd.delhi.gov.in/` | Department of Transport, GNCTD (in association with IIIT-Delhi) | DMRC Static GTFS | **Open Transit Data (OTD) Terms and Conditions** |

---

## 2. Project Owner Sign-Off Record

- **Authorized By (Project Owner):** `codexsoull` (personally registered on Delhi Transport Stack)
- **Authorization Date:** `2026-12-06`
- **Selected Official Portal:** `https://delhi.transportstack.in/data-services`
- **Exact License Document Reviewed & Accepted:** Delhi Transport Stack `LicenceAgreement1.0.pdf`
- **Data Request Status:** Submitted and downloaded via authenticated Delhi Transport Stack session
- **Local Directory (Outside Git):** `etl/raw/`
- **Required In-App Attribution:** Credit Transport Department (GNCTD) and Delhi Metro Rail Corporation (DMRC) per `LicenceAgreement1.0.pdf` without implying official endorsement.

---

## 3. Authorized Raw Files Provenance (`etl/raw/`, Accessed `2026-12-06`)

| Original Filename | Dataset Role | Size (Bytes) | Download Timestamp (IST) | SHA-256 Checksum | Milestone 05B Scope |
|---|---|---|---|---|---|
| `dmrc_static_gtfs_v1.zip` | Primary Static GTFS Archive | `1,134,673` | `2026-12-06 12:42:58` | `bd184a7e13907a223032b3b7886babe52ac16b6149f8404f508712b87492fc1b` | Validated via `etl.gtfs.dry_run` |
| `dmrc_station_and_gate_locations.xlsx` | Supplementary Gate Locations | `68,280` | `2026-12-06 14:44:24` | `098b998f44bc1226d5afbe6a4f71cba7d623f46a6cc314f7609b514b001d6d3b` | Provenance recorded only (no Excel parser in 05B) |
| `dmrc_station_details_with_parking.xlsx` | Supplementary Parking / Station Details | `27,155` | `2026-12-06 14:41:24` | `ca6beda45b3ff3ab5294bb2d9d03dba0e9dd52a3b9aabdd1332638c87692bd6d` | Provenance recorded only (no Excel parser in 05B) |

---

## 4. Remaining Licensing Caveat Discovered During Inspection

During dry-run inspection of `dmrc_static_gtfs_v1.zip`, the archive was found to include routes and stops for **NMRC Aqua Line (`AQUA`)** and **Gurugram Rapid Metro (`RAPID`)** alongside DMRC corridors, even though `agency.txt` declares only `DMRC` and `routes.txt.agency_id` is blank. Before publicly redistributing NMRC Aqua Line or Gurugram Rapid Metro schedules in a production mobile app, independent operator-level attribution/authorization with NMRC and GMRL/HMRTC remains recommended per [docs/data-audit.md](./data-audit.md).
