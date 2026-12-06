# Milestone 05B — DMRC PostgreSQL Dry-Run Import Preview Report

- **Source Archive:** `etl/raw/dmrc_static_gtfs_v1.zip` (SHA-256: `bd184a7e13907a223032b3b7886babe52ac16b6149f8404f508712b87492fc1b`)
- **Dry-Run Preview Artifact (gitignored):** `etl/reports/dmrc_import_preview.json`
- **Database Writes Performed:** **ZERO** (strict dry-run mode; production tables remain untouched)
- **Verification Status:** `unverified`

---

## 1. Raw Dry-Run Normalizer Output vs. Target Canonical Schema

| PostgreSQL Target Table | Raw Dry-Run Preview Count (`etl/gtfs/normalizer.py`) | Expected Canonical Target (After Corridor Collapse) | Engineering Observation |
|---|---|---|---|
| `operators` | `1` (`DMRC`) | `1` DMRC *(+ `GMRL` / `NMRC` if separately authorized)* | `agency.txt` declares only `DMRC`, even though `routes.txt` contains `AQUA` and `RAPID`. |
| `metro_lines` | `36` | `11` physical corridors (`9` DMRC + `1` Rapid + `1` Aqua) | Raw GTFS `route_id`s encode direction (`_R`) and short-turn service patterns as separate routes. |
| `stations` | `262` | `261`–`262` *(plus verified post-2023 stations)* | Needs reconciliation of `Sikanderpur` (`68`) vs. `Sikanderpur (Rapid Metro)` (`148`). |
| `station_aliases` | `0` *(not in GTFS)* | Populated during staging | Required for `Huda City Centre` → `Millennium City Centre Gurugram`, `Netaji Subash Place`, `Noida Sec-52`, etc. |
| `station_line_memberships` | `830` | `~285`–`300` canonical `(station, line, branch)` nodes | Raw count is inflated ~2.8× because each station appears on 2–6 directional/short-turn `route_id`s. |
| `station_connections` | `794` | `~550`–`580` directed track edges | Raw count duplicates edges across short-turn patterns on the same corridor. |
| `interchange_connections` | `1,163` | **`23` true multi-corridor interchange stations** *(in archive; + Punjabi Bagh West once verified)* | **Critical Catch:** Raw GTFS normalizer created false interchanges between directional/short-turn `route_id`s of the same physical line (e.g., `RED` route `0` ↔ `1` ↔ `18` ↔ `19`). |
| `walking_transfers` | `0` | Explicit verified transfers only | Archive has no `transfers.txt`; cross-station skywalks must be inserted via verified staging fixtures. |

---

## 2. True Multi-Corridor Interchange Stations Detected in Archive (23 Stations)

Grouping `stop_times.txt` by physical corridor prefix (rather than raw `route_id`) identifies exactly **23 genuine multi-corridor interchange `stop_id`s** in `dmrc_static_gtfs_v1.zip`:

| Station Name (`stop_id`) | Corridors in Archive |
|---|---|
| Anand Vihar (`74`) | `BLUE`, `PINK` |
| Azadpur (`41`) | `PINK`, `YELLOW` |
| Botanical Garden (`81`) | `BLUE`, `MAGENTA` |
| Central Secretariat (`52`) | `VIOLET`, `YELLOW` |
| Dilli Haat - INA (`56`) | `PINK`, `YELLOW` |
| Dwarka (`113`) | `BLUE`, `GRAY` |
| Dwarka Sector - 21 (`121`) | `BLUE`, `ORANGE/AIRPORT` |
| Hauz Khas (`59`) | `MAGENTA`, `YELLOW` |
| Inderlok (`13`) | `GREEN`, `RED` |
| Janak Puri West (`108`) | `BLUE`, `MAGENTA` |
| Kalkaji Mandir (`131`) | `MAGENTA`, `VIOLET` |
| Karkarduma (`75`) | `BLUE`, `PINK` |
| Kashmere Gate (`8`) | `RED`, `VIOLET`, `YELLOW` |
| Kirti Nagar (`100`) | `BLUE`, `GREEN` |
| Lajpat Nagar (`127`) | `PINK`, `VIOLET` |
| Mandi House (`92`) | `BLUE`, `VIOLET` |
| Mayur Vihar-I (`87`) | `BLUE`, `PINK` |
| Netaji Subash Place (`16`) | `PINK`, `RED` |
| New Delhi (`49`) | `ORANGE/AIRPORT`, `YELLOW` |
| Rajiv Chowk (`50`) | `BLUE`, `YELLOW` |
| Rajouri Garden (`103`) | `BLUE`, `PINK` |
| Sikanderpur (`68`) | `RAPID`, `YELLOW` |
| Welcome (`5`) | `PINK`, `RED` |

---

## 3. Staging Readiness Assessment

**Current Status: NOT READY FOR DIRECT PRODUCTION IMPORT — 4 Concrete ETL Enhancements Required Before Staging**

1. **Corridor Collapse Adapter (DMRC-Specific Normalizer):** Collapse the 36 directional/short-turn GTFS `route_id`s into the 11 canonical `metro_lines` (preserving `branch_code` for Blue Line Vaishali and Green Line Kirti Nagar branches) so `station_line_memberships`, `station_connections`, and `interchange_connections` are exact and deduplicated.
2. **Operator Attribution Separation:** Explicitly map `AQUA` → `NMRC`, `RAPID` → `GMRL_HMRTC`, and the 9 Delhi Metro corridors → `DMRC` instead of assigning all 36 routes to `DMRC`, and gate NMRC/Rapid Metro publication on operator-level clearance.
3. **Distance & Travel-Time Extraction:** Leverage the `100%` populated `shape_dist_traveled` column in `stop_times.txt` (`128,434 / 128,434` rows) to compute real inter-station `distance_meters` alongside scheduled `estimated_travel_seconds`.
4. **Verified Delta Overlay (Post-2023 Operations):** Do not publish the `2023-08-10` / `2025-12-31`-expired snapshot directly to commuters without applying an audited, officially verified delta for `Yashobhoomi Dwarka Sector - 25`, `Krishna Park Extension`, `Punjabi Bagh West` Green↔Pink interchange, `Huda City Centre` → `Millennium City Centre Gurugram` alias, and verified `walking_transfers`.
