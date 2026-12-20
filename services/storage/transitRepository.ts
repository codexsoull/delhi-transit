import {
  getActiveSnapshotHandle,
  subscribeToSnapshotChanges,
  type SnapshotHandle,
} from '@/services/storage/database';
import {
  buildSnapshotCacheKey,
  filterCachedStations,
  indexByStation,
  SnapshotRepositoryCache,
} from '@/services/storage/repositoryCache';
import { buildStationHubData } from '@/services/stations/stationHub';
import {
  normalizeSearchQuery,
  type AmenityAreaAccess,
  type BoardingNodeRecord,
  type DayType,
  type EdgeType,
  type FacilityAvailabilityStatus,
  type FacilityCategory,
  type FacilityLevel,
  type FacilityZone,
  type FareRuleRecord,
  type FareRuleType,
  type FoodRetailVenueType,
  type FoodRetailZone,
  type GraphEdgeRecord,
  type LandmarkCategory,
  type LandmarkLinkType,
  type LandmarkStationMatch,
  type OfflineStationRecord,
  type OfflineTransitGraph,
  type PlatformVerificationStatus,
  type SnapshotMetadata,
  type StationAliasRecord,
  type StationAmenityRecord,
  type StationDetailsRecord,
  type StationFacilityItem,
  type StationFacilityRecord,
  type StationFoodRetailItem,
  type StationGateRecord,
  type StationHubData,
  type StationLandmarkLinkItem,
  type StationPlatformRecord,
  type StationTimingRecord,
  type TimingDayType,
  type TransitRepository,
  type VerificationLevel,
} from '@/services/storage/types';

interface StationRow {
  station_id: string;
  station_name: string;
  normalized_name: string;
  latitude: number | null;
  longitude: number | null;
  operator_id: string;
}

interface BoardingNodeRow {
  node_id: string;
  station_id: string;
  line_id: string;
  line_code: string;
  operator_id: string;
  sequence_order: number;
  latitude: number | null;
  longitude: number | null;
}

interface GraphEdgeRow {
  edge_id: string;
  from_node_id: string;
  to_node_id: string;
  edge_type: EdgeType;
  line_id: string | null;
  duration_sec: number | null;
  distance_m: number | null;
  walk_distance_m: number | null;
  is_transfer: number;
  is_operator_change: number;
  is_paid_area: number | null;
  requires_new_ticket: number | null;
}

interface FareRuleRow {
  rule_id: string;
  operator_id: string;
  line_id: string | null;
  rule_type: FareRuleType;
  day_type: DayType;
  min_value: string | null;
  max_value: string | null;
  base_fare_inr: string;
  smart_card_discount_pct: string;
  off_peak_discount_pct: string;
  valid_from: string;
  valid_to: string | null;
  currency: string;
}

function mapStationRow(row: StationRow): OfflineStationRecord {
  return {
    stationId: row.station_id,
    stationName: row.station_name,
    normalizedName: row.normalized_name,
    latitude: row.latitude,
    longitude: row.longitude,
    operatorId: row.operator_id,
  };
}

function mapBoardingNodeRow(row: BoardingNodeRow): BoardingNodeRecord {
  return {
    nodeId: row.node_id,
    stationId: row.station_id,
    lineId: row.line_id,
    lineCode: row.line_code,
    operatorId: row.operator_id,
    sequenceOrder: row.sequence_order,
    latitude: row.latitude,
    longitude: row.longitude,
  };
}

function mapGraphEdgeRow(row: GraphEdgeRow): GraphEdgeRecord {
  return {
    edgeId: row.edge_id,
    fromNodeId: row.from_node_id,
    toNodeId: row.to_node_id,
    edgeType: row.edge_type,
    lineId: row.line_id,
    durationSec: row.duration_sec,
    distanceM: row.distance_m,
    walkDistanceM: row.walk_distance_m,
    isTransfer: row.is_transfer === 1,
    isOperatorChange: row.is_operator_change === 1,
    isPaidArea: row.is_paid_area === null ? null : row.is_paid_area === 1,
    requiresNewTicket:
      row.requires_new_ticket === null ? null : row.requires_new_ticket === 1,
  };
}

