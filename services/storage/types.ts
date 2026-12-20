/**
 * Pure TypeScript domain contracts for the Milestone 10A offline SQLite snapshot
 * schema (SNAPSHOT_SCHEMA_VERSION = "1.0.0").
 *
 * Kept free of React Native / Expo imports so domain engines and unit tests
 * can run directly in Node.js without native binaries.
 */

export const SNAPSHOT_SCHEMA_VERSION = '1.5.0' as const;
export const SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS = ['1.0.0', '1.1.0', '1.2.0', '1.3.0', '1.4.0', '1.5.0'] as const;

export function isSupportedSnapshotSchemaVersion(version: string): boolean {
  return (SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS as readonly string[]).includes(version);
}

export const REQUIRED_SNAPSHOT_TABLES = [
  'snapshot_meta',
  'stations',
  'station_aliases',
  'boarding_nodes',
  'graph_edges',
  'fare_rules',
] as const;

export const REQUIRED_SNAPSHOT_META_KEYS = [
  'schema_version',
  'dataset_version_id',
  'verification_status',
  'graph_checksum_sha256',
  'operator_ids_json',
  'compiled_at_utc',
] as const;

export interface SnapshotMetadata {
  readonly schemaVersion: string;
  readonly datasetVersionId: string;
  readonly verificationStatus: string;
  readonly graphChecksumSha256: string;
  readonly rulesetChecksumSha256: string | null;
  readonly operatorIds: readonly string[];
  readonly compiledAtUtc: string;
}

export type SnapshotState =
  | {
      readonly status: 'ready';
      readonly databaseName: string;
      readonly metadata: SnapshotMetadata;
    }
  | {
      readonly status: 'no_snapshot';
      readonly reason: string;
    }
  | {
      readonly status: 'error';
      readonly errorMessage: string;
    };

export interface OfflineStationRecord {
  readonly stationId: string;
  readonly stationName: string;
  readonly normalizedName: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly operatorId: string;
}

export interface BoardingNodeRecord {
  readonly nodeId: string;
  readonly stationId: string;
  readonly lineId: string;
  readonly lineCode: string;
  readonly operatorId: string;
  readonly sequenceOrder: number;
  readonly latitude: number | null;
  readonly longitude: number | null;
}

export type EdgeType = 'TRACK' | 'INTERCHANGE' | 'WALK';

export interface GraphEdgeRecord {
  readonly edgeId: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly edgeType: EdgeType;
  readonly lineId: string | null;
  readonly durationSec: number | null;
  readonly distanceM: number | null;
  readonly walkDistanceM: number | null;
  readonly isTransfer: boolean;
  readonly isOperatorChange: boolean;
  readonly isPaidArea: boolean | null;
  readonly requiresNewTicket: boolean | null;
}

export interface OfflineTransitGraph {
  readonly metadata: SnapshotMetadata;
  readonly stations: ReadonlyMap<string, OfflineStationRecord>;
  readonly nodes: ReadonlyMap<string, BoardingNodeRecord>;
  readonly stationNodes: ReadonlyMap<string, readonly string[]>;
  readonly adjacency: ReadonlyMap<string, readonly GraphEdgeRecord[]>;
}

export type FareRuleType =
  | 'DISTANCE_SLAB'
  | 'STATION_COUNT_SLAB'
  | 'FLAT_FARE'
  | 'CORRIDOR_OVERRIDE';

export type DayType = 'WEEKDAY' | 'SUNDAY_HOLIDAY' | 'ALL';

export type PaymentMethod = 'TOKEN' | 'SMART_CARD';

export interface FareRuleRecord {
  readonly ruleId: string;
  readonly operatorId: string;
  readonly lineId: string | null;
  readonly ruleType: FareRuleType;
  readonly dayType: DayType;
  /** Exact decimal string from SQLite TEXT column (never pre-parsed as float). */
  readonly minValue: string | null;
  /** Exact decimal string from SQLite TEXT column (never pre-parsed as float). */
  readonly maxValue: string | null;
  /** Exact decimal string in INR from SQLite TEXT column. */
  readonly baseFareInr: string;
  /** Exact decimal percentage string from SQLite TEXT column. */
  readonly smartCardDiscountPct: string;
  /** Exact decimal percentage string from SQLite TEXT column. */
  readonly offPeakDiscountPct: string;
  /** ISO-8601 calendar date (YYYY-MM-DD). */
  readonly validFrom: string;
  /** ISO-8601 calendar date (YYYY-MM-DD) or null if open-ended. */
  readonly validTo: string | null;
  readonly currency: string;
}

export interface StationGateRecord {
  readonly gateId: string;
  readonly stationId: string;
  readonly gateName: string;
  readonly landmark: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly isAccessible: boolean | null;
}

export interface StationFacilityRecord {
  readonly stationId: string;
  readonly hasParking: boolean | null;
  readonly parkingDetails: string | null;
  readonly rawAttributesJson: string | null;
}

export type TimingDayType = 'WEEKDAY' | 'SATURDAY' | 'SUNDAY' | 'ALL';

