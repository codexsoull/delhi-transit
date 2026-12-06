"""Automated unit tests for the static GTFS parser, validator, normalizer, and dry-run importer."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from etl.gtfs.dry_run import run_dry_run_import
from etl.gtfs.parser import parse_gtfs_zip
from etl.tests.fixtures.synthetic_gtfs import (
    VALID_SYNTHETIC_GTFS_FILES,
    build_gtfs_zip,
)


class TestGTFSETLPipeline(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_valid_synthetic_feed_passes_validation_and_normalizes(self) -> None:
        archive = build_gtfs_zip(
            self.tmp_dir / "valid_synth.zip",
            VALID_SYNTHETIC_GTFS_FILES,
        )

        report, preview = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-v1",
            license_reference="Synthetic Test Fixture License",
        )

        self.assertTrue(report.is_valid, report.to_markdown())
        self.assertEqual(report.error_count, 0)
        self.assertEqual(report.warning_count, 0)
        self.assertEqual(report.provenance.verification_status, "unverified")
        self.assertEqual(len(report.provenance.checksum_sha256), 64)

        self.assertEqual(preview.summary_counts["operators"], 1)
        self.assertEqual(preview.summary_counts["metro_lines"], 2)
        self.assertEqual(preview.summary_counts["stations"], 4)
        self.assertEqual(preview.summary_counts["station_line_memberships"], 5)
        self.assertEqual(preview.summary_counts["station_connections"], 3)
        self.assertEqual(preview.summary_counts["interchange_connections"], 1)
        self.assertEqual(
            preview.interchange_connections[0]["gtfs_stop_id"],
            "SYNTH_HUB_02",
        )

    def test_optional_files_absent_handled_gracefully_with_feed_info_warning(self) -> None:
        minimal_files = {
            k: v
            for k, v in VALID_SYNTHETIC_GTFS_FILES.items()
            if k not in ("transfers.txt", "feed_info.txt")
        }
        archive = build_gtfs_zip(self.tmp_dir / "minimal_synth.zip", minimal_files)

        feed = parse_gtfs_zip(archive)
        self.assertNotIn("transfers.txt", feed.present_files)
        self.assertNotIn("shapes.txt", feed.present_files)

        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-minimal",
            license_reference="Synthetic Test Fixture License",
        )
        self.assertTrue(report.is_valid)
        self.assertEqual(report.warning_count, 1)
        self.assertEqual(report.issues[0].code, "MISSING_FEED_INFO")

    def test_detects_duplicate_stop_and_invalid_coordinates(self) -> None:
        broken = dict(VALID_SYNTHETIC_GTFS_FILES)
        broken["stops.txt"] = (
            "stop_id,stop_code,stop_name,stop_lat,stop_lon\n"
            "SYNTH_ST_01,S01,Synthetic West Station,0.0,0.0\n"
            "SYNTH_ST_01,S01B,Duplicate Stop,28.615000,77.210000\n"
            "SYNTH_HUB_02,S02,Synthetic Central Hub,95.0,77.210000\n"
            "SYNTH_ST_03,S03,Synthetic East Station,28.620000,77.220000\n"
            "SYNTH_ST_04,S04,Synthetic North Station,12.971600,77.594600\n"
        )
        archive = build_gtfs_zip(self.tmp_dir / "bad_stops.zip", broken)

        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-bad-stops",
            license_reference="Synthetic Test Fixture License",
        )
        codes = {issue.code for issue in report.issues}
        self.assertFalse(report.is_valid)
        self.assertIn("DUPLICATE_STOP_ID", codes)
        self.assertIn("INVALID_COORDINATES", codes)
        self.assertIn("COORDINATES_OUT_OF_NCR_BOUNDS", codes)

    def test_detects_broken_foreign_keys_sequences_and_times(self) -> None:
        broken = dict(VALID_SYNTHETIC_GTFS_FILES)
        broken["trips.txt"] = (
            "route_id,service_id,trip_id\n"
            "UNKNOWN_ROUTE,UNKNOWN_SERVICE,SYNTH_TRIP_1\n"
        )
        broken["stop_times.txt"] = (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "SYNTH_TRIP_1,06:10:00,06:05:00,SYNTH_ST_01,2\n"
            "SYNTH_TRIP_1,06:08:00,06:08:00,UNKNOWN_STOP,1\n"
            "MISSING_TRIP,99:99:99,06:12:00,SYNTH_ST_03,3\n"
        )
        archive = build_gtfs_zip(self.tmp_dir / "bad_refs.zip", broken)

        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-bad-refs",
            license_reference="Synthetic Test Fixture License",
        )
        codes = {issue.code for issue in report.issues}
        self.assertFalse(report.is_valid)
        self.assertIn("INVALID_ROUTE_REFERENCE", codes)
        self.assertIn("INVALID_SERVICE_REFERENCE", codes)
        self.assertIn("INVALID_TRIP_REFERENCE", codes)
        self.assertIn("INVALID_STOP_REFERENCE", codes)
        self.assertIn("INVERTED_STOP_TIME", codes)
        self.assertIn("NON_INCREASING_STOP_SEQUENCE", codes)
        self.assertIn("INVALID_TIME_VALUE", codes)

    def test_detects_inverted_calendar_range_and_missing_required_columns(self) -> None:
        broken = dict(VALID_SYNTHETIC_GTFS_FILES)
        broken["calendar.txt"] = (
            "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n"
            "SYNTH_WKDAY,1,1,1,1,1,1,2,20261231,20260101\n"
        )
        broken["routes.txt"] = "route_id,route_long_name\nSYNTH_L1,Missing Type\n"
        archive = build_gtfs_zip(self.tmp_dir / "bad_cal.zip", broken)

        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-bad-cal",
            license_reference="Synthetic Test Fixture License",
        )
        codes = {issue.code for issue in report.issues}
        self.assertFalse(report.is_valid)
        self.assertIn("MISSING_REQUIRED_COLUMNS", codes)
        self.assertIn("INVALID_CALENDAR_FLAG", codes)
        self.assertIn("INVERTED_CALENDAR_RANGE", codes)

    def test_markdown_report_contains_provenance_and_findings(self) -> None:
        archive = build_gtfs_zip(
            self.tmp_dir / "md_synth.zip",
            VALID_SYNTHETIC_GTFS_FILES,
        )
        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-md",
            license_reference="Synthetic Test Fixture License",
        )
        markdown = report.to_markdown()
        self.assertIn("SYNTH_TEST_SOURCE", markdown)
        self.assertIn("synth-md", markdown)
        self.assertIn("unverified", markdown)
        self.assertIn("PASS (Zero Errors)", markdown)

    def test_post_midnight_service_day_times_and_non_consecutive_sequences(self) -> None:
        late_night = dict(VALID_SYNTHETIC_GTFS_FILES)
        late_night["stop_times.txt"] = (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "SYNTH_TRIP_1,23:55:00,23:55:30,SYNTH_ST_01,10\n"
            "SYNTH_TRIP_1,24:05:00,24:05:30,SYNTH_HUB_02,25\n"
            "SYNTH_TRIP_1,25:35:00,25:35:00,SYNTH_ST_03,40\n"
            "SYNTH_TRIP_2,25:35:00,25:36:00,SYNTH_HUB_02,5\n"
            "SYNTH_TRIP_2,25:42:00,25:42:00,SYNTH_ST_04,15\n"
        )
        archive = build_gtfs_zip(self.tmp_dir / "late_night_synth.zip", late_night)

        report, preview = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-post-midnight",
            license_reference="Synthetic Test Fixture License",
        )
        self.assertTrue(report.is_valid, report.to_markdown())
        self.assertEqual(report.error_count, 0)
        self.assertEqual(preview.summary_counts["station_connections"], 3)

    def test_post_midnight_backward_time_rejected(self) -> None:
        broken = dict(VALID_SYNTHETIC_GTFS_FILES)
        broken["stop_times.txt"] = (
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "SYNTH_TRIP_1,25:40:00,25:40:30,SYNTH_ST_01,10\n"
            "SYNTH_TRIP_1,25:35:00,25:35:00,SYNTH_HUB_02,20\n"
        )
        archive = build_gtfs_zip(self.tmp_dir / "late_backward.zip", broken)

        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-late-backward",
            license_reference="Synthetic Test Fixture License",
        )
        codes = {issue.code for issue in report.issues}
        self.assertFalse(report.is_valid)
        self.assertIn("BACKWARD_TRIP_TIME", codes)

    def test_calendar_dates_only_service_calendar_supported(self) -> None:
        cal_dates_only = {
            k: v for k, v in VALID_SYNTHETIC_GTFS_FILES.items() if k != "calendar.txt"
        }
        cal_dates_only["calendar_dates.txt"] = (
            "service_id,date,exception_type\n"
            "SYNTH_WKDAY,20261206,1\n"
            "SYNTH_WKDAY,20261207,1\n"
        )
        archive = build_gtfs_zip(self.tmp_dir / "cal_dates_only.zip", cal_dates_only)

        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-cal-dates-only",
            license_reference="Synthetic Test Fixture License",
        )
        self.assertTrue(report.is_valid, report.to_markdown())
        self.assertEqual(report.warning_count, 0)

    def test_conditional_feed_info_required_when_translations_present(self) -> None:
        with_translations = {
            k: v for k, v in VALID_SYNTHETIC_GTFS_FILES.items() if k != "feed_info.txt"
        }
        with_translations["translations.txt"] = (
            "table_name,field_name,language,translation,record_id\n"
            "stops,stop_name,hi,Synthetic Hindi Name,SYNTH_ST_01\n"
        )
        archive = build_gtfs_zip(self.tmp_dir / "translations_no_info.zip", with_translations)

        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-translations",
            license_reference="Synthetic Test Fixture License",
        )
        codes = {issue.code for issue in report.issues}
        self.assertFalse(report.is_valid)
        self.assertIn("MISSING_CONDITIONAL_FEED_INFO", codes)

    def test_feed_info_missing_recommended_metadata_emits_warning(self) -> None:
        minimal_info = dict(VALID_SYNTHETIC_GTFS_FILES)
        minimal_info["feed_info.txt"] = (
            "feed_publisher_name,feed_publisher_url,feed_lang\n"
            "Synthetic Test Publisher,https://example.invalid,en\n"
        )
        archive = build_gtfs_zip(self.tmp_dir / "minimal_feed_info.zip", minimal_info)

        report, _ = run_dry_run_import(
            archive,
            source_id="SYNTH_TEST_SOURCE",
            dataset_version="synth-min-info",
            license_reference="Synthetic Test Fixture License",
        )
        codes = {issue.code for issue in report.issues}
        self.assertTrue(report.is_valid)
        self.assertIn("MISSING_RECOMMENDED_FEED_METADATA", codes)


if __name__ == "__main__":
    unittest.main()