interface StationGateRow {
  gate_id: string;
  station_id: string;
  gate_name: string;
  landmark: string | null;
  latitude: number | null;
  longitude: number | null;
  is_accessible: number | null;
}

interface StationFacilityRow {
  station_id: string;
  has_parking: number | null;
  parking_details: string | null;
  raw_attributes_json: string | null;
}

interface StationTimingRow {
  timing_id: string;
  station_id: string;
  line_id: string;
  line_code: string;
  direction_headsign: string;
  day_type: TimingDayType;
  first_train_time: string;
  last_train_time: string;
  trip_count: number;
}

interface StationPlatformRow {
  station_id: string;
  line_id: string;
  direction_headsign: string;
  platform_code: string;
  platform_label: string;
  notes: string | null;
  verification_status: PlatformVerificationStatus;
}

interface StationAmenityRow {
  station_id: string;
  has_food_court: number | null;
  has_snack_shops: number | null;
  has_washroom: number | null;
  has_atm: number | null;
  has_lift: number | null;
  retail_hub_name: string | null;
  area_access: AmenityAreaAccess;
  source_attribution: string;
  last_verified_date: string | null;
}

interface StationFacilityItemRow {
  facility_id: string;
  station_id: string;
  category: FacilityCategory;
  title: string;
  availability_status: FacilityAvailabilityStatus;
  zone: FacilityZone;
  level: FacilityLevel | null;
  nearest_gate_code: string | null;
  quantity: number | null;
  is_accessible: number | null;
  details: string | null;
  metadata_json: string | null;
  verification_level: VerificationLevel;
}

interface StationFoodRetailRow {
  venue_id: string;
  station_id: string;
  name: string;
  venue_type: FoodRetailVenueType;
  zone: FoodRetailZone;
  level: string | null;
  nearest_gate_code: string | null;
  summary: string | null;
  opening_hours: string | null;
  verification_level: VerificationLevel;
  updated_at: string | null;
}

interface StationLandmarkLinkRow {
  station_id: string;
  landmark_id: string;
  name: string;
  aliases_text: string;
  category: LandmarkCategory;
  locality: string | null;
  lat: number | null;
  lng: number | null;
  popularity_score: number;
  external_maps_query: string | null;
  verification_level: VerificationLevel;
  link_type: LandmarkLinkType;
  recommended_gate_code: string | null;
  walk_distance_m: number | null;
  walk_time_min: number | null;
  wayfinding_note: string | null;
  is_primary_station: number;
  display_order: number;
}

function mapStationGateRow(row: StationGateRow): StationGateRecord {
  return {
    gateId: row.gate_id,
    stationId: row.station_id,
    gateName: row.gate_name,
    landmark: row.landmark,
    latitude: row.latitude,
    longitude: row.longitude,
    isAccessible: row.is_accessible === null ? null : row.is_accessible === 1,
  };
}

function mapStationFacilityRow(row: StationFacilityRow): StationFacilityRecord {
  return {
    stationId: row.station_id,
    hasParking: row.has_parking === null ? null : row.has_parking === 1,
    parkingDetails: row.parking_details,
    rawAttributesJson: row.raw_attributes_json,
  };
}

function mapStationTimingRow(row: StationTimingRow): StationTimingRecord {
  return {
    timingId: row.timing_id,
    stationId: row.station_id,
    lineId: row.line_id,
    lineCode: row.line_code,
    directionHeadsign: row.direction_headsign,
    dayType: row.day_type,
    firstTrainTime: row.first_train_time,
    lastTrainTime: row.last_train_time,
    tripCount: row.trip_count,
  };
}

