# Delhi NCR Transit Data Audit

- **Project:** Delhi Transit (Android-first React Native + Expo)
- **Milestone:** Milestone 03 — Delhi NCR Transit Data Audit
- **Audit Access Date:** `2026-12-06`
- **Network Scope:**
  1. Delhi Metro Rail Corporation (DMRC)
  2. Noida Metro Rail Corporation (NMRC) — Aqua Line
  3. Gurugram Rapid Metro (HMRTC / DMRC → GMRL transition)

> **Audit Integrity Standard**
> Every claim in this document separates **dataset publication date**, **dataset last-updated date**, and **date accessed (`2026-12-06`)**. Where a date, endpoint, or legal permission could not be independently verified from an authoritative primary document during this audit, it is explicitly marked **Unverified**.

---

## 1. Executive Summary

| Operator | Official Machine-Readable Static Data | Authorized Real-Time Metro Feed | Reuse / Licensing Clarity | Overall Readiness |
|---|---|---|---|---|
| **DMRC** | Yes — Static GTFS & `OpenGTFSStation` via OTD Delhi & Delhi Transport Stack | **No** (GTFS-RT on OTD/DTS is bus-only; no public metro train telemetry API) | **Class B** — Official portal license (`LicenceAgreement1.0.pdf` / OTD Terms) requires review & registration for commercial/public app use | **Highest** (best foundation, needs Phase IV freshness verification) |
| **NMRC (Aqua Line)** | **No** official public GTFS download portal or developer API | **No** | **Class C** — Information is publicly visible on `nmrcnoida.com` without an explicit open-data reuse license | **Low** (requires formal data-sharing permission from NMRC) |
| **Gurugram Rapid Metro** | **Partial / Unverified** — Historically coordinated inside DMRC feeds; no standalone HMRTC/GMRL GTFS portal | **No** | **Class B / C** — Governance transitioning from DMRC O&M to GMRL; independent licensing unverified | **Medium-Low** (requires verifying DMRC feed inclusion & GMRL permission) |

---

## 2. Official Sources Investigated & Ownership Verification

### 2.1 Delhi Metro Rail Corporation (DMRC)
1. **DMRC Official Website (`https://www.delhimetrorail.com/`)**
   - **Owner:** Delhi Metro Rail Corporation Ltd. (joint venture of Government of India & Government of NCT of Delhi).
   - **Role:** Primary consumer website for route/fare lookup, station info, accessibility guidelines, and operational announcements. Not a raw open-data download portal.
   - **Date Accessed:** `2026-12-06`.
2. **Open Transit Data (OTD) Delhi (`https://otd.delhi.gov.in/`)**
   - **Owner:** Department of Transport, Government of NCT of Delhi (GNCTD), developed and maintained in association with IIIT-Delhi.
   - **Role:** Official government open transit portal hosting DMRC static GTFS `.zip` feeds and API-key-gated real-time feeds (buses).
   - **Date Accessed:** `2026-12-06`.
3. **Delhi Transport Stack (`https://delhi.transportstack.in/`)**
   - **Owner:** Transport Department, GNCTD (developed in collaboration with IIIT-Delhi and JICA DXLab).
   - **Role:** Delhi's Digital Public Infrastructure (DPI) for urban mobility, hosting DMRC static GTFS (`dmrc_static_gtfs_v1.zip`), supplementary station infrastructure layers (`OpenGTFSStation` covering gate locations, lifts, parking), and developer documentation. Underlying IP for DMRC data remains with DMRC.
   - **Date Accessed:** `2026-12-06`.

### 2.2 Noida Metro Rail Corporation (NMRC) — Aqua Line
1. **NMRC Official Website (`https://www.nmrcnoida.com/`)**
   - **Owner:** Noida Metro Rail Corporation Limited (joint venture of Government of India & Government of Uttar Pradesh).
   - **Role:** Consumer portal displaying the 21 Aqua Line stations, station-count-based fare tables, timings, and links to the official NMRC mobile app. No public GTFS download portal or open developer API was found.
   - **Date Accessed:** `2026-12-06`.