export type PlatformVerificationStatus = 'verified' | 'unverified';

export interface StationPlatformRecord {
  readonly stationId: string;
  readonly lineId: string;
  readonly directionHeadsign: string;
  readonly platformCode: string;
  readonly platformLabel: string;
  readonly notes: string | null;
  readonly verificationStatus: PlatformVerificationStatus;
}

export interface StationTimingRecord {
  readonly timingId: string;
  readonly stationId: string;
  readonly lineId: string;
  readonly lineCode: string;
  readonly directionHeadsign: string;
  readonly dayType: TimingDayType;
  readonly firstTrainTime: string;
  readonly lastTrainTime: string;
  readonly tripCount: number;
}

export type AmenityAreaAccess = 'paid' | 'unpaid' | 'both' | 'unknown';

export interface StationAmenityRecord {
  readonly stationId: string;
  readonly hasFoodCourt: boolean | null;
  readonly hasSnackShops: boolean | null;
  readonly hasWashroom: boolean | null;
  readonly hasAtm: boolean | null;
  readonly hasLift: boolean | null;
  readonly retailHubName: string | null;
  readonly areaAccess: AmenityAreaAccess;
  readonly sourceAttribution: string;
  readonly lastVerifiedDate: string | null;
}

export type FacilityCategory =
  | 'LIFT'
  | 'ESCALATOR'
  | 'ATM'
  | 'WASHROOM'
  | 'PARKING'
  | 'WATER'
  | 'LOCKER'
  | 'FIRST_AID'
  | 'FEEDING_ROOM'
  | 'WHEELCHAIR'
  | 'EV_CHARGING'
  | 'SKYWALK_TRAVELATOR';

export type FacilityAvailabilityStatus =
  | 'AVAILABLE'
  | 'LIMITED'
  | 'UNAVAILABLE'
  | 'UNKNOWN';

export type FacilityZone = 'PAID' | 'UNPAID' | 'BOTH' | 'EXTERNAL' | 'UNKNOWN';

export type FacilityLevel = 'STREET' | 'CONCOURSE' | 'PLATFORM' | 'MULTI';

export type VerificationLevel =
  | 'VERIFIED'
  | 'DMRC_OFFICIAL'
  | 'OSM_DERIVED'
  | 'COMMUNITY';

export interface StationFacilityItem {
  readonly facilityId: string;
  readonly stationId: string;
  readonly category: FacilityCategory;
  readonly title: string;
  readonly availabilityStatus: FacilityAvailabilityStatus;
  readonly zone: FacilityZone;
  readonly level: FacilityLevel | null;
  readonly nearestGateCode: string | null;
  readonly quantity: number | null;
  readonly isAccessible: boolean | null;
  readonly details: string | null;
  readonly metadataJson: string | null;
  readonly verificationLevel: VerificationLevel;
}

export type FoodRetailVenueType =
  | 'FOOD_COURT'
  | 'CAFE'
  | 'QUICK_BITES'
  | 'KIOSK'
  | 'CONVENIENCE'
  | 'PHARMACY'
  | 'RETAIL';

export type FoodRetailZone = 'PAID' | 'UNPAID' | 'BOTH' | 'UNKNOWN';

export interface StationFoodRetailItem {
  readonly venueId: string;
  readonly stationId: string;
  readonly name: string;
  readonly venueType: FoodRetailVenueType;
  readonly zone: FoodRetailZone;
  readonly level: string | null;
  readonly nearestGateCode: string | null;
  readonly summary: string | null;
  readonly openingHours: string | null;
  readonly verificationLevel: VerificationLevel;
  readonly updatedAt: string | null;
}

export type LandmarkCategory =
  | 'MALL'
  | 'MARKET'
  | 'HOSPITAL'
  | 'COLLEGE'
  | 'OFFICE_HUB'
  | 'MONUMENT'
  | 'RAILWAY'
  | 'AIRPORT'
  | 'BUS_TERMINAL'
  | 'STADIUM'
  | 'GOVERNMENT'
  | 'PARK'
  | 'RELIGIOUS'
  | 'HOTEL_HUB';

export type LandmarkLinkType =
  | 'DIRECT_CONCOURSE'
  | 'SKYWALK'
  | 'BASEMENT_LINK'
  | 'SHORT_WALK'
  | 'LAST_MILE';

export interface StationLandmarkLinkItem {
  readonly stationId: string;
  readonly landmarkId: string;
  readonly name: string;
  readonly aliasesText: string;
  readonly category: LandmarkCategory;
  readonly locality: string | null;
  readonly lat: number | null;
  readonly lng: number | null;
  readonly popularityScore: number;
  readonly externalMapsQuery: string | null;
  readonly verificationLevel: VerificationLevel;
  readonly linkType: LandmarkLinkType;
  readonly recommendedGateCode: string | null;
  readonly walkDistanceM: number | null;
  readonly walkTimeMin: number | null;
  readonly wayfindingNote: string | null;
  readonly isPrimaryStation: boolean;
  readonly displayOrder: number;
}

