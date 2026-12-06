# Delhi Transit — Milestone 13A Verification Report

- **Milestone:** 13A — Corridor Sequence Ordering, Resilient Interchange Traversal, Curated Station Aliases & Final UI Polish
- **Date:** 6 December 2026
- **Environment:** Windows, Python `3.14.6`, Node.js `v24.19.0`, Expo SDK `~58.1.1`, TypeScript `~6.0.3`

---

## 1. DMRC Station Alias Overlay Reconciliation Impact (`etl/raw/`, outside Git)

Executed locally:
```bash
python -m etl.supplementary.dry_run \
  --gtfs etl/raw/dmrc_static_gtfs_v1.zip \
  --gates-xlsx etl/raw/dmrc_station_and_gate_locations.xlsx \
  --parking-xlsx etl/raw/dmrc_station_details_with_parking.xlsx \
  --alias-overlay etl/overlays/data/dmrc_station_aliases.json
```

| Dataset | Before (`Milestone 11B`) | After (`dmrc_station_aliases.json`) | Improvement |
|---|---|---|---|
| `station_facilities` (`261` valid rows) | `MATCHED=213` (`81.6%`), `UNMATCHED=48` | **`MATCHED=261` (`100.0%`), `AMBIGUOUS=0`, `UNMATCHED=0`** | **`+48` rows (`+18.4%`)** |
| `station_gates` (`625` valid rows) | `MATCHED=465` (`74.4%`), `UNMATCHED=160` (`66` distinct) | **`MATCHED=595` (`95.2%`), `AMBIGUOUS=0`, `UNMATCHED=30` (`12` distinct)** | **`+130` rows (`+20.8%`)** |

- **Conflicts:** `0` — every `canonical_station_id` in `etl/overlays/data/dmrc_station_aliases.json` maps uniquely to a real `stop_id` in `dmrc_static_gtfs_v1.zip`, tagged `"verification_status": "unverified"` per the honest provenance invariant.
- **Remaining 12 unmatched gate codes:** `BAPB`, `BVHM`, `DBMR-JPS`, `DSET`, `DSTO`, `JLA8`, `JNPH`, `K.E.`, `KSHI`, `MMJR`, `NAGR`, `STTA` — intentionally quarantined rather than guessed.

---

## 2. Local Automated Test Results

### Python Test Suites (`52 / 52 PASSED`)
| Suite | Result | Duration |
|---|---|---|
| `etl/tests` (includes topological `sequence_order` test) | **22 / 22 PASSED** | `0.255s` |
| `graph/tests` | **8 / 8 PASSED** | `0.016s` |
| `routing/tests` (includes resilient null-interchange test) | **12 / 12 PASSED** | `0.018s` |
| `fares/tests` | **6 / 6 PASSED** | `0.012s` |
| `snapshots/tests` (includes `station_aliases` compilation test) | **4 / 4 PASSED** | `0.936s` |

### Mobile TypeScript & Expo Verification
| Check | Command | Result |
|---|---|---|
| Strict TypeScript Typecheck | `npm run typecheck` (`tsc --noEmit`) | **PASS** — `0` errors |
| Pure TypeScript Offline Tests | `npm run test:offline` | **PASS** — `22/22` passed (`6/6` routing/fares + `8/8` downloader + `5/5` user data + `3/3` nearby & line explorer) |
| Expo Project Health | `npx expo-doctor` | **PASS** — `20/20` checks passed, no issues detected |
| Android Production Bundle Export | `npx expo export --platform android` | **PASS** — Bundled `1641` modules in `18436ms` (`4.3MB` Hermes `.hbc` bundle) |

---

## 3. UI Polish & Scope Audit
- Removed the final leftover `DEV PLACEHOLDER` card from `ProfileSettingsView.tsx` (all 5 tabs now have zero placeholder cards).
- Added `__DEV__`-aware right-hand header clearance (`paddingRight: 44`) in `components/ui/Screen.tsx` so top-right badges (`OFFLINE READY`, `9 LINES`, etc.) never overlap the floating Expo dev gear button.
- Zero `.sqlite`, `.db`, `.manifest.json`, `etl/raw/`, `etl/reports/`, or `dist/` files committed; PostgreSQL migrations remain untouched.