### 2.3 Gurugram Rapid Metro
1. **Haryana Mass Rapid Transport Corporation (`https://hmrtc.org.in/`)**
   - **Owner:** Government of Haryana (asset owner of Gurugram Rapid Metro since takeover from private IL&FS/RMGL concessionaires in 2019).
   - **Date Accessed:** `2026-12-06`.
2. **Gurugram Metro Rail Limited (`https://gmrl.org.in/`)**
   - **Owner:** Joint venture of Government of India & Government of Haryana.
   - **Role:** Operations & Maintenance (O&M) for Gurugram Rapid Metro was operated by DMRC on behalf of HMRTC and is actively transitioning from DMRC to GMRL. Neither HMRTC nor GMRL hosts an independent public GTFS or open-API portal.
   - **Date Accessed:** `2026-12-06`.

### 2.4 Supplementary & Aggregator Sources
- **Mobility Database (`https://mobilitydatabase.org/`)**: Open catalog maintained by MobilityData indexing official static GTFS feeds (including DMRC). Acts as a discovery index; licensing inherits from the upstream provider (DMRC/GNCTD).
- **OpenStreetMap (`https://www.openstreetmap.org/`)**: Community-maintained geographic database covering DMRC, NMRC, and Rapid Metro stations, tracks, and entrances (`railway=subway_entrance`) under **ODbL 1.0**.
- **Open Government Data Platform India (`https://data.gov.in/`)**: National portal under **GODL-India**; metro dataset completeness and recency for Delhi NCR remain **Unverified** without direct file inspection.

---

## 3. Dataset Availability Matrix (All 15 Required Datasets)

> **Date Accessed for all entries:** `2026-12-06`. Exact file-level publication and last-updated timestamps inside downloadable archives must be verified upon authorized download (`feed_info.txt` / HTTP headers) and are marked **Unverified** where not publicly displayed on metadata pages.

