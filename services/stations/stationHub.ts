/**
 * Pure TypeScript sorting, highlight extraction, and label helpers for the
 * v1.2.0 Station Hub (`schema_version: 1.5.0`).
 *
 * Kept free of React Native / Expo imports so it executes in Node.js CI.
 */

import type {
  FacilityCategory,
  FacilityZone,
  FoodRetailVenueType,
  FoodRetailZone,
  LandmarkLinkType,
  StationFacilityItem,
  StationFoodRetailItem,
  StationHubData,
  StationLandmarkLinkItem,
} from '../storage/types';
import { buildPlaceSearchUrl } from './lastMile';

export const FACILITY_PRIORITY_ORDER: readonly FacilityCategory[] = [
  'LIFT',
  'ESCALATOR',
  'WASHROOM',
  'ATM',
  'PARKING',
  'WATER',
  'SKYWALK_TRAVELATOR',
  'LOCKER',
  'FIRST_AID',
  'FEEDING_ROOM',
  'WHEELCHAIR',
  'EV_CHARGING',
];

const FACILITY_RANK = new Map<FacilityCategory, number>(
  FACILITY_PRIORITY_ORDER.map((cat, idx) => [cat, idx]),
);

export const FOOD_RETAIL_PRIORITY_ORDER: readonly FoodRetailVenueType[] = [
  'FOOD_COURT',
  'CAFE',
  'QUICK_BITES',
  'KIOSK',
  'CONVENIENCE',
  'PHARMACY',
  'RETAIL',
];

const FOOD_RETAIL_RANK = new Map<FoodRetailVenueType, number>(
  FOOD_RETAIL_PRIORITY_ORDER.map((t, idx) => [t, idx]),
);

export const LANDMARK_LINK_PRIORITY_ORDER: readonly LandmarkLinkType[] = [
  'DIRECT_CONCOURSE',
  'SKYWALK',
  'BASEMENT_LINK',
  'SHORT_WALK',
  'LAST_MILE',
];

const LINK_TYPE_RANK = new Map<LandmarkLinkType, number>(
  LANDMARK_LINK_PRIORITY_ORDER.map((t, idx) => [t, idx]),
);

function verificationRank(level: string): number {
  if (level === 'VERIFIED') return 0;
  if (level === 'DMRC_OFFICIAL') return 1;
  if (level === 'COMMUNITY') return 2;
  return 3;
}

export function buildStationHubData(
  stationId: string,
  facilities: readonly StationFacilityItem[],
  foodRetail: readonly StationFoodRetailItem[],
  linkedSpots: readonly StationLandmarkLinkItem[],
): StationHubData {
  const sortedFacilities = [...facilities].sort((a, b) => {
    const rA = FACILITY_RANK.get(a.category) ?? 99;
    const rB = FACILITY_RANK.get(b.category) ?? 99;
    if (rA !== rB) return rA - rB;
    const vDiff = verificationRank(a.verificationLevel) - verificationRank(b.verificationLevel);
    if (vDiff !== 0) return vDiff;
    return a.title.localeCompare(b.title);
  });

  const sortedFood = [...foodRetail].sort((a, b) => {
    const rA = FOOD_RETAIL_RANK.get(a.venueType) ?? 99;
    const rB = FOOD_RETAIL_RANK.get(b.venueType) ?? 99;
    if (rA !== rB) return rA - rB;
    const vDiff = verificationRank(a.verificationLevel) - verificationRank(b.verificationLevel);
    if (vDiff !== 0) return vDiff;
    return a.name.localeCompare(b.name);
  });

  const sortedSpots = [...linkedSpots].sort((a, b) => {
    const lA = LINK_TYPE_RANK.get(a.linkType) ?? 99;
    const lB = LINK_TYPE_RANK.get(b.linkType) ?? 99;
    if (lA !== lB) return lA - lB;
    if (a.displayOrder !== b.displayOrder) return a.displayOrder - b.displayOrder;
    const dA = a.walkDistanceM ?? Number.POSITIVE_INFINITY;
    const dB = b.walkDistanceM ?? Number.POSITIVE_INFINITY;
    if (dA !== dB) return dA - dB;
    if (a.popularityScore !== b.popularityScore) return b.popularityScore - a.popularityScore;
    return a.name.localeCompare(b.name);
  });

  return {
    stationId,
    facilities: sortedFacilities,
    foodRetail: sortedFood,
    linkedSpots: sortedSpots,
  };
}

export interface StationHighlightChip {
  readonly id: string;
  readonly label: string;
  readonly targetTab: 'facilities' | 'exits';
  readonly accent: boolean;
}

/**
 * Generates compact single-row highlight chips for the default `Timings` tab.
 */
