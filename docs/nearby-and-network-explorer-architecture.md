# Delhi Transit — Nearby Stations & Offline Network Explorer Architecture

- **Milestone:** 12C — Nearby Stations (Home Tab) & Offline Network Explorer (Map Tab)
- **Modules:**
  - `services/location/nearbyStations.ts` — Pure-TS Haversine distance ranking
  - `services/location/deviceLocation.ts` — Expo `expo-location` permission & coordinate wrapper
  - `services/network/lineExplorer.ts` — Pure-TS offline line & station sequence directory builder
  - `features/home/HomeView.tsx` & `app/(tabs)/index.tsx` — Home tab with live Nearby Stations
  - `features/map/MapView.tsx` & `app/(tabs)/map.tsx` — Map tab with offline Line & Station Explorer

---

## 1. Haversine Nearby Stations Contract (`services/location/nearbyStations.ts`)

- **Formula:** Standard WGS-84 Haversine great-circle distance with Earth radius `6,371,000 m`.
- **Honest Labelling:** UI explicitly displays straight-line distance (`"<dist> away (straight-line)"`) and never claims walking-route distances.
- **Null-Coordinate Guardrail:** Stations with `latitude === null || longitude === null` (or non-finite values) are skipped cleanly and never treated as `(0, 0)`.
- **Deterministic Ranking:** Sorts by `distanceMeters ASC`, then `stationName ASC`, then `stationId ASC`, applying optional `maxDistanceMeters` and `limit` (default `5`).

## 2. Device Location States (`services/location/deviceLocation.ts`)

Wraps `expo-location` into a typed discriminated union (`LocationLookupResult`):
- `granted` — Returns `{ latitude, longitude }` (falling back to `getLastKnownPositionAsync()` if a live fix fails).
- `denied` — Foreground permission rejected; Home tab shows a non-intrusive card with a `"Try Again"` button (never fakes coordinates).
- `unavailable` — Location services disabled or unavailable on the device.
- `getLocationIfAlreadyGranted()` checks permissions silently on mount so returning users with permission already granted see nearby stations automatically without an extra tap.

## 3. Offline Network & Line Explorer (`services/network/lineExplorer.ts`)

`buildNetworkLineDirectory(stations, boardingNodes)`:
1. Groups `boardingNodes` dynamically by `lineId` (zero hardcoded lines or stations).
2. Deduplicates stations per line and orders them deterministically by `sequenceOrder ASC` (nulls last), `stationName ASC`, `stationId ASC`.
3. Marks any physical `stationId` served by `>= 2` distinct `lineId`s as `isInterchange: true` and populates `otherLineIds`.
4. Sorts lines by `operatorId ASC`, `lineCode ASC`, `lineId ASC`.

## 4. Live Snapshot Refresh

Both `HomeView` and `MapView` subscribe to `subscribeToSnapshotChanges(...)`, so installing, swapping, or removing an offline SQLite snapshot in **Profile** immediately updates both tabs without restarting the app.