| Dataset | DMRC | NMRC (Aqua Line) | Gurugram Rapid Metro |
|---|---|---|---|
| **1. Stations** (IDs, names) | **Exists** — Static GTFS (`stops.txt`) on OTD/DTS. Downloadable `.zip`/CSV. Pub/Updated: *Unverified* (feed versions e.g. `dmrc_static_gtfs_v1.zip`). | **Web only** — 21 stations listed on `nmrcnoida.com`. Not downloadable as open dataset. | **Partial / Unverified** — Historically grouped with DMRC OTD feed; no standalone HMRTC/GMRL download. |
| **2. Metro Lines** (IDs, names) | **Exists** — Static GTFS (`routes.txt`) on OTD/DTS. | **Web only** — Single corridor (Aqua Line) on `nmrcnoida.com`. | **Partial / Unverified** — Historically inside DMRC feed; no standalone download. |
| **3. Station Sequence** | **Exists** — Static GTFS (`trips.txt`, `stop_times.txt`). Risk of Phase IV lag. | **Web only** — Ordered list on `nmrcnoida.com`; no GTFS download. | **Partial / Unverified** — Dependent on DMRC feed inclusion. |
| **4. Connections** (adjacent stations) | **Derivable** from GTFS `stop_times.txt` sequence & `shapes.txt`. | **Not downloadable** — Derivable only after authorized station list & sequence ingestion. | **Partial / Unverified** — Derivable only if included in verified DMRC/GMRL feed. |
| **5. Interchanges** (intra-operator) | **Partial** — Derivable from shared `parent_station` / multi-route stops in GTFS; explicit `transfers.txt` completeness *Unverified*. | **N/A currently** (single operational line; future Botanical Garden extension proposed). | **Partial** — Sikanderpur interchange with DMRC Yellow Line (paid-area smart card/QR transfer; separate token required). |
| **6. Walking Transfers** (separate stations) | **Not standardized** — Must be independently verified (e.g., DMRC Noida Sec 52 ↔ NMRC Noida Sec 51 ~420 m skywalk, unpaid transfer). | **Not downloadable** — Noida Sec 51 ↔ DMRC Noida Sec 52 skywalk requires separate AFC exit/entry. | **Not downloadable** — Inter-operator transfer geometry requires verification. |
| **7. Coordinates** (lat/lon) | **Exists** — GTFS `stops.txt` (OTD/DTS) + OSM (ODbL). | **Not downloadable officially** — Available in OSM (ODbL), requires verification against NMRC. | **Partial** — Available in OSM (ODbL) and potentially DMRC GTFS (*Unverified*). |
| **8. Schedules** (first/last train) | **Exists** — GTFS `stop_times.txt` & `calendar.txt` (OTD/DTS); also on `delhimetrorail.com`. | **Web/App only** — `nmrcnoida.com` and NMRC app; not downloadable. | **Web only / Unverified** — No independent machine-readable schedule download. |
| **9. Timetables** (frequency, travel times) | **Exists (static)** — GTFS `stop_times.txt` / `frequencies.txt` (*exact file presence Unverified*). | **Web/App only** — No official GTFS timetable. | **Partial / Unverified**. |
| **10. Fares** (calculation rules) | **Web/Policy only** — Distance-based slabs (+ separate Airport Express rules) governed by Fare Fixation Committee. Not reliably bundled as GTFS `fare_rules.txt`; exact current slab values must be verified directly from official DMRC tariff notification before production. | **Web only** — Station-count-based slabs (Mon–Sat vs. Sun/National Holidays + 10% Smart Card discount) published on `nmrcnoida.com`. No machine-readable download. | **Web only / Unverified** — Separate token vs. unified smart-card/QR handling at Sikanderpur; official tariff table requires HMRTC/GMRL verification. |
| **11. Gates** (entry/exit) | **Exists (partial)** — `OpenGTFSStation` gate location datasets on Delhi Transport Stack + OSM `railway=subway_entrance` (ODbL). Completeness *Unverified*. | **Not downloadable officially** — Partial community coverage in OSM (ODbL). | **Not downloadable officially** — Partial community coverage in OSM (ODbL). |
| **12. Facilities** (lifts, washrooms, parking) | **Partial** — Lifts & parking appear in `OpenGTFSStation` on DTS; washrooms/detailed amenities largely web-only (`delhimetrorail.com`). | **Web only** — No machine-readable dataset. | **Not available** in machine-readable format. |
| **13. Accessibility** | **Partial** — Lift/elevator points in DTS `OpenGTFSStation` and general Divyangjan flap-gate guidelines on `delhimetrorail.com`; granular step-free transfer paths *Unverified*. | **Web only** — No structured accessibility dataset. | **Not available** in structured format. |
| **14. Service Alerts** | **No public API** — Broadcasted via DMRC official app, website banners, and social media (`@OfficialDMRC`). No authorized public GTFS-RT Alerts feed verified. | **No public API** — Website/app/social media announcements only. | **No public API** — Website/social media announcements only. |
| **15. Real-Time Data** | **Not available publicly** — OTD/DTS GTFS-RT endpoints are **bus-only** (DTC/Cluster). Heavy metro signalling/SCADA telemetry is not exposed publicly. | **Not available**. | **Not available**. |

---

## 4. Licensing & Legal Reuse Assessment

### Category A — Freely Usable Datasets with Explicit Open Licensing
- **OpenStreetMap (ODbL 1.0):** Permits commercial use, offline caching, and modification with mandatory attribution (`© OpenStreetMap contributors`). **Constraint:** Share-Alike applies if you create and distribute a *Derivative Database* combining proprietary data with OSM (must keep OSM layers cleanly separated from non-ODbL transit tables if not releasing the combined database under ODbL).
- **data.gov.in (GODL-India):** Explicit open government license permitting commercial use and redistribution with attribution, *only* for datasets actually published on `data.gov.in` (current Delhi NCR metro coverage on `data.gov.in` is **Unverified**).

