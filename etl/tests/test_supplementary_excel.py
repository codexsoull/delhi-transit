"""Synthetic unit tests for Milestone 11B supplementary Excel ETL & station reconciliation.

Strictly uses synthetic (`SYNTH_*`) workbooks created in `tempfile.TemporaryDirectory`.
Never depends on `etl/raw/` or real DMRC files.
"""

from __future__ import annotations

import tempfile
import unittest
import zipfile
from pathlib import Path

import openpyxl

from etl.supplementary.dry_run import build_dry_run_report, run_supplementary_dry_run
from etl.supplementary.excel_parser import (
    parse_gate_locations_xlsx,
    parse_parking_details_xlsx,
)
from etl.supplementary.models import ReconciliationStatus, SupplementaryParseError
from etl.supplementary.reconciler import (
    CanonicalStationRef,
    StationReconciler,
    normalize_station_name,
    reconcile_station_name,
)


def _write_synth_gate_workbook(path: Path) -> None:
    wb = openpyxl.Workbook()
    ws_stations = wb.active
    ws_stations.title = "stations"
    ws_stations.append(["Line", "Station Code", "Name", "Latitude", "Longitude"])
    ws_stations.append([1, "SYNA", "Synth Alpha Sec. 18", "28.610000N", "77.210000E"])
    ws_stations.append([1, "SYNB", "Synth Beta", "28.620000N", "77.220000E"])

    ws_gates = wb.create_sheet("gates")
    ws_gates.append(
        [
            "Station Code Name",
            "Gate Name",
            "Location",
            "Latitude of Gate",
            "Longitude of Gate",
            "is_accessible",
        ]
    )
    # Valid directional-suffix coordinates
    ws_gates.append(["SYNA", "Gate No. 1", "North Plaza", "28.610500N", "77.210500E", "Y"])
    # Out-of-bounds latitude (outside NCR [28.0, 29.2]) -> error & pair cleared to None
    ws_gates.append(["SYNB", "Gate No. 2", "South Exit", 19.076, 72.8777, "N"])
    # Unknown station code -> parses cleanly, later reconciles as UNMATCHED
    ws_gates.append(["SYN_UNKNOWN", "Gate No. 1", "West Road", None, None, None])
    wb.save(path)


def _write_synth_parking_workbook(path: Path) -> None:
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Sheet1"
    ws.append(
        [
            "station_name",
            "station_code",
            "parking_available",
            "parking_cycle",
            "parking_motorcycle",
            "parking_car",
            "gate_location",
            "toilet",
        ]
    )
    ws.append(["Synth Alpha Sec. 18", "SYNA", 1, 20, 100, 40, "Near Gate 1", 1])
    ws.append(["Synth Beta", "SYNB", 0, 0, 0, 0, None, 1])
    # Blank and ambiguous parking values must stay None (never guessed)
    ws.append(["Synth Gamma", "SYNG", None, None, None, None, None, None])
    ws.append(["Synth Unknown Station", "SYNU", "maybe", None, None, None, None, None])
    wb.save(path)


