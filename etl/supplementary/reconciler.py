"""Deterministic zero-guess station name reconciliation against canonical GTFS stations."""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from typing import TYPE_CHECKING, Callable, Iterable, Sequence, TypeVar

from .models import ReconciledRecord, ReconciliationStatus

if TYPE_CHECKING:
    from etl.overlays.models import StationAliasOverlay

T = TypeVar("T")

# Explicit, documented whole-word abbreviation standardizations (no fuzzy guessing)
ABBREVIATION_EXPANSIONS: dict[str, str] = {
    "sec": "sector",
    "stn": "station",
    "rd": "road",
    "mkt": "market",
    "hosp": "hospital",
    "ctrl": "central",
    "extn": "extension",
    "jn": "junction",
}


@dataclass(frozen=True)
class CanonicalStationRef:
    """Canonical physical station reference extracted from `dmrc_adapter.py` / `TransitGraph`."""

    station_id: str
    station_name: str
    operator_id: str


def normalize_station_name(raw_name: str) -> str:
    """Deterministically normalizes a station name for strict reconciliation.

    Rules:
    1. Lowercase and replace '&' with ' and '.
    2. Replace punctuation (periods, hyphens, slashes, commas, brackets) with spaces.
    3. Collapse whitespace and apply explicit whole-word `ABBREVIATION_EXPANSIONS`.
    """
    text = raw_name.strip().lower().replace("&", " and ")
    text = re.sub(r"[^a-z0-9]+", " ", text)
    tokens = [
        ABBREVIATION_EXPANSIONS.get(token, token)
        for token in text.split()
        if token
    ]
    return " ".join(tokens)


class StationReconciler:
    """Reconciles supplementary station names strictly against canonical stations.

    Zero-guess guardrail:
    - Unique normalized match -> `MATCHED`
    - Multiple canonical stations sharing the normalized name -> `AMBIGUOUS`
    - Zero matches -> `UNMATCHED` (never invents stations or merges by GPS proximity)
    """

    def __init__(
        self,
        canonical_stations: Iterable[CanonicalStationRef],
        *,
        alias_overlay: StationAliasOverlay | None = None,
    ) -> None:
        index: dict[str, list[CanonicalStationRef]] = defaultdict(list)
        by_id: dict[str, CanonicalStationRef] = {}
        for ref in canonical_stations:
            if ref.station_id in by_id:
                continue
            by_id[ref.station_id] = ref
            norm = normalize_station_name(ref.station_name)
            if norm:
                index[norm].append(ref)

        self._by_id: dict[str, CanonicalStationRef] = by_id
        self._by_normalized_name: dict[str, tuple[CanonicalStationRef, ...]] = {
            key: tuple(sorted(refs, key=lambda r: r.station_id))
            for key, refs in index.items()
        }
        self._alias_by_normalized_name: dict[str, str] = {}
        if alias_overlay is not None:
            for entry in alias_overlay.entries:
                norm_alias = normalize_station_name(entry.raw_alias)
                if norm_alias:
                    self._alias_by_normalized_name[norm_alias] = entry.canonical_station_id

    def reconcile_name(
        self,
        raw_name: str,
    ) -> tuple[ReconciliationStatus, CanonicalStationRef | None, str | None]:
        norm = normalize_station_name(raw_name)
        if not norm:
            return (
                ReconciliationStatus.UNMATCHED,
                None,
                "Raw station name normalized to empty string.",
            )

        matches = self._by_normalized_name.get(norm, ())
        if len(matches) == 1:
            return (ReconciliationStatus.MATCHED, matches[0], None)

        if len(matches) > 1:
            ids = ", ".join(m.station_id for m in matches)
            return (
                ReconciliationStatus.AMBIGUOUS,
                None,
                f"Normalized name '{norm}' matches multiple canonical stations: [{ids}].",
            )

        # Deterministic audited alias lookup (never guesses or merges by proximity)
        alias_target_id = self._alias_by_normalized_name.get(norm)
        if alias_target_id is not None:
            alias_ref = self._by_id.get(alias_target_id)
            if alias_ref is not None:
                return (
                    ReconciliationStatus.MATCHED,
                    alias_ref,
                    "matched_via_audited_alias",
                )
            return (
                ReconciliationStatus.UNMATCHED,
                None,
                f"Audited alias '{norm}' references unknown canonical station_id '{alias_target_id}'.",
            )

        return (
            ReconciliationStatus.UNMATCHED,
            None,
            f"No canonical station matches normalized name '{norm}'.",
        )

    def reconcile_records(
        self,
        records: Sequence[T],
        get_raw_name: Callable[[T], str],
    ) -> tuple[ReconciledRecord[T], ...]:
        results: list[ReconciledRecord[T]] = []
        for item in records:
            raw_name = get_raw_name(item)
            status, ref, note = self.reconcile_name(raw_name)
            results.append(
                ReconciledRecord(
                    record=item,
                    status=status,
                    matched_station_id=ref.station_id if ref else None,
                    matched_station_name=ref.station_name if ref else None,
                    match_note=note,
                )
            )
        return tuple(results)


def reconcile_station_name(
    raw_name: str,
    canonical_stations: Iterable[CanonicalStationRef],
) -> tuple[ReconciliationStatus, CanonicalStationRef | None, str | None]:
    """Convenience function reconciling a single raw station name against canonical stations."""
    return StationReconciler(canonical_stations).reconcile_name(raw_name)
