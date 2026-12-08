# Milestone 18 — Offline-First AI Metro Assistant

## 1. Architecture & Grounding Guarantees

- **Dedicated Bottom Tab (`Ask AI`):** Added `assistant` to [`types/navigation.ts`](../types/navigation.ts) (`app/(tabs)/assistant.tsx`) between `Map` and `Saved`, with a `sparkles` icon in [`BottomTabBar.tsx`](../components/navigation/BottomTabBar.tsx).
- **Offline-First Deterministic Engine (`services/assistant/`):**
  - [`intentParser.ts`](../services/assistant/intentParser.ts): Parses commuter questions for routes (including line exclusions like `"avoiding Yellow line"`), shortest-path fares (`Token` / `Smart Card` & `Weekday` / `Sun / Holiday`), exit gates by station/landmark, first & last metro timings, station facilities/parking, line information, nearest stations, and live-status limitation queries.
  - [`offlineAssistantEngine.ts`](../services/assistant/offlineAssistantEngine.ts): Executes all lookups strictly against the active SQLite snapshot (`evaluateSmartRoutes`, `rankFuzzyStationSearch`, `recommendExitGates`, `findGatesForPlace`, `parseStructuredFacilities`, `findNearbyStations`, `getStationTimings`). Never invents routes, fares, timings, gates, or live delay telemetry.
- **Optional Online Gemini Enhancement ([`geminiClient.ts`](../services/assistant/geminiClient.ts)):**
  - Users can optionally save a personal Gemini API key on-device (`user_meta` table in `delhi_transit_user.sqlite` via `UserDataRepository.getUserSetting` / `setUserSetting`).
  - When configured, Gemini (`gemini-2.5-flash`) is sent the API key in the `x-goog-api-key` header and only receives `VERIFIED_FACTS` from the offline engine to rephrase into friendly commuter phrasing, preserving deterministic fact cards and deep-link actions (`View Full Route`, `Start Live Journey`, `Open Station Gates`, `Walk in Maps`).
  - If no key is saved, offline underground, or any API error/timeout occurs, the assistant seamlessly uses the deterministic offline answer.

## 2. Verification

- `npm run typecheck`: passes with 0 errors.
- `npm run test:offline`: passes all 8 pure-TypeScript suites (including `assistantEngine.test.ts` and updated `userDataRepository.test.ts`).
- `npx expo export --platform android`: verifies the production JS/HBC bundle compiles cleanly with the 6-tab layout.
