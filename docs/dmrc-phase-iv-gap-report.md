# Milestone 05B — DMRC Phase IV & Operational Completeness Gap Report

- **Dataset Audited:** `dmrc_static_gtfs_v1.zip` (SHA-256: `bd184a7e13907a223032b3b7886babe52ac16b6149f8404f508712b87492fc1b`)
- **Archive Internal Timestamp:** `2023-08-10` (Calendar valid `2019-01-01` to `2025-12-31`)
- **Audit Date:** `2026-12-06`
- **Data Integrity Rule:** No missing stations, routes, or timetables were invented or patched into the dataset during this milestone. Every discrepancy below is documented with evidence from the archive.

---

## 1. Corridors Present in `dmrc_static_gtfs_v1.zip` (11 Physical Corridors / 36 GTFS Routes)

| Physical Corridor Prefix | GTFS Route Count | Endpoints in `routes.txt` | True Operator |
|---|---|---|---|
| `RED` | 4 | Rithala ↔ Dilshad Garden / Shaheed Sthal (New Bus Adda) | DMRC |
| `YELLOW` | 6 | Huda City Centre ↔ Qutab Minar / Vishwavidyalaya / Samaypur Badli | DMRC |
| `BLUE` | 4 | Dwarka Sector - 21 ↔ Noida Electronic City / Vaishali | DMRC |
| `GREEN` | 4 | Inderlok / Kirti Nagar ↔ Brigadier Hoshiyar Singh | DMRC |
| `VIOLET` | 4 | Kashmere Gate ↔ Badarpur Border / Raja Nahar Singh | DMRC |
| `PINK` | 2 | Majlis Park ↔ Shiv Vihar | DMRC |
| `MAGENTA` | 2 | Janak Puri West ↔ Botanical Garden | DMRC |
| `GRAY` | 2 | Dwarka ↔ Dhansa Bus Stand | DMRC |
| `ORANGE/AIRPORT` | 2 | Dwarka Sector - 21 ↔ New Delhi | DMRC |
| `RAPID` | 2 | Sector 55-56 (Rapid Metro) ↔ Phase 3 (Rapid Metro) | HMRTC / GMRL *(bundled in feed)* |
| `AQUA` | 4 | Noida Sector 51 ↔ Noida Sector 142 ↔ Depot Station | NMRC *(bundled in feed)* |

---

## 2. Missing Stations & Corridors (Post-August 2023 & Phase IV Discrepancies)

| # | Missing Station / Corridor | Expected Line | Evidence in `dmrc_static_gtfs_v1.zip` | Official Operational Status & Source | Verification Status |
|---|---|---|---|---|---|
| **1** | **Yashobhoomi Dwarka Sector - 25** | Airport Express (`ORANGE/AIRPORT`) | **ABSENT** (`0` matches for `yashobhoomi` / `sector 25`; `ORANGE/AIRPORT` terminates at `Dwarka Sector - 21`). | Opened `2023-09-17` (DMRC official announcements — 5 weeks after the `2023-08-10` archive timestamp). | **Confirmed Missing** |
| **2** | **Krishna Park Extension** | Magenta Line (`MAGENTA`, Phase IV) | **ABSENT** (`0` matches for `krishna park`; `MAGENTA` terminates at `Janak Puri West`). | First operational Phase IV stretch (Janakpuri West – Krishna Park Extension), opened `2025-01-05` (DMRC official announcements). | **Confirmed Missing** |
| **3** | **Pink Line Phase IV Ring Completion** (Majlis Park – Maujpur) | Pink Line (`PINK`, Phase IV) | **ABSENT** (`PINK` terminates at `Majlis Park` ↔ `Shiv Vihar` with no loop closure). | Phase IV corridor rollout (2025–2026); exact station-by-station operational opening dates require direct DMRC operational confirmation prior to staging. | **Confirmed Missing in Archive / Exact Opening Dates Require Official Check** |
| **4** | **Golden Line (Line 10)** (Aerocity – Tughlakabad) | Golden Line (Phase IV) | **ABSENT** (`0` routes with `GOLDEN` prefix). | Phase IV corridor under staged 2026 rollout; operational status of individual stretches requires direct DMRC verification before any staging. | **Confirmed Missing in Archive / Rollout Status Requires Official Check** |

---

## 3. Station Naming Inconsistencies & Outdated Names

| Stop ID | Name in `stops.txt` | Discrepancy Found | Recommended Normalization Action (Future Staging) |
|---|---|---|---|
| `71` | `Huda City Centre` | Officially renamed by DMRC to **Millennium City Centre Gurugram** (July 2023); `millennium` has `0` matches in `stops.txt`. | Store canonical current name + map `Huda City Centre` in `station_aliases` (`alias_type='historical'`). |
| `16` | `Netaji Subash Place` | Spelling discrepancy (`Subash` vs. official `Subhash`). | Canonicalize official name + keep `Netaji Subash Place` in `station_aliases` (`external_feed`). |
| `107`, `108`, `195` | `Janak Puri East`, `Janak Puri West` vs. `Dabri Mor - Janakpuri South` | Inconsistent spacing (`Janak Puri` vs. `Janakpuri`). | Add normalized aliases in `station_aliases`. |
| `234`, `500`, etc. | `Noida Sec -18`, `Noida Sec-52` vs. `Noida Sector 51` | Inconsistent abbreviation and hyphen spacing (`Sec -18` vs. `Sec-52` vs. `Sector 51`). | Canonicalize display names + index aliases for search. |
| Routes `18`, `22` | `RED_Dilshad Garden  to Rithala`, `YELLOW_Qutab Minar  to Huda City Centre` | Double spaces in `route_long_name`. | Normalize whitespace during ETL corridor mapping. |

---

## 4. Missing or Ambiguous Interchange & Walking Transfer Relationships

| Transfer Pair | Observed in Archive | Discrepancy & Impact |
|---|---|---|
| **Punjabi Bagh West** (`GREEN` ↔ `PINK`) | `Punjabi Bagh` (`33`, `GREEN`) and `Punjabi Bagh West` (`176`, `PINK`) are disjoint; `176` has **only `PINK`**. | Missing official Green Line ↔ Pink Line interchange (operational since March 2022). Routing would miss a major West Delhi interchange. |
| **Sikanderpur** (`YELLOW` ↔ `RAPID`) | `Sikanderpur` (`68`) serves `['RAPID', 'YELLOW']`, while a separate `Sikanderpur (Rapid Metro)` (`148`) ALSO exists serving `['RAPID']`. | Split/duplicate Rapid Metro terminal stop requires manual reconciliation into canonical station + boarding nodes. |
| **Noida Sec-52** (`234`, `BLUE`) ↔ **Noida Sector 51** (`500`, `AQUA`) | No `transfers.txt` exists; stations are unconnected in the archive. | Must be modeled explicitly in `walking_transfers` (`is_paid_area_transfer=FALSE`, `requires_separate_ticket=TRUE`, ~420 m AC skywalk). |
| **Dhaula Kuan** (`156`, `ORANGE/AIRPORT`) ↔ **Durgabai Deshmukh South Campus** (`181`, `PINK`) | No `transfers.txt` exists; stations are unconnected in the archive. | Must be modeled explicitly in `walking_transfers` after verifying skywalk distance/walk time. |