function mapStationPlatformRow(row: StationPlatformRow): StationPlatformRecord {
  return {
    stationId: row.station_id,
    lineId: row.line_id,
    directionHeadsign: row.direction_headsign,
    platformCode: row.platform_code,
    platformLabel: row.platform_label,
    notes: row.notes,
    verificationStatus:
      row.verification_status === 'verified' ? 'verified' : 'unverified',
  };
}

function intToOptionalBool(value: number | null): boolean | null {
  if (value === null || value === undefined) return null;
  return value === 1;
}

function mapStationAmenityRow(row: StationAmenityRow): StationAmenityRecord {
  const access = row.area_access;
  const normalizedAccess: AmenityAreaAccess =
    access === 'paid' || access === 'unpaid' || access === 'both'
      ? access
      : 'unknown';
  return {
    stationId: row.station_id,
    hasFoodCourt: intToOptionalBool(row.has_food_court),
    hasSnackShops: intToOptionalBool(row.has_snack_shops),
    hasWashroom: intToOptionalBool(row.has_washroom),
    hasAtm: intToOptionalBool(row.has_atm),
    hasLift: intToOptionalBool(row.has_lift),
    retailHubName: row.retail_hub_name,
    areaAccess: normalizedAccess,
    sourceAttribution: row.source_attribution,
    lastVerifiedDate: row.last_verified_date,
  };
}

function mapFareRuleRow(row: FareRuleRow): FareRuleRecord {
  return {
    ruleId: row.rule_id,
    operatorId: row.operator_id,
    lineId: row.line_id,
    ruleType: row.rule_type,
    dayType: row.day_type,
    minValue: row.min_value,
    maxValue: row.max_value,
    baseFareInr: row.base_fare_inr,
    smartCardDiscountPct: row.smart_card_discount_pct,
    offPeakDiscountPct: row.off_peak_discount_pct,
    validFrom: row.valid_from,
    validTo: row.valid_to,
    currency: row.currency,
  };
}

/**
 * Read-only `expo-sqlite` implementation of `TransitRepository` backed by the
 * Milestone 10A schema and indexes, with snapshot-keyed in-memory caching.
 */
export class ExpoSqliteTransitRepository implements TransitRepository {
  private readonly cache = new SnapshotRepositoryCache();
  private unsubSnapshotChanges: (() => void) | null = null;

  private ensureCacheSubscription(): void {
    if (!this.unsubSnapshotChanges) {
      this.unsubSnapshotChanges = subscribeToSnapshotChanges(() => {
        this.cache.clear();
      });
    }
  }

  private cacheKey(handle: SnapshotHandle): string {
    this.ensureCacheSubscription();
    return buildSnapshotCacheKey(handle.databaseName, handle.metadata);
  }

