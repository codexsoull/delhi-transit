/**
 * Pure TypeScript last-mile helpers.
 *
 * - Network-wide "which station & gate for this place?" finder over the
 *   gate landmark text stored in the active snapshot.
 * - Approximate walking estimates from real gate/station coordinates.
 * - External map deep links for walk / cab directions.
 *
 * Nothing here invents places, coordinates or timings: estimates are only
 * produced when both coordinates exist, and are always labelled approximate.
 */

import {
  calculateHaversineDistanceMeters,
  type GeoCoordinates,
} from '../location/nearbyStations';
import type { OfflineStationRecord, StationGateRecord } from '../storage/types';
import { scoreFuzzyTextMatch } from './fuzzyMatcher';

/** Typical street-detour factor applied to straight-line distance. */
export const WALK_DETOUR_FACTOR = 1.3;
/** Average urban walking pace (~4.5 km/h). */
export const WALK_METERS_PER_MINUTE = 75;

export interface WalkEstimate {
  readonly straightLineMeters: number;
  readonly approxWalkMeters: number;
  readonly approxWalkMinutes: number;
}

export function estimateWalk(
  from: GeoCoordinates,
  to: GeoCoordinates,
): WalkEstimate {
  const straight = calculateHaversineDistanceMeters(from, to);
  const approxWalkMeters = Math.round(straight * WALK_DETOUR_FACTOR);
  return {
    straightLineMeters: Math.round(straight),
    approxWalkMeters,
    approxWalkMinutes: Math.max(1, Math.round(approxWalkMeters / WALK_METERS_PER_MINUTE)),
  };
}

export function formatWalkEstimate(estimate: WalkEstimate): string {
  const distance =
    estimate.approxWalkMeters >= 1000
      ? `${(estimate.approxWalkMeters / 1000).toFixed(1)} km`
      : `${estimate.approxWalkMeters} m`;
  return `~${estimate.approxWalkMinutes} min walk (${distance})`;
}

export type ExternalTravelMode = 'walking' | 'driving';

/**
 * Builds a Google Maps universal directions URL (opens the Maps app on
 * Android/iOS when installed, otherwise the browser). The destination may be
 * coordinates or a free-text place name the user typed (resolved by Maps,
 * never by this app).
 */
export function buildDirectionsUrl(
  destination: GeoCoordinates | string,
  mode: ExternalTravelMode,
  origin?: GeoCoordinates | null,
): string {
  const fmt = (c: GeoCoordinates) =>
    `${c.latitude.toFixed(6)},${c.longitude.toFixed(6)}`;
  const dest =
    typeof destination === 'string'
      ? encodeURIComponent(destination.trim())
      : fmt(destination);
  const params = ['api=1', `destination=${dest}`, `travelmode=${mode}`];
  if (origin) {
    params.splice(1, 0, `origin=${fmt(origin)}`);
  }
  return `https://www.google.com/maps/dir/?${params.join('&')}`;
}

/** Builds a Google Maps search URL for a free-text place (no coordinates). */
export function buildPlaceSearchUrl(query: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query.trim())}`;
}

export interface PlaceGateMatch {
  readonly station: OfflineStationRecord;
  readonly gate: StationGateRecord;
  readonly score: number;
  readonly matchedText: string;
}

/**
 * Finds the best station exit gates across the whole network whose landmark
 * text matches a place query (typo tolerant). Returns at most one gate per
 * station, ranked by match score, then station and gate name.
 */
export function findGatesForPlace(
  query: string,
  gates: readonly StationGateRecord[],
  stations: readonly OfflineStationRecord[],
  limit = 8,
): readonly PlaceGateMatch[] {
  if (query.trim().length < 2) return [];

  const stationById = new Map<string, OfflineStationRecord>();
  for (const s of stations) stationById.set(s.stationId, s);

  const bestPerStation = new Map<string, PlaceGateMatch>();
  for (const gate of gates) {
    const landmark = (gate.landmark ?? '').trim();
    if (!landmark) continue;
    const station = stationById.get(gate.stationId);
    if (!station) continue;

    const score = scoreFuzzyTextMatch(query, landmark);
    if (score <= 0) continue;

    const existing = bestPerStation.get(station.stationId);
    if (
      !existing ||
      score > existing.score ||
      (score === existing.score && gate.gateName < existing.gate.gateName)
    ) {
      bestPerStation.set(station.stationId, {
        station,
        gate,
        score,
        matchedText: landmark,
      });
    }
  }

  return [...bestPerStation.values()]
    .sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.station.stationName !== b.station.stationName) {
        return a.station.stationName < b.station.stationName ? -1 : 1;
      }
      return a.gate.gateName < b.gate.gateName ? -1 : 1;
    })
    .slice(0, Math.max(0, limit));
}
