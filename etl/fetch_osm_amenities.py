"""Bulk Delhi NCR Overpass API (ODbL) amenity & landmark cache fetcher.

Strictly for local offline enrichment — NEVER called by CI or snapshot compiler.
Queries the Delhi NCR bounding box (28.40, 76.84, 28.88, 77.55) in 2-3 polite
bulk Overpass requests, matches elements to canonical stations via Haversine
distance, enforces `verification_level='OSM_DERIVED'` and `zone='UNKNOWN'`, and
writes `etl/raw/osm_amenities_cache.json`.

Usage:
    python -m etl.fetch_osm_amenities \
      --graph-json etl/reports/dmrc_preview_14a_graph.json \
      --output etl/raw/osm_amenities_cache.json
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

BBOX = (28.40, 76.84, 28.88, 77.55)  # (south, west, north, east)
OVERPASS_ENDPOINTS: tuple[str, ...] = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
)
OSM_USER_AGENT = "DelhiTransitApp/1.2.0 (https://github.com/codexsoull/delhi-transit; ODbL)"

FACILITY_RADIUS_M = 150.0
LANDMARK_RADIUS_M = 450.0

NOISY_NAMES = frozenset(
    {
        "atm",
        "toilet",
        "toilets",
        "mall",
        "food court",
        "cafe",
        "restaurant",
        "fast food",
        "hospital",
        "college",
        "market",
        "shop",
        "parking",
        "lift",
        "elevator",
        "metro",
        "metro station",
    }
)


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_r = 6_371_000.0
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * earth_r * math.asin(math.sqrt(a))


def _element_coords(elem: dict[str, Any]) -> tuple[float, float] | None:
    if isinstance(elem.get("lat"), (int, float)) and isinstance(elem.get("lon"), (int, float)):
        return float(elem["lat"]), float(elem["lon"])
    center = elem.get("center")
    if isinstance(center, dict) and isinstance(center.get("lat"), (int, float)) and isinstance(center.get("lon"), (int, float)):
        return float(center["lat"]), float(center["lon"])
    return None


def _clean_name(tags: dict[str, Any]) -> str | None:
    raw = str(tags.get("name:en") or tags.get("name") or "").strip()
    if len(raw) < 3:
        return None
    if raw.lower() in NOISY_NAMES:
        return None
    return raw


def _slug_id(prefix: str, *parts: str) -> str:
    digest = hashlib.sha1("|".join(parts).encode("utf-8")).hexdigest()[:10].upper()
    return f"{prefix}_{digest}"


def build_bulk_queries() -> list[tuple[str, str]]:
    s, w, n, e = BBOX
    bbox_str = f"{s},{w},{n},{e}"
    q_facilities = f"""
[out:json][timeout:60];
(
  node["amenity"="atm"]({bbox_str});
  node["amenity"="toilets"]({bbox_str});
  node["highway"="elevator"]({bbox_str});
  node["amenity"="parking"]({bbox_str});
  way["amenity"="parking"]({bbox_str});
  node["amenity"="drinking_water"]({bbox_str});
);
out center tags;
""".strip()
    q_food = f"""
[out:json][timeout:60];
(
  node["amenity"="food_court"]({bbox_str});
  way["amenity"="food_court"]({bbox_str});
  node["amenity"="cafe"]({bbox_str});
  node["amenity"="fast_food"]({bbox_str});
  node["amenity"="pharmacy"]({bbox_str});
  node["shop"="convenience"]["name"]({bbox_str});
);
out center tags;
""".strip()
    q_landmarks = f"""
