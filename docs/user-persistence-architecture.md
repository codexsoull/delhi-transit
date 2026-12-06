# Delhi Transit — Offline User Persistence Architecture

- **Milestone:** 12A — Saved Journeys & Favorite Stations (Offline User Persistence)
- **User Database:** `delhi_transit_user.sqlite` (`USER_DATA_SCHEMA_VERSION = 1`, WAL mode)
- **Modules:**
  - `services/storage/userDataTypes.ts` — Pure-TS types, deterministic IDs, validation, pub/sub hub, and `createInMemoryUserDataRepository()`
  - `services/storage/userDataRepository.ts` — `expo-sqlite` read-write persistence (`expoUserDataRepository`)
  - `features/saved/SavedView.tsx` & `app/(tabs)/saved.tsx` — Live Saved Journeys & Favorite Stations tab
  - `features/route-results/RouteResultsView.tsx` & `components/journey/RouteHeader.tsx` — Route bookmark toggle

---

## 1. Strict Database Isolation

User bookmarks are stored in a dedicated read-write SQLite file (`delhi_transit_user.sqlite`), completely isolated from:
1. The immutable, read-only transit snapshot `.sqlite` bundles (opened with `PRAGMA query_only = ON`).
2. The snapshot pointer database (`delhi_transit.db`).

Installing, atomically swapping, or removing an offline transit snapshot never touches `delhi_transit_user.sqlite`, guaranteeing zero data loss for saved commutes and favorite stations.

---

## 2. SQLite Schema (`delhi_transit_user.sqlite`)

| Table | Columns | Indexes & Invariants |
|---|---|---|
| `user_meta` | `key TEXT PRIMARY KEY`, `value TEXT NOT NULL` | Stores `schema_version = "1"`. |
| `saved_journeys` | `id TEXT PRIMARY KEY`, `origin_station_id`, `origin_station_name`, `destination_station_id`, `destination_station_name`, `preference`, `label`, `created_at_utc`, `last_used_at_utc` | `id = "${originStationId}__${destinationStationId}__${preference}"` (idempotent upsert); `idx_saved_journeys_last_used` (`last_used_at_utc DESC`). |
| `favorite_stations` | `station_id TEXT PRIMARY KEY`, `station_name`, `operator_id`, `created_at_utc` | `idx_favorite_stations_created` (`created_at_utc DESC`). |

---

## 3. Pub/Sub & UX Guarantees

- **Live Cross-Tab Sync:** Every write (`saveJourney`, `removeSavedJourney`, `touchSavedJourney`, `toggleFavoriteStation`) triggers `notifyUserDataChanged()`. Both `SavedView` and `RouteResultsView` subscribe via `subscribeToUserDataChanges(...)` so bookmark toggles update immediately across tabs without restarting.
- **No Dev-Fixture Pollution:** The bookmark toggle in `RouteHeader` is only rendered for real routes resolved from an installed offline snapshot (`!isDevPreviewMode && !activeRoute.isDevelopmentSample`).
- **Graceful Snapshot Removal:** Because `saved_journeys` stores `origin_station_name` and `destination_station_name`, pinned journeys continue rendering cleanly even if the transit snapshot is removed; tapping one when no snapshot is installed displays a non-crashing inline notice directing the user to **Profile → Offline Transit Data**.
