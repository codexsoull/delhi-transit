/**
 * Pure TypeScript parser for structured DMRC facility attributes stored in
 * `station_facilities.raw_attributes_json`.
 *
 * Kept free of React Native / Expo imports so it executes in Node.js CI.
 * Missing or unparseable fields are returned honestly as `null`.
 */

import type { StationFacilityRecord } from '../storage/types';

export type StationStructureType = 'Elevated' | 'Underground' | 'At-Grade' | null;

export interface StructuredParkingCapacities {
  readonly cycle: number | null;
  readonly motorcycle: number | null;
  readonly car: number | null;
}

export interface StructuredStationFacilities {
  readonly structureType: StationStructureType;
  readonly hasWashroom: boolean | null;
  readonly washroomLabel: string | null;
  readonly hasParking: boolean | null;
  readonly parkingGateLocation: string | null;
  readonly parkingCapacities: StructuredParkingCapacities;
}

function cleanAttrString(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return String(raw);
    }
    if (typeof raw === 'boolean') {
      return raw ? '1' : '0';
    }
    return null;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseStructureType(rawElevated: unknown): StationStructureType {
  const clean = cleanAttrString(rawElevated);
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (
    lower === '1' ||
    lower === 'true' ||
    lower === 'yes' ||
    lower === 'elevated'
  ) {
    return 'Elevated';
  }
  if (
    lower === '0' ||
    lower === 'false' ||
    lower === 'no' ||
    lower === 'underground'
  ) {
    return 'Underground';
  }
  if (
    lower === 'at-grade' ||
    lower === 'at grade' ||
    lower === 'grade'
  ) {
    return 'At-Grade';
  }
  return null;
}

function parseWashroomInfo(rawToilet: unknown): {
  readonly hasWashroom: boolean | null;
  readonly washroomLabel: string | null;
} {
  const clean = cleanAttrString(rawToilet);
  if (!clean) {
    return { hasWashroom: null, washroomLabel: null };
  }
  const lower = clean.toLowerCase();
  if (
    lower === '0' ||
    lower === 'false' ||
    lower === 'no' ||
    lower === 'na' ||
    lower === 'n/a' ||
    lower === 'nil' ||
    lower === 'none'
  ) {
    return { hasWashroom: false, washroomLabel: 'Not listed' };
  }
  if (lower === '1' || lower === 'true' || lower === 'yes') {
    return { hasWashroom: true, washroomLabel: 'Available' };
  }
  const numeric = Number(clean);
  if (Number.isInteger(numeric) && numeric > 0) {
    return {
      hasWashroom: true,
      washroomLabel: numeric === 1 ? 'Available' : `Available (${numeric})`,
    };
  }
  return { hasWashroom: true, washroomLabel: clean };
}

function parsePositiveInt(raw: unknown): number | null {
  const clean = cleanAttrString(raw);
  if (!clean) return null;
  const numeric = Number(clean);
  if (!Number.isInteger(numeric) || numeric <= 0) {
    return null;
  }
  return numeric;
}

function parseGateLocation(raw: unknown): string | null {
  const clean = cleanAttrString(raw);
  if (!clean) return null;
  const lower = clean.toLowerCase();
  if (
    lower === '0' ||
    lower === 'na' ||
    lower === 'n/a' ||
    lower === 'nil' ||
    lower === 'none'
  ) {
    return null;
  }
  return clean;
}

/**
 * Extracts verified structure, washroom, and vehicle parking capacities from
 * `station_facilities.raw_attributes_json` without fabricating missing values.
 */
export function parseStructuredFacilities(
  facility: StationFacilityRecord | null,
): StructuredStationFacilities {
  let attrs: Record<string, unknown> = {};
  if (facility?.rawAttributesJson) {
    try {
      const parsed: unknown = JSON.parse(facility.rawAttributesJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        attrs = parsed as Record<string, unknown>;
      }
    } catch {
      attrs = {};
    }
  }

  const structureType = parseStructureType(attrs.elevated);
  const { hasWashroom, washroomLabel } = parseWashroomInfo(attrs.toilet);

  return {
    structureType,
    hasWashroom,
    washroomLabel,
    hasParking: facility?.hasParking ?? null,
    parkingGateLocation: parseGateLocation(attrs.gate_location),
    parkingCapacities: {
      cycle: parsePositiveInt(attrs.parking_cycle),
      motorcycle: parsePositiveInt(attrs.parking_motorcycle),
      car: parsePositiveInt(attrs.parking_car),
    },
  };
}
