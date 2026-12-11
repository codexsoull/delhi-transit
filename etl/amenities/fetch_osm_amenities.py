"""Resumable OpenStreetMap Overpass API (ODbL) amenity enrichment pipeline.

STRICT RULES:
- Queries ONLY OpenStreetMap Overpass API mirrors with polite User-Agent & rate limiting.
- Never touches operator websites or third-party proprietary feeds.
- Strictly stores `true` or `null` (never fabricates `false` when OSM lacks coverage).

Usage:
    python -m etl.amenities.fetch_osm_amenities \
      --graph-json etl/reports/dmrc_preview_14a_graph.json \
      --output etl/overlays/data/station_amenities_retail.json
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
from dataclasses import dataclass
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

OVERPASS_ENDPOINTS: tuple[str, ...] = (
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
)
OSM_USER_AGENT = "DelhiTransitApp/1.3.0 (https://github.com/codexsoull/delhi-transit; ODbL)"
OSM_ATTRIBUTION = "OpenStreetMap contributors (ODbL)"

ADJACENT_RADIUS_M = 120.0
FOOD_PLAZA_RADIUS_M = 220.0
RETAIL_HUB_RADIUS_M = 160.0

GENERIC_HUB_NAMES = frozenset(
    {
        "food court",
        "mall",
        "cafe",
        "restaurant",
        "fast food",
        "shop",
        "metro",
        "metro station",
        "atm",
        "toilet",
        "toilets",
    }
)


@dataclass(frozen=True)
class CanonicalStationCoord:
    station_id: str
    station_name: str
    normalized_name: str
    latitude: float
    longitude: float


@dataclass(frozen=True)
class CuratedRetailHub:
    normalized_station_name: str
    retail_hub_name: str
    has_food_court: bool | None
    has_snack_shops: bool | None
    area_access: str


CURATED_RETAIL_HUBS: tuple[CuratedRetailHub, ...] = (
    CuratedRetailHub(
        normalized_station_name="nehru place",
        retail_hub_name="Epicuria Food Mall",
        has_food_court=True,
        has_snack_shops=True,
        area_access="unpaid",
    ),
    CuratedRetailHub(
        normalized_station_name="rajiv chowk",
        retail_hub_name="Concourse Food Court",
        has_food_court=True,
        has_snack_shops=True,
        area_access="both",
    ),
    CuratedRetailHub(
        normalized_station_name="subhash nagar",
        retail_hub_name="Pacific Mall",
        has_food_court=True,
        has_snack_shops=True,
        area_access="unpaid",
    ),
    CuratedRetailHub(
        normalized_station_name="subash nagar",
        retail_hub_name="Pacific Mall",
        has_food_court=True,
        has_snack_shops=True,
        area_access="unpaid",
    ),
)


def normalize_name(value: str) -> str:
    return " ".join("".join(ch if ch.isalnum() or ch.isspace() else " " for ch in value.lower()).split())


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    earth_radius_m = 6_371_000.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = (
        math.sin(dphi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * (math.sin(dlambda / 2.0) ** 2)
    )
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))
    return earth_radius_m * c


def load_station_coords_from_graph(graph_json_path: Path) -> list[CanonicalStationCoord]:
    raw = json.loads(graph_json_path.read_text(encoding="utf-8"))
    nodes_raw = raw.get("nodes", [])
    nodes = list(nodes_raw.values()) if isinstance(nodes_raw, dict) else list(nodes_raw)

    accum: dict[str, dict[str, Any]] = {}
    for node in nodes:
        if not isinstance(node, dict):
            continue
        sid = str(node.get("station_id", "")).strip()
        sname = str(node.get("station_name", "")).strip()
        lat = node.get("latitude")
        lon = node.get("longitude")
        if not sid or not sname or lat is None or lon is None:
            continue
        entry = accum.setdefault(
            sid,
            {"station_name": sname, "lats": [], "lons": []},
        )
        entry["lats"].append(float(lat))
        entry["lons"].append(float(lon))

    stations: list[CanonicalStationCoord] = []
    for sid, info in sorted(accum.items()):
        avg_lat = sum(info["lats"]) / len(info["lats"])
        avg_lon = sum(info["lons"]) / len(info["lons"])
        stations.append(
            CanonicalStationCoord(
                station_id=sid,
                station_name=info["station_name"],
                normalized_name=normalize_name(info["station_name"]),
                latitude=avg_lat,
                longitude=avg_lon,
            )
        )
    return stations


def build_bbox_tiles(
    stations: list[CanonicalStationCoord],
    *,
    grid_rows: int = 2,
    grid_cols: int = 2,
    pad_deg: float = 0.004,
) -> list[tuple[float, float, float, float]]:
    if not stations:
        return []
    min_lat = min(s.latitude for s in stations) - pad_deg
    max_lat = max(s.latitude for s in stations) + pad_deg
    min_lon = min(s.longitude for s in stations) - pad_deg
    max_lon = max(s.longitude for s in stations) + pad_deg

    lat_step = (max_lat - min_lat) / grid_rows
    lon_step = (max_lon - min_lon) / grid_cols
    tiles: list[tuple[float, float, float, float]] = []
    for r in range(grid_rows):
        for c in range(grid_cols):
            south = round(min_lat + r * lat_step - 0.002, 6)
            north = round(min_lat + (r + 1) * lat_step + 0.002, 6)
            west = round(min_lon + c * lon_step - 0.002, 6)
            east = round(min_lon + (c + 1) * lon_step + 0.002, 6)
            tiles.append((south, west, north, east))
    return tiles


def build_overpass_query(bbox: tuple[float, float, float, float]) -> str:
    south, west, north, east = bbox
    b = f"{south},{west},{north},{east}"
    return (
        "[out:json][timeout:45];\n"
        "(\n"
        f'  nwr["amenity"~"^(toilets|atm|food_court|fast_food|cafe)$"]({b});\n'
        f'  nwr["highway"="elevator"]({b});\n'
        f'  nwr["shop"~"^(mall|convenience)$"]({b});\n'
        ");\n"
        "out center tags;\n"
    )


def _fetch_single_tile_overpass(
    query: str,
    *,
    timeout_sec: int = 50,
    max_retries: int = 3,
) -> dict[str, Any]:
    encoded = urllib.parse.urlencode({"data": query}).encode("utf-8")
    last_error: Exception | None = None

    for attempt in range(max_retries):
        endpoint = OVERPASS_ENDPOINTS[attempt % len(OVERPASS_ENDPOINTS)]
        req = urllib.request.Request(
            endpoint,
            data=encoded,
            method="POST",
            headers={
                "User-Agent": OSM_USER_AGENT,
                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
                if isinstance(payload, dict) and "elements" in payload:
                    return payload
                raise RuntimeError(f"Unexpected Overpass payload from {endpoint}")
        except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, RuntimeError) as exc:
            last_error = exc
            if attempt + 1 < max_retries:
                time.sleep(2.5 * (attempt + 1))

    raise RuntimeError(f"Overpass query failed across mirrors: {last_error}")


def fetch_overpass_tiles_cached(
    tiles: list[tuple[float, float, float, float]],
    cache_dir: Path,
    *,
    rate_limit_sec: float = 1.5,
) -> list[dict[str, Any]]:
    cache_dir.mkdir(parents=True, exist_ok=True)
    elements_by_key: dict[tuple[str, int], dict[str, Any]] = {}

    for idx, bbox in enumerate(tiles):
        query = build_overpass_query(bbox)
        digest = hashlib.sha256(query.encode("utf-8")).hexdigest()[:16]
        cache_path = cache_dir / f"overpass_tile_{idx}_{digest}.json"
        if cache_path.is_file():
            doc = json.loads(cache_path.read_text(encoding="utf-8"))
        else:
            if idx > 0:
                time.sleep(rate_limit_sec)
            doc = _fetch_single_tile_overpass(query)
            cache_path.write_text(
                json.dumps(doc, ensure_ascii=False),
                encoding="utf-8",
            )

        for el in doc.get("elements", []):
            if not isinstance(el, dict):
                continue
            el_type = str(el.get("type", ""))
            el_id = el.get("id")
            if el_type and isinstance(el_id, int):
                elements_by_key[(el_type, el_id)] = el

    return list(elements_by_key.values())


def _extract_element_coords(el: dict[str, Any]) -> tuple[float, float] | None:
    if "lat" in el and "lon" in el:
        return (float(el["lat"]), float(el["lon"]))
    center = el.get("center")
    if isinstance(center, dict) and "lat" in center and "lon" in center:
        return (float(center["lat"]), float(center["lon"]))
    return None


def classify_osm_elements_for_stations(
    stations: list[CanonicalStationCoord],
    elements: list[dict[str, Any]],
    *,
    verified_date_iso: str,
) -> list[dict[str, Any]]:
    curated_by_name = {c.normalized_station_name: c for c in CURATED_RETAIL_HUBS}

    parsed_pois: list[tuple[float, float, dict[str, str]]] = []
    for el in elements:
        coords = _extract_element_coords(el)
        tags_raw = el.get("tags")
        if coords is None or not isinstance(tags_raw, dict):
            continue
        tags = {str(k): str(v).strip() for k, v in tags_raw.items() if isinstance(v, str)}
        if tags:
            parsed_pois.append((coords[0], coords[1], tags))

    results: list[dict[str, Any]] = []
    for station in sorted(stations, key=lambda s: s.station_id):
        has_food_court: bool | None = None
        has_snack_shops: bool | None = None
        has_washroom: bool | None = None
        has_atm: bool | None = None
        has_lift: bool | None = None
        best_hub_dist = FOOD_PLAZA_RADIUS_M + 1.0
        retail_hub_name: str | None = None
        area_access = "unknown"

        # Rough bounding filter (~0.0025 deg ~ 275m) before exact Haversine
        for lat, lon, tags in parsed_pois:
            if abs(lat - station.latitude) > 0.003 or abs(lon - station.longitude) > 0.003:
                continue
            dist_m = haversine_meters(station.latitude, station.longitude, lat, lon)
            if dist_m > FOOD_PLAZA_RADIUS_M:
                continue

            amenity = tags.get("amenity", "").lower()
            highway = tags.get("highway", "").lower()
            shop = tags.get("shop", "").lower()
            name_val = tags.get("name", "").strip()

            if dist_m <= ADJACENT_RADIUS_M:
                if amenity == "toilets":
                    has_washroom = True
                if amenity == "atm":
                    has_atm = True
                if highway == "elevator":
                    has_lift = True

            if amenity == "food_court":
                has_food_court = True
            if amenity in ("fast_food", "cafe") or shop == "convenience":
                has_snack_shops = True

            if (
                dist_m <= RETAIL_HUB_RADIUS_M
                and (shop == "mall" or amenity == "food_court")
                and name_val
                and name_val.lower() not in GENERIC_HUB_NAMES
                and dist_m < best_hub_dist
            ):
                best_hub_dist = dist_m
                retail_hub_name = name_val

        curated = curated_by_name.get(station.normalized_name)
        if curated is not None:
            retail_hub_name = curated.retail_hub_name
            if curated.has_food_court is True:
                has_food_court = True
            if curated.has_snack_shops is True:
                has_snack_shops = True
            area_access = curated.area_access

        if any(
            val is not None
            for val in (
                has_food_court,
                has_snack_shops,
                has_washroom,
                has_atm,
                has_lift,
                retail_hub_name,
            )
        ):
            results.append(
                {
                    "station_id": station.station_id,
                    "has_food_court": has_food_court,
                    "has_snack_shops": has_snack_shops,
                    "has_washroom": has_washroom,
                    "has_atm": has_atm,
                    "has_lift": has_lift,
                    "retail_hub_name": retail_hub_name,
                    "area_access": area_access,
                    "source_attribution": OSM_ATTRIBUTION,
                    "last_verified_date": verified_date_iso,
                }
            )

    return results


def build_station_amenities_overlay(
    graph_json_path: Path,
    output_path: Path,
    *,
    cache_dir: Path = Path("etl/raw/osm_cache"),
    elements_override: list[dict[str, Any]] | None = None,
    verified_date_iso: str | None = None,
    updated_at_utc: str | None = None,
) -> dict[str, Any]:
    stations = load_station_coords_from_graph(graph_json_path)
    today_iso = verified_date_iso or date.today().isoformat()
    timestamp_utc = updated_at_utc or datetime.now(timezone.utc).isoformat()

    if elements_override is not None:
        elements = elements_override
    else:
        tiles = build_bbox_tiles(stations)
        elements = fetch_overpass_tiles_cached(tiles, cache_dir)

    entries = classify_osm_elements_for_stations(
        stations,
        elements,
        verified_date_iso=today_iso,
    )

    payload = {
        "overlay_id": "station_amenities_retail",
        "version": "1.0.0",
        "verification_status": "partial",
        "source_reference": "OSM_OVERPASS_ODBL_AND_CURATED_RETAIL_HUBS",
        "updated_at_utc": timestamp_utc,
        "entries": entries,
    }
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    return {
        "output_path": str(output_path),
        "station_count": len(stations),
        "covered_stations": len(entries),
        "has_food_court": sum(1 for e in entries if e["has_food_court"] is True),
        "has_snack_shops": sum(1 for e in entries if e["has_snack_shops"] is True),
        "has_washroom": sum(1 for e in entries if e["has_washroom"] is True),
        "has_atm": sum(1 for e in entries if e["has_atm"] is True),
        "has_lift": sum(1 for e in entries if e["has_lift"] is True),
        "retail_hubs": sum(1 for e in entries if e["retail_hub_name"]),
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Fetch and compile OpenStreetMap (ODbL) station food court & amenity overlay."
    )
    parser.add_argument("--graph-json", required=True, type=Path)
    parser.add_argument(
        "--output",
        default=Path("etl/overlays/data/station_amenities_retail.json"),
        type=Path,
    )
    parser.add_argument(
        "--cache-dir",
        default=Path("etl/raw/osm_cache"),
        type=Path,
    )
    args = parser.parse_args()

    summary = build_station_amenities_overlay(
        args.graph_json,
        args.output,
        cache_dir=args.cache_dir,
    )
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