[out:json][timeout:60];
(
  way["shop"="mall"]["name"]({bbox_str});
  node["shop"="mall"]["name"]({bbox_str});
  way["amenity"="hospital"]["name"]({bbox_str});
  way["amenity"="university"]["name"]({bbox_str});
  way["amenity"="college"]["name"]({bbox_str});
  node["tourism"="attraction"]["name"]({bbox_str});
  way["historic"="monument"]["name"]({bbox_str});
  way["amenity"="marketplace"]["name"]({bbox_str});
);
out center tags;
""".strip()
    return [("facilities", q_facilities), ("food", q_food), ("landmarks", q_landmarks)]


def _post_overpass(query: str, *, max_retries: int = 1, timeout_sec: int = 25) -> dict[str, Any]:
    body = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_err: Exception | None = None
    for attempt in range(max_retries + 1):
        for endpoint in OVERPASS_ENDPOINTS:
            req = urllib.request.Request(
                endpoint,
                data=body,
                headers={
                    "User-Agent": OSM_USER_AGENT,
                    "Content-Type": "application/x-www-form-urlencoded",
                },
                method="POST",
            )
            try:
                with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                    return json.loads(resp.read().decode("utf-8"))
            except (urllib.error.URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
                last_err = exc
                time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f"Overpass query failed across mirrors: {last_err}")


def _map_landmark_category(tags: dict[str, Any]) -> str | None:
    if tags.get("shop") == "mall":
        return "MALL"
    if tags.get("amenity") == "hospital":
        return "HOSPITAL"
    if tags.get("amenity") in ("university", "college"):
        return "COLLEGE"
    if tags.get("amenity") == "marketplace":
        return "MARKET"
    if tags.get("historic") == "monument" or tags.get("tourism") == "attraction":
        return "MONUMENT"
    return None


def match_osm_elements_to_stations(
    stations: list[dict[str, Any]],
    *,
    facility_elements: list[dict[str, Any]],
    food_elements: list[dict[str, Any]],
    landmark_elements: list[dict[str, Any]],
    fetched_date: str | None = None,
) -> dict[str, Any]:
    """Pure offline Haversine matcher producing `OSM_DERIVED` cache JSON with `zone='UNKNOWN'`."""
    today = fetched_date or datetime.now(timezone.utc).date().isoformat()
    valid_stations = [
        {
            "station_id": str(s["station_id"]),
            "station_name": str(s.get("station_name", "")),
            "lat": float(s["latitude"]),
            "lon": float(s["longitude"]),
        }
        for s in stations
        if s.get("latitude") is not None and s.get("longitude") is not None
    ]

    facilities_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    food_by_key: dict[tuple[str, str], dict[str, Any]] = {}
    landmarks_by_id: dict[str, dict[str, Any]] = {}
    links_by_key: dict[tuple[str, str], dict[str, Any]] = {}

    for elem in facility_elements:
        coords = _element_coords(elem)
        if coords is None:
            continue
        elat, elon = coords
        tags = elem.get("tags") or {}
        cat: str | None = None
        title = ""
        if tags.get("amenity") == "atm":
            cat, title = "ATM", "ATM (Nearby)"
        elif tags.get("amenity") == "toilets":
            cat, title = "WASHROOM", "Washrooms"
        elif tags.get("highway") == "elevator":
            cat, title = "LIFT", "Lift / Elevator"
        elif tags.get("amenity") == "parking":
            cat, title = "PARKING", "Parking"
        elif tags.get("amenity") == "drinking_water":
            cat, title = "WATER", "Drinking Water"
        if not cat:
            continue

        for st in valid_stations:
            dist = _haversine_m(st["lat"], st["lon"], elat, elon)
            if dist <= FACILITY_RADIUS_M:
                key = (st["station_id"], cat)
                if key not in facilities_by_key:
                    facilities_by_key[key] = {
                        "facility_id": f"OSM_FAC__{st['station_id']}__{cat}",
                        "station_id": st["station_id"],
                        "category": cat,
                        "title": title,
                        "availability_status": "AVAILABLE",
                        "zone": "UNKNOWN",
                        "level": None,
                        "nearest_gate_code": None,
                        "quantity": 1,
                        "is_accessible": True if cat == "LIFT" else None,
                        "details": _clean_name(tags),
                        "verification_level": "OSM_DERIVED",
                    }

    for elem in food_elements:
        coords = _element_coords(elem)
        if coords is None:
            continue
        elat, elon = coords
        tags = elem.get("tags") or {}
        name = _clean_name(tags)
        if not name:
            continue
        amenity = tags.get("amenity")
        vtype = {
            "food_court": "FOOD_COURT",
            "cafe": "CAFE",
            "fast_food": "QUICK_BITES",
            "pharmacy": "PHARMACY",
        }.get(amenity) or ("CONVENIENCE" if tags.get("shop") == "convenience" else None)
        if not vtype:
            continue

        for st in valid_stations:
            dist = _haversine_m(st["lat"], st["lon"], elat, elon)
            if dist <= FACILITY_RADIUS_M:
                norm = " ".join(name.lower().split())
                key = (st["station_id"], norm)
                if key not in food_by_key:
                    food_by_key[key] = {
                        "venue_id": _slug_id("OSM_FR", st["station_id"], norm),
                        "station_id": st["station_id"],
                        "name": name,
                        "venue_type": vtype,
                        "zone": "UNKNOWN",
                        "level": None,
                        "nearest_gate_code": None,
                        "summary": f"Nearby {vtype.replace('_', ' ').lower()} (~{int(round(dist))} m)",
                        "opening_hours": str(tags.get("opening_hours")).strip() if tags.get("opening_hours") else None,
                        "verification_level": "OSM_DERIVED",
                        "updated_at": today,
                    }

    for elem in landmark_elements:
        coords = _element_coords(elem)
        if coords is None:
            continue
        elat, elon = coords
        tags = elem.get("tags") or {}
        name = _clean_name(tags)
        cat = _map_landmark_category(tags)
        if not name or not cat:
            continue
        norm = " ".join(name.lower().split())
        lm_id = _slug_id("OSM_LM", cat, norm)

        best_hits: list[tuple[float, dict[str, Any]]] = []
        for st in valid_stations:
            dist = _haversine_m(st["lat"], st["lon"], elat, elon)
            if dist <= LANDMARK_RADIUS_M:
                best_hits.append((dist, st))
        if not best_hits:
            continue

        if lm_id not in landmarks_by_id:
            landmarks_by_id[lm_id] = {
                "landmark_id": lm_id,
                "name": name,
                "aliases_text": str(tags.get("alt_name") or "").strip(),
                "category": cat,
                "locality": str(tags.get("addr:suburb") or tags.get("addr:city") or "").strip() or None,
                "lat": round(elat, 6),
                "lng": round(elon, 6),
                "popularity_score": 55 if cat == "MALL" else 45,
                "external_maps_query": f"{name} Delhi NCR",
                "verification_level": "OSM_DERIVED",
            }
        best_hits.sort(key=lambda pair: pair[0])
        for rank, (dist, st) in enumerate(best_hits[:2]):
            lk_key = (st["station_id"], lm_id)
            if lk_key not in links_by_key:
                walk_m = max(30, int(round(dist * 1.25)))
                links_by_key[lk_key] = {
                    "station_id": st["station_id"],
                    "landmark_id": lm_id,
                    "link_type": "SHORT_WALK",
                    "recommended_gate_code": None,
                    "walk_distance_m": walk_m,
                    "walk_time_min": max(1, int(round(walk_m / 75.0))),
                    "wayfinding_note": f"Nearby {cat.lower()} (~{walk_m} m walk)",
                    "is_primary_station": rank == 0,
                    "display_order": 200,
                }

    return {
        "cache_id": "delhi_ncr_osm_amenities_cache",
        "source_attribution": "OpenStreetMap contributors (ODbL)",
        "bbox": list(BBOX),
        "fetched_at": today,
        "facilities": sorted(facilities_by_key.values(), key=lambda x: x["facility_id"]),
        "food_retail": sorted(food_by_key.values(), key=lambda x: x["venue_id"]),
        "landmarks": sorted(landmarks_by_id.values(), key=lambda x: x["landmark_id"]),
        "landmark_links": sorted(
            links_by_key.values(), key=lambda x: (x["station_id"], x["landmark_id"])
        ),
    }


def _load_unique_stations_from_graph(graph_json: Path) -> list[dict[str, Any]]:
    doc = json.loads(graph_json.read_text(encoding="utf-8"))
    by_id: dict[str, dict[str, Any]] = {}
    for node in doc.get("nodes", []):
        sid = str(node["station_id"])
        if sid not in by_id:
            by_id[sid] = {
                "station_id": sid,
                "station_name": node.get("station_name", ""),
                "latitude": node.get("latitude"),
                "longitude": node.get("longitude"),
            }
    return list(by_id.values())


def main() -> int:
    parser = argparse.ArgumentParser(description="Bulk Delhi NCR Overpass OSM amenity cache fetcher.")
    parser.add_argument("--graph-json", type=Path, required=True)
    parser.add_argument("--output", type=Path, default=Path("etl/raw/osm_amenities_cache.json"))
    args = parser.parse_args()

    stations = _load_unique_stations_from_graph(args.graph_json)
    collected: dict[str, list[dict[str, Any]]] = {}
    for label, query in build_bulk_queries():
        print(f"Fetching bulk Overpass query '{label}' for bbox {BBOX}...")
        payload = _post_overpass(query)
        elems = payload.get("elements", [])
        collected[label] = elems
        print(f"  Received {len(elems)} elements for '{label}'.")
        time.sleep(2.0)

    cache = match_osm_elements_to_stations(
        stations,
        facility_elements=collected.get("facilities", []),
        food_elements=collected.get("food", []),
        landmark_elements=collected.get("landmarks", []),
    )
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(cache, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(
        f"Wrote {args.output}: facilities={len(cache['facilities'])}, "
        f"food_retail={len(cache['food_retail'])}, landmarks={len(cache['landmarks'])}, "
        f"links={len(cache['landmark_links'])}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
