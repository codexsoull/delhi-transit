"""Deterministic station hub merger for SQLite schema 1.5.0.

Merges (in strict precedence order):
  1. Curated verified hub seed (`etl/data/curated_station_hubs.json`) — `VERIFIED`
  2. Official DMRC parking & toilet rows (`dmrc_supplementary_15.json`) — `DMRC_OFFICIAL`
  3. Existing OSM-derived `station_amenities_retail.json` + optional bulk
     `etl/raw/osm_amenities_cache.json` — `OSM_DERIVED` (strictly `zone='UNKNOWN'`)

Guarantees:
- Curated `VERIFIED` rows ALWAYS win for the same `(station_id, category)` or
  `(station_id, landmark_id)`.
- Every legacy `has_parking`, `parking_details`, and `raw_attributes_json` is
  preserved verbatim on the station's `PARKING` row.
- No `OSM_DERIVED` row can EVER carry a `PAID`, `UNPAID`, or `BOTH` zone.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Sequence

from snapshots.models import (
    SnapshotAmenityRecord,
    SnapshotFacilityItemRecord,
    SnapshotFacilityRecord,
    SnapshotFoodRetailRecord,
    SnapshotLandmarkRecord,
    SnapshotStationLandmarkLinkRecord,
)

_ALLOWED_FAC_ZONES = frozenset({"PAID", "UNPAID", "BOTH", "EXTERNAL", "UNKNOWN"})
_ALLOWED_FOOD_ZONES = frozenset({"PAID", "UNPAID", "BOTH", "UNKNOWN"})
_ALLOWED_LINK_TYPES = frozenset({"DIRECT_CONCOURSE", "SKYWALK", "BASEMENT_LINK", "SHORT_WALK", "LAST_MILE"})
_ALLOWED_FAC_CATS = frozenset(
    {
        "LIFT",
        "ESCALATOR",
        "ATM",
        "WASHROOM",
        "PARKING",
        "WATER",
        "LOCKER",
        "FIRST_AID",
        "FEEDING_ROOM",
        "WHEELCHAIR",
        "EV_CHARGING",
        "SKYWALK_TRAVELATOR",
    }
)
_ALLOWED_FOOD_TYPES = frozenset(
    {"FOOD_COURT", "CAFE", "QUICK_BITES", "KIOSK", "CONVENIENCE", "PHARMACY", "RETAIL"}
)
_ALLOWED_LM_CATS = frozenset(
    {
        "MALL",
        "MARKET",
        "HOSPITAL",
        "COLLEGE",
        "OFFICE_HUB",
        "MONUMENT",
        "RAILWAY",
        "AIRPORT",
        "BUS_TERMINAL",
        "STADIUM",
        "GOVERNMENT",
        "PARK",
        "RELIGIOUS",
        "HOTEL_HUB",
    }
)

_CATEGORY_PRIORITY = {
    "LIFT": "Lift / Elevator",
    "ESCALATOR": "Escalators",
    "ATM": "ATMs",
    "WASHROOM": "Washrooms",
    "PARKING": "Parking",
    "WATER": "Drinking Water",
    "LOCKER": "Lockers",
    "FIRST_AID": "First Aid",
    "FEEDING_ROOM": "Feeding Room",
    "WHEELCHAIR": "Wheelchair Assistance",
    "EV_CHARGING": "EV Charging",
    "SKYWALK_TRAVELATOR": "Skywalk / Travelator",
}


def _safe_str(value: Any) -> str | None:
    if value is None:
        return None
    s = str(value).strip()
    return s if s else None


def _parse_dmrc_toilet_flag(raw_json: str | None) -> bool | None:
    if not raw_json:
        return None
    try:
        parsed = json.loads(raw_json)
    except (json.JSONDecodeError, TypeError):
        return None
    val = str(parsed.get("toilet", "")).strip().lower()
    if val in ("1", "true", "yes"):
        return True
    if val in ("0", "false", "no"):
        return False
    return None


def _parse_dmrc_gate_location(raw_json: str | None) -> str | None:
    if not raw_json:
        return None
    try:
        parsed = json.loads(raw_json)
    except (json.JSONDecodeError, TypeError):
        return None
    val = str(parsed.get("gate_location", "")).strip()
    if not val or val.lower() in ("0", "na", "n/a", "nil", "none"):
        return None
    return val


def merge_station_hub_records(
    *,
    known_stations: set[str],
    legacy_facilities: Sequence[SnapshotFacilityRecord] = (),
    legacy_amenities: Sequence[SnapshotAmenityRecord] = (),
    curated_hubs_path: Path | str | None = None,
    osm_cache_path: Path | str | None = None,
) -> tuple[
    tuple[SnapshotFacilityItemRecord, ...],
    tuple[SnapshotFoodRetailRecord, ...],
    tuple[SnapshotLandmarkRecord, ...],
    tuple[SnapshotStationLandmarkLinkRecord, ...],
]:
    """Merges curated, DMRC official, and OSM-derived station hub records deterministically."""
    legacy_fac_by_station = {f.station_id: f for f in legacy_facilities if f.station_id in known_stations}

    # Keyed by (station_id, category) so curated always beats DMRC/OSM for the same category.
    fac_by_key: dict[tuple[str, str], SnapshotFacilityItemRecord] = {}
    food_by_id: dict[str, SnapshotFoodRetailRecord] = {}
    food_station_types: set[tuple[str, str]] = set()
    landmarks_by_id: dict[str, SnapshotLandmarkRecord] = {}
    links_by_key: dict[tuple[str, str], SnapshotStationLandmarkLinkRecord] = {}
    # Also track (station_id, lowercase_name) to avoid duplicate OSM landmarks beside curated ones
    linked_names_by_station: dict[str, set[str]] = {}

    def _register_landmark_link(
        lm: SnapshotLandmarkRecord, lk: SnapshotStationLandmarkLinkRecord, *, overwrite: bool
    ) -> None:
        if lk.station_id not in known_stations:
            return
        key = (lk.station_id, lk.landmark_id)
        norm_name = " ".join(lm.name.lower().split())
        if not overwrite:
            if key in links_by_key:
                return
            if norm_name in linked_names_by_station.get(lk.station_id, set()):
                return
            # Substring deduplication for curated hubs (e.g. "Pacific Mall" vs "Pacific Mall Tagore Garden")
            existing_names = linked_names_by_station.get(lk.station_id, set())
            if any(norm_name in en or en in norm_name for en in existing_names if len(en) >= 6):
                return
        if lm.landmark_id not in landmarks_by_id or overwrite:
            landmarks_by_id[lm.landmark_id] = lm
        links_by_key[key] = lk
        linked_names_by_station.setdefault(lk.station_id, set()).add(norm_name)

    # 1. Seed DMRC OFFICIAL parking & toilet rows (always preserves legacy raw_attributes_json).
    for sid, lf in sorted(legacy_fac_by_station.items()):
        gate_loc = _parse_dmrc_gate_location(lf.raw_attributes_json)
        avail = (
            "AVAILABLE"
            if lf.has_parking is True
            else ("UNAVAILABLE" if lf.has_parking is False else "UNKNOWN")
        )
        fac_by_key[(sid, "PARKING")] = SnapshotFacilityItemRecord(
            facility_id=f"FAC__{sid}__PARKING",
            station_id=sid,
            category="PARKING",
            title="Parking",
            availability_status=avail,
            zone="EXTERNAL" if lf.has_parking is True else "UNKNOWN",
            level="STREET" if lf.has_parking is True else None,
            nearest_gate_code=gate_loc,
            quantity=None,
            is_accessible=None,
            details=lf.parking_details,
            metadata_json=lf.raw_attributes_json,
            verification_level="DMRC_OFFICIAL",
            has_parking=lf.has_parking,
            parking_details=lf.parking_details,
            raw_attributes_json=lf.raw_attributes_json,
        )
        toilet_flag = _parse_dmrc_toilet_flag(lf.raw_attributes_json)
        if toilet_flag is True:
            fac_by_key[(sid, "WASHROOM")] = SnapshotFacilityItemRecord(
                facility_id=f"FAC__{sid}__WASHROOM",
                station_id=sid,
                category="WASHROOM",
                title="Washrooms",
                availability_status="AVAILABLE",
                zone="UNKNOWN",
                level="CONCOURSE",
                verification_level="DMRC_OFFICIAL",
            )

    # 2. Apply CURATED VERIFIED hubs (overrides DMRC/OSM for same key while preserving legacy JSON on PARKING).
    if curated_hubs_path is not None and Path(curated_hubs_path).is_file():
        curated = json.loads(Path(curated_hubs_path).read_text(encoding="utf-8"))
        updated_at = _safe_str(curated.get("updated_at"))
        curated_lm_map: dict[str, SnapshotLandmarkRecord] = {}
        for lm_raw in curated.get("landmarks", []):
            lm_id = str(lm_raw["landmark_id"]).strip()
            cat = str(lm_raw.get("category", "MALL")).strip().upper()
            if cat not in _ALLOWED_LM_CATS:
                continue
            curated_lm_map[lm_id] = SnapshotLandmarkRecord(
                landmark_id=lm_id,
                name=str(lm_raw["name"]).strip(),
                aliases_text=str(lm_raw.get("aliases_text", "")).strip(),
                category=cat,
                locality=_safe_str(lm_raw.get("locality")),
                lat=float(lm_raw["lat"]) if lm_raw.get("lat") is not None else None,
                lng=float(lm_raw["lng"]) if lm_raw.get("lng") is not None else None,
                popularity_score=max(1, min(100, int(lm_raw.get("popularity_score", 70)))),
                external_maps_query=_safe_str(lm_raw.get("external_maps_query")),
                verification_level="VERIFIED",
            )

        for st_block in curated.get("stations", []):
            sid = str(st_block["station_id"]).strip()
            if sid not in known_stations:
                continue
            lf = legacy_fac_by_station.get(sid)
            for f_raw in st_block.get("facilities", []):
                cat = str(f_raw.get("category", "")).strip().upper()
                if cat not in _ALLOWED_FAC_CATS:
                    continue
                zone = str(f_raw.get("zone", "UNKNOWN")).strip().upper()
                if zone not in _ALLOWED_FAC_ZONES:
                    zone = "UNKNOWN"
                level = _safe_str(f_raw.get("level"))
                if level is not None:
                    level = level.upper()
                    if level not in ("STREET", "CONCOURSE", "PLATFORM", "MULTI"):
                        level = None
                preserve_legacy = cat == "PARKING" and lf is not None
                fac_by_key[(sid, cat)] = SnapshotFacilityItemRecord(
                    facility_id=f"CUR_FAC__{sid}__{cat}",
                    station_id=sid,
                    category=cat,
                    title=_safe_str(f_raw.get("title")) or _CATEGORY_PRIORITY[cat],
                    availability_status=str(f_raw.get("availability_status", "AVAILABLE")).strip().upper(),
                    zone=zone,
                    level=level,
                    nearest_gate_code=_safe_str(f_raw.get("nearest_gate_code")),
                    quantity=int(f_raw["quantity"]) if f_raw.get("quantity") is not None else None,
                    is_accessible=(
                        bool(f_raw["is_accessible"]) if f_raw.get("is_accessible") is not None else None
                    ),
                    details=_safe_str(f_raw.get("details")) or (lf.parking_details if preserve_legacy else None),
                    metadata_json=(
                        json.dumps(f_raw["metadata"])
                        if isinstance(f_raw.get("metadata"), dict)
                        else (lf.raw_attributes_json if preserve_legacy else None)
                    ),
                    verification_level="VERIFIED",
                    has_parking=lf.has_parking if preserve_legacy else None,
                    parking_details=lf.parking_details if preserve_legacy else None,
                    raw_attributes_json=lf.raw_attributes_json if preserve_legacy else None,
                )

            for v_raw in st_block.get("food_retail", []):
                vtype = str(v_raw.get("venue_type", "QUICK_BITES")).strip().upper()
                if vtype not in _ALLOWED_FOOD_TYPES:
                    continue
                zone = str(v_raw.get("zone", "UNKNOWN")).strip().upper()
                if zone not in _ALLOWED_FOOD_ZONES:
                    zone = "UNKNOWN"
                vid = str(v_raw["venue_id"]).strip()
                food_by_id[vid] = SnapshotFoodRetailRecord(
                    venue_id=vid,
                    station_id=sid,
                    name=str(v_raw["name"]).strip(),
                    venue_type=vtype,
                    zone=zone,
                    level=_safe_str(v_raw.get("level")),
                    nearest_gate_code=_safe_str(v_raw.get("nearest_gate_code")),
                    summary=_safe_str(v_raw.get("summary")),
                    opening_hours=_safe_str(v_raw.get("opening_hours")),
                    verification_level="VERIFIED",
                    updated_at=updated_at,
                )
                food_station_types.add((sid, vtype))

            for lk_raw in st_block.get("landmark_links", []):
                lm_id = str(lk_raw["landmark_id"]).strip()
                lm = curated_lm_map.get(lm_id)
                if lm is None:
                    continue
                ltype = str(lk_raw.get("link_type", "SHORT_WALK")).strip().upper()
                if ltype not in _ALLOWED_LINK_TYPES:
                    ltype = "SHORT_WALK"
                lk = SnapshotStationLandmarkLinkRecord(
                    station_id=sid,
                    landmark_id=lm_id,
                    link_type=ltype,
                    recommended_gate_code=_safe_str(lk_raw.get("recommended_gate_code")),
                    walk_distance_m=(
                        int(lk_raw["walk_distance_m"])
                        if lk_raw.get("walk_distance_m") is not None
                        else None
                    ),
                    walk_time_min=(
                        int(lk_raw["walk_time_min"])
                        if lk_raw.get("walk_time_min") is not None
                        else None
                    ),
                    wayfinding_note=_safe_str(lk_raw.get("wayfinding_note")),
                    is_primary_station=bool(lk_raw.get("is_primary_station", False)),
                    display_order=int(lk_raw.get("display_order", 10)),
                )
                _register_landmark_link(lm, lk, overwrite=True)

    # 3. Map legacy OSM-derived `station_amenities` rows (strictly `zone='UNKNOWN'`, never overrides curated/DMRC).
    # Never copy OSM/ODbL attribution strings into user-facing `details`, `summary`, or `wayfinding_note` columns.
    for am in sorted(legacy_amenities, key=lambda a: a.station_id):
        sid = am.station_id
        if sid not in known_stations:
            continue
        for flag, cat in (
            (am.has_lift, "LIFT"),
            (am.has_atm, "ATM"),
            (am.has_washroom, "WASHROOM"),
        ):
            if flag is True and (sid, cat) not in fac_by_key:
                fac_by_key[(sid, cat)] = SnapshotFacilityItemRecord(
                    facility_id=f"AM_FAC__{sid}__{cat}",
                    station_id=sid,
                    category=cat,
                    title=_CATEGORY_PRIORITY[cat],
                    availability_status="AVAILABLE",
                    zone="UNKNOWN",
                    is_accessible=True if cat == "LIFT" else None,
                    details=None,
                    verification_level="OSM_DERIVED",
                )
        # Only emit a retail row when a real named hub exists — never synthesize generic fallback cards.
        if am.retail_hub_name:
            hub_name = am.retail_hub_name.strip()
            norm = " ".join(hub_name.lower().split())
            if am.has_food_court is True and (sid, "FOOD_COURT") not in food_station_types:
                vid = f"AM_FR__{sid}__FOOD_COURT"
                food_by_id[vid] = SnapshotFoodRetailRecord(
                    venue_id=vid,
                    station_id=sid,
                    name=hub_name,
                    venue_type="FOOD_COURT",
                    zone="UNKNOWN",
                    summary=None,
                    verification_level="OSM_DERIVED",
                    updated_at=am.last_verified_date,
                )
                food_station_types.add((sid, "FOOD_COURT"))
            elif (
                am.has_snack_shops is True
                and (sid, "QUICK_BITES") not in food_station_types
                and (sid, "FOOD_COURT") not in food_station_types
            ):
                vid = f"AM_FR__{sid}__RETAIL"
                food_by_id[vid] = SnapshotFoodRetailRecord(
                    venue_id=vid,
                    station_id=sid,
                    name=hub_name,
                    venue_type="RETAIL",
                    zone="UNKNOWN",
                    summary=None,
                    verification_level="OSM_DERIVED",
                    updated_at=am.last_verified_date,
                )
                food_station_types.add((sid, "RETAIL"))

            if norm in ("concourse food court", "food court", "metro food court"):
                continue
            lm_id = f"AM_LM__{sid}"
            if norm and not any(
                norm in en or en in norm for en in linked_names_by_station.get(sid, set()) if len(en) >= 5
            ):
                lm = SnapshotLandmarkRecord(
                    landmark_id=lm_id,
                    name=hub_name,
                    aliases_text="",
                    category="MALL",
                    locality=None,
                    lat=None,
                    lng=None,
                    popularity_score=55,
                    external_maps_query=f"{hub_name} Delhi NCR",
                    verification_level="OSM_DERIVED",
                )
                lk = SnapshotStationLandmarkLinkRecord(
                    station_id=sid,
                    landmark_id=lm_id,
                    link_type="SHORT_WALK",
                    wayfinding_note="Nearby retail & shopping hub",
                    is_primary_station=True,
                    display_order=150,
                )
                _register_landmark_link(lm, lk, overwrite=False)

    # 4. Merge optional bulk Overpass OSM cache (`OSM_DERIVED`, strictly `zone='UNKNOWN'`).
    if osm_cache_path is not None and Path(osm_cache_path).is_file():
        osm_doc = json.loads(Path(osm_cache_path).read_text(encoding="utf-8"))
        for f_raw in osm_doc.get("facilities", []):
            sid = str(f_raw.get("station_id", "")).strip()
            cat = str(f_raw.get("category", "")).strip().upper()
            if sid not in known_stations or cat not in _ALLOWED_FAC_CATS:
                continue
            if (sid, cat) in fac_by_key:
                continue
            fac_by_key[(sid, cat)] = SnapshotFacilityItemRecord(
                facility_id=str(f_raw["facility_id"]),
                station_id=sid,
                category=cat,
                title=_safe_str(f_raw.get("title")) or _CATEGORY_PRIORITY[cat],
                availability_status="AVAILABLE",
                zone="UNKNOWN",
                level=None,
                quantity=int(f_raw["quantity"]) if f_raw.get("quantity") is not None else None,
                is_accessible=True if cat == "LIFT" else None,
                details=_safe_str(f_raw.get("details")),
                verification_level="OSM_DERIVED",
            )

        for v_raw in osm_doc.get("food_retail", []):
            sid = str(v_raw.get("station_id", "")).strip()
            vtype = str(v_raw.get("venue_type", "QUICK_BITES")).strip().upper()
            vid = str(v_raw["venue_id"]).strip()
            if sid not in known_stations or vtype not in _ALLOWED_FOOD_TYPES or vid in food_by_id:
                continue
            # Keep OSM food clutter bounded per station (curated venues are never dropped)
            existing_for_station = sum(1 for v in food_by_id.values() if v.station_id == sid and v.verification_level == "OSM_DERIVED")
            if existing_for_station >= 5:
                continue
            food_by_id[vid] = SnapshotFoodRetailRecord(
                venue_id=vid,
                station_id=sid,
                name=str(v_raw["name"]).strip(),
                venue_type=vtype,
                zone="UNKNOWN",
                level=None,
                nearest_gate_code=None,
                summary=_safe_str(v_raw.get("summary")),
                opening_hours=_safe_str(v_raw.get("opening_hours")),
                verification_level="OSM_DERIVED",
                updated_at=_safe_str(v_raw.get("updated_at")),
            )

        osm_lms: dict[str, SnapshotLandmarkRecord] = {}
        for lm_raw in osm_doc.get("landmarks", []):
            lm_id = str(lm_raw["landmark_id"]).strip()
            cat = str(lm_raw.get("category", "")).strip().upper()
            if cat not in _ALLOWED_LM_CATS:
                continue
            osm_lms[lm_id] = SnapshotLandmarkRecord(
                landmark_id=lm_id,
                name=str(lm_raw["name"]).strip(),
                aliases_text=str(lm_raw.get("aliases_text", "")).strip(),
                category=cat,
                locality=_safe_str(lm_raw.get("locality")),
                lat=float(lm_raw["lat"]) if lm_raw.get("lat") is not None else None,
                lng=float(lm_raw["lng"]) if lm_raw.get("lng") is not None else None,
                popularity_score=max(1, min(100, int(lm_raw.get("popularity_score", 45)))),
                external_maps_query=_safe_str(lm_raw.get("external_maps_query")),
                verification_level="OSM_DERIVED",
            )
        for lk_raw in osm_doc.get("landmark_links", []):
            sid = str(lk_raw.get("station_id", "")).strip()
            lm_id = str(lk_raw.get("landmark_id", "")).strip()
            lm = osm_lms.get(lm_id)
            if lm is None or sid not in known_stations:
                continue
            osm_link_count = sum(
                1 for k in links_by_key if k[0] == sid and k[1].startswith("OSM_LM_")
            )
            if osm_link_count >= 5:
                continue
            lk = SnapshotStationLandmarkLinkRecord(
                station_id=sid,
                landmark_id=lm_id,
                link_type="SHORT_WALK",
                recommended_gate_code=None,
                walk_distance_m=(
                    int(lk_raw["walk_distance_m"]) if lk_raw.get("walk_distance_m") is not None else None
                ),
                walk_time_min=(
                    int(lk_raw["walk_time_min"]) if lk_raw.get("walk_time_min") is not None else None
                ),
                wayfinding_note=_safe_str(lk_raw.get("wayfinding_note")),
                is_primary_station=bool(lk_raw.get("is_primary_station", False)),
                display_order=int(lk_raw.get("display_order", 200)),
            )
            _register_landmark_link(lm, lk, overwrite=False)

    return (
        tuple(sorted(fac_by_key.values(), key=lambda f: f.facility_id)),
        tuple(sorted(food_by_id.values(), key=lambda v: v.venue_id)),
        tuple(sorted(landmarks_by_id.values(), key=lambda lm: lm.landmark_id)),
        tuple(
            sorted(
                links_by_key.values(),
                key=lambda lk: (lk.station_id, lk.display_order, lk.landmark_id),
            )
        ),
    )
