# Delhi Transit — Data Integration Roadmap

- **Milestone Context:** Post-Milestone 03 planning roadmap
- **Principle:** Legal clearance and data verification must precede ingestion; routing code must never depend on unverified or fabricated transit records.

---

## Phase 1: Legal Clearance & DMRC Static GTFS Inspection (Blocker Gate)

**Goal:** Secure legal authorization for DMRC static data and inspect the actual upstream files.

1. **Review & Register on Official Portals:**
   - Download and review the full text of Delhi Transport Stack `LicenceAgreement1.0.pdf` (`delhi.transportstack.in`) and OTD Delhi Terms & Conditions (`otd.delhi.gov.in`).
   - Complete developer registration declaring public Android mobile app usage (Commercial vs. Non-Commercial) and document required attribution strings.
2. **Inspect DMRC Static GTFS & `OpenGTFSStation` (Offline QA Only — Do Not Commit Raw Restricted Files):**
   - Check `feed_info.txt` publication date, validity dates, and agency metadata.
   - Audit `stops.txt`, `routes.txt`, and `stop_times.txt` against current official DMRC operations (specifically verifying Phase IV openings such as Magenta Line Krishna Park Extension and any 2025–2026 extensions, plus Rapid Metro Gurugram inclusion).
3. **Verify Official DMRC Tariff Table:**
   - Cross-check current DMRC distance slabs, Sunday/Holiday rates, Smart Card discounts, and Airport Express Line fares directly against official DMRC tariff notifications.

**Dependencies / Blockers:** Portal license review & approval (`GAP-C1`), Phase IV delta verification (`GAP-C2`).

---

## Phase 2: Canonical PostgreSQL Schema & DMRC Core Ingestion

**Goal:** Build the normalized PostgreSQL database and populate validated DMRC core routing tables.

1. Stand up PostgreSQL using the schema in [transit-database-proposal.md](file:///c:/Users/adiis/Desktop/Delhi%20Transit/docs/transit-database-proposal.md).
2. Build a deterministic ETL + validation pipeline that:
   - Imports `operators`, `metro_lines`, `stations`, `station_line_memberships`, `station_connections`, `interchange_connections`, and `operating_schedules` for DMRC.
   - Runs automated integrity checks: zero orphan stops, zero self-loops, valid NCR bounding-box coordinates, verified bidirectional edges, and verified Phase IV station sequences.
3. Encode audited `fare_rules` with `effective_from` dates and source citations.
4. Export a versioned `expo-sqlite` offline snapshot for the mobile app.

**Dependencies / Blockers:** Phase 1 clearance and tariff verification (`GAP-C5`).

---

## Phase 3: Offline Routing Engine & Live UI Integration (DMRC First)

**Goal:** Replace development fixtures on the Plan and Route Results screens with real offline DMRC routing.

1. Implement a multi-criteria graph router (Fastest, Fewest Changes, Least Walk) reading from the local `expo-sqlite` snapshot.
2. Connect the Plan screen station search (including canonical station aliases) and wire real route outputs into the existing Route Results components (`RouteHeader`, `JourneySummary`, `RouteTimeline`, `AlternativeRouteCard`).
3. Keep all journey times explicitly labeled as **scheduled estimates** (no false real-time claims).

**Dependencies / Blockers:** Phase 2 validated SQLite snapshot.

---

## Phase 4: Gurugram Rapid Metro & NMRC Aqua Line Expansion

**Goal:** Expand multi-operator coverage across all three target networks legally and accurately.

1. **Gurugram Rapid Metro (HMRTC / GMRL):**
   - Confirm whether Rapid Metro is still maintained in DMRC's OTD feed or obtain written authorization and current schedules/fares from GMRL (`gmrl.org.in`) / HMRTC (`hmrtc.org.in`).
   - Verify Sikanderpur interchange transfer & ticketing rules (Smart Card/QR unified vs. separate token) and encode one-way loop edges accurately (`is_bidirectional = FALSE` where applicable).
2. **NMRC Aqua Line (`nmrcnoida.com`):**
   - Submit formal written data-sharing / reuse request to NMRC for the 21 Aqua Line stations, timetables, and station-count fare slabs.
   - Upon authorization, ingest NMRC into `operators`, `metro_lines`, `stations`, `station_connections`, `operating_schedules`, and `fare_rules` (`station_count_slab`).
   - Independently verify and insert the `walking_transfers` record linking **DMRC Noida Sector 52 ↔ NMRC Noida Sector 51** (`is_paid_area_transfer = FALSE`, `requires_separate_ticket = TRUE`, ~420 m AC skywalk).

**Dependencies / Blockers:** Formal NMRC permission (`GAP-C3`), GMRL/HMRTC confirmation (`GAP-C4`), verified cross-operator transfer metadata (`GAP-H1`).

---

## Phase 5: Station Explorer, Gates, Facilities & Service Advisories

**Goal:** Enrich commuter last-mile guidance and operational awareness.

1. **Station Gates & Facilities:**
   - Ingest verified DMRC `OpenGTFSStation` gate/lift/parking data (`station_gates`, `station_facilities`).
   - If supplementing NMRC/Rapid Metro gate coordinates with OpenStreetMap (`ODbL 1.0`), enforce strict ODbL attribution and database separation rules.
2. **Interactive Metro Map:**
   - Render verified station coordinates and line geometries on the Map tab.
3. **Service Alerts Overlay:**
   - Implement the `service_alerts` API overlay backed by curated official operator advisories (with explicit source links and timestamps) until authorized public GTFS-RT Alerts feeds become available (`GAP-H2`).

**Dependencies / Blockers:** Gate dataset completeness audit (`GAP-M1`), ODbL compliance review if OSM is used.
