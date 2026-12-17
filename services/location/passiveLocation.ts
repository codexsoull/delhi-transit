/**
 * Pure TypeScript passive location & in-memory coordinate cache helpers.
 * Kept free of React Native / Expo imports so unit tests can verify that
 * silent startup checks never invoke foreground permission dialogs.
 */

import type { GeoCoordinates } from './nearbyStations';

export type LocationLookupResult =
  | { readonly status: 'granted'; readonly coords: GeoCoordinates }
  | {
      readonly status: 'denied';
      readonly reason: string;
      readonly canAskAgain: boolean;
    }
  | { readonly status: 'unavailable'; readonly reason: string };

export interface PassivePermissionSnapshot {
  readonly granted: boolean;
  readonly canAskAgain: boolean;
}

export interface PassiveLocationApi {
  getForegroundPermissionsAsync(): Promise<PassivePermissionSnapshot>;
  hasServicesEnabledAsync(): Promise<boolean>;
  getLastKnownPositionAsync(maxAgeMs: number): Promise<GeoCoordinates | null>;
  getCurrentBalancedPositionAsync(): Promise<GeoCoordinates | null>;
  /**
   * Optional reference only for asserting passive flows never call it;
   * `checkLocationSilently` MUST never invoke this method.
   */
  requestForegroundPermissionsAsync?: () => Promise<PassivePermissionSnapshot>;
}

export const LOCATION_CACHE_TTL_MS = 300_000; // 5 minutes

export class InMemoryCoordsCache {
  private coords: GeoCoordinates | null = null;
  private cachedAtMs = 0;

  getIfFresh(nowMs: number = Date.now(), ttlMs: number = LOCATION_CACHE_TTL_MS): GeoCoordinates | null {
    if (!this.coords || nowMs - this.cachedAtMs > ttlMs) {
      return null;
    }
    return this.coords;
  }

  set(coords: GeoCoordinates, nowMs: number = Date.now()): void {
    this.coords = coords;
    this.cachedAtMs = nowMs;
  }

  clear(): void {
    this.coords = null;
    this.cachedAtMs = 0;
  }
}

/**
 * Checks foreground location state without ever triggering a system permission
 * prompt (`getForegroundPermissionsAsync` only).
 */
export async function checkLocationSilently(
  api: PassiveLocationApi,
  cache: InMemoryCoordsCache,
  nowMs: number = Date.now(),
): Promise<LocationLookupResult> {
  try {
    const perm = await api.getForegroundPermissionsAsync();
    if (!perm.granted) {
      cache.clear();
      return {
        status: 'denied',
        canAskAgain: perm.canAskAgain,
        reason: perm.canAskAgain
          ? 'Allow location to see the closest stations around you.'
          : 'Location permission is turned off in Settings.',
      };
    }

    const servicesEnabled = await api.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      return {
        status: 'unavailable',
        reason: 'Location services are turned off on this device.',
      };
    }

    const cached = cache.getIfFresh(nowMs);
    if (cached) {
      return { status: 'granted', coords: cached };
    }

    const lastKnown = await api
      .getLastKnownPositionAsync(LOCATION_CACHE_TTL_MS)
      .catch(() => null);
    if (lastKnown) {
      cache.set(lastKnown, nowMs);
      return { status: 'granted', coords: lastKnown };
    }

    const current = await api
      .getCurrentBalancedPositionAsync()
      .catch(() => null);
    if (current) {
      cache.set(current, nowMs);
      return { status: 'granted', coords: current };
    }

    return {
      status: 'unavailable',
      reason: 'Unable to determine your current location right now.',
    };
  } catch {
    return {
      status: 'unavailable',
      reason: 'Location services are unavailable on this device.',
    };
  }
}
