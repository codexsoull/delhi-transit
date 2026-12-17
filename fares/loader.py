"""PostgreSQL, JSON, and in-memory loaders with strict fare-rule integrity validation."""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any, Iterable

from graph.loader import DBAPIConnection

from .models import (
    DayType,
    FareRule,
    FareRuleType,
    FareRuleset,
    FareRulesetMetadata,
    InvalidFareRuleError,
)

_PG_RULE_TYPE_MAP: dict[str, FareRuleType] = {
    "distance_slab": FareRuleType.DISTANCE_SLAB,
    "station_count_slab": FareRuleType.STATION_COUNT_SLAB,
    "corridor_flat": FareRuleType.FLAT_FARE,
    "od_override": FareRuleType.CORRIDOR_OVERRIDE,
    "DISTANCE_SLAB": FareRuleType.DISTANCE_SLAB,
    "STATION_COUNT_SLAB": FareRuleType.STATION_COUNT_SLAB,
    "FLAT_FARE": FareRuleType.FLAT_FARE,
    "CORRIDOR_OVERRIDE": FareRuleType.CORRIDOR_OVERRIDE,
}

_PG_DAY_TYPE_MAP: dict[str, DayType] = {
    "weekday": DayType.WEEKDAY,
    "saturday": DayType.WEEKDAY,
    "weekday_sat": DayType.WEEKDAY,
    "sunday": DayType.SUNDAY_HOLIDAY,
    "sunday_holiday": DayType.SUNDAY_HOLIDAY,
    "all_days": DayType.ALL,
    "WEEKDAY": DayType.WEEKDAY,
    "SUNDAY_HOLIDAY": DayType.SUNDAY_HOLIDAY,
    "ALL": DayType.ALL,
}


def _rule_to_canonical_dict(rule: FareRule) -> dict[str, Any]:
    return {
        "rule_id": rule.rule_id,
        "operator_id": rule.operator_id,
        "line_id": rule.line_id,
        "rule_type": rule.rule_type.value,
        "day_type": rule.day_type.value,
        "min_value": str(rule.min_value) if rule.min_value is not None else None,
        "max_value": str(rule.max_value) if rule.max_value is not None else None,
        "base_fare_inr": str(rule.base_fare_inr),
        "smart_card_discount_pct": str(rule.smart_card_discount_pct),
        "off_peak_discount_pct": str(rule.off_peak_discount_pct),
        "valid_from": rule.valid_from.isoformat(),
        "valid_to": rule.valid_to.isoformat() if rule.valid_to is not None else None,
        "currency": rule.currency,
    }


