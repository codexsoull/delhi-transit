# Delhi Transit — Mobile Offline SQLite Integration Architecture

- **Milestone:** 10B — Expo Mobile `expo-sqlite` Reader, On-Device Routing/Fares & UI Integration
- **Snapshot Contract:** `SNAPSHOT_SCHEMA_VERSION = "1.0.0"` (Milestone 10A)
- **Target Platforms:** Android & iOS (Expo SDK 58 + `expo-sqlite` `~58.0.18`, strict TypeScript)

---

## 1. Layer Separation & Testability

Native `expo-sqlite` calls are strictly isolated inside `services/storage/database.ts` and `services/storage/transitRepository.ts`. All domain types (`services/storage/types.ts`), routing algorithms (`services/routing/`), and fare calculation logic (`services/fares/`) are pure TypeScript with zero React Native or Expo imports, allowing deterministic execution both on-device and in Node.js CI.

| Layer | Files | Responsibilities |
|---|---|---|
| Snapshot Manager | `services/storage/database.ts` | Manages user-owned `delhi_transit.db` (`app_meta`, `saved_journeys`), opens active read-only snapshot handles (`PRAGMA query_only = ON`), validates `snapshot_meta`, and performs atomic pointer swaps (`installSnapshotAtomically`). |
| Domain Types | `services/storage/types.ts` | Defines `SNAPSHOT_SCHEMA_VERSION = "1.0.0"`, `SnapshotMetadata`, `SnapshotState`, `OfflineTransitGraph`, `FareRuleRecord`, `TransitRepository`, and `parseSnapshotMetaRows()`. |
| Repository | `services/storage/transitRepository.ts` | `ExpoSqliteTransitRepository` backed by Milestone 10A indexes (`idx_stations_normalized_name`, `idx_boarding_nodes_station`, `idx_graph_edges_from_node`, `idx_fare_rules_lookup`). |
| Routing Engine | `services/routing/engine.ts`, `alternatives.ts`, `types.ts` | Multi-source/multi-target Dijkstra (`FASTEST`, `FEWEST_CHANGES`, `LEAST_WALK`), Yen's K-shortest loopless paths (physical-station loop guard), corridor deduplication, detour cap, and 4-D strict dominance pruning. |
| Fare Engine | `services/fares/engine.ts`, `types.ts` | Exact integer-paise / scaled-`BigInt` decimal parser, billable ticket segment splitter, rule precedence resolver, discount math, and honest `CALCULATED` / `PARTIAL` / `UNAVAILABLE` reporting. |
| UI Wiring | `features/journey-planner/JourneyPlannerView.tsx`, `features/route-results/RouteResultsView.tsx`, `routeMapper.ts` | Offline station search, preference-driven on-device routing & fares, honest empty/unavailable states, and provenance badges. |

---

## 2. Read-Only Snapshot Lifecycle & Atomic Swap Contract

1. **Separate User vs. Transit Databases:** User state (`saved_journeys`, `app_meta`) lives in `delhi_transit.db` (WAL mode). Immutable transit snapshots live in separate `.sqlite` files opened with `{ useNewConnection: true }` and locked with `PRAGMA query_only = ON;`.
2. **Graceful Empty State:** When `active_transit_snapshot_name` is absent in `app_meta` (or on web), `getActiveSnapshotState()` returns `{ status: 'no_snapshot', reason }` without throwing.
3. **Atomic Installation (`installSnapshotAtomically`):**
   - Opens the staged candidate `.sqlite` in a fresh connection.
   - Enforces `PRAGMA query_only = ON;`, runs `PRAGMA quick_check;`, verifies all 6 required Milestone 10A tables exist, and validates `snapshot_meta` (`schema_version === "1.0.0"`, required provenance keys, valid `operator_ids_json`).
   - On failure, closes and deletes the candidate file (`cleanupOnFailure: true`) while keeping the previous active snapshot intact.
   - On success, atomically updates `previous_transit_snapshot_name` and `active_transit_snapshot_name` inside a single `delhi_transit.db` transaction and closes any cached handle so the next query reads the new snapshot.

---

## 3. Parity with Python Engines & Integer-Paise Math

- **Graph & Routing Parity:** Physical stations remain distinct from line-specific `boarding_nodes`. `TRACK`, `INTERCHANGE`, and `WALK` edges remain explicitly distinct. Any `null` or invalid `durationSec` / `walkDistanceM` throws `InvalidGraphMetricError` rather than being silently defaulted.
- **Exact Integer-Paise Fare Arithmetic:** `fare_rules` columns (`base_fare_inr`, `smart_card_discount_pct`, `off_peak_discount_pct`, `min_value`, `max_value`) are read as exact `TEXT` strings and parsed directly into scaled `BigInt` integers (`parseDecimalToScaledInt`, `parseInrToPaise`) with integer `ROUND_HALF_UP` division—eliminating IEEE-754 floating-point drift on mobile devices.
- **Billable Ticket Splitting:** Splits tickets on `operatorId` changes and on any `INTERCHANGE`/`WALK` transfer with `requiresNewTicket === true` or `isPaidArea === false`. Walking distances are never added to track fare distance.

---

## 4. Honest UI Provenance & Empty States

- **No Snapshot Installed:** `JourneyPlannerView` renders `PlaceholderBanner` (`OFFLINE SNAPSHOT PENDING`) explaining that no verified offline snapshot is loaded yet.
- **Unverified / Dev Snapshots:** Whenever `snapshot_meta.verification_status !== "verified"`, `JourneyPlannerView` displays an `UNVERIFIED / DEV SNAPSHOT` banner with `dataset_version_id`, and `RouteHeader` displays the `Unverified / Dev Snapshot` badge.
- **Unavailable / Partial Fares:** Whenever `calculateRouteFare` returns `UNAVAILABLE` or `PARTIAL`, `routeMapper.ts` outputs `"Fare unavailable"` rather than a guessed or placeholder number.
- **Dev Preview Isolation:** The `"Preview Route Results (Dev)"` button is gated strictly behind `__DEV__` and routes with `preview=dev`, never mixing dev fixtures with real offline snapshot queries.
