# Milestone 15 (Phase 1) — Intelligent Journey Planner, Smart Station Explorer & UI/UX Overhaul Report

**Milestone:** 15 (Phase 1 of Pillars A–F Roadmap)  
**Status:** Implemented & locally verified cleanly (awaiting user review before commit/push)

---

## 1. Phase 1 Deliverables

### A. Design System, Reusable Badges & Cleanup
- Extended [theme.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/constants/theme.ts) with `surfaceElevated`, `successSoft` / `successText`, `warningSoft` / `warningText`, and unified `routeResultsMaxWidth = 640`.
- Added `getMetroLineToken(...)` & `resolveMetroLineTokenId(...)` to [metroLines.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/constants/metroLines.ts).
- Built [StationLineBadges.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/components/ui/StationLineBadges.tsx) rendering high-contrast deduplicated metro line pills (e.g., dark `#0F1115` text on Yellow `#FACC15`).
- Removed unused legacy re-export files (`features/stations/HomeOverview.tsx`, `features/metro-map/MetroMapView.tsx`, `features/saved-journeys/SavedJourneysView.tsx`).

### B. Intelligent Routing, Cheapest Mode & Smart Recommendation
- Added `'CHEAPEST'` to `RoutePreference` and `excludeLineIds` (disruption-aware line exclusion) + `separateTicketCount` in [types.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/routing/types.ts), [engine.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/routing/engine.ts), and [alternatives.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/routing/alternatives.ts).
- Created [recommendation.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/routing/recommendation.ts):
  - `resolveLegTerminalDirection(...)`: computes true corridor terminal headsigns (`Towards <Terminal Station>`) from node `sequenceOrder`.
  - `evaluateSmartRoutes(...)` & `sortEvaluatedRoutes(...)`: merges `FASTEST`, `CHEAPEST`, `FEWEST_CHANGES`, and `LEAST_WALK` candidates, calculates exact integer-paise fares, scores generalized commuter utility, tags winners, and emits factual recommendation reasons.

### C. Smart Station Explorer, Exit Gate Recommender & Structured Facilities
- Created [gateRecommender.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/stations/gateRecommender.ts) (`recommendExitGates`): ranks exit gates by destination landmark match, accessibility filter, and optional Haversine proximity without fabricating non-matching recommendations.
- Created [facilityParser.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/stations/facilityParser.ts) (`parseStructuredFacilities`): extracts **Elevated / Underground**, **Washrooms**, and **Cycle / Two-Wheeler / Car parking capacities** + **Parking Entrance** directly from `station_facilities.raw_attributes_json`.
- Extended [types.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/storage/types.ts) and [transitRepository.ts](file:///c:/Users/adiis/Desktop/Delhi%20Transit/services/storage/transitRepository.ts) with `searchStationsByGateLandmark(...)`.

### D. Commuter UI/UX Overhaul
- **[StationPickerModal.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/components/journey/StationPickerModal.tsx):** Full-screen virtualized `FlatList` modal searching station names, curated aliases, AND 595 exit gate landmarks, with Nearby (GPS) & Favorite sections when empty and colored line badges on every row.
- **[HomeView.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/features/home/HomeView.tsx):** Hero `"Where to?"` search bar, quick commuter tool pills, 1-tap Pinned Commutes, and Nearby Stations with colored line pills + `"Depart"` button.
- **[JourneyPlannerView.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/features/journey-planner/JourneyPlannerView.tsx):** Supports `originStationId` & `destinationStationId` params, colored line pills on station inputs, and interactive `Smart / Fastest / Cheapest / Min Changes / Least Walk` selector.
- **[RouteResultsView.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/features/route-results/RouteResultsView.tsx), [JourneySummary.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/components/journey/JourneySummary.tsx), [MetroLineSegment.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/components/journey/MetroLineSegment.tsx), [AlternativeRouteCard.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/components/journey/AlternativeRouteCard.tsx):** Hero summary card with Smart Recommendation banner & visual line ribbon, true terminal headsigns, expandable intermediate stop lists, in-memory `Token / QR` | `Smart Card` & `Mon–Sat` | `Sun / Holiday` toggles, and Destination Exit Gates card linking to the gate recommender.
- **[StationDetailsView.tsx](file:///c:/Users/adiis/Desktop/Delhi%20Transit/features/station-details/StationDetailsView.tsx):** Dual `"Depart from here"` / `"Go here"` actions, interchange walk estimates, interactive **"Which Gate Should I Exit From?"** landmark filter + `"Open Gate in Maps"`, and structured station facilities.

---

## 2. Verification Results

| Check | Scope | Result |
| :--- | :--- | :--- |
| `python -m unittest discover -s etl/tests -v` | ETL, DMRC adapter, overlays, supplementary Excel | **24/24 passed** |
| `python -m unittest discover -s graph/tests -v` | Network graph builder & validator | **8/8 passed** |
| `python -m unittest discover -s routing/tests -v` | Core & alternative routing | **12/12 passed** |
| `python -m unittest discover -s fares/tests -v` | DMRC 2025 fare engine & Airport Express guard | **7/7 passed** |
| `python -m unittest discover -s snapshots/tests -v` | SQLite compiler, verifier & release pipeline | **6/6 passed** |
| `npm.cmd run test:offline` | All 5 Node TypeScript suites (routing, downloader, user data, nearby/map, Milestone 15 smart planner & station services) | **30/30 passed** |
| `npm.cmd run typecheck` | Strict `tsc --noEmit` across entire app | **0 errors** |
| `npx.cmd expo-doctor` | Expo SDK 58 config & dependency validation | **20/20 checks passed** |
| `npx.cmd expo export --platform android` | Android Hermes production bundle export (`node_modules/.cache/expo-android-export`) | **Passed** (`1646 modules`, `4.3MB` HBC bundle) |

---

## 3. Approved Roadmap for Upcoming Phases (Phases 2–4)

- **Phase 2 (Milestone 16):** Dedicated **Live Journey Assistant** (`app/live-journey.tsx`) with `"Never Miss Your Stop"` alerts, explicit `"GPS-Estimated"` vs. manual underground stepper distinction, and GTFS `stop_times.txt` First/Last Metro timings (`snapshot v1.2.0`).
- **Phase 3 (Milestone 17):** Interactive vector **Schematic Metro Map** alongside the Line Explorer + network-wide Last-Mile Landmark finder & walk/cab handoff.
- **Phase 4 (Milestone 18):** Dedicated bottom tab for the **AI Metro Assistant**, built offline-first over deterministic engine tools (including `"avoid disrupted line"` via `excludeLineIds`) with optional online Gemini API support.
