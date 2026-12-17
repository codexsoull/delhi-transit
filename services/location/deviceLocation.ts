import * as Location from 'expo-location';

import type { GeoCoordinates } from '@/services/location/nearbyStations';
import {
  checkLocationSilently,
  InMemoryCoordsCache,
  LOCATION_CACHE_TTL_MS,
  type LocationLookupResult,
  type PassiveLocationApi,
} from '@/services/location/passiveLocation';

export type { LocationLookupResult } from '@/services/location/passiveLocation';

const coordsCache = new InMemoryCoordsCache();

const expoPassiveLocationApi: PassiveLocationApi = {
  async getForegroundPermissionsAsync() {
    const perm = await Location.getForegroundPermissionsAsync();
    return {
      granted: perm.status === Location.PermissionStatus.GRANTED,
      canAskAgain: perm.canAskAgain ?? true,
    };
  },
  async hasServicesEnabledAsync() {
    return Location.hasServicesEnabledAsync();
  },
  async getLastKnownPositionAsync(maxAgeMs: number): Promise<GeoCoordinates | null> {
    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: maxAgeMs,
    });
    if (!lastKnown) return null;
    return {
      latitude: lastKnown.coords.latitude,
      longitude: lastKnown.coords.longitude,
    };
  },
  async getCurrentBalancedPositionAsync(): Promise<GeoCoordinates | null> {
    const current = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      latitude: current.coords.latitude,
      longitude: current.coords.longitude,
    };
  },
};

async function readBestCoordinates(): Promise<LocationLookupResult> {
  try {
    const servicesEnabled = await Location.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      return {
        status: 'unavailable',
        reason: 'Location services are turned off on this device.',
      };
    }

    const lastKnown = await Location.getLastKnownPositionAsync({
      maxAge: LOCATION_CACHE_TTL_MS,
    }).catch(() => null);
    if (lastKnown) {
      const coords = {
        latitude: lastKnown.coords.latitude,
        longitude: lastKnown.coords.longitude,
      };
      coordsCache.set(coords);
      return {
        status: 'granted',
        coords,
      };
    }

    const current = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    const coords = {
      latitude: current.coords.latitude,
      longitude: current.coords.longitude,
    };
    coordsCache.set(coords);
    return {
      status: 'granted',
      coords,
    };
  } catch {
    try {
      const lastKnown = await Location.getLastKnownPositionAsync();
      if (lastKnown) {
        const coords = {
          latitude: lastKnown.coords.latitude,
          longitude: lastKnown.coords.longitude,
        };
        coordsCache.set(coords);
        return {
          status: 'granted',
          coords,
        };
      }
    } catch {
      // Fall through to unavailable result.
    }
    return {
      status: 'unavailable',
      reason: 'Unable to determine your current location right now.',
    };
  }
}

/**
 * Passively inspects permission & cached/balanced coordinates without ever
 * triggering a foreground location permission prompt.
 */
export async function getPassiveLocationState(): Promise<LocationLookupResult> {
  return checkLocationSilently(expoPassiveLocationApi, coordsCache);
}

/**
 * Checks foreground location permission without prompting; if already granted,
 * immediately fetches cached or balanced coordinates for Nearby Stations.
 */
export async function getLocationIfAlreadyGranted(): Promise<LocationLookupResult | null> {
  const res = await getPassiveLocationState();
  return res.status === 'denied' ? null : res;
}

/**
 * Explicitly requests foreground location permission (user tap opt-in only)
 * and returns a typed discriminated union (`granted`, `denied`, or `unavailable`).
 */
export async function requestCurrentLocation(): Promise<LocationLookupResult> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== Location.PermissionStatus.GRANTED) {
      coordsCache.clear();
      return {
        status: 'denied',
        canAskAgain: perm.canAskAgain ?? true,
        reason:
          perm.canAskAgain === false
            ? 'Location permission is turned off in Settings.'
            : 'Location permission was not granted. Enable location access to find nearby stations.',
      };
    }
    return readBestCoordinates();
  } catch {
    return {
      status: 'unavailable',
      reason: 'Location services are unavailable on this device.',
    };
  }
}
