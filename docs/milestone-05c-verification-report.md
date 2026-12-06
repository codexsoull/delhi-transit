# Milestone 05C — Verification Report

- **Date:** `2026-12-06`
- **Authorized Local Archive Tested (Outside Git):** `etl/raw/dmrc_static_gtfs_v1.zip` (SHA-256: `bd184a7e13907a223032b3b7886babe52ac16b6149f8404f508712b87492fc1b`)
- **Production DB Writes:** `0`
- **Raw/Report Files Committed:** `0` (`etl/raw/` and `etl/reports/*.json` / `*.md` strictly ignored by `.gitignore`)

---

## 1. Local Dry-Run Results on `etl/raw/dmrc_static_gtfs_v1.zip`

| Metric | `--operators DMRC` (Default Legal Scope) | `--operators DMRC,NMRC,RAPID_METRO` (Full Archive) |
|---|---|---|
| **GTFS Validation** | `0` errors, `1` warning (`MISSING_FEED_INFO`) | `0` errors, `1` warning (`MISSING_FEED_INFO`) |
| **Raw GTFS `routes.txt` Rows** | `36` | `36` |
| **Canonical Metro Lines** | **`9`** | **`11`** (`9` DMRC + `1` Rapid Metro + `1` Aqua Line) |
| **Physical Stations** | **`230`** | **`262`** |
| **Line-Specific Boarding Nodes** | **`253`** | **`286`** |
| **Directed `TRACK` Edges** | **`488`** | **`550`** |
| **Interchange Stations** | **`22`** | **`23`** *(adds Sikanderpur YELLOW↔RAPID)* |
| **Directed `INTERCHANGE` Edges** | **`48`** *(down from `1,163` raw)* | **`50`** |
| **Detected `shape_dist_traveled` Unit** | **`meters`** (median ratio vs. Haversine: `1.006`) | **`meters`** (median ratio vs. Haversine: `1.007`) |
| **Anomalous Distance Edges** | `0` | `0` |
| **Weakly Connected Components** | **`1`** | **`2`** *(DMRC+Rapid vs. NMRC Aqua — no skywalk in feed)* |
| **Strongly Connected Components** | **`1`** | **`2`** |
| **Structural Graph Errors** | **`0`** | **`0`** |
| **Expected Missing-Transfer Errors** | `48` (`MISSING_INTERCHANGE_DURATION`) | `50` (`MISSING_INTERCHANGE_DURATION`) |
| **Graph Warnings** | `1` (`MISSING_TRACK_DISTANCE`) | `4` (`1` `DISCONNECTED_SUBGRAPHS`, `3` `MISSING_TRACK_DISTANCE`) |
| **Graph SHA-256 Checksum** | `929d13b2357c8e80ed8475dbc88126b90b6b5642c9fc0f9d270af395a28d17b3` | `4a3e1cfaab3b930c9f290fecb57fb04108780e9d30b7f26c7eebc37a5360c772` |

---

## 2. Real-Network `routing.cli` Smoke Checks (Against Gitignored Preview Snapshot)

### 2.1 Single-Line Non-Interchange Query (`Rithala (21) -> Pitampura (18)`, Red Line)
Command:
```bash
python -m routing.cli "etl/reports/dmrc_graph_preview.json" --origin 21 --destination 18 --preference fastest
```
Observed Output (`exit code 0`):
```text
Route: 21 -> 18 (fastest)
Summary: 6.4 min (385s) | 3 stops | 0 interchanges | 0 walking transfers | 0m walk
Provenance: version=dmrc_static_gtfs_v1, status=unverified

  1. [TRACK RED] Rithala -> Pitampura (3 stops, 385s, 3315m)
```

### 2.2 Cross-Line Query (`Kashmere Gate (8) -> Botanical Garden (81)`)
Command:
```bash
python -m routing.cli "etl/reports/dmrc_graph_preview.json" --origin 8 --destination 81 --preference fastest
```
Observed Output (`exit code 1`, expected honest refusal):
```text
routing.models.InvalidGraphMetricError: Edge 'IC__8__DMRC_RED__DMRC_VIOLET' (INTERCHANGE) is missing duration_sec.
```
Confirmed: The routing engine refuses to guess missing `transfers.txt` interchange durations rather than returning fabricated transfer estimates.

---

## 3. Automated Synthetic Unit Test Results (`Python 3.14.6`)

- **`etl/tests` (`test_dmrc_adapter.py` + `test_gtfs_etl.py`):** **14/14 tests PASSED (`0.119s`)**
- **`graph/tests` (`test_graph_builder.py`):** **8/8 tests PASSED (`0.012s`)**
- **`routing/tests` (`test_routing_engine.py`):** **6/6 tests PASSED (`0.007s`)**
- **Total Local Automated Tests:** **28/28 PASSED (`0` failures)**