def _write_synth_gtfs_zip(path: Path) -> None:
    files = {
        "agency.txt": "agency_id,agency_name,agency_url,agency_timezone\nSYNTH_OP,Synth Metro,https://example.org,Asia/Kolkata\n",
        "routes.txt": "route_id,agency_id,route_short_name,route_long_name,route_type\nR1,SYNTH_OP,RED,RED_Synth Line,1\n",
        "stops.txt": (
            "stop_id,stop_name,stop_lat,stop_lon\n"
            "SYNTH_STN_A,Synth Alpha Sector 18,28.6100,77.2100\n"
            "SYNTH_STN_B,Synth Beta,28.6200,77.2200\n"
        ),
        "calendar.txt": "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\nSVC1,1,1,1,1,1,1,1,20260101,20261231\n",
        "trips.txt": "route_id,service_id,trip_id,shape_id\nR1,SVC1,T1,SH1\n",
        "stop_times.txt": (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence,shape_dist_traveled\n"
            "T1,08:00:00,08:00:00,SYNTH_STN_A,1,0\n"
            "T1,08:03:00,08:03:00,SYNTH_STN_B,2,1500\n"
        ),
    }
    with zipfile.ZipFile(path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, content in files.items():
            zf.writestr(name, content)


class TestSupplementaryExcelETL(unittest.TestCase):
    def test_gate_parser_validates_coords_and_missing_headers(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            gate_xlsx = tmp_dir / "synth_gates.xlsx"
            _write_synth_gate_workbook(gate_xlsx)

            result = parse_gate_locations_xlsx(gate_xlsx)
            self.assertEqual(result.sheet_names, ("stations", "gates"))
            self.assertEqual(result.total_rows_scanned, 3)
            self.assertEqual(len(result.rows), 3)
            self.assertEqual(len(result.sha256), 64)

            # Row 1 resolved SYNA -> "Synth Alpha Sec. 18" with parsed directional coords
            row1 = result.rows[0]
            self.assertEqual(row1.raw_station_name, "Synth Alpha Sec. 18")
            self.assertAlmostEqual(row1.latitude or 0.0, 28.6105, places=4)
            self.assertAlmostEqual(row1.longitude or 0.0, 77.2105, places=4)
            self.assertTrue(row1.is_accessible)

            # Row 2 out-of-bounds coords rejected (both lat & lon cleared to None)
            row2 = result.rows[1]
            self.assertIsNone(row2.latitude)
            self.assertIsNone(row2.longitude)
            error_codes = {e.code for e in result.errors}
            self.assertIn("COORDINATE_OUT_OF_NCR_BOUNDS", error_codes)

            # Missing required column must raise SupplementaryParseError
            bad_xlsx = tmp_dir / "bad_gates.xlsx"
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.append(["unrelated_col_1", "unrelated_col_2"])
            ws.append(["x", "y"])
            wb.save(bad_xlsx)
            with self.assertRaises(SupplementaryParseError):
                parse_gate_locations_xlsx(bad_xlsx)

    def test_parking_parser_handles_booleans_blanks_and_ambiguous_values(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            parking_xlsx = Path(tmp) / "synth_parking.xlsx"
            _write_synth_parking_workbook(parking_xlsx)

            result = parse_parking_details_xlsx(parking_xlsx)
            self.assertEqual(result.total_rows_scanned, 4)
            self.assertEqual(len(result.rows), 4)
            self.assertEqual(len(result.errors), 0)

            self.assertTrue(result.rows[0].has_parking)
            self.assertIn("Near Gate 1", result.rows[0].parking_details or "")
            self.assertIn("car:40", result.rows[0].parking_details or "")
            self.assertFalse(result.rows[1].has_parking)
            self.assertIsNone(result.rows[2].has_parking)
            self.assertIsNone(result.rows[3].has_parking)
            self.assertEqual(len(result.warnings), 1)
            self.assertEqual(result.warnings[0].code, "AMBIGUOUS_BOOLEAN_VALUE")

    def test_reconciler_enforces_matched_ambiguous_and_unmatched(self) -> None:
        self.assertEqual(normalize_station_name("Synth Alpha Sec. 18"), "synth alpha sector 18")

        canonical = (
            CanonicalStationRef("SYNTH_STN_A", "Synth Alpha Sector 18", "SYNTH_OP"),
            CanonicalStationRef("SYNTH_STN_DUP_1", "Synth Twin Hub", "SYNTH_OP"),
            CanonicalStationRef("SYNTH_STN_DUP_2", "Synth Twin Hub", "SYNTH_OP_2"),
        )
        reconciler = StationReconciler(canonical)

        status_m, ref_m, _ = reconciler.reconcile_name("Synth Alpha Sec. 18")
        self.assertEqual(status_m, ReconciliationStatus.MATCHED)
        self.assertEqual(ref_m.station_id if ref_m else None, "SYNTH_STN_A")

        status_a, ref_a, note_a = reconciler.reconcile_name("Synth Twin Hub")
        self.assertEqual(status_a, ReconciliationStatus.AMBIGUOUS)
        self.assertIsNone(ref_a)
        self.assertIn("SYNTH_STN_DUP_1", note_a or "")

        status_u, ref_u, _ = reconcile_station_name("Synth Missing Phase IV", canonical)
        self.assertEqual(status_u, ReconciliationStatus.UNMATCHED)
        self.assertIsNone(ref_u)

    def test_end_to_end_synthetic_dry_run_report(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            gtfs_zip = tmp_dir / "synth_gtfs.zip"
            gate_xlsx = tmp_dir / "synth_gates.xlsx"
            parking_xlsx = tmp_dir / "synth_parking.xlsx"
            _write_synth_gtfs_zip(gtfs_zip)
            _write_synth_gate_workbook(gate_xlsx)
            _write_synth_parking_workbook(parking_xlsx)

            summary = run_supplementary_dry_run(
                gtfs_path=gtfs_zip,
                gates_xlsx_path=gate_xlsx,
                parking_xlsx_path=parking_xlsx,
                include_operators=("DMRC", "SYNTH_OP"),
            )
            self.assertEqual(summary["canonical_station_count"], 2)
            reports = summary["reports"]
            self.assertIn("station_gates", reports)
            self.assertIn("station_facilities", reports)

            gate_rep = reports["station_gates"]
            self.assertEqual(gate_rep["matched_count"], 2)
            self.assertEqual(gate_rep["ambiguous_count"], 0)
            self.assertEqual(gate_rep["unmatched_count"], 1)
            self.assertEqual(gate_rep["distinct_unmatched_names"], ("SYN_UNKNOWN",))

            parking_rep = reports["station_facilities"]
            self.assertEqual(parking_rep["matched_count"], 2)
            self.assertEqual(parking_rep["ambiguous_count"], 0)
            self.assertEqual(parking_rep["unmatched_count"], 2)

            # Verify build_dry_run_report determinism directly
            gate_parsed = parse_gate_locations_xlsx(gate_xlsx)
            canonical = (
                CanonicalStationRef("SYNTH_STN_A", "Synth Alpha Sector 18", "SYNTH_OP"),
                CanonicalStationRef("SYNTH_STN_B", "Synth Beta", "SYNTH_OP"),
            )
            reconciled = StationReconciler(canonical).reconcile_records(
                gate_parsed.rows, lambda r: r.raw_station_name
            )
            rep1 = build_dry_run_report(
                dataset_kind="station_gates",
                parse_result=gate_parsed,
                reconciled=reconciled,
                get_raw_name=lambda r: r.raw_station_name,
            )
            self.assertEqual(rep1.matched_count, 2)
            self.assertEqual(rep1.unmatched_count, 1)


if __name__ == "__main__":
    unittest.main()
