# Delhi NCR Transit Data Gap Register

- **Audit Access Date:** `2026-12-06`
- **Purpose:** Catalog missing, incomplete, outdated, or legally blocked transit datasets across DMRC, NMRC (Aqua Line), and Gurugram Rapid Metro, and document their direct product impact.

---

## 1. Critical Gaps (Blocks Core Routing or Legal Public Launch)

| Gap ID | Affected Operator(s) | Missing / Incomplete Information | Impact on Delhi Transit | Required Resolution |
|---|---|---|---|---|
| **GAP-C1** | DMRC (via OTD / DTS) | **Unverified commercial redistribution rights** under `LicenceAgreement1.0.pdf` and OTD Terms for bundling offline SQLite data inside a public Play Store app. | Blocks legal public distribution of offline DMRC station/schedule databases. | Review full `LicenceAgreement1.0.pdf`, submit official OTD/DTS developer registration for public mobile app use, and document attribution compliance. |
| **GAP-C2** | DMRC | **Phase IV station & sequence freshness lag** in static GTFS archives (e.g., Magenta Line Janakpuri West–Krishna Park Extension opened `2025-01-05`; Golden Line / Pink Line Phase IV rollouts). | Routing engine would omit active stations or return broken/outdated itineraries. | Inspect downloaded GTFS `feed_info.txt` & `stops.txt` against current official DMRC operational network map and maintain a verified delta/patch pipeline. |
| **GAP-C3** | NMRC (Aqua Line) | **No official downloadable GTFS dataset or open-data license** for the 21 Aqua Line stations, timetables, and station-count fare rules. | Blocks legally compliant Aqua Line journey planning and cross-network Noida routing. | Submit formal data-sharing / reuse permission request to NMRC; do not scrape or publish unverified Aqua Line schedules. |
| **GAP-C4** | Gurugram Rapid Metro (HMRTC / GMRL) | **No standalone open GTFS portal** and active governance transition from DMRC O&M to GMRL; inclusion/freshness inside DMRC OTD GTFS is unverified. | Risks stale or legally ambiguous Gurugram Rapid Metro routing and fare estimation. | Verify whether Rapid Metro routes/stops exist in the latest DMRC OTD GTFS bundle and seek written confirmation from GMRL/HMRTC. |
| **GAP-C5** | DMRC, NMRC, Rapid Metro | **No authoritative machine-readable fare dataset** (DMRC distance slabs + Airport Express exceptions, NMRC station-count slabs, inter-operator additive fares, and exact current official tariff verification). | Prevents accurate fare display on the Route Results screen; wrong fares erode commuter trust. | Verify official tariff notifications directly from DMRC, NMRC, and HMRTC/GMRL and encode as versioned, audited `fare_rules` with effective dates. |

---

## 2. High Priority Gaps (Degrades Commuter Guidance & Interchange Accuracy)

| Gap ID | Affected Operator(s) | Missing / Incomplete Information | Impact on Delhi Transit | Required Resolution |
|---|---|---|---|---|
| **GAP-H1** | DMRC ↔ NMRC, DMRC ↔ Rapid Metro | **Verified inter-operator walking transfer metadata** (exact walking distance, step-free status, paid vs. unpaid AFC boundary, e.g., Noida Sector 52 ↔ Sector 51 ~420 m skywalk; Sikanderpur smart-card vs. token rules). | Routing could misclassify unpaid inter-operator transfers as free/instant or miscalculate transfer times. | Model `walking_transfers` separately from intra-station `interchange_connections`; independently verify transfer distance, duration, and ticketing rules for every cross-operator link. |
| **GAP-H2** | DMRC, NMRC, Rapid Metro | **Authoritative real-time service alerts & disruption API** (no public GTFS-RT Alerts feed exists for any of the three metro operators). | App cannot automatically warn commuters of line delays, station closures, or security shutdowns. | Design `service_alerts` schema for future integration; initially support manual/curated official advisories with clear source attribution and timestamps, without claiming automated live alerts. |
| **GAP-H3** | DMRC, NMRC, Rapid Metro | **Canonical station ID & alias mapping** across GTFS `stop_id`, official consumer names, historical/renamed station names, and OSM nodes. | Search failures when commuters type colloquial or previous station names; broken joins with gate/coordinate layers. | Maintain a normalized `stations` table with a canonical UUID/code and a dedicated alias/external-ID mapping layer. |

---

## 3. Medium Priority Gaps (Affects Station Explorer & Last-Mile Polish)

| Gap ID | Affected Operator(s) | Missing / Incomplete Information | Impact on Delhi Transit | Required Resolution |
|---|---|---|---|---|
| **GAP-M1** | DMRC, NMRC, Rapid Metro | **Complete station entry/exit gate directory** with nearby landmarks and open/closed gate status (DMRC `OpenGTFSStation` completeness is unverified; NMRC/Rapid Metro rely on community OSM data). | Limits "best exit gate" guidance on the Station Explorer and active journey screens. | Audit DTS `OpenGTFSStation` gate layer for DMRC; evaluate ODbL-compliant OSM `railway=subway_entrance` as a clearly isolated supplementary layer. |
| **GAP-M2** | DMRC, NMRC, Rapid Metro | **Structured station facilities & accessibility dataset** (washrooms, drinking water, lifts/escalators, wheelchair-accessible gates, parking capacity, feeder connections). | Limits accessibility filtering and station detail pages. | Ingest verified DTS `OpenGTFSStation` lift/parking attributes first; mark unverified facilities as unavailable rather than guessing. |
| **GAP-M3** | DMRC, NMRC, Rapid Metro | **Platform numbers & interchange walking durations** inside major DMRC interchange hubs (e.g., Rajiv Chowk, Kashmere Gate, Hauz Khas, Janakpuri West). | Interchange cards can show line change but not exact platform direction or precise internal walk time. | Start with verified station-level interchanges; add internal transfer times only after field or authoritative verification. |

---

## 4. Low Priority Gaps (Future Enhancements / Explicitly Out of Scope Initially)

| Gap ID | Affected Operator(s) | Missing / Incomplete Information | Impact on Delhi Transit | Required Resolution |
|---|---|---|---|---|
| **GAP-L1** | DMRC, NMRC, Rapid Metro | **Live train positions / GTFS-RT VehiclePositions & TripUpdates** (confirmed unavailable publicly; OTD/DTS GTFS-RT is bus-only). | Live train tracking on map and real-time countdowns cannot be implemented. | Clearly communicate **scheduled / frequency-based estimates** in the UI; revisit only if DMRC/GNCTD opens heavy-rail telemetry APIs. |
| **GAP-L2** | DMRC, NMRC, Rapid Metro | **Live crowd levels & parking occupancy feeds**. | Nice-to-have commuter comfort info unavailable. | Defer to post-MVP milestones. |