  private async getTableNames(handle: SnapshotHandle): Promise<Set<string>> {
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'tableNames', async () => {
      const rows = await handle.db.getAllAsync<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table';",
      );
      return new Set(rows.map((r) => r.name));
    });
  }

  private async getStationsMap(
    handle: SnapshotHandle,
  ): Promise<ReadonlyMap<string, OfflineStationRecord>> {
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'stationById', async () => {
      const stations = await this.listAllStations();
      const map = new Map<string, OfflineStationRecord>();
      for (const s of stations) {
        map.set(s.stationId, s);
      }
      return map;
    });
  }

  private async getNodesByStationMap(
    handle: SnapshotHandle,
  ): Promise<ReadonlyMap<string, readonly BoardingNodeRecord[]>> {
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'nodesByStation', async () => {
      const nodes = await this.listAllBoardingNodes();
      return indexByStation(nodes, (n) => n.stationId);
    });
  }

  private async getGatesByStationMap(
    handle: SnapshotHandle,
  ): Promise<ReadonlyMap<string, readonly StationGateRecord[]>> {
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'gatesByStation', async () => {
      const gates = await this.listAllStationGates();
      return indexByStation(gates, (g) => g.stationId);
    });
  }

  private async getFacilityByStationMap(
    handle: SnapshotHandle,
  ): Promise<ReadonlyMap<string, StationFacilityRecord>> {
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'facilityByStation', async () => {
      const facilities = await this.listAllStationFacilities();
      const map = new Map<string, StationFacilityRecord>();
      for (const f of facilities) {
        map.set(f.stationId, f);
      }
      return map;
    });
  }

  private async getPlatformsByStationMap(
    handle: SnapshotHandle,
  ): Promise<ReadonlyMap<string, readonly StationPlatformRecord[]>> {
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'platformsByStation', async () => {
      const platforms = await this.listAllStationPlatforms();
      return indexByStation(platforms, (p) => p.stationId);
    });
  }

  private async getAmenityByStationMap(
    handle: SnapshotHandle,
  ): Promise<ReadonlyMap<string, StationAmenityRecord>> {
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'amenityByStation', async () => {
      const amenities = await this.listAllStationAmenities();
      const map = new Map<string, StationAmenityRecord>();
      for (const a of amenities) {
        map.set(a.stationId, a);
      }
      return map;
    });
  }

  async getMetadata(): Promise<SnapshotMetadata | null> {
    const handle = await getActiveSnapshotHandle();
    return handle ? handle.metadata : null;
  }

  async searchStations(query: string, limit = 25): Promise<OfflineStationRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const [stations, aliases] = await Promise.all([
      this.listAllStations(),
      this.listAllStationAliases(),
    ]);
    return filterCachedStations(query, stations, aliases, limit);
  }

  async searchStationsByGateLandmark(
    query: string,
    limit = 15,
  ): Promise<LandmarkStationMatch[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const normalized = normalizeSearchQuery(query);
    if (normalized.length < 2) {
      return [];
    }

    const tables = await this.getTableNames(handle);
    if (!tables.has('station_gates')) {
      return [];
    }

    const [stationsMap, gates] = await Promise.all([
      this.getStationsMap(handle),
      this.listAllStationGates(),
    ]);

    const boundedLimit = Math.max(1, Math.min(limit, 50));
    const matches: { match: LandmarkStationMatch; isPrefix: boolean }[] = [];
    const seenStations = new Set<string>();

    for (const gate of gates) {
      if (!gate.landmark) continue;
      const lowerLandmark = gate.landmark.toLowerCase();
      if (!lowerLandmark.includes(normalized)) continue;
      if (seenStations.has(gate.stationId)) continue;
      const station = stationsMap.get(gate.stationId);
      if (!station) continue;
      seenStations.add(gate.stationId);
      matches.push({
        match: {
          station,
          gateName: gate.gateName,
          landmark: gate.landmark,
        },
        isPrefix: lowerLandmark.startsWith(normalized),
      });
    }

    matches.sort((a, b) => {
      if (a.isPrefix !== b.isPrefix) return a.isPrefix ? -1 : 1;
      if (a.match.station.normalizedName < b.match.station.normalizedName) return -1;
      if (a.match.station.normalizedName > b.match.station.normalizedName) return 1;
      return a.match.gateName.localeCompare(b.match.gateName);
    });

    return matches.slice(0, boundedLimit).map((item) => item.match);
  }

  async listAllStations(): Promise<OfflineStationRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'stations', async () => {
      const rows = await handle.db.getAllAsync<StationRow>(
        `SELECT station_id, station_name, normalized_name, latitude, longitude, operator_id
         FROM stations
         ORDER BY normalized_name ASC, station_id ASC;`,
      );
      return rows.map(mapStationRow);
    });
  }

  async listAllBoardingNodes(): Promise<BoardingNodeRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'boardingNodes', async () => {
      const rows = await handle.db.getAllAsync<BoardingNodeRow>(
        `SELECT node_id, station_id, line_id, line_code, operator_id, sequence_order, latitude, longitude
         FROM boarding_nodes
         ORDER BY operator_id ASC, line_code ASC, sequence_order ASC, node_id ASC;`,
      );
      return rows.map(mapBoardingNodeRow);
    });
  }

  async listAllStationAliases(): Promise<StationAliasRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tables = await this.getTableNames(handle);
    if (!tables.has('station_aliases')) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'aliases', async () => {
      const colInfo = await handle.db.getAllAsync<{ name: string }>(
        'PRAGMA table_info(station_aliases);',
      );
      const colNames = new Set(colInfo.map((c) => c.name));
      if (colNames.has('alias_type') && colNames.has('is_primary_former_name')) {
        const rows = await handle.db.getAllAsync<{
          station_id: string;
          alias_name: string;
          alias_type: string;
          is_primary_former_name: number;
        }>(
          `SELECT station_id, alias_name, alias_type, is_primary_former_name
           FROM station_aliases
           ORDER BY station_id ASC, normalized_alias ASC;`,
        );
        return rows.map((row) => ({
          stationId: row.station_id,
          aliasName: row.alias_name,
          aliasType:
            row.alias_type === 'FORMER_NAME' ||
            row.alias_type === 'LOCAL_NAME' ||
            row.alias_type === 'SPELLING_VARIANT'
              ? row.alias_type
              : 'SPELLING_VARIANT',
          isPrimaryFormerName: row.is_primary_former_name === 1,
        }));
      }

      const rows = await handle.db.getAllAsync<{
        station_id: string;
        alias_name: string;
      }>(
        `SELECT station_id, alias_name
         FROM station_aliases
         ORDER BY station_id ASC, normalized_alias ASC;`,
      );
      return rows.map((row) => ({
        stationId: row.station_id,
        aliasName: row.alias_name,
        aliasType: 'SPELLING_VARIANT' as const,
        isPrimaryFormerName: false,
      }));
    });
  }

  async listAllStationGates(): Promise<StationGateRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tables = await this.getTableNames(handle);
    if (!tables.has('station_gates')) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'gates', async () => {
      const rows = await handle.db.getAllAsync<StationGateRow>(
        `SELECT gate_id, station_id, gate_name, landmark, latitude, longitude, is_accessible
         FROM station_gates
         ORDER BY station_id ASC, gate_name ASC, gate_id ASC;`,
      );
      return rows.map(mapStationGateRow);
    });
  }

  async listAllStationFacilities(): Promise<StationFacilityRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tables = await this.getTableNames(handle);
    if (!tables.has('station_facilities')) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'facilities', async () => {
      const colInfo = await handle.db.getAllAsync<{ name: string }>(
        'PRAGMA table_info(station_facilities);',
      );
      const colNames = new Set(colInfo.map((c) => c.name));
      if (colNames.has('category')) {
        const rows = await handle.db.getAllAsync<
          StationFacilityRow & { category: string }
        >(
          `SELECT station_id, category, has_parking, parking_details, raw_attributes_json
           FROM station_facilities
           WHERE has_parking IS NOT NULL OR raw_attributes_json IS NOT NULL
           ORDER BY station_id ASC, CASE WHEN category = 'PARKING' THEN 0 ELSE 1 END ASC;`,
        );
        const byStation = new Map<string, StationFacilityRecord>();
        for (const r of rows) {
          if (!byStation.has(r.station_id)) {
            byStation.set(r.station_id, mapStationFacilityRow(r));
          }
        }
        return [...byStation.values()];
      }

      const rows = await handle.db.getAllAsync<StationFacilityRow>(
        `SELECT station_id, has_parking, parking_details, raw_attributes_json
         FROM station_facilities
         ORDER BY station_id ASC;`,
      );
      return rows.map(mapStationFacilityRow);
    });
  }

  private async listAllFacilityItems(
    handle: SnapshotHandle,
  ): Promise<readonly StationFacilityItem[]> {
    const tables = await this.getTableNames(handle);
    if (!tables.has('station_facilities')) {
      return [];
    }
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'facilityItems', async () => {
      const colInfo = await handle.db.getAllAsync<{ name: string }>(
        'PRAGMA table_info(station_facilities);',
      );
      const colNames = new Set(colInfo.map((c) => c.name));
      if (!colNames.has('category')) {
        return [];
      }
      const rows = await handle.db.getAllAsync<StationFacilityItemRow>(
        `SELECT facility_id, station_id, category, title, availability_status,
                zone, level, nearest_gate_code, quantity, is_accessible,
                details, metadata_json, verification_level
         FROM station_facilities
         ORDER BY station_id ASC, category ASC, facility_id ASC;`,
      );
      return rows.map((r) => ({
        facilityId: r.facility_id,
        stationId: r.station_id,
        category: r.category,
        title: r.title,
        availabilityStatus: r.availability_status,
        zone: r.zone,
        level: r.level,
        nearestGateCode: r.nearest_gate_code,
        quantity: r.quantity,
        isAccessible: intToOptionalBool(r.is_accessible),
        details: r.details,
        metadataJson: r.metadata_json,
        verificationLevel: r.verification_level,
      }));
    });
  }

  private async listAllFoodRetail(
    handle: SnapshotHandle,
  ): Promise<readonly StationFoodRetailItem[]> {
    const tables = await this.getTableNames(handle);
    if (!tables.has('station_food_retail')) {
      return [];
    }
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'foodRetail', async () => {
      const rows = await handle.db.getAllAsync<StationFoodRetailRow>(
        `SELECT venue_id, station_id, name, venue_type, zone, level,
                nearest_gate_code, summary, opening_hours,
                verification_level, updated_at
         FROM station_food_retail
         ORDER BY station_id ASC, venue_type ASC, venue_id ASC;`,
      );
      return rows.map((r) => ({
        venueId: r.venue_id,
        stationId: r.station_id,
        name: r.name,
        venueType: r.venue_type,
        zone: r.zone,
        level: r.level,
        nearestGateCode: r.nearest_gate_code,
        summary: r.summary,
        openingHours: r.opening_hours,
        verificationLevel: r.verification_level,
        updatedAt: r.updated_at,
      }));
    });
  }

  private async listAllStationLandmarkLinks(
    handle: SnapshotHandle,
  ): Promise<readonly StationLandmarkLinkItem[]> {
    const tables = await this.getTableNames(handle);
    if (!tables.has('linked_landmarks') || !tables.has('station_landmark_links')) {
      return [];
    }
    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'landmarkLinks', async () => {
      const rows = await handle.db.getAllAsync<StationLandmarkLinkRow>(
        `SELECT lk.station_id, lm.landmark_id, lm.name, lm.aliases_text,
                lm.category, lm.locality, lm.lat, lm.lng,
                lm.popularity_score, lm.external_maps_query, lm.verification_level,
                lk.link_type, lk.recommended_gate_code, lk.walk_distance_m,
                lk.walk_time_min, lk.wayfinding_note, lk.is_primary_station,
                lk.display_order
         FROM station_landmark_links lk
         JOIN linked_landmarks lm ON lm.landmark_id = lk.landmark_id
         ORDER BY lk.station_id ASC, lk.display_order ASC, lk.walk_distance_m ASC;`,
      );
      return rows.map((r) => ({
        stationId: r.station_id,
        landmarkId: r.landmark_id,
        name: r.name,
        aliasesText: r.aliases_text,
        category: r.category,
        locality: r.locality,
        lat: r.lat,
        lng: r.lng,
        popularityScore: r.popularity_score,
        externalMapsQuery: r.external_maps_query,
        verificationLevel: r.verification_level,
        linkType: r.link_type,
        recommendedGateCode: r.recommended_gate_code,
        walkDistanceM: r.walk_distance_m,
        walkTimeMin: r.walk_time_min,
        wayfindingNote: r.wayfinding_note,
        isPrimaryStation: r.is_primary_station === 1,
        displayOrder: r.display_order,
      }));
    });
  }

  async getStationHubData(stationId: string): Promise<StationHubData> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return buildStationHubData(stationId, [], [], []);
    }
    const key = this.cacheKey(handle);
    const [facMap, foodMap, linkMap] = await Promise.all([
      this.cache.getOrLoad(key, 'facilityItemsByStation', async () =>
        indexByStation(await this.listAllFacilityItems(handle), (i) => i.stationId),
      ),
      this.cache.getOrLoad(key, 'foodRetailByStation', async () =>
        indexByStation(await this.listAllFoodRetail(handle), (i) => i.stationId),
      ),
      this.cache.getOrLoad(key, 'landmarkLinksByStation', async () =>
        indexByStation(
          await this.listAllStationLandmarkLinks(handle),
          (i) => i.stationId,
        ),
      ),
    ]);
    return buildStationHubData(
      stationId,
      facMap.get(stationId) ?? [],
      foodMap.get(stationId) ?? [],
      linkMap.get(stationId) ?? [],
    );
  }

  async getStationById(stationId: string): Promise<OfflineStationRecord | null> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return null;
    }

    const map = await this.getStationsMap(handle);
    return map.get(stationId) ?? null;
  }

  async getBoardingNodesByStation(stationId: string): Promise<BoardingNodeRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const map = await this.getNodesByStationMap(handle);
    return [...(map.get(stationId) ?? [])];
  }

  async getStationGates(stationId: string): Promise<StationGateRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const map = await this.getGatesByStationMap(handle);
    return [...(map.get(stationId) ?? [])];
  }

  async getStationFacility(
    stationId: string,
  ): Promise<StationFacilityRecord | null> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return null;
    }

    const map = await this.getFacilityByStationMap(handle);
    return map.get(stationId) ?? null;
  }

  async listAllStationTimings(): Promise<StationTimingRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tables = await this.getTableNames(handle);
    if (!tables.has('station_timings')) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'timings', async () => {
      const rows = await handle.db.getAllAsync<StationTimingRow>(
        `SELECT timing_id, station_id, line_id, line_code,
                direction_headsign, day_type, first_train_time, last_train_time, trip_count
         FROM station_timings
         ORDER BY station_id ASC, line_id ASC, day_type ASC, direction_headsign ASC;`,
      );
      return rows.map(mapStationTimingRow);
    });
  }

  async getStationTimings(stationId: string): Promise<StationTimingRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tables = await this.getTableNames(handle);
    if (!tables.has('station_timings')) {
      return [];
    }

    const key = this.cacheKey(handle);
    const map = await this.cache.getOrLoad(key, 'timingsByStation', async () =>
      indexByStation(await this.listAllStationTimings(), (t) => t.stationId),
    );
    return [...(map.get(stationId) ?? [])];
  }

  async getStationPlatforms(stationId: string): Promise<StationPlatformRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const map = await this.getPlatformsByStationMap(handle);
    return [...(map.get(stationId) ?? [])];
  }

  async listAllStationPlatforms(): Promise<StationPlatformRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tables = await this.getTableNames(handle);
    if (!tables.has('station_platforms')) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'platforms', async () => {
      const rows = await handle.db.getAllAsync<StationPlatformRow>(
        `SELECT station_id, line_id, direction_headsign,
                platform_code, platform_label, notes, verification_status
         FROM station_platforms
         ORDER BY station_id ASC, line_id ASC, direction_headsign ASC;`,
      );
      return rows.map(mapStationPlatformRow);
    });
  }

  async getStationAmenities(
    stationId: string,
  ): Promise<StationAmenityRecord | null> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return null;
    }

    const map = await this.getAmenityByStationMap(handle);
    return map.get(stationId) ?? null;
  }

  async listAllStationAmenities(): Promise<StationAmenityRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tables = await this.getTableNames(handle);
    if (!tables.has('station_amenities')) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'amenities', async () => {
      const rows = await handle.db.getAllAsync<StationAmenityRow>(
        `SELECT station_id, has_food_court, has_snack_shops,
                has_washroom, has_atm, has_lift,
                retail_hub_name, area_access,
                source_attribution, last_verified_date
         FROM station_amenities
         ORDER BY station_id ASC;`,
      );
      return rows.map(mapStationAmenityRow);
    });
  }

  async getStationDetails(
    stationId: string,
  ): Promise<StationDetailsRecord | null> {
    const station = await this.getStationById(stationId);
    if (!station) {
      return null;
    }

    const [boardingNodes, gates, facility, timings, platforms, amenities] =
      await Promise.all([
        this.getBoardingNodesByStation(stationId),
        this.getStationGates(stationId),
        this.getStationFacility(stationId),
        this.getStationTimings(stationId),
        this.getStationPlatforms(stationId),
        this.getStationAmenities(stationId),
      ]);

    return {
      station,
      boardingNodes,
      gates,
      facility,
      timings,
      platforms,
      amenities,
    };
  }

  async loadGraphSnapshot(): Promise<OfflineTransitGraph> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      throw new Error('No active offline transit snapshot is installed.');
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'graphSnapshot', async () => {
      const [stationList, nodeList, edgeRows] = await Promise.all([
        this.listAllStations(),
        this.listAllBoardingNodes(),
        // Ordered by `idx_graph_edges_from_node` for deterministic adjacency lists.
        handle.db.getAllAsync<GraphEdgeRow>(
          `SELECT edge_id, from_node_id, to_node_id, edge_type, line_id,
                  duration_sec, distance_m, walk_distance_m,
                  is_transfer, is_operator_change, is_paid_area, requires_new_ticket
           FROM graph_edges
           ORDER BY from_node_id ASC, edge_id ASC;`,
        ),
      ]);

      const stations = new Map<string, OfflineStationRecord>();
      for (const station of stationList) {
        stations.set(station.stationId, station);
      }

      const nodes = new Map<string, BoardingNodeRecord>();
      const stationNodesMutable = new Map<string, string[]>();
      for (const node of nodeList) {
        nodes.set(node.nodeId, node);
        const list = stationNodesMutable.get(node.stationId);
        if (list) {
          list.push(node.nodeId);
        } else {
          stationNodesMutable.set(node.stationId, [node.nodeId]);
        }
      }

      const adjacencyMutable = new Map<string, GraphEdgeRecord[]>();
      for (const row of edgeRows) {
        const edge = mapGraphEdgeRow(row);
        const outgoing = adjacencyMutable.get(edge.fromNodeId);
        if (outgoing) {
          outgoing.push(edge);
        } else {
          adjacencyMutable.set(edge.fromNodeId, [edge]);
        }
      }

      return {
        metadata: handle.metadata,
        stations,
        nodes,
        stationNodes: stationNodesMutable,
        adjacency: adjacencyMutable,
      };
    });
  }

  async getFareRules(): Promise<FareRuleRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const key = this.cacheKey(handle);
    return this.cache.getOrLoad(key, 'fareRules', async () => {
      // Leverages `idx_fare_rules_lookup`.
      const rows = await handle.db.getAllAsync<FareRuleRow>(
        `SELECT rule_id, operator_id, line_id, rule_type, day_type,
                min_value, max_value, base_fare_inr,
                smart_card_discount_pct, off_peak_discount_pct,
                valid_from, valid_to, currency
         FROM fare_rules
         ORDER BY operator_id ASC, line_id ASC, day_type ASC, rule_id ASC;`,
      );
      return rows.map(mapFareRuleRow);
    });
  }
}

export const offlineTransitRepository: TransitRepository =
  new ExpoSqliteTransitRepository();