export function getStationHighlights(
  hubData: StationHubData,
): StationHighlightChip[] {
  const chips: StationHighlightChip[] = [];

  const topDirect = hubData.linkedSpots.find(
    (s) =>
      s.linkType === 'DIRECT_CONCOURSE' ||
      s.linkType === 'SKYWALK' ||
      s.linkType === 'BASEMENT_LINK',
  );
  if (topDirect) {
    const prefix =
      topDirect.linkType === 'SKYWALK'
        ? 'Skywalk'
        : topDirect.linkType === 'BASEMENT_LINK'
          ? 'Basement'
          : 'Direct';
    chips.push({
      id: `spot_${topDirect.landmarkId}`,
      label: `${prefix}: ${topDirect.name}`,
      targetTab: 'exits',
      accent: true,
    });
  }

  if (hubData.foodRetail.some((v) => v.venueType === 'FOOD_COURT')) {
    chips.push({
      id: 'food_court',
      label: 'Food Court',
      targetTab: 'facilities',
      accent: false,
    });
  }

  const availableCats = new Set(
    hubData.facilities
      .filter((f) => f.availabilityStatus !== 'UNAVAILABLE')
      .map((f) => f.category),
  );
  if (availableCats.has('LIFT')) {
    chips.push({ id: 'lift', label: 'Lifts', targetTab: 'facilities', accent: false });
  }
  if (availableCats.has('PARKING')) {
    chips.push({ id: 'parking', label: 'Parking', targetTab: 'facilities', accent: false });
  }
  if (availableCats.has('WASHROOM')) {
    chips.push({ id: 'washroom', label: 'Washroom', targetTab: 'facilities', accent: false });
  }
  if (availableCats.has('ATM')) {
    chips.push({ id: 'atm', label: 'ATM', targetTab: 'facilities', accent: false });
  }
  if (availableCats.has('LOCKER')) {
    chips.push({ id: 'locker', label: 'Lockers', targetTab: 'facilities', accent: false });
  }

  return chips.slice(0, 5);
}

/**
 * Returns a zone pill label ONLY when verified (`PAID`, `UNPAID`, or `BOTH`).
 * Returns `null` for `UNKNOWN` or `EXTERNAL` so UI never guesses or clutters.
 */
export function formatZonePillLabel(
  zone: FacilityZone | FoodRetailZone,
): string | null {
  if (zone === 'PAID') return 'Paid Area';
  if (zone === 'UNPAID') return 'Unpaid Area';
  if (zone === 'BOTH') return 'Paid & Unpaid';
  return null;
}

/**
 * Returns a concise muted subtitle for a collapsed 2×2 facility card
 * (never renders Paid/Unpaid pills on collapsed tiles).
 */
export function formatCollapsedFacilitySubtitle(item: StationFacilityItem): string {
  if (item.category === 'LIFT' || item.category === 'ESCALATOR') {
    if (item.level === 'MULTI') return 'Street ↔ Platform';
    if (item.level === 'CONCOURSE') return 'Concourse level';
    if (item.level === 'PLATFORM') return 'Platform level';
    if (item.level === 'STREET') return 'Street level';
    return 'Available';
  }
  if (item.category === 'PARKING') {
    return item.nearestGateCode ? 'Near Gates' : 'Street level';
  }
  if (item.category === 'SKYWALK_TRAVELATOR') {
    return 'Covered walkway';
  }
  if (item.level === 'CONCOURSE') return 'Concourse level';
  if (item.level === 'STREET') return 'Street level';
  if (item.level === 'PLATFORM') return 'Platform level';
  if (item.level === 'MULTI') return 'All levels';
  if (item.nearestGateCode) return item.nearestGateCode;
  return 'Available';
}

/**
 * Only show Paid / Unpaid access zone inside the expanded facility detail drawer
 * for verified non-vertical-transport categories (never on Lifts/Escalators).
 */
export function shouldShowFacilityZoneInDrawer(item: StationFacilityItem): boolean {
  if (item.category === 'LIFT' || item.category === 'ESCALATOR') {
    return false;
  }
  return formatZonePillLabel(item.zone) !== null;
}

export function formatVenueTypeLabel(venueType: FoodRetailVenueType): string {
  switch (venueType) {
    case 'FOOD_COURT':
      return 'Food Court';
    case 'CAFE':
      return 'Cafe';
    case 'QUICK_BITES':
      return 'Quick Bites';
    case 'KIOSK':
      return 'Kiosk';
    case 'CONVENIENCE':
      return 'Convenience';
    case 'PHARMACY':
      return 'Pharmacy';
    case 'RETAIL':
      return 'Retail';
  }
}

export function formatLinkBadgeLabel(
  linkType: LandmarkLinkType,
  walkDistanceM: number | null,
): { readonly label: string; readonly isHighlighted: boolean } {
  switch (linkType) {
    case 'DIRECT_CONCOURSE':
      return { label: 'DIRECT LINK', isHighlighted: true };
    case 'SKYWALK':
      return { label: 'SKYWALK', isHighlighted: true };
    case 'BASEMENT_LINK':
      return { label: 'BASEMENT LINK', isHighlighted: true };
    case 'SHORT_WALK':
    case 'LAST_MILE':
      if (walkDistanceM !== null && walkDistanceM > 0) {
        const dist =
          walkDistanceM >= 1000
            ? `${(walkDistanceM / 1000).toFixed(1)} km`
            : `${walkDistanceM} m`;
        return { label: `Walk · ${dist}`, isHighlighted: false };
      }
      return { label: linkType === 'LAST_MILE' ? 'Auto / Cab' : 'Short walk', isHighlighted: false };
  }
}

export function buildLandmarkMapsUrl(spot: StationLandmarkLinkItem): string {
  if (spot.externalMapsQuery && spot.externalMapsQuery.trim().length > 0) {
    return buildPlaceSearchUrl(spot.externalMapsQuery);
  }
  if (spot.lat !== null && spot.lng !== null) {
    return `https://www.google.com/maps/search/?api=1&query=${spot.lat.toFixed(6)},${spot.lng.toFixed(6)}`;
  }
  return buildPlaceSearchUrl(`${spot.name} Delhi NCR`);
}
