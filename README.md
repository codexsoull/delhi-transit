# Delhi Transit

A production-oriented React Native (Expo) mobile application for navigating the Delhi NCR Metro network.

> **Milestone Status — Foundation**
> This repository currently contains the initialized mobile architecture, strict TypeScript configuration, Expo Router navigation across the five primary commuter sections, the light/dark design system, reusable UI primitives, and the local Expo SQLite bootstrap. Authoritative transit datasets, routing engines, and backend services will be integrated in subsequent milestones.

---

## Tech Stack

- **React Native** + **Expo** (SDK 58)
- **TypeScript** (`strict: true`)
- **Expo Router** (file-based navigation with typed routes)
- **Expo SQLite** (offline-ready local storage foundation)
- **React Native Reanimated** (restrained UI motion)
- **@expo/vector-icons** (`Ionicons`)

---

## Project Structure

```text
app/
  _layout.tsx                 # Root layout, SafeAreaProvider, ThemeProvider, ErrorBoundary
  (tabs)/
    _layout.tsx               # Five-tab navigator with custom BottomTabBar
    index.tsx                 # Home screen route
    plan.tsx                  # Journey planner route
    map.tsx                   # Metro map route
    saved.tsx                 # Saved journeys route
    profile.tsx               # Profile & preferences route

components/
  ui/                         # Reusable design-system primitives (Screen, AppText, Card, Button, Badge, Divider, PlaceholderBanner)
  navigation/                 # Custom BottomTabBar with Reanimated active indicator
  journey/                    # Shared journey-planning presentation components

features/
  stations/                   # Home overview screen module
  journey-planner/            # Journey planner screen module
  metro-map/                  # Metro map screen module
  saved-journeys/             # Saved journeys screen module (reads SQLite health)
  profile/                    # Profile & theme settings module

services/
  api/                        # Placeholder transit service contracts
  storage/                    # Expo SQLite initialization & health check

constants/
  theme.ts                    # Light/dark color palettes, typography, spacing, radii, layout
  metroLines.ts               # Visual line color tokens only (no transit data)

hooks/
  useTheme.tsx                # System / Light / Dark theme provider & hook
  useResponsiveLayout.ts      # Breakpoints and responsive padding helpers

types/
  navigation.ts               # Primary tab definitions
  transit.ts                  # Shared transit domain contracts

utils/
  layout.ts                   # Layout utility helpers
```

---

## Prerequisites

- **Node.js** 20+ (tested on Node.js v24)
- **npm** 10+
- **Expo Go** on iOS or Android (or an Android Emulator / iOS Simulator)

---

## Setup & Installation

```bash
npm install --legacy-peer-deps
```

> **Windows PowerShell Note:** If your system execution policy blocks `npm.ps1` / `npx.ps1`, invoke `npm.cmd` and `npx.cmd` instead.

---

## Running the App

Start the Expo development server:

```bash
npm start
```

Additional commands:

| Command | Description |
| --- | --- |
| `npm start` | Start Expo dev server (scan QR with Expo Go or press `a` / `i`) |
| `npm run start:clear` | Start Expo dev server with a clean Metro cache |
| `npm run android` | Start and open on an Android device/emulator |
| `npm run ios` | Start and open on an iOS simulator (macOS only) |
| `npm run web` | Start in a web browser |
| `npm run typecheck` | Run strict TypeScript type-checking (`tsc --noEmit`) |
| `npm run doctor` | Run `expo-doctor` to check project health and dependencies |

---

## Data Integrity Policy

Delhi Transit **never** includes fabricated stations, routes, schedules, fares, or operational advisories. All unintegrated transit surfaces are explicitly labeled as development placeholders until validated against authoritative Delhi NCR transit sources.
