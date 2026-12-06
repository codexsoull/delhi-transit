# Delhi Transit — Rule-Driven Fare Engine Architecture

- **Milestone:** 09 — Rule-Driven Multi-Operator Fare Calculation Engine
- **Package Root:** [fares/](../fares/)
- **Design Guarantee:** Zero hardcoded fare tables, distance slabs, or discount percentages exist in code. All tariffs load from validated `FareRule` records (PostgreSQL `fare_rules` or structured JSON) and all monetary math uses Python `decimal.Decimal` (`ROUND_HALF_UP`).

---

## 1. Billable Ticket Segment Splitting (`fares/engine.py`)

`calculate_route_fare(ruleset, request)` converts any `RouteResult` into one or more billable ticket segments:

1. **Contiguous Paid-Area Grouping:** Consecutive `EdgeType.TRACK` legs and paid-area `EdgeType.INTERCHANGE` legs (`is_paid_area=True`, `requires_new_ticket=False`) belonging to the same `operator_id` merge into a single billable ticket segment.
2. **Explicit Ticket Boundaries:** A new billable ticket segment starts whenever:
   - `operator_id` changes between `TRACK` legs (e.g., DMRC → NMRC or DMRC → Rapid Metro), **or**
   - a transfer leg (`WALK` or `INTERCHANGE`) carries `requires_new_ticket is True` or `is_paid_area is False` (e.g., unpaid Noida Sector 52 ↔ Noida Sector 51 skywalk).
3. **Strict Track-Distance Isolation:** `track_distance_m` sums strictly `TRACK` leg distances; `WALK` and `INTERCHANGE` pedestrian distances are never counted toward distance-based fares.

---

## 2. Rule Resolution Precedence

For each billable segment, rules are first filtered to those matching `operator_id` and active on `request.travel_date` (`valid_from <= travel_date <= valid_to` or `valid_to is None`), then resolved in strict priority order:

1. **`CORRIDOR_OVERRIDE`** matching any `line_id` in `segment.line_ids` (exact `day_type` first, then `DayType.ALL`) — supports express lines such as Airport Express without polluting general slabs.
2. **General Operator Rules** (`line_id is None`, exact `day_type` first, then `DayType.ALL`):
   - `DISTANCE_SLAB` evaluated against `Decimal(str(segment.track_distance_m))` (requires `track_distance_m > 0`).
   - `STATION_COUNT_SLAB` evaluated against `Decimal(segment.stop_count)`.
   - `FLAT_FARE` fixed per-entry tariff.

Slab matching evaluates contiguous half-open intervals `[min_value, max_value)` first (preventing boundary ambiguity at exact slab edges such as `2000m`), then falls back to inclusive `[min_value, max_value]` for discrete station-count bounds (e.g., `1..3`, `4+`).

---

## 3. Exact `Decimal` Discount Semantics

- `PaymentMethod.TOKEN_QR`: `discount_inr = Decimal("0.00")`.
- `PaymentMethod.SMART_CARD`: applies `smart_card_discount_pct`; if `is_off_peak=True`, additionally applies `off_peak_discount_pct` (capped at `100%`).
- `discount_inr = (base_fare_inr * total_pct / Decimal("100")).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)`.
- `final_fare_inr = max(Decimal("0.00"), base_fare_inr - discount_inr)`.

---

## 4. Honest `CALCULATED` / `PARTIAL` / `UNAVAILABLE` Status

- **`CALCULATED`:** Every billable segment matched an active rule (or `route.legs` is empty → `INR 0.00`). Totals are exact sums across segments.
- **`PARTIAL`:** At least one segment calculated and at least one segment had no active rule (e.g., expired DMRC slab + active secondary operator). `total_fare_inr` is `None` so partial sums are never misrepresented as a full journey price.
- **`UNAVAILABLE`:** No billable segment matched an active rule (`total_fare_inr = None`), with explicit per-segment `unavailable_reason`.

---

## 5. Plugging In Verified Official Tariffs (Zero Code Changes)

Once official DMRC, NMRC, and Gurugram Rapid Metro tariff circulars are verified and inserted into PostgreSQL `fare_rules`, `load_fare_rules_from_postgres(conn, dataset_version_id)` loads them directly into `FareRuleset` with dual provenance (`route_provenance` + `fare_provenance`) and SHA-256 `ruleset_checksum_sha256`.
