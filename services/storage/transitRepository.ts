import { getActiveSnapshotHandle } from '@/services/storage/database';
import {
  normalizeSearchQuery,
  type AmenityAreaAccess,
  type BoardingNodeRecord,
  type DayType,
  type EdgeType,
  type FareRuleRecord,
  type FareRuleType,
  type GraphEdgeRecord,
  type LandmarkStationMatch,
  type OfflineStationRecord,
  type OfflineTransitGraph,
  type PlatformVerificationStatus,
  type SnapshotMetadata,
  type StationAliasRecord,
  type StationAmenityRecord,
  type StationDetailsRecord,
  type StationFacilityRecord,
  type StationGateRecord,
  type StationPlatformRecord,
  type StationTimingRecord,
  type TimingDayType,
  type TransitRepository,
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

interface LandmarkStationRow extends StationRow {
  gate_name: string;
  landmark: string;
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
 * Milestone 10A schema and indexes.
 */
export class ExpoSqliteTransitRepository implements TransitRepository {
  async getMetadata(): Promise<SnapshotMetadata | null> {
    const handle = await getActiveSnapshotHandle();
    return handle ? handle.metadata : null;
  }

  async searchStations(query: string, limit = 25): Promise<OfflineStationRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const normalized = normalizeSearchQuery(query);
    const boundedLimit = Math.max(1, Math.min(limit, 100));

    if (normalized.length === 0) {
      const rows = await handle.db.getAllAsync<StationRow>(
        `SELECT station_id, station_name, normalized_name, latitude, longitude, operator_id
         FROM stations
         ORDER BY normalized_name ASC, station_id ASC
         LIMIT ?;`,
        boundedLimit,
      );
      return rows.map(mapStationRow);
    }

    const prefixPattern = `${normalized}%`;
    const containsPattern = `%${normalized}%`;

    // Leverages `idx_stations_normalized_name` and `station_aliases`.
    const rows = await handle.db.getAllAsync<StationRow>(
      `SELECT DISTINCT s.station_id, s.station_name, s.normalized_name, s.latitude, s.longitude, s.operator_id
       FROM stations s
       LEFT JOIN station_aliases a ON a.station_id = s.station_id
       WHERE s.normalized_name LIKE ? OR a.normalized_alias LIKE ?
       ORDER BY
         CASE
           WHEN s.normalized_name LIKE ? THEN 0
           WHEN a.normalized_alias LIKE ? THEN 1
           ELSE 2
         END,
         s.normalized_name ASC,
         s.station_id ASC
       LIMIT ?;`,
      containsPattern,
      containsPattern,
      prefixPattern,
      prefixPattern,
      boundedLimit,
    );

    return rows.map(mapStationRow);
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

    // Graceful 1.0.0 compatibility: return [] if station_gates table does not exist.
    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_gates';",
    );
    if (!tableExists) {
      return [];
    }

    const boundedLimit = Math.max(1, Math.min(limit, 50));
    const prefixPattern = `${normalized}%`;
    const containsPattern = `%${normalized}%`;

    const rows = await handle.db.getAllAsync<LandmarkStationRow>(
      `SELECT s.station_id, s.station_name, s.normalized_name, s.latitude, s.longitude, s.operator_id,
              g.gate_name, g.landmark
       FROM station_gates g
       JOIN stations s ON s.station_id = g.station_id
       WHERE g.landmark IS NOT NULL AND LOWER(g.landmark) LIKE ?
       ORDER BY
         CASE WHEN LOWER(g.landmark) LIKE ? THEN 0 ELSE 1 END,
         s.normalized_name ASC,
         g.gate_name ASC
       LIMIT ?;`,
      containsPattern,
      prefixPattern,
      boundedLimit * 3,
    );

    const seenStations = new Set<string>();
    const matches: LandmarkStationMatch[] = [];
    for (const row of rows) {
      if (seenStations.has(row.station_id)) {
        continue;
      }
      seenStations.add(row.station_id);
      matches.push({
        station: mapStationRow(row),
        gateName: row.gate_name,
        landmark: row.landmark,
      });
      if (matches.length >= boundedLimit) {
        break;
      }
    }

    return matches;
  }

  async listAllStations(): Promise<OfflineStationRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const rows = await handle.db.getAllAsync<StationRow>(
      `SELECT station_id, station_name, normalized_name, latitude, longitude, operator_id
       FROM stations
       ORDER BY normalized_name ASC, station_id ASC;`,
    );
    return rows.map(mapStationRow);
  }

  async listAllBoardingNodes(): Promise<BoardingNodeRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const rows = await handle.db.getAllAsync<BoardingNodeRow>(
      `SELECT node_id, station_id, line_id, line_code, operator_id, sequence_order, latitude, longitude
       FROM boarding_nodes
       ORDER BY operator_id ASC, line_code ASC, sequence_order ASC, node_id ASC;`,
    );
    return rows.map(mapBoardingNodeRow);
  }

  async listAllStationAliases(): Promise<StationAliasRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_aliases';",
    );
    if (!tableExists) {
      return [];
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
    }));
  }

  async listAllStationGates(): Promise<StationGateRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_gates';",
    );
    if (!tableExists) {
      return [];
    }

    const rows = await handle.db.getAllAsync<StationGateRow>(
      `SELECT gate_id, station_id, gate_name, landmark, latitude, longitude, is_accessible
       FROM station_gates
       ORDER BY station_id ASC, gate_name ASC, gate_id ASC;`,
    );
    return rows.map(mapStationGateRow);
  }

  async listAllStationFacilities(): Promise<StationFacilityRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_facilities';",
    );
    if (!tableExists) {
      return [];
    }

    const rows = await handle.db.getAllAsync<StationFacilityRow>(
      `SELECT station_id, has_parking, parking_details, raw_attributes_json
       FROM station_facilities
       ORDER BY station_id ASC;`,
    );
    return rows.map(mapStationFacilityRow);
  }

  async getStationById(stationId: string): Promise<OfflineStationRecord | null> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return null;
    }

    const row = await handle.db.getFirstAsync<StationRow>(
      `SELECT station_id, station_name, normalized_name, latitude, longitude, operator_id
       FROM stations
       WHERE station_id = ?;`,
      stationId,
    );
    return row ? mapStationRow(row) : null;
  }

  async getBoardingNodesByStation(stationId: string): Promise<BoardingNodeRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    // Leverages `idx_boarding_nodes_station`.
    const rows = await handle.db.getAllAsync<BoardingNodeRow>(
      `SELECT node_id, station_id, line_id, line_code, operator_id, sequence_order, latitude, longitude
       FROM boarding_nodes
       WHERE station_id = ?
       ORDER BY line_code ASC, sequence_order ASC, node_id ASC;`,
      stationId,
    );
    return rows.map(mapBoardingNodeRow);
  }

  async getStationGates(stationId: string): Promise<StationGateRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    // Graceful 1.0.0 compatibility: return [] if station_gates table does not exist.
    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_gates';",
    );
    if (!tableExists) {
      return [];
    }

    const rows = await handle.db.getAllAsync<StationGateRow>(
      `SELECT gate_id, station_id, gate_name, landmark, latitude, longitude, is_accessible
       FROM station_gates
       WHERE station_id = ?
       ORDER BY gate_name ASC, gate_id ASC;`,
      stationId,
    );
    return rows.map(mapStationGateRow);
  }

  async getStationFacility(
    stationId: string,
  ): Promise<StationFacilityRecord | null> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return null;
    }

    // Graceful 1.0.0 compatibility: return null if station_facilities table does not exist.
    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_facilities';",
    );
    if (!tableExists) {
      return null;
    }

    const row = await handle.db.getFirstAsync<StationFacilityRow>(
      `SELECT station_id, has_parking, parking_details, raw_attributes_json
       FROM station_facilities
       WHERE station_id = ?;`,
      stationId,
    );
    return row ? mapStationFacilityRow(row) : null;
  }

  async getStationTimings(stationId: string): Promise<StationTimingRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    // Graceful 1.0.0 / 1.1.0 compatibility: return [] if station_timings table absent.
    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_timings';",
    );
    if (!tableExists) {
      return [];
    }

    const rows = await handle.db.getAllAsync<StationTimingRow>(
      `SELECT timing_id, station_id, line_id, line_code,
              direction_headsign, day_type, first_train_time, last_train_time, trip_count
       FROM station_timings
       WHERE station_id = ?
       ORDER BY line_code ASC, day_type ASC, direction_headsign ASC, timing_id ASC;`,
      stationId,
    );
    return rows.map(mapStationTimingRow);
  }

  async getStationPlatforms(stationId: string): Promise<StationPlatformRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    // Graceful 1.0.0 / 1.1.0 / pre-M15 1.2.0 compatibility: return [] if absent.
    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_platforms';",
    );
    if (!tableExists) {
      return [];
    }

    const rows = await handle.db.getAllAsync<StationPlatformRow>(
      `SELECT station_id, line_id, direction_headsign,
              platform_code, platform_label, notes, verification_status
       FROM station_platforms
       WHERE station_id = ?
       ORDER BY line_id ASC, direction_headsign ASC;`,
      stationId,
    );
    return rows.map(mapStationPlatformRow);
  }

  async listAllStationPlatforms(): Promise<StationPlatformRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_platforms';",
    );
    if (!tableExists) {
      return [];
    }

    const rows = await handle.db.getAllAsync<StationPlatformRow>(
      `SELECT station_id, line_id, direction_headsign,
              platform_code, platform_label, notes, verification_status
       FROM station_platforms
       ORDER BY station_id ASC, line_id ASC, direction_headsign ASC;`,
    );
    return rows.map(mapStationPlatformRow);
  }

  async getStationAmenities(
    stationId: string,
  ): Promise<StationAmenityRecord | null> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return null;
    }

    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_amenities';",
    );
    if (!tableExists) {
      return null;
    }

    const row = await handle.db.getFirstAsync<StationAmenityRow>(
      `SELECT station_id, has_food_court, has_snack_shops,
              has_washroom, has_atm, has_lift,
              retail_hub_name, area_access,
              source_attribution, last_verified_date
       FROM station_amenities
       WHERE station_id = ?
       LIMIT 1;`,
      stationId,
    );
    return row ? mapStationAmenityRow(row) : null;
  }

  async listAllStationAmenities(): Promise<StationAmenityRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

    const tableExists = await handle.db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'station_amenities';",
    );
    if (!tableExists) {
      return [];
    }

    const rows = await handle.db.getAllAsync<StationAmenityRow>(
      `SELECT station_id, has_food_court, has_snack_shops,
              has_washroom, has_atm, has_lift,
              retail_hub_name, area_access,
              source_attribution, last_verified_date
       FROM station_amenities
       ORDER BY station_id ASC;`,
    );
    return rows.map(mapStationAmenityRow);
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

    const [stationRows, nodeRows, edgeRows] = await Promise.all([
      handle.db.getAllAsync<StationRow>(
        `SELECT station_id, station_name, normalized_name, latitude, longitude, operator_id
         FROM stations
         ORDER BY station_id ASC;`,
      ),
      handle.db.getAllAsync<BoardingNodeRow>(
        `SELECT node_id, station_id, line_id, line_code, operator_id, sequence_order, latitude, longitude
         FROM boarding_nodes
         ORDER BY node_id ASC;`,
      ),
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
    for (const row of stationRows) {
      const station = mapStationRow(row);
      stations.set(station.stationId, station);
    }

    const nodes = new Map<string, BoardingNodeRecord>();
    const stationNodesMutable = new Map<string, string[]>();
    for (const row of nodeRows) {
      const node = mapBoardingNodeRow(row);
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
  }

  async getFareRules(): Promise<FareRuleRecord[]> {
    const handle = await getActiveSnapshotHandle();
    if (!handle) {
      return [];
    }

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
  }
}

export const offlineTransitRepository: TransitRepository =
  new ExpoSqliteTransitRepository();