export interface StationHubData {
  readonly stationId: string;
  readonly facilities: readonly StationFacilityItem[];
  readonly foodRetail: readonly StationFoodRetailItem[];
  readonly linkedSpots: readonly StationLandmarkLinkItem[];
}

export interface StationDetailsRecord {
  readonly station: OfflineStationRecord;
  readonly boardingNodes: readonly BoardingNodeRecord[];
  readonly gates: readonly StationGateRecord[];
  readonly facility: StationFacilityRecord | null;
  readonly timings?: readonly StationTimingRecord[];
  readonly platforms?: readonly StationPlatformRecord[];
  readonly amenities?: StationAmenityRecord | null;
}

export interface LandmarkStationMatch {
  readonly station: OfflineStationRecord;
  readonly gateName: string;
  readonly landmark: string;
}

export type StationAliasType = 'FORMER_NAME' | 'SPELLING_VARIANT' | 'LOCAL_NAME';

export interface StationAliasRecord {
  readonly stationId: string;
  readonly aliasName: string;
  readonly aliasType?: StationAliasType;
  readonly isPrimaryFormerName?: boolean;
}

export interface TransitRepository {
  getMetadata(): Promise<SnapshotMetadata | null>;
  searchStations(query: string, limit?: number): Promise<OfflineStationRecord[]>;
  searchStationsByGateLandmark(
    query: string,
    limit?: number,
  ): Promise<LandmarkStationMatch[]>;
  listAllStations(): Promise<OfflineStationRecord[]>;
  listAllBoardingNodes(): Promise<BoardingNodeRecord[]>;
  listAllStationAliases(): Promise<StationAliasRecord[]>;
  listAllStationGates(): Promise<StationGateRecord[]>;
  listAllStationFacilities(): Promise<StationFacilityRecord[]>;
  getStationById(stationId: string): Promise<OfflineStationRecord | null>;
  getBoardingNodesByStation(stationId: string): Promise<BoardingNodeRecord[]>;
  getStationGates(stationId: string): Promise<StationGateRecord[]>;
  getStationFacility(stationId: string): Promise<StationFacilityRecord | null>;
  getStationTimings(stationId: string): Promise<StationTimingRecord[]>;
  listAllStationTimings(): Promise<StationTimingRecord[]>;
  getStationPlatforms(stationId: string): Promise<StationPlatformRecord[]>;
  listAllStationPlatforms(): Promise<StationPlatformRecord[]>;
  getStationAmenities(stationId: string): Promise<StationAmenityRecord | null>;
  listAllStationAmenities(): Promise<StationAmenityRecord[]>;
  getStationHubData(stationId: string): Promise<StationHubData>;
  getStationDetails(stationId: string): Promise<StationDetailsRecord | null>;
  loadGraphSnapshot(): Promise<OfflineTransitGraph>;
  getFareRules(): Promise<FareRuleRecord[]>;
}

export class SnapshotValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotValidationError';
  }
}

export function normalizeSearchQuery(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Parses and validates raw `snapshot_meta` key/value rows against the
 * Milestone 10A contract (schema_version === "1.0.0").
 */
export function parseSnapshotMetaRows(
  rows: readonly { readonly key: string; readonly value: string }[],
): SnapshotMetadata {
  const map = new Map<string, string>();
  for (const row of rows) {
    map.set(row.key, row.value);
  }

  for (const requiredKey of REQUIRED_SNAPSHOT_META_KEYS) {
    const val = map.get(requiredKey);
    if (val === undefined || val.trim().length === 0) {
      throw new SnapshotValidationError(
        `Snapshot metadata is missing required key '${requiredKey}'.`,
      );
    }
  }

  const schemaVersion = map.get('schema_version')!;
  if (!isSupportedSnapshotSchemaVersion(schemaVersion)) {
    throw new SnapshotValidationError(
      `Unsupported snapshot schema_version '${schemaVersion}' (supported: ${SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS.join(', ')}).`,
    );
  }

  let parsedOperators: unknown;
  try {
    parsedOperators = JSON.parse(map.get('operator_ids_json')!);
  } catch {
    throw new SnapshotValidationError(
      "Snapshot metadata key 'operator_ids_json' is not valid JSON.",
    );
  }

  if (
    !Array.isArray(parsedOperators) ||
    !parsedOperators.every((item): item is string => typeof item === 'string')
  ) {
    throw new SnapshotValidationError(
      "Snapshot metadata key 'operator_ids_json' must be a JSON string array.",
    );
  }

  const rulesetChecksum = map.get('ruleset_checksum_sha256');
  return {
    schemaVersion,
    datasetVersionId: map.get('dataset_version_id')!,
    verificationStatus: map.get('verification_status')!,
    graphChecksumSha256: map.get('graph_checksum_sha256')!,
    rulesetChecksumSha256:
      rulesetChecksum && rulesetChecksum.trim().length > 0 ? rulesetChecksum : null,
    operatorIds: parsedOperators,
    compiledAtUtc: map.get('compiled_at_utc')!,
  };
}