def compute_ruleset_checksum(rules: Iterable[FareRule]) -> str:
    """Computes a deterministic SHA-256 digest over canonically sorted FareRules."""
    ordered = sorted(rules, key=lambda r: r.rule_id)
    payload = json.dumps(
        [_rule_to_canonical_dict(r) for r in ordered],
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


def parse_od_override_pair(rule_id: str) -> tuple[str, str] | None:
    """Extracts a symmetric `(station_a, station_b)` pair from `*_OD__<A>__<B>` rule IDs."""
    marker = "_OD__"
    idx = rule_id.find(marker)
    if idx == -1:
        return None
    parts = rule_id[idx + len(marker) :].split("__")
    if len(parts) != 2 or not parts[0] or not parts[1]:
        return None
    return (parts[0], parts[1])


def _dates_overlap(a: FareRule, b: FareRule) -> bool:
    a_end = a.valid_to or date.max
    b_end = b.valid_to or date.max
    return a.valid_from <= b_end and b.valid_from <= a_end


def _slabs_overlap(a: FareRule, b: FareRule) -> bool:
    """Checks whether two numeric slabs overlap (allowing contiguous half-open boundaries)."""
    if a.min_value is None and b.min_value is None:
        return True
    a_min = a.min_value if a.min_value is not None else Decimal("-Infinity")
    b_min = b.min_value if b.min_value is not None else Decimal("-Infinity")
    a_max = a.max_value if a.max_value is not None else Decimal("Infinity")
    b_max = b.max_value if b.max_value is not None else Decimal("Infinity")

    if a_min == a_max and b_min == b_max:
        return a_min == b_min
    return a_min < b_max and b_min < a_max


def validate_fare_rules(rules: tuple[FareRule, ...]) -> None:
    """Validates numeric bounds, date ranges, uniqueness, and non-overlapping slabs."""
    seen_ids: set[str] = set()
    grouped: dict[tuple[Any, ...], list[FareRule]] = defaultdict(list)

    for rule in rules:
        if not rule.rule_id.strip():
            raise InvalidFareRuleError("FareRule has an empty rule_id.")
        if rule.rule_id in seen_ids:
            raise InvalidFareRuleError(f"Duplicate rule_id detected: '{rule.rule_id}'.")
        seen_ids.add(rule.rule_id)

        if not rule.operator_id.strip():
            raise InvalidFareRuleError(f"FareRule '{rule.rule_id}' is missing operator_id.")
        if rule.base_fare_inr < Decimal("0"):
            raise InvalidFareRuleError(
                f"FareRule '{rule.rule_id}' has negative base_fare_inr ({rule.base_fare_inr})."
            )
        if not (Decimal("0") <= rule.smart_card_discount_pct <= Decimal("100")):
            raise InvalidFareRuleError(
                f"FareRule '{rule.rule_id}' has invalid smart_card_discount_pct ({rule.smart_card_discount_pct})."
            )
        if not (Decimal("0") <= rule.off_peak_discount_pct <= Decimal("100")):
            raise InvalidFareRuleError(
                f"FareRule '{rule.rule_id}' has invalid off_peak_discount_pct ({rule.off_peak_discount_pct})."
            )
        if rule.valid_to is not None and rule.valid_to < rule.valid_from:
            raise InvalidFareRuleError(
                f"FareRule '{rule.rule_id}' has valid_to ({rule.valid_to}) < valid_from ({rule.valid_from})."
            )

        if rule.rule_type in (FareRuleType.DISTANCE_SLAB, FareRuleType.STATION_COUNT_SLAB):
            if rule.min_value is None or rule.min_value < Decimal("0"):
                raise InvalidFareRuleError(
                    f"Slab rule '{rule.rule_id}' requires non-negative min_value."
                )
        if (
            rule.min_value is not None
            and rule.max_value is not None
            and rule.max_value < rule.min_value
        ):
            raise InvalidFareRuleError(
                f"FareRule '{rule.rule_id}' has max_value ({rule.max_value}) < min_value ({rule.min_value})."
            )

        od_pair = (
            parse_od_override_pair(rule.rule_id)
            if rule.rule_type == FareRuleType.CORRIDOR_OVERRIDE
            else None
        )
        pair_key = tuple(sorted(od_pair)) if od_pair is not None else None
        group_key = (rule.operator_id, rule.line_id, rule.rule_type, rule.day_type, pair_key)
        for existing in grouped[group_key]:
            if _dates_overlap(rule, existing) and _slabs_overlap(rule, existing):
                raise InvalidFareRuleError(
                    f"Overlapping fare rules '{existing.rule_id}' and '{rule.rule_id}' "
                    f"for ({rule.operator_id}, {rule.line_id}, {rule.rule_type.value}, {rule.day_type.value})."
                )
        grouped[group_key].append(rule)


def load_fare_rules_from_records(
    *,
    dataset_version_id: str,
    source_name: str,
    rules: Iterable[FareRule],
    verification_status: str = "unverified",
) -> FareRuleset:
    """Validates in-memory FareRule records and returns a checksummed FareRuleset."""
    ordered = tuple(sorted(rules, key=lambda r: r.rule_id))
    validate_fare_rules(ordered)
    checksum = compute_ruleset_checksum(ordered)
    return FareRuleset(
        metadata=FareRulesetMetadata(
            dataset_version_id=dataset_version_id,
            source_name=source_name,
            verification_status=verification_status,
            ruleset_checksum_sha256=checksum,
        ),
        rules=ordered,
    )


def load_fare_rules_from_json(json_path: str | Path) -> FareRuleset:
    """Loads and validates a FareRuleset from a structured JSON file."""
    doc = json.loads(Path(json_path).read_text(encoding="utf-8"))
    meta = doc["metadata"]
    rules = [
        FareRule(
            rule_id=item["rule_id"],
            operator_id=item["operator_id"],
            line_id=item.get("line_id"),
            rule_type=FareRuleType(item["rule_type"]),
            day_type=DayType(item["day_type"]),
            min_value=Decimal(str(item["min_value"])) if item.get("min_value") is not None else None,
            max_value=Decimal(str(item["max_value"])) if item.get("max_value") is not None else None,
            base_fare_inr=Decimal(str(item["base_fare_inr"])),
            smart_card_discount_pct=Decimal(str(item.get("smart_card_discount_pct", "0"))),
            off_peak_discount_pct=Decimal(str(item.get("off_peak_discount_pct", "0"))),
            valid_from=date.fromisoformat(item["valid_from"]),
            valid_to=date.fromisoformat(item["valid_to"]) if item.get("valid_to") else None,
            currency=item.get("currency", "INR"),
        )
        for item in doc["rules"]
    ]
    return load_fare_rules_from_records(
        dataset_version_id=meta["dataset_version_id"],
        source_name=meta["source_name"],
        verification_status=meta.get("verification_status", "unverified"),
        rules=rules,
    )


def load_fare_rules_from_postgres(
    conn: DBAPIConnection,
    dataset_version_id: str,
) -> FareRuleset:
    """Loads fare_rules and dataset_versions provenance from PostgreSQL via DB-API 2.0."""
    with conn.cursor() as cur:
        cur.execute(
            """
            SELECT dv.id::text, ds.code, dv.verification_status
            FROM dataset_versions dv
            JOIN data_sources ds ON ds.id = dv.data_source_id
            WHERE dv.id = %s
            """,
            (dataset_version_id,),
        )
        ver_row = cur.fetchone()
        if ver_row is None:
            raise ValueError(f"dataset_version_id not found: '{dataset_version_id}'")
        resolved_ver_id, source_code, verification_status = ver_row

        cur.execute(
            """
            SELECT
              id::text,
              operator_id::text,
              line_id::text,
              rule_type,
              day_type,
              min_value,
              max_value,
              base_fare_inr,
              discount_percent,
              effective_from,
              effective_to,
              currency_code
            FROM fare_rules
            WHERE dataset_version_id = %s
              AND verification_status <> 'deprecated'
            ORDER BY id::text
            """,
            (dataset_version_id,),
        )
        rules: list[FareRule] = []
        for row in cur.fetchall():
            mapped_type = _PG_RULE_TYPE_MAP.get(row[3])
            mapped_day = _PG_DAY_TYPE_MAP.get(row[4])
            if mapped_type is None or mapped_day is None:
                continue
            rules.append(
                FareRule(
                    rule_id=row[0],
                    operator_id=row[1],
                    line_id=row[2],
                    rule_type=mapped_type,
                    day_type=mapped_day,
                    min_value=Decimal(str(row[5])) if row[5] is not None else None,
                    max_value=Decimal(str(row[6])) if row[6] is not None else None,
                    base_fare_inr=Decimal(str(row[7])),
                    smart_card_discount_pct=Decimal(str(row[8])) if row[8] is not None else Decimal("0"),
                    off_peak_discount_pct=Decimal("0"),
                    valid_from=row[9],
                    valid_to=row[10],
                    currency=row[11] or "INR",
                )
            )

    return load_fare_rules_from_records(
        dataset_version_id=resolved_ver_id,
        source_name=source_code,
        verification_status=verification_status,
        rules=rules,
    )
