"""Automated unit tests for the rule-driven multi-operator fare calculation engine.

SYNTHETIC TEST FIXTURES ONLY — NO REAL DMRC, NMRC, OR RAPID METRO FARE TABLES.
"""

from __future__ import annotations

import json
import tempfile
import unittest
from datetime import date
from decimal import Decimal
from pathlib import Path

from fares.engine import calculate_route_fare
from fares.loader import load_fare_rules_from_json, load_fare_rules_from_records
from fares.models import (
    DayType,
    FareRequest,
    FareRule,
    FareRuleType,
    InvalidFareRuleError,
    PaymentMethod,
)
from graph.models import EdgeType, GraphMetadata
from routing.models import RouteLeg, RoutePreference, RouteResult

SYNTH_ROUTE_META = GraphMetadata(
    dataset_version_id="synth-graph-v1",
    source_checksum_sha256="a" * 64,
    verification_status="unverified",
    operator_ids=("SYNTH_OP_DIST", "SYNTH_OP_STOPS", "SYNTH_OP_FLAT"),
    generated_at_utc="2026-12-06T00:00:00+00:00",
    graph_checksum_sha256="b" * 64,
)


def _build_synthetic_ruleset():
    """Purely fictional fare rules exercising all 4 rule types, day types, and discounts."""
    rules = [
        # Operator 1: Distance-slab operator (Weekday vs Sunday/Holiday, Smart Card + Off-Peak)
        FareRule(
            "R_DIST_WK_1", "SYNTH_OP_DIST", None, FareRuleType.DISTANCE_SLAB, DayType.WEEKDAY,
            Decimal("0"), Decimal("2000"), Decimal("10"), Decimal("10"), Decimal("10"),
            date(2026, 1, 1), date(2026, 12, 31),
        ),
        FareRule(
            "R_DIST_WK_2", "SYNTH_OP_DIST", None, FareRuleType.DISTANCE_SLAB, DayType.WEEKDAY,
            Decimal("2000"), Decimal("5000"), Decimal("25"), Decimal("10"), Decimal("10"),
            date(2026, 1, 1), date(2026, 12, 31),
        ),
        FareRule(
            "R_DIST_SUN_2", "SYNTH_OP_DIST", None, FareRuleType.DISTANCE_SLAB, DayType.SUNDAY_HOLIDAY,
            Decimal("2000"), Decimal("5000"), Decimal("15"), Decimal("10"), Decimal("0"),
            date(2026, 1, 1), date(2026, 12, 31),
        ),
        # Corridor override for SYNTH_LINE_EXP (overrides general distance slabs)
        FareRule(
            "R_EXP_OVERRIDE", "SYNTH_OP_DIST", "SYNTH_LINE_EXP", FareRuleType.CORRIDOR_OVERRIDE, DayType.ALL,
            None, None, Decimal("60"), Decimal("10"), Decimal("0"),
            date(2026, 1, 1), None,
        ),
        # Operator 2: Station-count slab operator
        FareRule(
            "R_STOPS_1", "SYNTH_OP_STOPS", None, FareRuleType.STATION_COUNT_SLAB, DayType.ALL,
            Decimal("1"), Decimal("3"), Decimal("20"), Decimal("10"), Decimal("0"),
            date(2026, 1, 1), None,
        ),
        FareRule(
            "R_STOPS_2", "SYNTH_OP_STOPS", None, FareRuleType.STATION_COUNT_SLAB, DayType.ALL,
            Decimal("4"), None, Decimal("35"), Decimal("10"), Decimal("0"),
            date(2026, 1, 1), None,
        ),
        # Operator 3: Flat-fare operator
        FareRule(
            "R_FLAT_1", "SYNTH_OP_FLAT", None, FareRuleType.FLAT_FARE, DayType.ALL,
            None, None, Decimal("22"), Decimal("0"), Decimal("0"),
            date(2026, 1, 1), None,
        ),
    ]
    return load_fare_rules_from_records(
        dataset_version_id="synth-fares-v1",
        source_name="SYNTH_TARIFF_BOARD",
        verification_status="unverified",
        rules=rules,
    )


