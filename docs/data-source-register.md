# Delhi NCR Transit Data Source Register

- **Audit Access Date:** `2026-12-06`
- **Status Legend:**
  - **Usable (Licensed)** — Explicit open license verified; comply with attribution/share-alike.
  - **Requires License Review / Registration** — Authoritative portal with terms/registration required before public app distribution.
  - **Requires Operator Permission** — Authoritative web source without an open-data reuse license.
  - **Discovery Index Only** — Points to upstream source; inherits upstream license.
  - **Rejected for Production** — Unverified provenance or unsuitable licensing.

| Source | Operator | Dataset | Format | Publication Date | Last Updated | License | Reliability | Status |
|---|---|---|---|---|---|---|---|---|
| [Delhi Transport Stack](https://delhi.transportstack.in/) | DMRC (via GNCTD) | Static GTFS (`dmrc_static_gtfs_v1.zip`: stations, lines, trips, stop times, shapes) | GTFS (ZIP / CSV) | Unverified (archive inspection required) | Unverified (historic schedules span through 2025/2026) | Delhi Transport Stack `LicenceAgreement1.0.pdf` (non-exclusive, non-transferable; attribution required; commercial redistribution restricted) | **B** | Requires License Review / Registration |
| [Delhi Transport Stack — OpenGTFSStation](https://delhi.transportstack.in/) | DMRC (via GNCTD) | Station gates, lifts, parking & infrastructure points | CSV / JSON / GeoJSON *(exact schema Unverified)* | Unverified | Unverified | Delhi Transport Stack `LicenceAgreement1.0.pdf` | **B** | Requires License Review / Registration |
| [OTD Delhi — Static Data](https://otd.delhi.gov.in/) | DMRC (via GNCTD & IIIT-Delhi) | Static GTFS (stations, routes, schedules, coordinates) | GTFS (ZIP / CSV) | Unverified | Unverified | OTD Delhi Terms & Conditions | **B** | Requires License Review / Registration |
| [OTD Delhi — Real-Time API](https://otd.delhi.gov.in/) | DTC / Cluster Buses *(NOT DMRC Metro)* | Bus vehicle positions (`/api/realtime/VehiclePositions.pb`) | GTFS-RT (Protobuf `.pb`) | N/A (streaming) | Real-time (buses only) | OTD Delhi Terms & Conditions + Approved API Private Key | **B** *(N/A for Metro)* | Out of Scope for Metro (Bus-Only) |
| [DMRC Official Website](https://www.delhimetrorail.com/) | DMRC | Official station directory, Phase IV announcements, distance-based fare policy, accessibility guidelines | HTML (Web) | Ongoing | Ongoing (e.g., Phase IV Magenta Ext. `2025-01-05`) | Proprietary website terms (no open-data redistribution license) | **B** | Requires Operator Permission (Reference Only) |
| [NMRC Official Website](https://www.nmrcnoida.com/) | NMRC (Aqua Line) | 21 Aqua Line stations, station-count fare slabs, schedules, timings | HTML (Web) / Mobile App | Ongoing | Unverified | Proprietary website terms (no open-data license) | **B** | Requires Operator Permission |
| [HMRTC Official Website](https://hmrtc.org.in/) | Gurugram Rapid Metro (Asset Owner) | Network oversight & corporate notices | HTML (Web) | Ongoing | Unverified | Proprietary website terms | **B** | Requires Operator Permission |
| [GMRL Official Website](https://gmrl.org.in/) | Gurugram Rapid Metro (Transitioning Operator) | O&M transition & Gurugram metro project info | HTML (Web) | Ongoing | Unverified | Proprietary website terms | **B** | Requires Operator Permission |
| [OpenStreetMap](https://www.openstreetmap.org/) | DMRC, NMRC, Rapid Metro (Community) | Station coordinates, track geometry, entrances/gates (`railway=subway_entrance`) | OSM XML / GeoJSON / Overpass JSON | Continuous | Continuous (community edits) | ODbL 1.0 (attribution + share-alike for derivative databases) | **C** | Usable (Licensed — Supplementary Only, Keep ODbL-Isolated) |
| [Mobility Database](https://mobilitydatabase.org/) | DMRC (indexed) | Catalog metadata & upstream GTFS feed URLs | Web / Catalog CSV / API | Continuous | Tracks upstream feed | Inherits upstream provider license (DMRC/GNCTD) | **C** | Discovery Index Only |
| [data.gov.in](https://data.gov.in/) | Government of India / State agencies | Open government datasets *(Delhi NCR metro coverage Unverified)* | CSV / JSON / API | Varies by dataset | Unverified | GODL-India | **C** | Unverified — Audit Specific Datasets Before Use |
| Unofficial Kaggle / GitHub GTFS Mirrors & Third-Party Fare Blogs | DMRC / NMRC / Rapid Metro | Unofficial station lists, scraped fare tables, old GTFS snapshots | CSV / JSON / HTML | Varies | Often outdated | Unclear / None | **D** | Rejected for Production |

---

## Direct Source References (Accessed `2026-12-06`)

1. DMRC Official Website: `https://www.delhimetrorail.com/`
2. Open Transit Data (OTD) Delhi: `https://otd.delhi.gov.in/`
3. Delhi Transport Stack (DTS): `https://delhi.transportstack.in/`
4. NMRC Official Website: `https://www.nmrcnoida.com/`
5. HMRTC Official Website: `https://hmrtc.org.in/`
6. GMRL Official Website: `https://gmrl.org.in/`
7. Mobility Database: `https://mobilitydatabase.org/`
8. OpenStreetMap: `https://www.openstreetmap.org/`
9. Open Government Data Platform India: `https://data.gov.in/`
