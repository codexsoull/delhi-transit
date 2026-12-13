import * as Location from 'expo-location';

import type { GeoCoordinates } from '@/services/location/nearbyStations';

export type LocationLookupResult =
  | { readonly status: 'granted'; readonly coords: GeoCoordinates }
  | { readonly status: 'denied'; readonly reason: string }
  | { readonly status: 'unavailable'; readonly reason: string };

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
      maxAge: 120_000,
    }).catch(() => null);
    if (lastKnown) {
      return {
        status: 'granted',
        coords: {
          latitude: lastKnown.coords.latitude,
          longitude: lastKnown.coords.longitude,
        },
      };
    }

    const current = await Location.getCurrentPositionAsync({
      accuracy: Location.Accuracy.Balanced,
    });
    return {
      status: 'granted',
      coords: {
        latitude: current.coords.latitude,
        longitude: current.coords.longitude,
      },
    };
  } catch {
    try {
      const lastKnown = await Location.getLastKnownPositionAsync();
      if (lastKnown) {
        return {
          status: 'granted',
          coords: {
            latitude: lastKnown.coords.latitude,
            longitude: lastKnown.coords.longitude,
          },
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
 * Checks foreground location permission without prompting; if already granted,
 * immediately fetches coordinates for automatic Nearby Stations loading.
 */
export async function getLocationIfAlreadyGranted(): Promise<LocationLookupResult | null> {
  try {
    const perm = await Location.getForegroundPermissionsAsync();
    if (perm.status !== Location.PermissionStatus.GRANTED) {
      return null;
    }
    return readBestCoordinates();
  } catch {
    return null;
  }
}

/**
 * Requests foreground location permission and returns a typed discriminated
 * union (`granted`, `denied`, or `unavailable`). Never throws unhandled errors.
 */
export async function requestCurrentLocation(): Promise<LocationLookupResult> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== Location.PermissionStatus.GRANTED) {
      return {
        status: 'denied',
        reason:
          'Location permission was not granted. Enable location access to find nearby stations.',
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
