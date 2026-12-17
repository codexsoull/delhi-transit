/**
 * Pure TypeScript unit test suite for Milestone 10B on-device routing,
 * alternative route discovery, integer-paise fare calculation, and
 * snapshot_meta contract validation.
 *
 * Strictly uses synthetic (`SYNTH_*`) fixtures — zero real transit data,
 * zero React Native / Expo / third-party test runner dependencies.
 */

import {
  calculateRouteFare,
  formatPaiseForDisplay,
  formatPaiseToInr,
  isIndianNationalHoliday,
  parseInrToPaise,
  resolveDefaultDayType,
} from '../fares/engine';
import {
  corridorSignature,
  findRoutesWithAlternatives,
} from '../routing/alternatives';
import { findRoute } from '../routing/engine';
import { InvalidGraphMetricError } from '../routing/types';
import {
  parseSnapshotMetaRows,
  SNAPSHOT_SCHEMA_VERSION,
  SnapshotValidationError,
  type BoardingNodeRecord,
  type FareRuleRecord,
  type GraphEdgeRecord,
  type OfflineStationRecord,
  type OfflineTransitGraph,
  type SnapshotMetadata,
} from '../storage/types';

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion failed (${label}): expected ${String(expected)}, got ${String(actual)}`,
    );
  }
}

function assertThrows(
  fn: () => unknown,
  expectedErrorClass: new (...args: never[]) => Error,
  label: string,
): void {
  try {
    fn();
  } catch (error) {
    if (error instanceof expectedErrorClass) {
      return;
    }
    throw new Error(
      `Assertion failed (${label}): expected ${expectedErrorClass.name}, got ${
        error instanceof Error ? error.name : String(error)
      }`,
    );
  }
  throw new Error(`Assertion failed (${label}): expected function to throw.`);
}

const SYNTH_METADATA: SnapshotMetadata = {
  schemaVersion: SNAPSHOT_SCHEMA_VERSION,
  datasetVersionId: 'SYNTH_VER_10B',
  verificationStatus: 'unverified',
  graphChecksumSha256: 'a'.repeat(64),
  rulesetChecksumSha256: 'b'.repeat(64),
  operatorIds: ['SYNTH_OP_A', 'SYNTH_OP_B'],
  compiledAtUtc: '2026-12-06T10:00:00Z',
};

function buildSyntheticGraph(
  stationsList: readonly OfflineStationRecord[],
  nodesList: readonly BoardingNodeRecord[],
  edgesList: readonly GraphEdgeRecord[],
): OfflineTransitGraph {
  const stations = new Map<string, OfflineStationRecord>();
  for (const s of stationsList) {
    stations.set(s.stationId, s);
  }

  const nodes = new Map<string, BoardingNodeRecord>();
  const stationNodes = new Map<string, string[]>();
  for (const n of nodesList) {
    nodes.set(n.nodeId, n);
    const arr = stationNodes.get(n.stationId);
    if (arr) {
      arr.push(n.nodeId);
    } else {
      stationNodes.set(n.stationId, [n.nodeId]);
    }
  }

  const adjacency = new Map<string, GraphEdgeRecord[]>();
  for (const e of edgesList) {
    const arr = adjacency.get(e.fromNodeId);
    if (arr) {
      arr.push(e);
    } else {
      adjacency.set(e.fromNodeId, [e]);
    }
  }

  return {
    metadata: SYNTH_METADATA,
    stations,
    nodes,
    stationNodes,
    adjacency,
  };
}

/**
 * Synthetic 3-corridor diamond network for testing:
 * - Direct slow corridor (SYNTH_LINE_SLOW): A -> B -> D (0 transfers, 0m walk, 700s)
 * - Fast interchange corridor (SYNTH_LINE_FAST_1 + SYNTH_LINE_FAST_2 via C):
 *   A -> C (180s) -> INTERCHANGE (60s, 180m walk) -> C -> D (180s) = 420s, 1 transfer, 180m walk
 * - Short-walk corridor (SYNTH_LINE_MID_1 + SYNTH_LINE_MID_2 via E):
 *   A -> E (240s) -> INTERCHANGE (40s, 30m walk) -> E -> D (240s) = 520s, 1 transfer, 30m walk
 */
function createPreferenceDiamondGraph(): OfflineTransitGraph {
  const stations: OfflineStationRecord[] = [
    { stationId: 'SYNTH_STN_A', stationName: 'Synth Alpha', normalizedName: 'synth alpha', latitude: 28.61, longitude: 77.21, operatorId: 'SYNTH_OP_A' },
    { stationId: 'SYNTH_STN_B', stationName: 'Synth Beta', normalizedName: 'synth beta', latitude: 28.62, longitude: 77.22, operatorId: 'SYNTH_OP_A' },
    { stationId: 'SYNTH_STN_C', stationName: 'Synth Central', normalizedName: 'synth central', latitude: 28.63, longitude: 77.23, operatorId: 'SYNTH_OP_A' },
    { stationId: 'SYNTH_STN_D', stationName: 'Synth Delta', normalizedName: 'synth delta', latitude: 28.64, longitude: 77.24, operatorId: 'SYNTH_OP_A' },
    { stationId: 'SYNTH_STN_E', stationName: 'Synth East', normalizedName: 'synth east', latitude: 28.65, longitude: 77.25, operatorId: 'SYNTH_OP_A' },
  ];

  const nodes: BoardingNodeRecord[] = [
    // Slow direct line
    { nodeId: 'N_A_SLOW', stationId: 'SYNTH_STN_A', lineId: 'SYNTH_LINE_SLOW', lineCode: 'Blue', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.61, longitude: 77.21 },
    { nodeId: 'N_B_SLOW', stationId: 'SYNTH_STN_B', lineId: 'SYNTH_LINE_SLOW', lineCode: 'Blue', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.62, longitude: 77.22 },
    { nodeId: 'N_D_SLOW', stationId: 'SYNTH_STN_D', lineId: 'SYNTH_LINE_SLOW', lineCode: 'Blue', operatorId: 'SYNTH_OP_A', sequenceOrder: 3, latitude: 28.64, longitude: 77.24 },
    // Fast interchange corridor
    { nodeId: 'N_A_F1', stationId: 'SYNTH_STN_A', lineId: 'SYNTH_LINE_FAST_1', lineCode: 'Yellow', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.61, longitude: 77.21 },
    { nodeId: 'N_C_F1', stationId: 'SYNTH_STN_C', lineId: 'SYNTH_LINE_FAST_1', lineCode: 'Yellow', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.63, longitude: 77.23 },
    { nodeId: 'N_C_F2', stationId: 'SYNTH_STN_C', lineId: 'SYNTH_LINE_FAST_2', lineCode: 'Magenta', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.63, longitude: 77.23 },
    { nodeId: 'N_D_F2', stationId: 'SYNTH_STN_D', lineId: 'SYNTH_LINE_FAST_2', lineCode: 'Magenta', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.64, longitude: 77.24 },
    // Low-walk corridor
    { nodeId: 'N_A_M1', stationId: 'SYNTH_STN_A', lineId: 'SYNTH_LINE_MID_1', lineCode: 'Violet', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.61, longitude: 77.21 },
    { nodeId: 'N_E_M1', stationId: 'SYNTH_STN_E', lineId: 'SYNTH_LINE_MID_1', lineCode: 'Violet', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.65, longitude: 77.25 },
    { nodeId: 'N_E_M2', stationId: 'SYNTH_STN_E', lineId: 'SYNTH_LINE_MID_2', lineCode: 'Pink', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.65, longitude: 77.25 },
    { nodeId: 'N_D_M2', stationId: 'SYNTH_STN_D', lineId: 'SYNTH_LINE_MID_2', lineCode: 'Pink', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.64, longitude: 77.24 },
  ];

  const edges: GraphEdgeRecord[] = [
    // Slow direct: 350 + 350 = 700s, 0 transfers, 0m walk, 5000m track
    { edgeId: 'E_SLOW_1', fromNodeId: 'N_A_SLOW', toNodeId: 'N_B_SLOW', edgeType: 'TRACK', lineId: 'SYNTH_LINE_SLOW', durationSec: 350, distanceM: 2500, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    { edgeId: 'E_SLOW_2', fromNodeId: 'N_B_SLOW', toNodeId: 'N_D_SLOW', edgeType: 'TRACK', lineId: 'SYNTH_LINE_SLOW', durationSec: 350, distanceM: 2500, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    // Fast interchange: 180 + 60 + 180 = 420s, 1 transfer, 180m walk, 3000m track
    { edgeId: 'E_F1', fromNodeId: 'N_A_F1', toNodeId: 'N_C_F1', edgeType: 'TRACK', lineId: 'SYNTH_LINE_FAST_1', durationSec: 180, distanceM: 1500, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    { edgeId: 'E_F_XFER', fromNodeId: 'N_C_F1', toNodeId: 'N_C_F2', edgeType: 'INTERCHANGE', lineId: null, durationSec: 60, distanceM: null, walkDistanceM: 180, isTransfer: true, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    { edgeId: 'E_F2', fromNodeId: 'N_C_F2', toNodeId: 'N_D_F2', edgeType: 'TRACK', lineId: 'SYNTH_LINE_FAST_2', durationSec: 180, distanceM: 1500, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    // Mid corridor: 240 + 40 + 240 = 520s, 1 transfer, 30m walk, 4000m track
    { edgeId: 'E_M1', fromNodeId: 'N_A_M1', toNodeId: 'N_E_M1', edgeType: 'TRACK', lineId: 'SYNTH_LINE_MID_1', durationSec: 240, distanceM: 2000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    { edgeId: 'E_M_XFER', fromNodeId: 'N_E_M1', toNodeId: 'N_E_M2', edgeType: 'INTERCHANGE', lineId: null, durationSec: 40, distanceM: null, walkDistanceM: 30, isTransfer: true, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    { edgeId: 'E_M2', fromNodeId: 'N_E_M2', toNodeId: 'N_D_M2', edgeType: 'TRACK', lineId: 'SYNTH_LINE_MID_2', durationSec: 240, distanceM: 2000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    // Reverse edge to verify physical-station loop prevention
    { edgeId: 'E_LOOP_BACK', fromNodeId: 'N_C_F2', toNodeId: 'N_A_F1', edgeType: 'TRACK', lineId: 'SYNTH_LINE_FAST_1', durationSec: 180, distanceM: 1500, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
  ];

  return buildSyntheticGraph(stations, nodes, edges);
}

const tests: { readonly name: string; readonly fn: () => void }[] = [];

function registerTest(name: string, fn: () => void): void {
  tests.push({ name, fn });
}

registerTest('Preference differentiation: FASTEST vs FEWEST_CHANGES vs LEAST_WALK', () => {
  const graph = createPreferenceDiamondGraph();

  const fastest = findRoute(graph, {
    originStationId: 'SYNTH_STN_A',
    destinationStationId: 'SYNTH_STN_D',
    preference: 'FASTEST',
  });
  assertEqual(fastest.totalDurationSec, 420, 'FASTEST duration');
  assertEqual(fastest.interchangeCount, 1, 'FASTEST interchanges');
  assertEqual(corridorSignature(fastest), 'LINE:SYNTH_LINE_FAST_1|LINE:SYNTH_LINE_FAST_2', 'FASTEST corridor');

  const fewest = findRoute(graph, {
    originStationId: 'SYNTH_STN_A',
    destinationStationId: 'SYNTH_STN_D',
    preference: 'FEWEST_CHANGES',
  });
  assertEqual(fewest.interchangeCount, 0, 'FEWEST_CHANGES interchanges');
  assertEqual(fewest.totalDurationSec, 700, 'FEWEST_CHANGES duration');
  assertEqual(fewest.legs.length, 1, 'FEWEST_CHANGES aggregated single track leg');
  assertEqual(fewest.legs[0]!.stopCount, 2, 'FEWEST_CHANGES stop count');

  const leastWalk = findRoute(graph, {
    originStationId: 'SYNTH_STN_A',
    destinationStationId: 'SYNTH_STN_D',
    preference: 'LEAST_WALK',
  });
  assertEqual(leastWalk.totalWalkDistanceM, 0, 'LEAST_WALK picks 0m direct corridor');
  assertEqual(corridorSignature(leastWalk), 'LINE:SYNTH_LINE_SLOW', 'LEAST_WALK corridor');
});

registerTest('Alternative routes: corridor deduplication & physical-station loop prevention', () => {
  const graph = createPreferenceDiamondGraph();

  const response = findRoutesWithAlternatives(graph, {
    originStationId: 'SYNTH_STN_A',
    destinationStationId: 'SYNTH_STN_D',
    preference: 'FASTEST',
    maxAlternatives: 3,
    maxDurationRatio: 2.0,
  });

  assertEqual(response.primaryRoute.totalDurationSec, 420, 'primary route duration');
  assertEqual(response.alternatives.length, 2, 'two distinct non-dominated alternatives');

  const signatures = new Set([
    corridorSignature(response.primaryRoute),
    ...response.alternatives.map((r) => corridorSignature(r)),
  ]);
  assertEqual(signatures.size, 3, 'all 3 corridors unique');

  // Verify no route revisits any physical station
  for (const route of [response.primaryRoute, ...response.alternatives]) {
    const visited = new Set<string>([route.originStationId]);
    let current = route.originStationId;
    for (const leg of route.legs) {
      for (const mid of leg.intermediateStationIds) {
        assert(!visited.has(mid), `loop detected at ${mid}`);
        visited.add(mid);
        current = mid;
      }
      if (leg.toStationId !== current) {
        assert(!visited.has(leg.toStationId), `loop detected at ${leg.toStationId}`);
        visited.add(leg.toStationId);
        current = leg.toStationId;
      }
    }
  }
});

registerTest('Null edge duration rejection (never silently defaulted)', () => {
  const graph = buildSyntheticGraph(
    [
      { stationId: 'SYNTH_S1', stationName: 'S1', normalizedName: 's1', latitude: 28.6, longitude: 77.2, operatorId: 'SYNTH_OP_A' },
      { stationId: 'SYNTH_S2', stationName: 'S2', normalizedName: 's2', latitude: 28.61, longitude: 77.21, operatorId: 'SYNTH_OP_A' },
    ],
    [
      { nodeId: 'N1', stationId: 'SYNTH_S1', lineId: 'L1', lineCode: 'Red', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.6, longitude: 77.2 },
      { nodeId: 'N2', stationId: 'SYNTH_S2', lineId: 'L1', lineCode: 'Red', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.61, longitude: 77.21 },
    ],
    [
      { edgeId: 'E_NULL', fromNodeId: 'N1', toNodeId: 'N2', edgeType: 'TRACK', lineId: 'L1', durationSec: null, distanceM: 1200, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );

  assertThrows(
    () =>
      findRoute(graph, {
        originStationId: 'SYNTH_S1',
        destinationStationId: 'SYNTH_S2',
      }),
    InvalidGraphMetricError,
    'null durationSec must throw InvalidGraphMetricError',
  );
});

registerTest('Resilient null interchange: same-line succeeds past unpopulated transfer, cross-line rejects honestly', () => {
  const graph = buildSyntheticGraph(
    [
      { stationId: 'SYNTH_A', stationName: 'Alpha', normalizedName: 'alpha', latitude: 28.61, longitude: 77.21, operatorId: 'SYNTH_OP_A' },
      { stationId: 'SYNTH_X', stationName: 'Hub', normalizedName: 'hub', latitude: 28.62, longitude: 77.22, operatorId: 'SYNTH_OP_A' },
      { stationId: 'SYNTH_C', stationName: 'Gamma', normalizedName: 'gamma', latitude: 28.63, longitude: 77.23, operatorId: 'SYNTH_OP_A' },
      { stationId: 'SYNTH_B', stationName: 'Beta', normalizedName: 'beta', latitude: 28.64, longitude: 77.24, operatorId: 'SYNTH_OP_A' },
    ],
    [
      { nodeId: 'NA1', stationId: 'SYNTH_A', lineId: 'SYNTH_L1', lineCode: 'Violet', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.61, longitude: 77.21 },
      { nodeId: 'NX1', stationId: 'SYNTH_X', lineId: 'SYNTH_L1', lineCode: 'Violet', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.62, longitude: 77.22 },
      { nodeId: 'NC1', stationId: 'SYNTH_C', lineId: 'SYNTH_L1', lineCode: 'Violet', operatorId: 'SYNTH_OP_A', sequenceOrder: 3, latitude: 28.63, longitude: 77.23 },
      { nodeId: 'NX2', stationId: 'SYNTH_X', lineId: 'SYNTH_L2', lineCode: 'Magenta', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.62, longitude: 77.22 },
      { nodeId: 'NB2', stationId: 'SYNTH_B', lineId: 'SYNTH_L2', lineCode: 'Magenta', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.64, longitude: 77.24 },
    ],
    [
      { edgeId: 'E_T1', fromNodeId: 'NA1', toNodeId: 'NX1', edgeType: 'TRACK', lineId: 'SYNTH_L1', durationSec: 120, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'E_T2', fromNodeId: 'NX1', toNodeId: 'NC1', edgeType: 'TRACK', lineId: 'SYNTH_L1', durationSec: 130, distanceM: 1100, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'E_T3', fromNodeId: 'NX2', toNodeId: 'NB2', edgeType: 'TRACK', lineId: 'SYNTH_L2', durationSec: 140, distanceM: 1200, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'E_IC_NULL', fromNodeId: 'NX1', toNodeId: 'NX2', edgeType: 'INTERCHANGE', lineId: null, durationSec: null, distanceM: null, walkDistanceM: null, isTransfer: true, isOperatorChange: false, isPaidArea: null, requiresNewTicket: null },
    ],
  );

  // Same-line route past Hub succeeds despite null-duration interchange
  const sameLine = findRoute(graph, {
    originStationId: 'SYNTH_A',
    destinationStationId: 'SYNTH_C',
  });
  assertEqual(sameLine.totalDurationSec, 250, 'same-line duration');
  assertEqual(sameLine.interchangeCount, 0, 'same-line interchanges');

  // Cross-line route requiring null-duration interchange throws InvalidGraphMetricError
  assertThrows(
    () =>
      findRoute(graph, {
        originStationId: 'SYNTH_A',
        destinationStationId: 'SYNTH_B',
      }),
    InvalidGraphMetricError,
    'cross-line requiring null interchange must throw InvalidGraphMetricError',
  );
});

registerTest('Exact integer-paise fares: DISTANCE_SLAB, CORRIDOR_OVERRIDE, multi-operator split, SMART_CARD discount', () => {
  assertEqual(parseInrToPaise('40.00'), 4000n, 'parseInrToPaise 40.00');
  assertEqual(formatPaiseToInr(3600n), '36.00', 'formatPaiseToInr 36.00');
  assertEqual(formatPaiseForDisplay(3600n), '₹36', 'formatPaiseForDisplay whole rupees');
  assertEqual(formatPaiseForDisplay(3650n), '₹36.50', 'formatPaiseForDisplay with paise');

  // Multi-operator graph: SYNTH_OP_A (3000m) -> WALK (250m, requiresNewTicket) -> SYNTH_OP_B (SYNTH_EXPRESS, 4000m)
  const graph = buildSyntheticGraph(
    [
      { stationId: 'SYNTH_A1', stationName: 'A1', normalizedName: 'a1', latitude: 28.6, longitude: 77.2, operatorId: 'SYNTH_OP_A' },
      { stationId: 'SYNTH_A2', stationName: 'A2', normalizedName: 'a2', latitude: 28.61, longitude: 77.21, operatorId: 'SYNTH_OP_A' },
      { stationId: 'SYNTH_B1', stationName: 'B1', normalizedName: 'b1', latitude: 28.611, longitude: 77.211, operatorId: 'SYNTH_OP_B' },
      { stationId: 'SYNTH_B2', stationName: 'B2', normalizedName: 'b2', latitude: 28.63, longitude: 77.23, operatorId: 'SYNTH_OP_B' },
    ],
    [
      { nodeId: 'NA1', stationId: 'SYNTH_A1', lineId: 'SYNTH_L_A', lineCode: 'Yellow', operatorId: 'SYNTH_OP_A', sequenceOrder: 1, latitude: 28.6, longitude: 77.2 },
      { nodeId: 'NA2', stationId: 'SYNTH_A2', lineId: 'SYNTH_L_A', lineCode: 'Yellow', operatorId: 'SYNTH_OP_A', sequenceOrder: 2, latitude: 28.61, longitude: 77.21 },
      { nodeId: 'NB1', stationId: 'SYNTH_B1', lineId: 'SYNTH_EXPRESS', lineCode: 'Orange', operatorId: 'SYNTH_OP_B', sequenceOrder: 1, latitude: 28.611, longitude: 77.211 },
      { nodeId: 'NB2', stationId: 'SYNTH_B2', lineId: 'SYNTH_EXPRESS', lineCode: 'Orange', operatorId: 'SYNTH_OP_B', sequenceOrder: 2, latitude: 28.63, longitude: 77.23 },
    ],
    [
      { edgeId: 'E_A', fromNodeId: 'NA1', toNodeId: 'NA2', edgeType: 'TRACK', lineId: 'SYNTH_L_A', durationSec: 200, distanceM: 3000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'E_W', fromNodeId: 'NA2', toNodeId: 'NB1', edgeType: 'WALK', lineId: null, durationSec: 180, distanceM: null, walkDistanceM: 250, isTransfer: true, isOperatorChange: true, isPaidArea: false, requiresNewTicket: true },
      { edgeId: 'E_B', fromNodeId: 'NB1', toNodeId: 'NB2', edgeType: 'TRACK', lineId: 'SYNTH_EXPRESS', durationSec: 300, distanceM: 4000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );

  const rules: FareRuleRecord[] = [
    {
      ruleId: 'SYNTH_R_A_SLAB1',
      operatorId: 'SYNTH_OP_A',
      lineId: null,
      ruleType: 'DISTANCE_SLAB',
      dayType: 'WEEKDAY',
      minValue: '0',
      maxValue: '2000',
      baseFareInr: '10.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '10.00',
      validFrom: '2026-01-01',
      validTo: null,
      currency: 'INR',
    },
    {
      ruleId: 'SYNTH_R_A_SLAB2',
      operatorId: 'SYNTH_OP_A',
      lineId: null,
      ruleType: 'DISTANCE_SLAB',
      dayType: 'WEEKDAY',
      minValue: '2000',
      maxValue: '5000',
      baseFareInr: '25.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '10.00',
      validFrom: '2026-01-01',
      validTo: null,
      currency: 'INR',
    },
    {
      ruleId: 'SYNTH_R_B_OVERRIDE',
      operatorId: 'SYNTH_OP_B',
      lineId: 'SYNTH_EXPRESS',
      ruleType: 'CORRIDOR_OVERRIDE',
      dayType: 'ALL',
      minValue: null,
      maxValue: null,
      baseFareInr: '60.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '0.00',
      validFrom: '2026-01-01',
      validTo: null,
      currency: 'INR',
    },
  ];

  const route = findRoute(graph, {
    originStationId: 'SYNTH_A1',
    destinationStationId: 'SYNTH_B2',
  });

  // Token: 25.00 + 60.00 = 85.00 (8500 paise)
  const tokenFare = calculateRouteFare(rules, {
    route,
    travelDateIso: '2026-12-06',
    dayType: 'WEEKDAY',
    paymentMethod: 'TOKEN',
  });
  assertEqual(tokenFare.status, 'CALCULATED', 'token fare status');
  assertEqual(tokenFare.segments.length, 2, 'split into 2 operator ticket segments');
  assertEqual(tokenFare.segments[0]!.trackDistanceM, 3000, 'walk distance excluded from track distance');
  assertEqual(tokenFare.totalFarePaise, 8500n, 'token total paise');
  assertEqual(tokenFare.totalFareInr, '85.00', 'token total INR');

  // Smart card + off-peak:
  // Seg 1: 25.00 - 20% = 20.00 (2000p)
  // Seg 2: 60.00 - 10% = 54.00 (5400p)
  // Total: 74.00 (7400p)
  const smartFare = calculateRouteFare(rules, {
    route,
    travelDateIso: '2026-12-06',
    dayType: 'WEEKDAY',
    paymentMethod: 'SMART_CARD',
    isOffPeak: true,
  });
  assertEqual(smartFare.status, 'CALCULATED', 'smart card fare status');
  assertEqual(smartFare.totalDiscountPaise, 1100n, 'smart card total discount paise');
  assertEqual(smartFare.totalFarePaise, 7400n, 'smart card total paise');
  assertEqual(smartFare.totalFareInr, '74.00', 'smart card total INR');

  // Honest PARTIAL when second operator rules are missing
  const partialFare = calculateRouteFare(rules.slice(0, 2), {
    route,
    travelDateIso: '2026-12-06',
    dayType: 'WEEKDAY',
    paymentMethod: 'TOKEN',
  });
  assertEqual(partialFare.status, 'PARTIAL', 'missing operator B rules yields PARTIAL');
  assertEqual(partialFare.totalFarePaise, null, 'PARTIAL never returns guessed total');

  // Honest UNAVAILABLE when ruleset is empty
  const unavailableFare = calculateRouteFare([], {
    route,
    travelDateIso: '2026-12-06',
    dayType: 'WEEKDAY',
    paymentMethod: 'TOKEN',
  });
  assertEqual(unavailableFare.status, 'UNAVAILABLE', 'empty rules yields UNAVAILABLE');
  assertEqual(unavailableFare.totalFareInr, null, 'UNAVAILABLE totalFareInr is null');
});

registerTest('DMRC weekday vs Sunday slabs, 10% Smart Card discount, and Airport Express exclusion', () => {
  const graph = buildSyntheticGraph(
    [
      { stationId: 'SYNTH_D1', stationName: 'Synth Start', normalizedName: 'synth start', latitude: 28.5, longitude: 77.2, operatorId: 'DMRC' },
      { stationId: 'SYNTH_D2', stationName: 'Synth Hub', normalizedName: 'synth hub', latitude: 28.6, longitude: 77.21, operatorId: 'DMRC' },
      { stationId: 'SYNTH_AE', stationName: 'Synth Airport', normalizedName: 'synth airport', latitude: 28.55, longitude: 77.1, operatorId: 'DMRC' },
    ],
    [
      { nodeId: 'ND1', stationId: 'SYNTH_D1', lineId: 'DMRC_VIOLET', lineCode: 'Violet', operatorId: 'DMRC', sequenceOrder: 1, latitude: 28.5, longitude: 77.2 },
      { nodeId: 'ND2', stationId: 'SYNTH_D2', lineId: 'DMRC_VIOLET', lineCode: 'Violet', operatorId: 'DMRC', sequenceOrder: 2, latitude: 28.6, longitude: 77.21 },
      { nodeId: 'NAE1', stationId: 'SYNTH_D2', lineId: 'DMRC_AIRPORT', lineCode: 'Orange', operatorId: 'DMRC', sequenceOrder: 1, latitude: 28.6, longitude: 77.21 },
      { nodeId: 'NAE2', stationId: 'SYNTH_AE', lineId: 'DMRC_AIRPORT', lineCode: 'Orange', operatorId: 'DMRC', sequenceOrder: 2, latitude: 28.55, longitude: 77.1 },
    ],
    [
      { edgeId: 'ED1', fromNodeId: 'ND1', toNodeId: 'ND2', edgeType: 'TRACK', lineId: 'DMRC_VIOLET', durationSec: 1200, distanceM: 15000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'EX1', fromNodeId: 'ND2', toNodeId: 'NAE1', edgeType: 'INTERCHANGE', lineId: null, durationSec: 180, distanceM: null, walkDistanceM: 150, isTransfer: true, isOperatorChange: false, isPaidArea: false, requiresNewTicket: true },
      { edgeId: 'EAE1', fromNodeId: 'NAE1', toNodeId: 'NAE2', edgeType: 'TRACK', lineId: 'DMRC_AIRPORT', durationSec: 900, distanceM: 15000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );

  const dmrcSlabs: FareRuleRecord[] = [
    {
      ruleId: 'SYNTH_DMRC_WK_12_21',
      operatorId: 'DMRC',
      lineId: null,
      ruleType: 'DISTANCE_SLAB',
      dayType: 'WEEKDAY',
      minValue: '12000',
      maxValue: '21000',
      baseFareInr: '43.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '10.00',
      validFrom: '2025-08-25',
      validTo: null,
      currency: 'INR',
    },
    {
      ruleId: 'SYNTH_DMRC_WK_21_32',
      operatorId: 'DMRC',
      lineId: null,
      ruleType: 'DISTANCE_SLAB',
      dayType: 'WEEKDAY',
      minValue: '21000',
      maxValue: '32000',
      baseFareInr: '54.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '10.00',
      validFrom: '2025-08-25',
      validTo: null,
      currency: 'INR',
    },
    {
      ruleId: 'SYNTH_DMRC_SUN_12_21',
      operatorId: 'DMRC',
      lineId: null,
      ruleType: 'DISTANCE_SLAB',
      dayType: 'SUNDAY_HOLIDAY',
      minValue: '12000',
      maxValue: '21000',
      baseFareInr: '32.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '10.00',
      validFrom: '2025-08-25',
      validTo: null,
      currency: 'INR',
    },
  ];

  const stdRoute = findRoute(graph, {
    originStationId: 'SYNTH_D1',
    destinationStationId: 'SYNTH_D2',
  });

  const wkToken = calculateRouteFare(dmrcSlabs, {
    route: stdRoute,
    travelDateIso: '2026-12-07',
    dayType: 'WEEKDAY',
    paymentMethod: 'TOKEN',
  });
  assertEqual(wkToken.status, 'CALCULATED', 'weekday token status');
  assertEqual(wkToken.totalFarePaise, 4300n, 'weekday token ₹43');

  const wkCard = calculateRouteFare(dmrcSlabs, {
    route: stdRoute,
    travelDateIso: '2026-12-07',
    dayType: 'WEEKDAY',
    paymentMethod: 'SMART_CARD',
  });
  assertEqual(wkCard.status, 'CALCULATED', 'weekday smart card status');
  assertEqual(wkCard.totalFarePaise, 3870n, 'weekday smart card ₹38.70');

  const sunToken = calculateRouteFare(dmrcSlabs, {
    route: stdRoute,
    travelDateIso: '2026-12-06',
    dayType: 'SUNDAY_HOLIDAY',
    paymentMethod: 'TOKEN',
  });
  assertEqual(sunToken.status, 'CALCULATED', 'sunday token status');
  assertEqual(sunToken.totalFarePaise, 3200n, 'sunday token ₹32');

  const mixedRoute = findRoute(graph, {
    originStationId: 'SYNTH_D1',
    destinationStationId: 'SYNTH_AE',
  });
  const mixedFare = calculateRouteFare(dmrcSlabs, {
    route: mixedRoute,
    travelDateIso: '2026-12-07',
    dayType: 'WEEKDAY',
    paymentMethod: 'TOKEN',
  });
  assertEqual(mixedFare.status, 'PARTIAL', 'DMRC + Airport Express yields PARTIAL');
  assertEqual(mixedFare.totalFarePaise, null, 'PARTIAL never returns guessed total');
  assertEqual(mixedFare.segments[1]!.status, 'UNAVAILABLE', 'Airport Express segment is UNAVAILABLE');
});

registerTest('NMRC Aqua slabs, Rapid Metro flat fare, combined Sikanderpur trip & National Holidays', () => {
  const graph = buildSyntheticGraph([], [], []);
  const dmrcSlabs: FareRuleRecord[] = [
    {
      ruleId: 'SYNTH_DMRC_WK_12_21',
      operatorId: 'DMRC',
      lineId: null,
      ruleType: 'DISTANCE_SLAB',
      dayType: 'WEEKDAY',
      minValue: '12000',
      maxValue: '21000',
      baseFareInr: '43.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '10.00',
      validFrom: '2025-08-25',
      validTo: null,
      currency: 'INR',
    },
    {
      ruleId: 'SYNTH_DMRC_WK_21_32',
      operatorId: 'DMRC',
      lineId: null,
      ruleType: 'DISTANCE_SLAB',
      dayType: 'WEEKDAY',
      minValue: '21000',
      maxValue: '32000',
      baseFareInr: '54.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '10.00',
      validFrom: '2025-08-25',
      validTo: null,
      currency: 'INR',
    },
  ];
  const ncrRules: readonly FareRuleRecord[] = [
    ...dmrcSlabs,
    ...[
      ['NMRC_WD_1', 'WEEKDAY', '1', '1', '10.00'],
      ['NMRC_WD_2', 'WEEKDAY', '2', '2', '15.00'],
      ['NMRC_WD_3_6', 'WEEKDAY', '3', '6', '20.00'],
      ['NMRC_WD_7_9', 'WEEKDAY', '7', '9', '30.00'],
      ['NMRC_WD_10_16', 'WEEKDAY', '10', '16', '40.00'],
      ['NMRC_WD_17_PLUS', 'WEEKDAY', '17', null, '50.00'],
      ['NMRC_SUN_1_2', 'SUNDAY_HOLIDAY', '1', '2', '10.00'],
      ['NMRC_SUN_3_6', 'SUNDAY_HOLIDAY', '3', '6', '15.00'],
      ['NMRC_SUN_7_9', 'SUNDAY_HOLIDAY', '7', '9', '20.00'],
      ['NMRC_SUN_10_16', 'SUNDAY_HOLIDAY', '10', '16', '30.00'],
      ['NMRC_SUN_17_PLUS', 'SUNDAY_HOLIDAY', '17', null, '40.00'],
    ].map(([ruleId, dayType, minValue, maxValue, baseFareInr]) => ({
      ruleId: ruleId!,
      operatorId: 'NMRC',
      lineId: null,
      ruleType: 'STATION_COUNT_SLAB' as const,
      dayType: dayType as 'WEEKDAY' | 'SUNDAY_HOLIDAY',
      minValue,
      maxValue,
      baseFareInr: baseFareInr!,
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '0.00',
      validFrom: '2020-01-01',
      validTo: null,
      currency: 'INR',
    })),
    {
      ruleId: 'RAPID_FLAT_20',
      operatorId: 'RAPID_METRO',
      lineId: null,
      ruleType: 'FLAT_FARE',
      dayType: 'ALL',
      minValue: null,
      maxValue: null,
      baseFareInr: '20.00',
      smartCardDiscountPct: '0.00',
      offPeakDiscountPct: '0.00',
      validFrom: '2020-01-01',
      validTo: null,
      currency: 'INR',
    },
  ];

  assertEqual(isIndianNationalHoliday('2026-01-26'), true, '26 Jan is National Holiday');
  assertEqual(isIndianNationalHoliday('2026-08-15'), true, '15 Aug is National Holiday');
  assertEqual(isIndianNationalHoliday('2026-10-02'), true, '2 Oct is National Holiday');
  assertEqual(resolveDefaultDayType('2026-01-26'), 'SUNDAY_HOLIDAY', 'Republic Day resolves Sunday/Holiday');
  assertEqual(resolveDefaultDayType('2026-12-07'), 'WEEKDAY', 'Monday resolves WEEKDAY');

  const nmrcRoute = (stops: number) => ({
    originStationId: 'SYNTH_AQ1',
    destinationStationId: 'SYNTH_AQ2',
    preference: 'FASTEST' as const,
    totalDurationSec: stops * 120,
    totalTrackDistanceM: stops * 1000,
    totalWalkDistanceM: 0,
    totalStops: stops,
    interchangeCount: 0,
    walkingTransferCount: 0,
    operatorChangeCount: 0,
    separateTicketCount: 0,
    provenance: graph.metadata,
    legs: [
      {
        legType: 'TRACK' as const,
        fromStationId: 'SYNTH_AQ1',
        fromStationName: 'Aqua Origin',
        toStationId: 'SYNTH_AQ2',
        toStationName: 'Aqua Dest',
        fromNodeId: 'N_AQ1',
        toNodeId: 'N_AQ2',
        lineId: 'NMRC_AQUA',
        lineCode: 'AQUA',
        operatorId: 'NMRC',
        stopCount: stops,
        durationSec: stops * 120,
        distanceM: stops * 1000,
        walkDistanceM: 0,
        isPaidArea: true,
        requiresNewTicket: false,
        intermediateStationIds: [],
      },
    ],
  });

  const wdCases: readonly [number, bigint][] = [
    [1, 1000n],
    [2, 1500n],
    [3, 2000n],
    [6, 2000n],
    [7, 3000n],
    [9, 3000n],
    [10, 4000n],
    [16, 4000n],
    [17, 5000n],
    [20, 5000n],
  ];
  for (const [stops, expectedPaise] of wdCases) {
    const res = calculateRouteFare(ncrRules, {
      route: nmrcRoute(stops),
      travelDateIso: '2026-12-07',
      paymentMethod: 'TOKEN',
    });
    assertEqual(res.status, 'CALCULATED', `NMRC WD ${stops} status`);
    assertEqual(res.totalFarePaise, expectedPaise, `NMRC WD ${stops} fare`);
  }

  // National holiday auto-detection + 10% Smart Card/NCMC discount
  const holidayToken = calculateRouteFare(ncrRules, {
    route: nmrcRoute(6),
    travelDateIso: '2026-08-15',
    paymentMethod: 'TOKEN',
  });
  assertEqual(holidayToken.totalFarePaise, 1500n, 'NMRC holiday 6 stops ₹15');

  const wdCard = calculateRouteFare(ncrRules, {
    route: nmrcRoute(12),
    travelDateIso: '2026-12-07',
    paymentMethod: 'SMART_CARD',
  });
  assertEqual(wdCard.totalFarePaise, 3600n, 'NMRC Smart Card 10% off ₹40 -> ₹36');

  // Combined DMRC + Rapid Metro trip via Sikanderpur (paid area false + new ticket)
  const dmrcPlusRapid = {
    originStationId: 'SYNTH_Y1',
    destinationStationId: 'SYNTH_CC',
    preference: 'FASTEST' as const,
    totalDurationSec: 1500,
    totalTrackDistanceM: 18200,
    totalWalkDistanceM: 120,
    totalStops: 11,
    interchangeCount: 1,
    walkingTransferCount: 0,
    operatorChangeCount: 1,
    separateTicketCount: 1,
    provenance: graph.metadata,
    legs: [
      {
        legType: 'TRACK' as const,
        fromStationId: 'SYNTH_Y1',
        fromStationName: 'Hauz Khas',
        toStationId: 'SYNTH_SK',
        toStationName: 'Sikanderpur',
        fromNodeId: 'N_Y1',
        toNodeId: 'N_SK_Y',
        lineId: 'DMRC_YELLOW',
        lineCode: 'YELLOW',
        operatorId: 'DMRC',
        stopCount: 8,
        durationSec: 900,
        distanceM: 15000,
        walkDistanceM: 0,
        isPaidArea: true,
        requiresNewTicket: false,
        intermediateStationIds: [],
      },
      {
        legType: 'INTERCHANGE' as const,
        fromStationId: 'SYNTH_SK',
        fromStationName: 'Sikanderpur',
        toStationId: 'SYNTH_SK',
        toStationName: 'Sikanderpur',
        fromNodeId: 'N_SK_Y',
        toNodeId: 'N_SK_R',
        lineId: null,
        lineCode: null,
        operatorId: 'DMRC',
        stopCount: 0,
        durationSec: 240,
        distanceM: 0,
        walkDistanceM: 120,
        isPaidArea: false,
        requiresNewTicket: true,
        intermediateStationIds: [],
      },
      {
        legType: 'TRACK' as const,
        fromStationId: 'SYNTH_SK',
        fromStationName: 'Sikanderpur',
        toStationId: 'SYNTH_CC',
        toStationName: 'Cyber City',
        fromNodeId: 'N_SK_R',
        toNodeId: 'N_CC',
        lineId: 'RAPID_METRO',
        lineCode: 'RAPID',
        operatorId: 'RAPID_METRO',
        stopCount: 3,
        durationSec: 360,
        distanceM: 3200,
        walkDistanceM: 0,
        isPaidArea: true,
        requiresNewTicket: false,
        intermediateStationIds: [],
      },
    ],
  };

  const combined = calculateRouteFare(ncrRules, {
    route: dmrcPlusRapid,
    travelDateIso: '2026-12-07',
    paymentMethod: 'TOKEN',
  });
  assertEqual(combined.status, 'CALCULATED', 'DMRC + Rapid Metro combined status');
  assertEqual(combined.segments.length, 2, 'Two separate tickets across Sikanderpur');
  assertEqual(combined.segments[0]!.finalFarePaise, 4300n, 'DMRC leg ₹43');
  assertEqual(combined.segments[1]!.finalFarePaise, 2000n, 'Rapid Metro leg ₹20');
  assertEqual(combined.totalFarePaise, 6300n, 'Combined total ₹63');

  // Cross-operator DMRC -> NMRC Aqua route via Noida Sec-52 <-> Noida Sector 51 WALK transfer
  const dmrcNmrcGraph = buildSyntheticGraph(
    [
      { stationId: '137', stationName: 'Tughlakabad Station', normalizedName: 'tughlakabad station', latitude: 28.502, longitude: 77.299, operatorId: 'DMRC' },
      { stationId: '234', stationName: 'Noida Sec-52', normalizedName: 'noida sec-52', latitude: 28.587, longitude: 77.373, operatorId: 'DMRC' },
      { stationId: '500', stationName: 'Noida Sector 51', normalizedName: 'noida sector 51', latitude: 28.586, longitude: 77.375, operatorId: 'NMRC' },
      { stationId: '518', stationName: 'Delta 1', normalizedName: 'delta 1', latitude: 28.481, longitude: 77.515, operatorId: 'NMRC' },
    ],
    [
      { nodeId: 'DMRC_VIOLET__137', stationId: '137', lineId: 'DMRC_VIOLET', lineCode: 'VIOLET', operatorId: 'DMRC', sequenceOrder: 1, latitude: 28.502, longitude: 77.299 },
      { nodeId: 'DMRC_BLUE__234', stationId: '234', lineId: 'DMRC_BLUE', lineCode: 'BLUE', operatorId: 'DMRC', sequenceOrder: 2, latitude: 28.587, longitude: 77.373 },
      { nodeId: 'NMRC_AQUA__500', stationId: '500', lineId: 'NMRC_AQUA', lineCode: 'AQUA', operatorId: 'NMRC', sequenceOrder: 1, latitude: 28.586, longitude: 77.375 },
      { nodeId: 'NMRC_AQUA__518', stationId: '518', lineId: 'NMRC_AQUA', lineCode: 'AQUA', operatorId: 'NMRC', sequenceOrder: 19, latitude: 28.481, longitude: 77.515 },
    ],
    [
      { edgeId: 'T_DMRC', fromNodeId: 'DMRC_VIOLET__137', toNodeId: 'DMRC_BLUE__234', edgeType: 'TRACK', lineId: 'DMRC_BLUE', durationSec: 2692, distanceM: 24092, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'WALK__DMRC_BLUE__234__NMRC_AQUA__500', fromNodeId: 'DMRC_BLUE__234', toNodeId: 'NMRC_AQUA__500', edgeType: 'WALK', lineId: null, durationSec: 360, distanceM: null, walkDistanceM: 300, isTransfer: true, isOperatorChange: true, isPaidArea: false, requiresNewTicket: true },
      { edgeId: 'T_NMRC', fromNodeId: 'NMRC_AQUA__500', toNodeId: 'NMRC_AQUA__518', edgeType: 'TRACK', lineId: 'NMRC_AQUA', durationSec: 2160, distanceM: 25904, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );
  const aquaRoute = findRoute(dmrcNmrcGraph, {
    originStationId: '137',
    destinationStationId: '518',
    preference: 'FASTEST',
  });
  assertEqual(aquaRoute.walkingTransferCount, 1, 'Noida Sec-52 -> Sector 51 WALK transfer');
  assertEqual(aquaRoute.operatorChangeCount, 1, 'Cross-operator DMRC -> NMRC change');
  assertEqual(aquaRoute.separateTicketCount, 1, 'Separate ticket required');
  const aquaFare = calculateRouteFare(ncrRules, {
    route: aquaRoute,
    travelDateIso: '2026-12-14',
    paymentMethod: 'TOKEN',
  });
  assertEqual(aquaFare.status, 'CALCULATED', 'Combined DMRC + NMRC fare CALCULATED');
  assertEqual(aquaFare.segments.length, 2, 'Combined DMRC + NMRC has 2 ticket segments');
  assertEqual(aquaFare.segments[0]!.finalFarePaise, 5400n, 'DMRC segment ₹54');
  assertEqual(aquaFare.segments[1]!.finalFarePaise, 1000n, 'NMRC 1-hop synthetic segment ₹10');
  assertEqual(aquaFare.totalFarePaise, 6400n, 'Combined fare summed cleanly');

  // Official Airport Express symmetric OD matrix & combined DMRC + Airport Express totals
  const aeRules: readonly FareRuleRecord[] = [
    ...ncrRules,
    {
      ruleId: 'SYNTH_DMRC_WD_00_02',
      operatorId: 'DMRC',
      lineId: null,
      ruleType: 'DISTANCE_SLAB',
      dayType: 'WEEKDAY',
      minValue: '0',
      maxValue: '2000',
      baseFareInr: '11.00',
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '10.00',
      validFrom: '2025-08-25',
      validTo: null,
      currency: 'INR',
    },
    ...(
      [
        ['DMRC_AIRPORT_2025_OD__49__154', '64.00'],
        ['DMRC_AIRPORT_2025_OD__156__154', '32.00'],
        ['DMRC_AIRPORT_2025_OD__154__121', '21.00'],
      ] as const
    ).map(([ruleId, baseFareInr]) => ({
      ruleId,
      operatorId: 'DMRC',
      lineId: 'DMRC_AIRPORT',
      ruleType: 'CORRIDOR_OVERRIDE' as const,
      dayType: 'ALL' as const,
      minValue: null,
      maxValue: null,
      baseFareInr,
      smartCardDiscountPct: '10.00',
      offPeakDiscountPct: '0.00',
      validFrom: '2025-08-25',
      validTo: null,
      currency: 'INR',
    })),
  ];

  const aePairChecks: readonly [string, string, string, string, bigint, bigint][] = [
    ['49', 'New Delhi', '154', 'IGI Airport', 6400n, 5760n],
    ['156', 'Dhaula Kuan', '154', 'IGI Airport', 3200n, 2880n],
    ['154', 'IGI Airport', '121', 'Dwarka Sector - 21', 2100n, 1890n],
  ];
  for (const [sId, sName, dId, dName, expTok, expCard] of aePairChecks) {
    const r = {
      originStationId: sId,
      destinationStationId: dId,
      preference: 'FASTEST' as const,
      totalDurationSec: 600,
      totalTrackDistanceM: 10000,
      totalWalkDistanceM: 0,
      totalStops: 2,
      interchangeCount: 0,
      walkingTransferCount: 0,
      operatorChangeCount: 0,
      separateTicketCount: 1,
      provenance: graph.metadata,
      legs: [
        {
          legType: 'TRACK' as const,
          fromStationId: sId,
          fromStationName: sName,
          toStationId: dId,
          toStationName: dName,
          fromNodeId: `DMRC_AIRPORT__${sId}`,
          toNodeId: `DMRC_AIRPORT__${dId}`,
          lineId: 'DMRC_AIRPORT',
          lineCode: 'ORANGE',
          operatorId: 'DMRC',
          stopCount: 2,
          durationSec: 600,
          distanceM: 10000,
          walkDistanceM: 0,
          isPaidArea: true,
          requiresNewTicket: false,
          intermediateStationIds: [],
        },
      ],
    };
    const resTok = calculateRouteFare(aeRules, { route: r, travelDateIso: '2026-12-14', paymentMethod: 'TOKEN' });
    const resCard = calculateRouteFare(aeRules, { route: r, travelDateIso: '2026-12-14', paymentMethod: 'SMART_CARD' });
    assertEqual(resTok.status, 'CALCULATED', `AE ${sName}->${dName} CALCULATED`);
    assertEqual(resTok.totalFarePaise, expTok, `AE ${sName}->${dName} Token`);
    assertEqual(resCard.totalFarePaise, expCard, `AE ${sName}->${dName} Card`);
  }

  // Combined Rajiv Chowk -> New Delhi -> IGI Airport (₹11 + ₹64 = ₹75)
  const rajivIgiFare = calculateRouteFare(aeRules, {
    route: {
      originStationId: '50',
      destinationStationId: '154',
      preference: 'FASTEST',
      totalDurationSec: 1320,
      totalTrackDistanceM: 19200,
      totalWalkDistanceM: 150,
      totalStops: 5,
      interchangeCount: 1,
      walkingTransferCount: 0,
      operatorChangeCount: 0,
      separateTicketCount: 1,
      provenance: graph.metadata,
      legs: [
        {
          legType: 'TRACK',
          fromStationId: '50',
          fromStationName: 'Rajiv Chowk',
          toStationId: '49',
          toStationName: 'New Delhi',
          fromNodeId: 'N50',
          toNodeId: 'N49',
          lineId: 'DMRC_YELLOW',
          lineCode: 'YELLOW',
          operatorId: 'DMRC',
          stopCount: 1,
          durationSec: 180,
          distanceM: 1200,
          walkDistanceM: 0,
          isPaidArea: true,
          requiresNewTicket: false,
          intermediateStationIds: [],
        },
        {
          legType: 'INTERCHANGE',
          fromStationId: '49',
          fromStationName: 'New Delhi',
          toStationId: '49',
          toStationName: 'New Delhi',
          fromNodeId: 'N49',
          toNodeId: 'DMRC_AIRPORT__49',
          lineId: null,
          lineCode: null,
          operatorId: 'DMRC',
          stopCount: 0,
          durationSec: 180,
          distanceM: 0,
          walkDistanceM: 150,
          isPaidArea: false,
          requiresNewTicket: true,
          intermediateStationIds: [],
        },
        {
          legType: 'TRACK',
          fromStationId: '49',
          fromStationName: 'New Delhi',
          toStationId: '154',
          toStationName: 'IGI Airport',
          fromNodeId: 'DMRC_AIRPORT__49',
          toNodeId: 'DMRC_AIRPORT__154',
          lineId: 'DMRC_AIRPORT',
          lineCode: 'ORANGE',
          operatorId: 'DMRC',
          stopCount: 4,
          durationSec: 960,
          distanceM: 18000,
          walkDistanceM: 0,
          isPaidArea: true,
          requiresNewTicket: false,
          intermediateStationIds: [],
        },
      ],
    },
    travelDateIso: '2026-12-14',
    paymentMethod: 'TOKEN',
  });
  assertEqual(rajivIgiFare.status, 'CALCULATED', 'Rajiv Chowk -> IGI Airport CALCULATED');
  assertEqual(rajivIgiFare.segments.length, 2, 'Rajiv Chowk -> IGI Airport 2 ticket segments');
  assertEqual(rajivIgiFare.totalFarePaise, 7500n, 'Rajiv Chowk -> IGI Airport ₹75');

  // Combined Tughlakabad Station -> South Campus / Dhaula Kuan -> IGI Airport (₹43 + ₹32 = ₹75)
  const tkdIgiFare = calculateRouteFare(aeRules, {
    route: {
      originStationId: '137',
      destinationStationId: '154',
      preference: 'FASTEST',
      totalDurationSec: 2880,
      totalTrackDistanceM: 25000,
      totalWalkDistanceM: 1200,
      totalStops: 12,
      interchangeCount: 0,
      walkingTransferCount: 1,
      operatorChangeCount: 0,
      separateTicketCount: 1,
      provenance: graph.metadata,
      legs: [
        {
          legType: 'TRACK',
          fromStationId: '137',
          fromStationName: 'Tughlakabad Station',
          toStationId: '181',
          toStationName: 'Durgabai Deshmukh South Campus',
          fromNodeId: 'N137',
          toNodeId: 'N181',
          lineId: 'DMRC_PINK',
          lineCode: 'PINK',
          operatorId: 'DMRC',
          stopCount: 10,
          durationSec: 1500,
          distanceM: 16000,
          walkDistanceM: 0,
          isPaidArea: true,
          requiresNewTicket: false,
          intermediateStationIds: [],
        },
        {
          legType: 'WALK',
          fromStationId: '181',
          fromStationName: 'Durgabai Deshmukh South Campus',
          toStationId: '156',
          toStationName: 'Dhaula Kuan',
          fromNodeId: 'N181',
          toNodeId: 'DMRC_AIRPORT__156',
          lineId: null,
          lineCode: null,
          operatorId: null,
          stopCount: 0,
          durationSec: 900,
          distanceM: 0,
          walkDistanceM: 1200,
          isPaidArea: false,
          requiresNewTicket: true,
          intermediateStationIds: [],
        },
        {
          legType: 'TRACK',
          fromStationId: '156',
          fromStationName: 'Dhaula Kuan',
          toStationId: '154',
          toStationName: 'IGI Airport',
          fromNodeId: 'DMRC_AIRPORT__156',
          toNodeId: 'DMRC_AIRPORT__154',
          lineId: 'DMRC_AIRPORT',
          lineCode: 'ORANGE',
          operatorId: 'DMRC',
          stopCount: 2,
          durationSec: 480,
          distanceM: 9000,
          walkDistanceM: 0,
          isPaidArea: true,
          requiresNewTicket: false,
          intermediateStationIds: [],
        },
      ],
    },
    travelDateIso: '2026-12-14',
    paymentMethod: 'TOKEN',
  });
  assertEqual(tkdIgiFare.status, 'CALCULATED', 'Tughlakabad -> IGI Airport CALCULATED');
  assertEqual(tkdIgiFare.segments.length, 2, 'Tughlakabad -> IGI Airport 2 ticket segments');
  assertEqual(tkdIgiFare.totalFarePaise, 7500n, 'Tughlakabad -> IGI Airport ₹75');
});

registerTest('Snapshot metadata contract validation (schema_version === "1.0.0")', () => {
  const validMeta = parseSnapshotMetaRows([
    { key: 'schema_version', value: '1.0.0' },
    { key: 'dataset_version_id', value: 'SYNTH_V1' },
    { key: 'verification_status', value: 'unverified' },
    { key: 'graph_checksum_sha256', value: 'c'.repeat(64) },
    { key: 'operator_ids_json', value: '["SYNTH_OP_A"]' },
    { key: 'compiled_at_utc', value: '2026-12-06T10:00:00Z' },
  ]);
  assertEqual(validMeta.schemaVersion, '1.0.0', 'schema_version parsed');
  assertEqual(validMeta.rulesetChecksumSha256, null, 'optional ruleset checksum defaults to null');

  assertThrows(
    () =>
      parseSnapshotMetaRows([
        { key: 'schema_version', value: '2.0.0' },
        { key: 'dataset_version_id', value: 'SYNTH_V1' },
        { key: 'verification_status', value: 'verified' },
        { key: 'graph_checksum_sha256', value: 'c'.repeat(64) },
        { key: 'operator_ids_json', value: '["SYNTH_OP_A"]' },
        { key: 'compiled_at_utc', value: '2026-12-06T10:00:00Z' },
      ]),
    SnapshotValidationError,
    'mismatched schema_version must throw SnapshotValidationError',
  );
});

let passed = 0;
let failed = 0;

for (const testCase of tests) {
  try {
    testCase.fn();
    passed += 1;
    console.log(`PASS: ${testCase.name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL: ${testCase.name}`);
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  }
}

console.log(`\nOffline TypeScript Engine Tests: ${passed}/${tests.length} passed, ${failed} failed.`);
if (failed > 0) {
  throw new Error(`${failed} offline TypeScript unit test(s) failed.`);
}