### Category B — Official Datasets Requiring Registration, License Review, or Formal Permission
- **Delhi Transport Stack (`delhi.transportstack.in`) & OTD Delhi (`otd.delhi.gov.in`):**
  - Governed by **Delhi Transport Stack `LicenceAgreement1.0.pdf`** and **OTD Terms and Conditions**.
  - Grants a **non-exclusive, non-transferable** license for permitted mobility/innovation purposes; IP remains with DMRC / Transport Department (GNCTD).
  - Requires attribution and restricts unauthorized mass redistribution or commercial resale outside the agreement scope.
  - **Action Required:** Legal review of the full text of `LicenceAgreement1.0.pdf` and formal developer registration (declaring **Commercial** vs. **Non-Commercial** public mobile app usage) before bundling or caching static GTFS data in a public Play Store release.
- **Gurugram Rapid Metro (HMRTC / GMRL):**
  - Requires written clarification/authorization from **GMRL / HMRTC** (and confirmation of whether Rapid Metro data inside DMRC's OTD feed is covered by DTS licensing during the O&M transition).

### Category C — Publicly Visible Information Without Clearly Established Reuse Rights
- **`delhimetrorail.com`**, **`nmrcnoida.com`**, **`hmrtc.org.in`**, **`gmrl.org.in`**:
  - Consumer websites displaying stations, fares, timings, and notices.
  - **Do NOT scrape or redistribute** copyrighted text, maps, or tables without explicit written permission or a published open-data license.
  - For **NMRC**, formal written outreach to NMRC corporate/IT channels is required to obtain authorized machine-readable data or permission to encode official station/fare tables.

### Category D — Third-Party Datasets / Aggregators
- **Mobility Database (`mobilitydatabase.org`)**: Catalogs upstream feeds (inherits upstream DMRC/GNCTD license; does not grant independent redistribution rights).
- **Commercial third-party transit APIs / scraped GitHub/Kaggle dumps**: Separate commercial terms or **unverified provenance / no redistribution rights** — unsuitable as primary legal sources for a public mobile app.

---

## 5. Dataset Quality Assessment & Risk Findings

1. **Phase IV Expansion Lag (Critical for DMRC):**
   - DMRC Phase IV openings (e.g., Magenta Line **Janakpuri West – Krishna Park Extension**, opened `2025-01-05`, and Golden Line / Pink Line Phase IV milestones through `2026`) routinely lag behind static GTFS archives (`dmrc_static_gtfs_v1.zip`).
   - Using an unverified static GTFS archive directly will result in **missing newly opened stations** and **outdated station sequences**.
2. **Station Renaming & ID Inconsistency:**
   - Delhi Metro stations have undergone multiple historical renamings (e.g., brand-sponsored suffixes and official name changes). GTFS `stop_id` vs. consumer website names vs. OSM node names frequently diverge and require a canonical internal `station_id` mapping table with aliases.
3. **Inter-Operator Transfer Traps (Must Never Be Auto-Inferred by Distance):**
   - **Noida Sector 52 (DMRC Blue Line) ↔ Noida Sector 51 (NMRC Aqua Line):** Physically separate stations linked by an ~420 m AC pedestrian skywalk (~5–10 min walk). Requires **exiting the paid AFC area** and purchasing/tapping a separate ticket/network fare. Auto-merging these into a single station node would produce incorrect fare and transfer-time estimates.
   - **Sikanderpur (DMRC Yellow Line) ↔ Sikanderpur (Gurugram Rapid Metro):** Physical interchange with shared AFC support for DMRC Smart Cards / digital QR, but **separate ticketing required for single-journey DMRC tokens**.
4. **Fare Calculation Divergence Across Operators:**
   - **DMRC Main Network:** Distance-based slabs (Weekday vs. Sunday/National Holiday, Smart Card 10% + off-peak extra 10% discount).
   - **DMRC Airport Express Line:** Separate fare structure from the standard distance-slab matrix.
   - **NMRC Aqua Line:** Station-count-based slabs (not distance-based), with Weekday vs. Sunday/National Holiday tiers and 10% Smart Card discount.
   - **Inter-operator journeys (DMRC + NMRC):** Fares are **additive** (two separate tickets), not a single combined distance slab.
5. **Missing Granular Station Metadata:**
   - Platform numbers, exit-gate-to-landmark mappings, lift operational status, and step-free transfer distances are incomplete across all three operators.

---

## 6. Real-Time Data Investigation

| Operator | Train Positions | Live Arrivals | Service Disruptions / Alerts | Station Closures | Platform Info |
|---|---|---|---|---|---|
| **DMRC** | **Not available publicly** (OTD/DTS GTFS-RT is bus-only) | **Not available publicly** | No authorized public API (app / web / X `@OfficialDMRC` only) | No public API | Static / partially web-only |
| **NMRC** | **Not available** | **Not available** | No public API (app / web / social media only) | No public API | Not available via API |
| **Gurugram Rapid Metro** | **Not available** | **Not available** | No public API | No public API | Not available via API |

### OTD Delhi Real-Time Endpoint Clarification
- **Endpoint Pattern:** `https://otd.delhi.gov.in/api/realtime/VehiclePositions.pb?key=<PRIVATE_KEY>`
- **Authentication:** Private API key obtained via registration form on `otd.delhi.gov.in` (requires Name, Email, Contact, Organization, Commercial/Non-Commercial declaration, and Purpose; subject to administrator approval).
- **Coverage & Limitation:** **Covers DTC and Cluster buses only — NOT DMRC metro trains.**
- **Product Consequence:** Delhi Transit **must NOT promise live metro train tracking** in initial releases. Journey times must be clearly presented as **scheduled / estimated** based on static timetables and official frequencies.

---

## 7. Data Source Reliability Classification

| Source | Classification | Rationale |
|---|---|---|
| **Delhi Transport Stack (`delhi.transportstack.in`)** | **B** | Authoritative GNCTD/DMRC platform with static GTFS & `OpenGTFSStation`, but requires reviewing `LicenceAgreement1.0.pdf`, registering for public commercial app use, and auditing Phase IV freshness. |
| **OTD Delhi (`otd.delhi.gov.in`)** | **B** | Authoritative GNCTD/IIIT-Delhi portal for DMRC static GTFS; requires OTD Terms compliance, registration for API keys, and Phase IV freshness verification. |
| **DMRC Website (`delhimetrorail.com`)** | **B** | Authoritative operational reference for fares, schedules, and Phase IV openings, but not a machine-readable open dataset and lacks explicit automated reuse/redistribution rights. |
| **NMRC Website (`nmrcnoida.com`)** | **B** | Authoritative for Aqua Line stations, schedules, and station-count fares, but has no downloadable open dataset or reuse license — requires formal NMRC authorization. |
| **HMRTC (`hmrtc.org.in`) & GMRL (`gmrl.org.in`)** | **B** | Authoritative governance entities for Gurugram Rapid Metro, but no open transit data portal exists; requires direct verification during DMRC → GMRL O&M transition. |
| **OpenStreetMap (`openstreetmap.org`)** | **C** | Credible supplementary source for coordinates, tracks, and gate/entrance geometry under explicit **ODbL 1.0**, but community-maintained (must be verified against official operator records) and subject to ODbL share-alike rules. |
| **Mobility Database (`mobilitydatabase.org`)** | **C** | Credible global index for discovering official GTFS URLs, but does not confer independent licensing or guarantee freshness beyond upstream DMRC updates. |
| **data.gov.in** | **C** | Official portal with explicit GODL-India license, but current Delhi NCR metro dataset completeness and freshness are **Unverified**. |
| **Unofficial GitHub/Kaggle GTFS dumps & third-party fare blogs** | **D** | Unverified provenance, frequently outdated (missing Phase IV openings or fare revisions), and unclear/absent redistribution rights. Unsuitable for production use. |