def _make_route(legs: tuple[RouteLeg, ...]) -> RouteResult:
    origin = legs[0].from_station_id if legs else "ST_SAME"
    dest = legs[-1].to_station_id if legs else "ST_SAME"
    return RouteResult(
        origin_station_id=origin,
        destination_station_id=dest,
        preference=RoutePreference.FASTEST,
        total_duration_sec=sum(l.duration_sec for l in legs),
        total_track_distance_m=sum(l.distance_m for l in legs if l.leg_type == EdgeType.TRACK),
        total_walk_distance_m=sum(l.walk_distance_m for l in legs),
        total_stops=sum(l.stop_count for l in legs),
        interchange_count=sum(1 for l in legs if l.leg_type == EdgeType.INTERCHANGE),
        walking_transfer_count=sum(1 for l in legs if l.leg_type == EdgeType.WALK),
        operator_change_count=0,
        legs=legs,
        provenance=SYNTH_ROUTE_META,
    )


class TestFareCalculationEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.ruleset = _build_synthetic_ruleset()

    def test_distance_slab_excludes_walk_distance_and_applies_day_type_and_discounts(self) -> None:
        # Track distance is 3500m (slab 2000..5000 -> INR 25 weekday / INR 15 Sunday)
        # Paid-area interchange walk of 200m must NOT inflate track distance
        route = _make_route(
            (
                RouteLeg(EdgeType.TRACK, "S1", "One", "S2", "Two", "N1", "N2", "L1", "L1", "SYNTH_OP_DIST", 2, 180.0, 1800.0, 0.0, True, False, ("SM1",)),
                RouteLeg(EdgeType.INTERCHANGE, "S2", "Two", "S2", "Two", "N2", "N2B", None, None, None, 0, 120.0, 0.0, 200.0, True, False, ()),
                RouteLeg(EdgeType.TRACK, "S2", "Two", "S3", "Three", "N2B", "N3", "L2", "L2", "SYNTH_OP_DIST", 2, 170.0, 1700.0, 0.0, True, False, ("SM2",)),
            )
        )

        # Weekday Token
        res_wk = calculate_route_fare(
            self.ruleset,
            FareRequest(route, date(2026, 6, 15), DayType.WEEKDAY, PaymentMethod.TOKEN_QR, False),
        )
        self.assertEqual(res_wk.status, "CALCULATED")
        self.assertEqual(len(res_wk.segments), 1)
        self.assertEqual(res_wk.segments[0].track_distance_m, 3500.0)
        self.assertEqual(res_wk.total_fare_inr, Decimal("25.00"))

        # Weekday Smart Card + Off-Peak (10% + 10% = 20% off INR 25 = INR 20.00)
        res_offpeak = calculate_route_fare(
            self.ruleset,
            FareRequest(route, date(2026, 6, 15), DayType.WEEKDAY, PaymentMethod.SMART_CARD, True),
        )
        self.assertEqual(res_offpeak.total_base_fare_inr, Decimal("25.00"))
        self.assertEqual(res_offpeak.total_discount_inr, Decimal("5.00"))
        self.assertEqual(res_offpeak.total_fare_inr, Decimal("20.00"))

        # Sunday Smart Card (10% off INR 15 = INR 13.50)
        res_sun = calculate_route_fare(
            self.ruleset,
            FareRequest(route, date(2026, 6, 14), DayType.SUNDAY_HOLIDAY, PaymentMethod.SMART_CARD, False),
        )
        self.assertEqual(res_sun.total_fare_inr, Decimal("13.50"))

    def test_corridor_override_takes_precedence_over_general_operator_slabs(self) -> None:
        route = _make_route(
            (
                RouteLeg(EdgeType.TRACK, "S1", "One", "S2", "Exp End", "N1", "N2", "SYNTH_LINE_EXP", "EXP", "SYNTH_OP_DIST", 1, 300.0, 3000.0, 0.0, True, False, ()),
            )
        )
        res = calculate_route_fare(
            self.ruleset,
            FareRequest(route, date(2026, 6, 15), DayType.WEEKDAY, PaymentMethod.TOKEN_QR),
        )
        self.assertEqual(res.status, "CALCULATED")
        self.assertEqual(res.segments[0].matched_rule_id, "R_EXP_OVERRIDE")
        self.assertEqual(res.total_fare_inr, Decimal("60.00"))

    def test_multi_operator_additive_ticketing_and_station_count_plus_flat_fare(self) -> None:
        # Operator 1 (1500m -> INR 10) + unpaid WALK (requires_new_ticket=True)
        # + Operator 2 (4 stops -> INR 35) + Operator 3 (flat -> INR 22) = INR 67.00
        route = _make_route(
            (
                RouteLeg(EdgeType.TRACK, "A1", "A1", "A2", "A2", "NA1", "NA2", "LA", "LA", "SYNTH_OP_DIST", 2, 150.0, 1500.0, 0.0, True, False, ()),
                RouteLeg(EdgeType.WALK, "A2", "A2", "B1", "B1", "NA2", "NB1", None, None, None, 0, 360.0, 0.0, 420.0, False, True, ()),
                RouteLeg(EdgeType.TRACK, "B1", "B1", "B5", "B5", "NB1", "NB5", "LB", "LB", "SYNTH_OP_STOPS", 4, 400.0, 4200.0, 0.0, True, False, ("B2", "B3", "B4")),
                RouteLeg(EdgeType.TRACK, "B5", "B5", "C2", "C2", "NB5", "NC2", "LC", "LC", "SYNTH_OP_FLAT", 2, 180.0, 1800.0, 0.0, True, False, ()),
            )
        )
        res = calculate_route_fare(
            self.ruleset,
            FareRequest(route, date(2026, 6, 15), DayType.WEEKDAY, PaymentMethod.TOKEN_QR),
        )
        self.assertEqual(res.status, "CALCULATED")
        self.assertEqual(len(res.segments), 3)
        self.assertEqual([s.final_fare_inr for s in res.segments], [Decimal("10.00"), Decimal("35.00"), Decimal("22.00")])
        self.assertEqual(res.total_fare_inr, Decimal("67.00"))

    def test_honest_unavailable_and_partial_status_on_expired_or_missing_rules(self) -> None:
        # Date outside valid_to (2027-01-05): SYNTH_OP_DIST rules expired (2026-12-31), SYNTH_OP_STOPS still valid
        route = _make_route(
            (
                RouteLeg(EdgeType.TRACK, "A1", "A1", "A2", "A2", "NA1", "NA2", "LA", "LA", "SYNTH_OP_DIST", 2, 150.0, 1500.0, 0.0, True, False, ()),
                RouteLeg(EdgeType.WALK, "A2", "A2", "B1", "B1", "NA2", "NB1", None, None, None, 0, 360.0, 0.0, 420.0, False, True, ()),
                RouteLeg(EdgeType.TRACK, "B1", "B1", "B3", "B3", "NB1", "NB3", "LB", "LB", "SYNTH_OP_STOPS", 2, 200.0, 2000.0, 0.0, True, False, ()),
            )
        )
        res_partial = calculate_route_fare(
            self.ruleset,
            FareRequest(route, date(2027, 1, 5), DayType.WEEKDAY, PaymentMethod.TOKEN_QR),
        )
        self.assertEqual(res_partial.status, "PARTIAL")
        self.assertIsNone(res_partial.total_fare_inr)
        self.assertEqual(res_partial.segments[0].status, "UNAVAILABLE")
        self.assertEqual(res_partial.segments[1].status, "CALCULATED")

        # Unknown operator -> UNAVAILABLE
        unknown_route = _make_route(
            (
                RouteLeg(EdgeType.TRACK, "X1", "X1", "X2", "X2", "NX1", "NX2", "LX", "LX", "UNKNOWN_OP", 1, 100.0, 1000.0, 0.0, True, False, ()),
            )
        )
        res_unavail = calculate_route_fare(
            self.ruleset,
            FareRequest(unknown_route, date(2026, 6, 15)),
        )
        self.assertEqual(res_unavail.status, "UNAVAILABLE")
        self.assertIsNone(res_unavail.total_fare_inr)

        # Zero-leg same-station route -> CALCULATED INR 0.00
        res_zero = calculate_route_fare(self.ruleset, FareRequest(_make_route(()), date(2026, 6, 15)))
        self.assertEqual(res_zero.status, "CALCULATED")
        self.assertEqual(res_zero.total_fare_inr, Decimal("0.00"))
        self.assertEqual(res_zero.segments, ())

    def test_invalid_rules_and_overlapping_slabs_rejected(self) -> None:
        # Negative fare
        with self.assertRaises(InvalidFareRuleError):
            load_fare_rules_from_records(
                dataset_version_id="v1",
                source_name="SYNTH",
                rules=[FareRule("BAD1", "OP", None, FareRuleType.FLAT_FARE, DayType.ALL, None, None, Decimal("-5"))],
            )
        # Discount > 100%
        with self.assertRaises(InvalidFareRuleError):
            load_fare_rules_from_records(
                dataset_version_id="v1",
                source_name="SYNTH",
                rules=[FareRule("BAD2", "OP", None, FareRuleType.FLAT_FARE, DayType.ALL, None, None, Decimal("10"), Decimal("105"))],
            )
        # Overlapping active distance slabs
        with self.assertRaises(InvalidFareRuleError):
            load_fare_rules_from_records(
                dataset_version_id="v1",
                source_name="SYNTH",
                rules=[
                    FareRule("OV1", "OP", None, FareRuleType.DISTANCE_SLAB, DayType.WEEKDAY, Decimal("0"), Decimal("3000"), Decimal("10")),
                    FareRule("OV2", "OP", None, FareRuleType.DISTANCE_SLAB, DayType.WEEKDAY, Decimal("2000"), Decimal("5000"), Decimal("20")),
                ],
            )

    def test_json_loader_determinism_and_dual_provenance(self) -> None:
        payload = {
            "metadata": {
                "dataset_version_id": "synth-json-v1",
                "source_name": "SYNTH_JSON",
                "verification_status": "unverified",
            },
            "rules": [
                {
                    "rule_id": "J1",
                    "operator_id": "SYNTH_OP_FLAT",
                    "line_id": None,
                    "rule_type": "FLAT_FARE",
                    "day_type": "ALL",
                    "min_value": None,
                    "max_value": None,
                    "base_fare_inr": "25",
                    "smart_card_discount_pct": "10",
                    "off_peak_discount_pct": "0",
                    "valid_from": "2026-01-01",
                    "valid_to": None,
                }
            ],
        }
        with tempfile.TemporaryDirectory() as tmp:
            p = Path(tmp) / "rules.json"
            p.write_text(json.dumps(payload), encoding="utf-8")
            rs1 = load_fare_rules_from_json(p)
            rs2 = load_fare_rules_from_json(p)
            self.assertEqual(rs1, rs2)

            route = _make_route(
                (RouteLeg(EdgeType.TRACK, "S1", "S1", "S2", "S2", "N1", "N2", "L1", "L1", "SYNTH_OP_FLAT", 1, 100.0, 1000.0, 0.0, True, False, ()),)
            )
            res = calculate_route_fare(rs1, FareRequest(route, date(2026, 6, 15), DayType.WEEKDAY, PaymentMethod.SMART_CARD))
            self.assertEqual(res.total_fare_inr, Decimal("22.50"))
            self.assertEqual(res.route_provenance.dataset_version_id, "synth-graph-v1")
            self.assertEqual(res.fare_provenance.dataset_version_id, "synth-json-v1")

    def test_dmrc_2025_ruleset_loads_cleanly_and_excludes_airport_express(self) -> None:
        ruleset_path = Path(__file__).resolve().parents[1] / "data" / "dmrc_fare_rules_2025.json"
        rs1 = load_fare_rules_from_json(ruleset_path)
        rs2 = load_fare_rules_from_json(ruleset_path)
        self.assertEqual(rs1, rs2)
        self.assertEqual(len(rs1.rules), 46)
        self.assertEqual(rs1.metadata.verification_status, "unverified")

        # Standard DMRC 15 km journey (12-21 km slab: Rs 43 weekday, Rs 32 Sunday)
        standard_route = _make_route(
            (
                RouteLeg(
                    EdgeType.TRACK,
                    "SYNTH_D1",
                    "Synth Origin",
                    "SYNTH_D2",
                    "Synth Dest",
                    "SYNTH_N1",
                    "SYNTH_N2",
                    "DMRC_VIOLET",
                    "Violet",
                    "DMRC",
                    10,
                    1200.0,
                    15000.0,
                    0.0,
                    True,
                    False,
                    (),
                ),
            )
        )
        wk_token = calculate_route_fare(
            rs1, FareRequest(standard_route, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.TOKEN_QR)
        )
        self.assertEqual(wk_token.status, "CALCULATED")
        self.assertEqual(wk_token.total_fare_inr, Decimal("43.00"))

        wk_card = calculate_route_fare(
            rs1, FareRequest(standard_route, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.SMART_CARD)
        )
        self.assertEqual(wk_card.status, "CALCULATED")
        self.assertEqual(wk_card.total_fare_inr, Decimal("38.70"))

        sun_token = calculate_route_fare(
            rs1, FareRequest(standard_route, date(2026, 12, 6), DayType.SUNDAY_HOLIDAY, PaymentMethod.TOKEN_QR)
        )
        self.assertEqual(sun_token.status, "CALCULATED")
        self.assertEqual(sun_token.total_fare_inr, Decimal("32.00"))

        # Airport Express (DMRC_AIRPORT) must NOT inherit general DMRC slabs
        airport_route = _make_route(
            (
                RouteLeg(
                    EdgeType.TRACK,
                    "SYNTH_AE1",
                    "Synth AE Origin",
                    "SYNTH_AE2",
                    "Synth AE Dest",
                    "SYNTH_NAE1",
                    "SYNTH_NAE2",
                    "DMRC_AIRPORT",
                    "Orange",
                    "DMRC",
                    3,
                    900.0,
                    15000.0,
                    0.0,
                    True,
                    False,
                    (),
                ),
            )
        )
        ae_res = calculate_route_fare(
            rs1, FareRequest(airport_route, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.TOKEN_QR)
        )
        self.assertEqual(ae_res.status, "UNAVAILABLE")
        self.assertIsNone(ae_res.total_fare_inr)

        # Mixed standard DMRC + Airport Express yields honest PARTIAL
        mixed_route = _make_route(
            (
                RouteLeg(
                    EdgeType.TRACK,
                    "SYNTH_D1",
                    "Synth Origin",
                    "SYNTH_D2",
                    "Synth Interchange",
                    "SYNTH_N1",
                    "SYNTH_N2",
                    "DMRC_YELLOW",
                    "Yellow",
                    "DMRC",
                    5,
                    600.0,
                    6000.0,
                    0.0,
                    True,
                    False,
                    (),
                ),
                RouteLeg(
                    EdgeType.INTERCHANGE,
                    "SYNTH_D2",
                    "Synth Interchange",
                    "SYNTH_D2",
                    "Synth Interchange",
                    "SYNTH_N2",
                    "SYNTH_NAE1",
                    None,
                    None,
                    "DMRC",
                    0,
                    180.0,
                    0.0,
                    150.0,
                    False,
                    True,
                    (),
                ),
                RouteLeg(
                    EdgeType.TRACK,
                    "SYNTH_D2",
                    "Synth Interchange",
                    "SYNTH_AE2",
                    "Synth Airport",
                    "SYNTH_NAE1",
                    "SYNTH_NAE2",
                    "DMRC_AIRPORT",
                    "Orange",
                    "DMRC",
                    3,
                    900.0,
                    15000.0,
                    0.0,
                    True,
                    False,
                    (),
                ),
            )
        )
        mixed_res = calculate_route_fare(
            rs1, FareRequest(mixed_route, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.TOKEN_QR)
        )
        self.assertEqual(mixed_res.status, "PARTIAL")
        self.assertIsNone(mixed_res.total_fare_inr)

        # Official Aug 25, 2025 Airport Express station-to-station OD matrix + combined routes
        ae_pairs = [
            ("49", "New Delhi", "154", "IGI Airport", Decimal("64.00"), Decimal("57.60")),
            ("154", "IGI Airport", "49", "New Delhi", Decimal("64.00"), Decimal("57.60")),
            ("156", "Dhaula Kuan", "154", "IGI Airport", Decimal("32.00"), Decimal("28.80")),
            ("154", "IGI Airport", "121", "Dwarka Sector - 21", Decimal("21.00"), Decimal("18.90")),
            ("49", "New Delhi", "157", "Shivaji Stadium", Decimal("21.00"), Decimal("18.90")),
            ("49", "New Delhi", "YASHOBHOOMI_DWARKA_25", "Yashobhoomi Dwarka Sector-25", Decimal("75.00"), Decimal("67.50")),
            ("49", "New Delhi", "49", "New Delhi", Decimal("11.00"), Decimal("9.90")),
        ]
        for s_id, s_name, d_id, d_name, expected_tok, expected_card in ae_pairs:
            ae_od = _make_route(
                (
                    RouteLeg(
                        EdgeType.TRACK, s_id, s_name, d_id, d_name,
                        f"DMRC_AIRPORT__{s_id}", f"DMRC_AIRPORT__{d_id}",
                        "DMRC_AIRPORT", "Orange", "DMRC", 1, 600.0, 10000.0, 0.0, True, False, (),
                    ),
                )
            )
            tok_wd = calculate_route_fare(rs1, FareRequest(ae_od, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.TOKEN_QR))
            tok_sun = calculate_route_fare(rs1, FareRequest(ae_od, date(2026, 12, 6), DayType.SUNDAY_HOLIDAY, PaymentMethod.TOKEN_QR))
            card_wd = calculate_route_fare(rs1, FareRequest(ae_od, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.SMART_CARD))
            self.assertEqual(tok_wd.status, "CALCULATED")
            self.assertEqual(tok_wd.total_fare_inr, expected_tok)
            self.assertEqual(tok_sun.total_fare_inr, expected_tok)
            self.assertEqual(card_wd.total_fare_inr, expected_card)

        # Combined Rajiv Chowk (50) -> New Delhi (49) + Airport Express (49 -> 154)
        rajiv_to_igi = _make_route(
            (
                RouteLeg(EdgeType.TRACK, "50", "Rajiv Chowk", "49", "New Delhi", "N50", "N49", "DMRC_YELLOW", "Yellow", "DMRC", 1, 180.0, 1200.0, 0.0, True, False, ()),
                RouteLeg(EdgeType.INTERCHANGE, "49", "New Delhi", "49", "New Delhi", "N49", "DMRC_AIRPORT__49", None, None, "DMRC", 0, 180.0, 0.0, 150.0, False, True, ()),
                RouteLeg(EdgeType.TRACK, "49", "New Delhi", "154", "IGI Airport", "DMRC_AIRPORT__49", "DMRC_AIRPORT__154", "DMRC_AIRPORT", "Orange", "DMRC", 4, 960.0, 18000.0, 0.0, True, False, ()),
            )
        )
        r_igi_fare = calculate_route_fare(rs1, FareRequest(rajiv_to_igi, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.TOKEN_QR))
        self.assertEqual(r_igi_fare.status, "CALCULATED")
        self.assertEqual(len(r_igi_fare.segments), 2)
        self.assertEqual([s.final_fare_inr for s in r_igi_fare.segments], [Decimal("11.00"), Decimal("64.00")])
        self.assertEqual(r_igi_fare.total_fare_inr, Decimal("75.00"))

        # Combined Tughlakabad Station (137) -> Dhaula Kuan (156) -> IGI Airport (154)
        tkd_to_igi = _make_route(
            (
                RouteLeg(EdgeType.TRACK, "137", "Tughlakabad Station", "181", "Durgabai Deshmukh South Campus", "N137", "N181", "DMRC_PINK", "Pink", "DMRC", 10, 1500.0, 16000.0, 0.0, True, False, ()),
                RouteLeg(EdgeType.WALK, "181", "Durgabai Deshmukh South Campus", "156", "Dhaula Kuan", "N181", "DMRC_AIRPORT__156", None, None, None, 0, 900.0, 0.0, 1200.0, False, True, ()),
                RouteLeg(EdgeType.TRACK, "156", "Dhaula Kuan", "154", "IGI Airport", "DMRC_AIRPORT__156", "DMRC_AIRPORT__154", "DMRC_AIRPORT", "Orange", "DMRC", 2, 480.0, 9000.0, 0.0, True, False, ()),
            )
        )
        t_igi_fare = calculate_route_fare(rs1, FareRequest(tkd_to_igi, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.TOKEN_QR))
        self.assertEqual(t_igi_fare.status, "CALCULATED")
        self.assertEqual(len(t_igi_fare.segments), 2)
        self.assertEqual([s.final_fare_inr for s in t_igi_fare.segments], [Decimal("43.00"), Decimal("32.00")])
        self.assertEqual(t_igi_fare.total_fare_inr, Decimal("75.00"))

    def test_nmrc_aqua_and_rapid_metro_and_national_holidays(self) -> None:
        ruleset_path = Path(__file__).resolve().parents[1] / "data" / "dmrc_fare_rules_2025.json"
        rs = load_fare_rules_from_json(ruleset_path)

        def make_nmrc_route(stops: int) -> RouteResult:
            return _make_route(
                (
                    RouteLeg(
                        EdgeType.TRACK,
                        "SYNTH_AQ1",
                        "Aqua Origin",
                        "SYNTH_AQ2",
                        "Aqua Dest",
                        "SYNTH_NAQ1",
                        "SYNTH_NAQ2",
                        "NMRC_AQUA",
                        "Aqua",
                        "NMRC",
                        stops,
                        stops * 120.0,
                        stops * 1000.0,
                        0.0,
                        True,
                        False,
                        (),
                    ),
                )
            )

        expected_wd = {
            1: Decimal("10.00"),
            2: Decimal("15.00"),
            3: Decimal("20.00"),
            6: Decimal("20.00"),
            7: Decimal("30.00"),
            9: Decimal("30.00"),
            10: Decimal("40.00"),
            16: Decimal("40.00"),
            17: Decimal("50.00"),
            21: Decimal("50.00"),
        }
        for stops, expected in expected_wd.items():
            res = calculate_route_fare(
                rs, FareRequest(make_nmrc_route(stops), date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.TOKEN_QR)
            )
            self.assertEqual(res.status, "CALCULATED")
            self.assertEqual(res.total_fare_inr, expected, f"NMRC WD {stops} stops")

        # 10% Smart Card / NCMC discount on NMRC
        nmrc_card = calculate_route_fare(
            rs, FareRequest(make_nmrc_route(12), date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.SMART_CARD)
        )
        self.assertEqual(nmrc_card.total_fare_inr, Decimal("36.00"))

        # Sunday & National Holiday slabs (day_type omitted defaults cleanly)
        expected_sun = {
            1: Decimal("10.00"),
            2: Decimal("10.00"),
            3: Decimal("15.00"),
            6: Decimal("15.00"),
            7: Decimal("20.00"),
            9: Decimal("20.00"),
            10: Decimal("30.00"),
            16: Decimal("30.00"),
            17: Decimal("40.00"),
        }
        for holiday in (date(2026, 12, 6), date(2026, 1, 26), date(2026, 8, 15), date(2026, 10, 2)):
            for stops, expected in expected_sun.items():
                res = calculate_route_fare(
                    rs, FareRequest(make_nmrc_route(stops), holiday, None, PaymentMethod.TOKEN_QR)
                )
                self.assertEqual(res.status, "CALCULATED")
                self.assertEqual(res.total_fare_inr, expected, f"NMRC holiday {holiday} {stops} stops")

        # Combined DMRC + Rapid Metro via Sikanderpur
        combined_route = _make_route(
            (
                RouteLeg(
                    EdgeType.TRACK,
                    "SYNTH_Y1",
                    "Hauz Khas",
                    "SYNTH_SK",
                    "Sikanderpur",
                    "SYNTH_NY1",
                    "SYNTH_NSK_DMRC",
                    "DMRC_YELLOW",
                    "Yellow",
                    "DMRC",
                    8,
                    900.0,
                    15000.0,
                    0.0,
                    True,
                    False,
                    (),
                ),
                RouteLeg(
                    EdgeType.INTERCHANGE,
                    "SYNTH_SK",
                    "Sikanderpur",
                    "SYNTH_SK",
                    "Sikanderpur",
                    "SYNTH_NSK_DMRC",
                    "SYNTH_NSK_RAPID",
                    None,
                    None,
                    "DMRC",
                    0,
                    240.0,
                    0.0,
                    120.0,
                    False,
                    True,
                    (),
                ),
                RouteLeg(
                    EdgeType.TRACK,
                    "SYNTH_SK",
                    "Sikanderpur",
                    "SYNTH_CC",
                    "Cyber City",
                    "SYNTH_NSK_RAPID",
                    "SYNTH_NCC",
                    "RAPID_METRO",
                    "Rapid Metro",
                    "RAPID_METRO",
                    3,
                    360.0,
                    3200.0,
                    0.0,
                    True,
                    False,
                    (),
                ),
            )
        )
        combined = calculate_route_fare(
            rs, FareRequest(combined_route, date(2026, 12, 7), DayType.WEEKDAY, PaymentMethod.TOKEN_QR)
        )
        self.assertEqual(combined.status, "CALCULATED")
        self.assertEqual(len(combined.segments), 2)
        self.assertEqual(combined.segments[0].final_fare_inr, Decimal("43.00"))
        self.assertEqual(combined.segments[1].final_fare_inr, Decimal("20.00"))
        self.assertEqual(combined.total_fare_inr, Decimal("63.00"))


if __name__ == "__main__":
    unittest.main()
