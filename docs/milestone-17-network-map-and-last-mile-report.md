# Milestone 17 — Offline Network Map, Exit Finder & Shortest-Path Fare Policy

## 1. Fare policy correction (user feedback)

DMRC charges a single-ticket journey by the **shortest route** between the
entry and exit stations, whatever corridor the commuter actually rides. The
previous build priced each alternative by its own track distance and offered a
**Cheapest** sort that could never change the real fare.

- [`services/routing/recommendation.ts`](../services/routing/recommendation.ts)
  - The `CHEAPEST` probe (fewest separate tickets, then shortest track distance) is now the **fare-basis path**.
  - Every candidate route that is a single standard ticket on the same operator (`singleTicketOperatorId`) reuses the fare-basis fare.
  - Routes that need a separate ticket (e.g. Airport Express) or a different operator are still priced on their own.
  - The `Cheapest` highlight tag only appears when calculated fares in the pool actually differ.
- Route Results no longer shows a **Cheapest** pill. Legacy `preference=CHEAPEST` links and saved journeys open as **Smart**.
- A one-line note under the fare toggles explains that the fare stays the same on every route.

## 2. Offline Network Map (Map tab → **Network**)

- [`services/network/schematicLayout.ts`](../services/network/schematicLayout.ts) (pure TS, Node CI):
  - Projects station coordinates with an equirectangular projection (longitude scaled by `cos(mean latitude)`) onto a normalised `0..1` canvas.
  - Draws segments from **real `TRACK` edges** (deduplicated per line and station pair), so branches match the routable graph.
  - Stations without coordinates are **never placed or guessed**. They are counted in `unplacedStationCount` and the UI shows that count.
- [`features/map/NetworkMapCanvas.tsx`](../features/map/NetworkMapCanvas.tsx):
  - Pan and zoom map built from plain React Native Views, with no new native or SVG dependency, so it works in Expo Go.
  - Four zoom levels via + / − buttons; the view stays centred on the same spot when you zoom.
  - Interchange labels appear at zoom ≥ 1.6× and all station labels at ≥ 2.5×.
  - An **All lines** chip and per-line chips highlight one line and dim the others.
  - Tapping a station opens Station Details.

## 3. Last-mile connectivity

- [`services/stations/lastMile.ts`](../services/stations/lastMile.ts) (pure TS, Node CI):
  - `findGatesForPlace` searches gate landmarks across the whole network with typo tolerance and returns one best gate per station.
  - `estimateWalk` and `formatWalkEstimate` give approximate walking estimates: straight-line distance × 1.3 detour at 75 m/min. They only run when real coordinates exist and are always labelled `~`.
  - `buildDirectionsUrl` builds Google Maps universal deep links (walking or driving) to coordinates or to a place name the user typed. The app never geocodes.
- **Map tab → Exit Finder** ([`PlaceExitFinder.tsx`](../features/map/PlaceExitFinder.tsx)):
  - Type a place and get the station and exit gate whose landmark lists it.
  - Tapping a result opens Station Details with the place pre-filled (`exitQuery`).
- **Station Details gates:** each gate with coordinates now shows **Walk to …** and **Cab / Auto** buttons.
  - If a place is typed, they open directions from that gate to the place.
  - Otherwise they open directions to the gate.

## 4. Verification

- `npm run typecheck`: 0 errors.
- `npm run test:offline`: all suites pass, including the new `schematicAndLastMile.test.ts` (4 synthetic `SYNTH_*` tests). `smartPlannerAndStations.test.ts` was updated for the shortest-path fare policy.
- No snapshot schema change, no Python or SQL changes, and no new npm dependencies.
