/**
 * Pure TypeScript offline nearby-station ranking using Haversine straight-line
 * distance (Earth radius = 6,371,000 m).
 *
 * Kept free of React Native / Expo imports so it runs directly in Node CI.
 * Never fabricates coordinates or claims walking-route distances.
 */

import type {
  BoardingNodeRecord,
  OfflineStationRecord,
} from '../storage/types';

export interface GeoCoordinates {
  readonly latitude: number;
  readonly longitude: number;
}

export interface NearbyStationResult {
  readonly station: OfflineStationRecord;
  readonly distanceMeters: number;
  readonly formattedDistance: string;
  readonly lineIds: readonly string[];
}

export interface FindNearbyStationsOptions {
  readonly limit?: number;
  readonly maxDistanceMeters?: number;
}

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function isValidCoordinates(coords: GeoCoordinates): boolean {
  return (
    Number.isFinite(coords.latitude) &&
    Number.isFinite(coords.longitude) &&
    coords.latitude >= -90 &&
    coords.latitude <= 90 &&
    coords.longitude >= -180 &&
    coords.longitude <= 180
  );
}

/**
 * Computes straight-line Haversine distance in meters between two WGS-84 points.
 */
export function calculateHaversineDistanceMeters(
  a: GeoCoordinates,
  b: GeoCoordinates,
): number {
  const phi1 = toRadians(a.latitude);
  const phi2 = toRadians(b.latitude);
  const deltaPhi = toRadians(b.latitude - a.latitude);
  const deltaLambda = toRadians(b.longitude - a.longitude);

  const sinHalfPhi = Math.sin(deltaPhi / 2);
  const sinHalfLambda = Math.sin(deltaLambda / 2);
  const h =
    sinHalfPhi * sinHalfPhi +
    Math.cos(phi1) * Math.cos(phi2) * sinHalfLambda * sinHalfLambda;

  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_METERS * c;
}

/**
 * Formats a straight-line distance in meters honestly for commuter UI display.
 */
export function formatStraightLineDistance(distanceMeters: number): string {
  const safeMeters = Math.max(0, distanceMeters);
  if (safeMeters < 1000) {
    return `${Math.round(safeMeters)} m`;
  }
  const tenthsKm = Math.round(safeMeters / 100);
  return `${(tenthsKm / 10).toFixed(1)} km`;
}

/** Shared straight-line distance formatter alias for UI components. */
export const formatDistance = formatStraightLineDistance;

/**
 * Ranks offline stations by Haversine straight-line distance from `userCoords`.
 *
 * - Rejects invalid/non-finite `userCoords` with an explicit error.
 * - Cleanly skips any station with `null` or non-finite coordinates (never treats as (0, 0)).
 * - Sorts deterministically by `distanceMeters ASC`, `stationName ASC`, `stationId ASC`.
 */
export function findNearbyStations(
  userCoords: GeoCoordinates,
  stations: readonly OfflineStationRecord[],
  boardingNodes: readonly BoardingNodeRecord[],
  options: FindNearbyStationsOptions = {},
): NearbyStationResult[] {
  if (!isValidCoordinates(userCoords)) {
    throw new Error(
      `Invalid user coordinates: (${String(userCoords.latitude)}, ${String(userCoords.longitude)}).`,
    );
  }

  const limit = Math.max(1, options.limit ?? 5);
  const maxDistanceMeters = options.maxDistanceMeters;

  const linesByStation = new Map<string, Set<string>>();
  for (const node of boardingNodes) {
    let set = linesByStation.get(node.stationId);
    if (!set) {
      set = new Set<string>();
      linesByStation.set(node.stationId, set);
    }
    set.add(node.lineId);
  }

  const candidates: NearbyStationResult[] = [];
  for (const station of stations) {
    if (
      station.latitude === null ||
      station.longitude === null ||
      !Number.isFinite(station.latitude) ||
      !Number.isFinite(station.longitude)
    ) {
      continue;
    }

    const distanceMeters = calculateHaversineDistanceMeters(userCoords, {
      latitude: station.latitude,
      longitude: station.longitude,
    });

    if (
      maxDistanceMeters !== undefined &&
      distanceMeters > maxDistanceMeters
    ) {
      continue;
    }

    const lineIds = [...(linesByStation.get(station.stationId) ?? [])].sort();
    candidates.push({
      station,
      distanceMeters,
      formattedDistance: formatStraightLineDistance(distanceMeters),
      lineIds,
    });
  }

  candidates.sort((a, b) => {
    if (a.distanceMeters !== b.distanceMeters) {
      return a.distanceMeters - b.distanceMeters;
    }
    if (a.station.stationName < b.station.stationName) return -1;
    if (a.station.stationName > b.station.stationName) return 1;
    if (a.station.stationId < b.station.stationId) return -1;
    if (a.station.stationId > b.station.stationId) return 1;
    return 0;
  });

  return candidates.slice(0, limit);
}
