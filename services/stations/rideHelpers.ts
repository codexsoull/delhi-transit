/**
 * Pure TypeScript Ride (Home) screen helpers for nearest-station auto-prefill
 * and relative refresh timestamps.
 */

export const AUTO_PREFILL_MAX_DISTANCE_M = 1500;

export interface NearbyCandidateRef {
  readonly stationId: string;
  readonly distanceMeters: number;
}

/**
 * Returns `true` when Ride should silently auto-prefill `From` with the
 * nearest station (within 1.5 km and user hasn't manually set/cleared `From`).
 */
export function shouldAutoPrefillOrigin(
  nearest: NearbyCandidateRef | null | undefined,
  currentOriginId: string | null | undefined,
  originTouchedByUser: boolean,
): boolean {
  if (originTouchedByUser) return false;
  if (currentOriginId) return false;
  if (!nearest) return false;
  return (
    Number.isFinite(nearest.distanceMeters) &&
    nearest.distanceMeters <= AUTO_PREFILL_MAX_DISTANCE_M
  );
}

/**
 * Formats a relative refresh timestamp for Nearby Stations.
 */
export function formatRelativeUpdatedLabel(
  updatedAtMs: number | null,
  nowMs: number = Date.now(),
): string {
  if (updatedAtMs === null || !Number.isFinite(updatedAtMs)) {
    return '';
  }
  const elapsedSec = Math.max(0, Math.floor((nowMs - updatedAtMs) / 1000));
  if (elapsedSec < 45) return 'Updated just now';
  const elapsedMin = Math.floor(elapsedSec / 60);
  if (elapsedMin < 60) return `Updated ${elapsedMin}m ago`;
  const elapsedHr = Math.floor(elapsedMin / 60);
  return `Updated ${elapsedHr}h ago`;
}
