/**
 * Pure TypeScript unit tests for Milestone 15 Smart Route Recommendation,
 * CHEAPEST preference, disruption line exclusion (excludeLineIds), terminal
 * headsign resolution, Exit Gate Recommender, and Facility Attribute Parser.
 *
 * Strictly uses synthetic (`SYNTH_*`) fixtures — zero real transit data,
 * zero React Native / Expo / third-party test runner dependencies.
 */

import { findRoute } from '../routing/engine';
import {
  evaluateSmartRoutes,
  resolveLegTerminalDirection,
  sortEvaluatedRoutes,
} from '../routing/recommendation';
import { NoRouteFoundError } from '../routing/types';
import { parseStructuredFacilities } from '../stations/facilityParser';
import {
  rankFuzzyStationSearch,
  scoreFuzzyTextMatch,
} from '../stations/fuzzyMatcher';
import { recommendExitGates } from '../stations/gateRecommender';
import {
  buildStationHubData,
  formatCollapsedFacilitySubtitle,
  formatLinkBadgeLabel,
  formatZonePillLabel,
  getStationHighlights,
  shouldShowFacilityZoneInDrawer,
} from '../stations/stationHub';
import {
  SNAPSHOT_SCHEMA_VERSION,
  type BoardingNodeRecord,
  type FareRuleRecord,
  type GraphEdgeRecord,
  type OfflineStationRecord,
  type OfflineTransitGraph,
  type SnapshotMetadata,
  type StationFacilityRecord,
  type StationGateRecord,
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

const SYNTH_META: SnapshotMetadata = {
  schemaVersion: SNAPSHOT_SCHEMA_VERSION,
  datasetVersionId: 'SYNTH_VER_15',
  verificationStatus: 'unverified',
  graphChecksumSha256: 'c'.repeat(64),
  rulesetChecksumSha256: 'd'.repeat(64),
  operatorIds: ['SYNTH_OP'],
  compiledAtUtc: '2026-12-07T00:00:00Z',
};

function buildGraph(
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
    const list = stationNodes.get(n.stationId) ?? [];
    list.push(n.nodeId);
    stationNodes.set(n.stationId, list);
  }
  const adjacency = new Map<string, GraphEdgeRecord[]>();
  for (const e of edgesList) {
    const list = adjacency.get(e.fromNodeId) ?? [];
    list.push(e);
    adjacency.set(e.fromNodeId, list);
  }
  return {
    metadata: SYNTH_META,
    stations,
    nodes,
    stationNodes,
    adjacency,
  };
}

const tests: Array<{ name: string; fn: () => void }> = [];
function registerTest(name: string, fn: () => void): void {
  tests.push({ name, fn });
}

registerTest('CHEAPEST preference chooses shorter distance / single ticket over faster long/separate path', () => {
  const graph = buildGraph(
    [
      { stationId: 'SYNTH_S1', stationName: 'Synth Alpha', normalizedName: 'synth alpha', latitude: 28.6, longitude: 77.2, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_S2', stationName: 'Synth Mid', normalizedName: 'synth mid', latitude: 28.61, longitude: 77.21, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_S3', stationName: 'Synth Dest', normalizedName: 'synth dest', latitude: 28.62, longitude: 77.22, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_S4', stationName: 'Synth Detour', normalizedName: 'synth detour', latitude: 28.63, longitude: 77.23, operatorId: 'SYNTH_OP' },
    ],
    [
      { nodeId: 'N_FAST_1', stationId: 'SYNTH_S1', lineId: 'SYNTH_FAST_LINE', lineCode: 'Blue', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.6, longitude: 77.2 },
      { nodeId: 'N_FAST_4', stationId: 'SYNTH_S4', lineId: 'SYNTH_FAST_LINE', lineCode: 'Blue', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.63, longitude: 77.23 },
      { nodeId: 'N_FAST_3', stationId: 'SYNTH_S3', lineId: 'SYNTH_FAST_LINE', lineCode: 'Blue', operatorId: 'SYNTH_OP', sequenceOrder: 3, latitude: 28.62, longitude: 77.22 },
      { nodeId: 'N_CHEAP_1', stationId: 'SYNTH_S1', lineId: 'SYNTH_LOCAL_LINE', lineCode: 'Yellow', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.6, longitude: 77.2 },
      { nodeId: 'N_CHEAP_2', stationId: 'SYNTH_S2', lineId: 'SYNTH_LOCAL_LINE', lineCode: 'Yellow', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.61, longitude: 77.21 },
      { nodeId: 'N_CHEAP_3', stationId: 'SYNTH_S3', lineId: 'SYNTH_LOCAL_LINE', lineCode: 'Yellow', operatorId: 'SYNTH_OP', sequenceOrder: 3, latitude: 28.62, longitude: 77.22 },
    ],
    [
      // Faster express corridor (400s total, 14000m)
      { edgeId: 'EF1', fromNodeId: 'N_FAST_1', toNodeId: 'N_FAST_4', edgeType: 'TRACK', lineId: 'SYNTH_FAST_LINE', durationSec: 200, distanceM: 7000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'EF2', fromNodeId: 'N_FAST_4', toNodeId: 'N_FAST_3', edgeType: 'TRACK', lineId: 'SYNTH_FAST_LINE', durationSec: 200, distanceM: 7000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      // Slightly slower shorter-track corridor (460s total, 3500m)
      { edgeId: 'EC1', fromNodeId: 'N_CHEAP_1', toNodeId: 'N_CHEAP_2', edgeType: 'TRACK', lineId: 'SYNTH_LOCAL_LINE', durationSec: 230, distanceM: 1750, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'EC2', fromNodeId: 'N_CHEAP_2', toNodeId: 'N_CHEAP_3', edgeType: 'TRACK', lineId: 'SYNTH_LOCAL_LINE', durationSec: 230, distanceM: 1750, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );

  const fastest = findRoute(graph, {
    originStationId: 'SYNTH_S1',
    destinationStationId: 'SYNTH_S3',
    preference: 'FASTEST',
  });
  assertEqual(fastest.legs[0]!.lineId, 'SYNTH_FAST_LINE', 'FASTEST picks 400s express line');

  const cheapest = findRoute(graph, {
    originStationId: 'SYNTH_S1',
    destinationStationId: 'SYNTH_S3',
    preference: 'CHEAPEST',
  });
  assertEqual(cheapest.legs[0]!.lineId, 'SYNTH_LOCAL_LINE', 'CHEAPEST picks 3500m short line');
});

registerTest('excludeLineIds avoids disrupted line and throws NoRouteFoundError when no alternate exists', () => {
  const graph = buildGraph(
    [
      { stationId: 'SYNTH_A', stationName: 'Synth A', normalizedName: 'synth a', latitude: 28.6, longitude: 77.2, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_B', stationName: 'Synth B', normalizedName: 'synth b', latitude: 28.62, longitude: 77.22, operatorId: 'SYNTH_OP' },
    ],
    [
      { nodeId: 'NA_L1', stationId: 'SYNTH_A', lineId: 'SYNTH_L1', lineCode: 'Red', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.6, longitude: 77.2 },
      { nodeId: 'NB_L1', stationId: 'SYNTH_B', lineId: 'SYNTH_L1', lineCode: 'Red', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.62, longitude: 77.22 },
      { nodeId: 'NA_L2', stationId: 'SYNTH_A', lineId: 'SYNTH_L2', lineCode: 'Pink', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.6, longitude: 77.2 },
      { nodeId: 'NB_L2', stationId: 'SYNTH_B', lineId: 'SYNTH_L2', lineCode: 'Pink', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.62, longitude: 77.22 },
    ],
    [
      { edgeId: 'E_L1', fromNodeId: 'NA_L1', toNodeId: 'NB_L1', edgeType: 'TRACK', lineId: 'SYNTH_L1', durationSec: 120, distanceM: 2000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'E_L2', fromNodeId: 'NA_L2', toNodeId: 'NB_L2', edgeType: 'TRACK', lineId: 'SYNTH_L2', durationSec: 240, distanceM: 2500, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );

  const rerouted = findRoute(graph, {
    originStationId: 'SYNTH_A',
    destinationStationId: 'SYNTH_B',
    excludeLineIds: ['SYNTH_L1'],
  });
  assertEqual(rerouted.legs[0]!.lineId, 'SYNTH_L2', 'excludeLineIds selects backup line');

  assertThrows(
    () =>
      findRoute(graph, {
        originStationId: 'SYNTH_A',
        destinationStationId: 'SYNTH_B',
        excludeLineIds: ['SYNTH_L1', 'SYNTH_L2'],
      }),
    NoRouteFoundError,
    'excluding all serving lines raises NoRouteFoundError',
  );
});

registerTest('resolveLegTerminalDirection resolves true terminal station in both corridor directions', () => {
  const graph = buildGraph(
    [
      { stationId: 'SYNTH_1', stationName: 'Synth West Terminal', normalizedName: 'synth west terminal', latitude: 28.6, longitude: 77.1, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_2', stationName: 'Synth Stop 2', normalizedName: 'synth stop 2', latitude: 28.61, longitude: 77.15, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_3', stationName: 'Synth Stop 3', normalizedName: 'synth stop 3', latitude: 28.62, longitude: 77.2, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_4', stationName: 'Synth Stop 4', normalizedName: 'synth stop 4', latitude: 28.63, longitude: 77.25, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_5', stationName: 'Synth East Terminal', normalizedName: 'synth east terminal', latitude: 28.64, longitude: 77.3, operatorId: 'SYNTH_OP' },
    ],
    [
      { nodeId: 'N1', stationId: 'SYNTH_1', lineId: 'SYNTH_CORRIDOR', lineCode: 'Violet', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.6, longitude: 77.1 },
      { nodeId: 'N2', stationId: 'SYNTH_2', lineId: 'SYNTH_CORRIDOR', lineCode: 'Violet', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.61, longitude: 77.15 },
      { nodeId: 'N3', stationId: 'SYNTH_3', lineId: 'SYNTH_CORRIDOR', lineCode: 'Violet', operatorId: 'SYNTH_OP', sequenceOrder: 3, latitude: 28.62, longitude: 77.2 },
      { nodeId: 'N4', stationId: 'SYNTH_4', lineId: 'SYNTH_CORRIDOR', lineCode: 'Violet', operatorId: 'SYNTH_OP', sequenceOrder: 4, latitude: 28.63, longitude: 77.25 },
      { nodeId: 'N5', stationId: 'SYNTH_5', lineId: 'SYNTH_CORRIDOR', lineCode: 'Violet', operatorId: 'SYNTH_OP', sequenceOrder: 5, latitude: 28.64, longitude: 77.3 },
    ],
    [
      { edgeId: 'F1', fromNodeId: 'N1', toNodeId: 'N2', edgeType: 'TRACK', lineId: 'SYNTH_CORRIDOR', durationSec: 90, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'F2', fromNodeId: 'N2', toNodeId: 'N3', edgeType: 'TRACK', lineId: 'SYNTH_CORRIDOR', durationSec: 90, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'F3', fromNodeId: 'N3', toNodeId: 'N4', edgeType: 'TRACK', lineId: 'SYNTH_CORRIDOR', durationSec: 90, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'F4', fromNodeId: 'N4', toNodeId: 'N5', edgeType: 'TRACK', lineId: 'SYNTH_CORRIDOR', durationSec: 90, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'R4', fromNodeId: 'N5', toNodeId: 'N4', edgeType: 'TRACK', lineId: 'SYNTH_CORRIDOR', durationSec: 90, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'R3', fromNodeId: 'N4', toNodeId: 'N3', edgeType: 'TRACK', lineId: 'SYNTH_CORRIDOR', durationSec: 90, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'R2', fromNodeId: 'N3', toNodeId: 'N2', edgeType: 'TRACK', lineId: 'SYNTH_CORRIDOR', durationSec: 90, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'R1', fromNodeId: 'N2', toNodeId: 'N1', edgeType: 'TRACK', lineId: 'SYNTH_CORRIDOR', durationSec: 90, distanceM: 1000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );

  const forwardRoute = findRoute(graph, {
    originStationId: 'SYNTH_2',
    destinationStationId: 'SYNTH_4',
  });
  assertEqual(
    resolveLegTerminalDirection(graph, forwardRoute.legs[0]!),
    'Towards Synth East Terminal',
    'ascending sequence resolves East terminal headsign',
  );

  const reverseRoute = findRoute(graph, {
    originStationId: 'SYNTH_4',
    destinationStationId: 'SYNTH_2',
  });
  assertEqual(
    resolveLegTerminalDirection(graph, reverseRoute.legs[0]!),
    'Towards Synth West Terminal',
    'descending sequence resolves West terminal headsign',
  );
});

registerTest('evaluateSmartRoutes & sortEvaluatedRoutes compute tags, fares, and SMART recommendation', () => {
  const graph = buildGraph(
    [
      { stationId: 'SYNTH_O', stationName: 'Synth Origin', normalizedName: 'synth origin', latitude: 28.6, longitude: 77.2, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_H', stationName: 'Synth Hub', normalizedName: 'synth hub', latitude: 28.61, longitude: 77.21, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_D', stationName: 'Synth End', normalizedName: 'synth end', latitude: 28.62, longitude: 77.22, operatorId: 'SYNTH_OP' },
    ],
    [
      { nodeId: 'NO_1', stationId: 'SYNTH_O', lineId: 'SYNTH_L1', lineCode: 'Yellow', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.6, longitude: 77.2 },
      { nodeId: 'NH_1', stationId: 'SYNTH_H', lineId: 'SYNTH_L1', lineCode: 'Yellow', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.61, longitude: 77.21 },
      { nodeId: 'NH_2', stationId: 'SYNTH_H', lineId: 'SYNTH_L2', lineCode: 'Blue', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.61, longitude: 77.21 },
      { nodeId: 'ND_2', stationId: 'SYNTH_D', lineId: 'SYNTH_L2', lineCode: 'Blue', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.62, longitude: 77.22 },
      { nodeId: 'NO_3', stationId: 'SYNTH_O', lineId: 'SYNTH_DIRECT', lineCode: 'Magenta', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.6, longitude: 77.2 },
      { nodeId: 'ND_3', stationId: 'SYNTH_D', lineId: 'SYNTH_DIRECT', lineCode: 'Magenta', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.62, longitude: 77.22 },
    ],
    [
      // Slightly faster 1-transfer long detour (500s, 10000m, 400m walk)
      { edgeId: 'E1', fromNodeId: 'NO_1', toNodeId: 'NH_1', edgeType: 'TRACK', lineId: 'SYNTH_L1', durationSec: 180, distanceM: 5000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'EX', fromNodeId: 'NH_1', toNodeId: 'NH_2', edgeType: 'INTERCHANGE', lineId: null, durationSec: 140, distanceM: null, walkDistanceM: 400, isTransfer: true, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'E2', fromNodeId: 'NH_2', toNodeId: 'ND_2', edgeType: 'TRACK', lineId: 'SYNTH_L2', durationSec: 180, distanceM: 5000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      // Direct 0-transfer shorter path (540s, 3000m, 0m walk)
      { edgeId: 'ED', fromNodeId: 'NO_3', toNodeId: 'ND_3', edgeType: 'TRACK', lineId: 'SYNTH_DIRECT', durationSec: 540, distanceM: 3000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );

  const rules: FareRuleRecord[] = [
    { ruleId: 'R1', operatorId: 'SYNTH_OP', lineId: null, ruleType: 'DISTANCE_SLAB', dayType: 'ALL', minValue: '0', maxValue: '5000', baseFareInr: '20.00', smartCardDiscountPct: '10.00', offPeakDiscountPct: '0.00', validFrom: '2026-01-01', validTo: null, currency: 'INR' },
    { ruleId: 'R2', operatorId: 'SYNTH_OP', lineId: null, ruleType: 'DISTANCE_SLAB', dayType: 'ALL', minValue: '5000', maxValue: '15000', baseFareInr: '40.00', smartCardDiscountPct: '10.00', offPeakDiscountPct: '0.00', validFrom: '2026-01-01', validTo: null, currency: 'INR' },
  ];

  const evaluated = evaluateSmartRoutes(graph, rules, {
    originStationId: 'SYNTH_O',
    destinationStationId: 'SYNTH_D',
    travelDateIso: '2026-12-07',
    dayType: 'WEEKDAY',
    paymentMethod: 'TOKEN',
  });
  assertEqual(evaluated.length, 2, 'evaluates both distinct corridors');

  const smartSorted = sortEvaluatedRoutes(evaluated, 'SMART');
  assertEqual(smartSorted[0]!.isSmartRecommended, true, 'top SMART route is marked recommended');
  assertEqual(smartSorted[0]!.route.legs[0]!.lineId, 'SYNTH_DIRECT', 'SMART picks direct route over +400m walk transfer');
  assert(smartSorted[0]!.tags.includes('Fewest Changes'), 'direct route tagged Fewest Changes');
  assert(
    !(smartSorted[0]!.recommendationReason ?? '').includes('lowest-fare'),
    'recommendation reason avoids lowest-fare wording when all fares match',
  );

  // Shortest-path fare policy: a single-operator ticket is charged on the
  // shortest track distance (3000m → ₹20) whichever corridor is ridden.
  for (const item of evaluated) {
    assertEqual(item.fare.totalFarePaise, 2000n, 'every single-ticket corridor charged shortest-path fare');
    assert(!item.tags.includes('Cheapest'), 'no Cheapest tag when all fares are identical');
  }

  const fastestSorted = sortEvaluatedRoutes(evaluated, 'FASTEST');
  assertEqual(fastestSorted[0]!.route.totalDurationSec, 500, 'FASTEST sort puts 500s route first');
  assert(fastestSorted[0]!.tags.includes('Fastest'), '500s route tagged Fastest');
});

registerTest('recommendExitGates ranks landmark matches, accessible filter, and avoids false recommendations', () => {
  const gates: StationGateRecord[] = [
    { gateId: 'G1', stationId: 'SYNTH_HUB', gateName: 'Gate 1', landmark: 'Main Bazaar Road', latitude: 28.632, longitude: 77.219, isAccessible: false },
    { gateId: 'G2', stationId: 'SYNTH_HUB', gateName: 'Gate 2', landmark: 'Palika Bazaar, Connaught Place', latitude: 28.631, longitude: 77.218, isAccessible: true },
    { gateId: 'G3', stationId: 'SYNTH_HUB', gateName: 'Gate 3', landmark: 'Outer Circle Plaza', latitude: 28.634, longitude: 77.221, isAccessible: false },
  ];

  const cpMatch = recommendExitGates(gates, { destinationQuery: 'Connaught Place' });
  assertEqual(cpMatch[0]!.gate.gateId, 'G2', 'Connaught Place matches Gate 2 first');
  assertEqual(cpMatch[0]!.isRecommended, true, 'matching gate marked recommended');
  assert(cpMatch[0]!.matchReasons.some((r) => r.includes('Connaught Place')), 'includes landmark match reason');

  const noMatch = recommendExitGates(gates, { destinationQuery: 'Qutub Minar' });
  assert(noMatch.every((r) => !r.isRecommended), 'non-matching query never fabricates a recommendation');

  const accessibleOnly = recommendExitGates(gates, { onlyAccessible: true });
  assertEqual(accessibleOnly.length, 1, 'accessible filter keeps only accessible gate');
  assertEqual(accessibleOnly[0]!.gate.gateId, 'G2', 'accessible gate preserved');

  const coordMatch = recommendExitGates(gates, {
    targetCoords: { latitude: 28.634, longitude: 77.221 },
  });
  assertEqual(coordMatch[0]!.gate.gateId, 'G3', 'nearest gate to target coordinates ranked first');
  assertEqual(coordMatch[0]!.isRecommended, true, 'coord-matched gate marked recommended');
  assertEqual(coordMatch[0]!.distanceMeters, 0, 'exact target coord yields 0m distance');
});

registerTest('parseStructuredFacilities extracts Elevated/Underground, washroom & parking capacities safely', () => {
  const validFacility: StationFacilityRecord = {
    stationId: 'SYNTH_STN',
    hasParking: true,
    parkingDetails: 'Near Gate 2',
    rawAttributesJson: JSON.stringify({
      elevated: '1',
      toilet: 'Yes',
      gate_location: 'Near Gate No. 2',
      parking_cycle: '120',
      parking_motorcycle: '85',
      parking_car: '40',
    }),
  };

  const parsed = parseStructuredFacilities(validFacility);
  assertEqual(parsed.structureType, 'Elevated', 'elevated=1 maps to Elevated');
  assertEqual(parsed.hasWashroom, true, 'toilet=Yes maps to hasWashroom=true');
  assertEqual(parsed.washroomLabel, 'Available', 'washroom label');
  assertEqual(parsed.hasParking, true, 'hasParking preserved');
  assertEqual(parsed.parkingGateLocation, 'Near Gate No. 2', 'parkingGateLocation extracted');
  assertEqual(parsed.parkingCapacities.cycle, 120, 'cycle capacity');
  assertEqual(parsed.parkingCapacities.motorcycle, 85, 'motorcycle capacity');
  assertEqual(parsed.parkingCapacities.car, 40, 'car capacity');

  const undergroundFacility: StationFacilityRecord = {
    stationId: 'SYNTH_UG',
    hasParking: false,
    parkingDetails: null,
    rawAttributesJson: JSON.stringify({
      elevated: '0',
      toilet: '0',
      gate_location: '0',
      parking_cycle: '0',
    }),
  };
  const parsedUg = parseStructuredFacilities(undergroundFacility);
  assertEqual(parsedUg.structureType, 'Underground', 'elevated=0 maps to Underground');
  assertEqual(parsedUg.hasWashroom, false, 'toilet=0 maps to false');
  assertEqual(parsedUg.washroomLabel, 'Not listed', 'washroomLabel Not listed');
  assertEqual(parsedUg.parkingGateLocation, null, '0 gate_location ignored');
  assertEqual(parsedUg.parkingCapacities.cycle, null, '0 cycle capacity ignored');

  const corrupt = parseStructuredFacilities({
    stationId: 'SYNTH_BAD',
    hasParking: null,
    parkingDetails: null,
    rawAttributesJson: '{not-valid-json',
  });
  assertEqual(corrupt.structureType, null, 'malformed JSON yields null structureType');
  assertEqual(corrupt.hasWashroom, null, 'malformed JSON yields null hasWashroom');
});

registerTest('Fuzzy matcher handles typos ("Cannaught place", "Palika bazaar", "janakpuri") & gate recommendations', () => {
  assert(
    scoreFuzzyTextMatch('Cannaught place', 'Connaught Place') > 0,
    'Cannaught place matches Connaught Place with edit distance 1',
  );
  assert(
    scoreFuzzyTextMatch('Palika bazaar', 'Radial road-1, Palika bazar') > 0,
    'Palika bazaar matches Palika bazar',
  );
  assert(
    scoreFuzzyTextMatch('janakpuri', 'Janak Puri West') > 0,
    'collapsed spaces match Janak Puri',
  );
  assertEqual(
    scoreFuzzyTextMatch('xqzwvut', 'Connaught Place'),
    0,
    'unrelated gibberish returns 0',
  );

  const stations: OfflineStationRecord[] = [
    {
      stationId: 'SYNTH_RC',
      stationName: 'Synth Central Square',
      normalizedName: 'synth central square',
      latitude: 28.63,
      longitude: 77.22,
      operatorId: 'SYNTH_OP',
    },
    {
      stationId: 'SYNTH_JP',
      stationName: 'Synth West Puri',
      normalizedName: 'synth west puri',
      latitude: 28.62,
      longitude: 77.08,
      operatorId: 'SYNTH_OP',
    },
  ];
  const aliases = [
    { stationId: 'SYNTH_RC', aliasName: 'Connaught Place' },
  ];
  const gates: StationGateRecord[] = [
    {
      gateId: 'G_ODEAN',
      stationId: 'SYNTH_RC',
      gateName: 'Gate No. 3',
      landmark: 'Carnival(Odean), D block',
      latitude: 28.63,
      longitude: 77.22,
      isAccessible: false,
    },
    {
      gateId: 'G_PALIKA',
      stationId: 'SYNTH_RC',
      gateName: 'Gate No. 6',
      landmark: 'Janpath road, Palika bazar',
      latitude: 28.63,
      longitude: 77.22,
      isAccessible: true,
    },
  ];

  const searchHits = rankFuzzyStationSearch('Cannaught place', {
    stations,
    aliases,
    gates,
  });
  assertEqual(searchHits.length, 1, 'typo query resolves 1 matching station');
  assertEqual(searchHits[0]!.station.stationId, 'SYNTH_RC', 'matches alias station');
  assert(
    searchHits[0]!.matchSubtitle?.includes('Connaught Place') === true,
    'exposes alias match subtitle',
  );

  const gateTypoMatch = recommendExitGates(gates, { destinationQuery: 'Palika bazaar' });
  assertEqual(gateTypoMatch[0]!.gate.gateId, 'G_PALIKA', 'Palika bazaar recommends Gate No. 6');
  assertEqual(gateTypoMatch[0]!.isRecommended, true, 'marked recommended');

  const odeonMatch = recommendExitGates(gates, { destinationQuery: 'Odeon' });
  assertEqual(odeonMatch[0]!.gate.gateId, 'G_ODEAN', 'Odeon matches Odean');
  assertEqual(odeonMatch[0]!.isRecommended, true, 'marked recommended');
});

registerTest('Former-name alias search resolves official renamed stations with Formerly subtitle', () => {
  const stations: OfflineStationRecord[] = [
    {
      stationId: '53',
      stationName: 'Seva Teerth',
      normalizedName: 'seva teerth',
      latitude: 28.6109,
      longitude: 77.2119,
      operatorId: 'DMRC',
    },
    {
      stationId: '18',
      stationName: 'Madhuban Chowk',
      normalizedName: 'madhuban chowk',
      latitude: 28.7031,
      longitude: 77.1322,
      operatorId: 'DMRC',
    },
    {
      stationId: '20',
      stationName: 'Dr. Baba Saheb Ambedkar Hospital',
      normalizedName: 'dr baba saheb ambedkar hospital',
      latitude: 28.7148,
      longitude: 77.1149,
      operatorId: 'DMRC',
    },
    {
      stationId: '71',
      stationName: 'Millennium City Centre Gurugram',
      normalizedName: 'millennium city centre gurugram',
      latitude: 28.4592,
      longitude: 77.0725,
      operatorId: 'DMRC',
    },
    {
      stationId: '609',
      stationName: 'Bhalaswa',
      normalizedName: 'bhalaswa',
      latitude: 28.7429,
      longitude: 77.1592,
      operatorId: 'DMRC',
    },
  ];
  const aliases = [
    { stationId: '53', aliasName: 'Udyog Bhawan', aliasType: 'FORMER_NAME' as const, isPrimaryFormerName: true },
    { stationId: '18', aliasName: 'Pitampura', aliasType: 'FORMER_NAME' as const, isPrimaryFormerName: true },
    { stationId: '20', aliasName: 'Rohini West', aliasType: 'FORMER_NAME' as const, isPrimaryFormerName: true },
    { stationId: '71', aliasName: 'HUDA City Centre', aliasType: 'FORMER_NAME' as const, isPrimaryFormerName: true },
    { stationId: '609', aliasName: 'Bhalswa', aliasType: 'SPELLING_VARIANT' as const, isPrimaryFormerName: false },
  ];

  const cases: readonly { query: string; expectedId: string; expectedName: string; expectedSubtitle: string | null }[] = [
    { query: 'Udyog Bhawan', expectedId: '53', expectedName: 'Seva Teerth', expectedSubtitle: 'Formerly Udyog Bhawan' },
    { query: 'Pitampura', expectedId: '18', expectedName: 'Madhuban Chowk', expectedSubtitle: 'Formerly Pitampura' },
    { query: 'Rohini West', expectedId: '20', expectedName: 'Dr. Baba Saheb Ambedkar Hospital', expectedSubtitle: 'Formerly Rohini West' },
    { query: 'HUDA City Centre', expectedId: '71', expectedName: 'Millennium City Centre Gurugram', expectedSubtitle: 'Formerly HUDA City Centre' },
    { query: 'Bhalswa', expectedId: '609', expectedName: 'Bhalaswa', expectedSubtitle: null },
  ];

  for (const c of cases) {
    const hits = rankFuzzyStationSearch(c.query, { stations, aliases, gates: [] });
    assert(hits.length > 0, `query "${c.query}" returns a match`);
    assertEqual(hits[0]!.station.stationId, c.expectedId, `query "${c.query}" resolves ${c.expectedName}`);
    assertEqual(hits[0]!.station.stationName, c.expectedName, `station name matches ${c.expectedName}`);
    if (c.expectedSubtitle) {
      assertEqual(hits[0]!.matchSubtitle, c.expectedSubtitle, `query "${c.query}" shows subtitle "${c.expectedSubtitle}"`);
      assertEqual(hits[0]!.primaryFormerName, c.expectedSubtitle.replace('Formerly ', ''), `primaryFormerName set for "${c.query}"`);
    } else {
      assertEqual(hits[0]!.primaryFormerName ?? null, null, `spelling variant "${c.query}" does not claim Formerly`);
    }
  }
});

registerTest('buildStationHubData sorts direct links & food courts first and omits UNKNOWN zones', () => {
  const hub = buildStationHubData(
    'SYNTH_HUB',
    [
      {
        facilityId: 'F_PARK',
        stationId: 'SYNTH_HUB',
        category: 'PARKING',
        title: 'Parking',
        availabilityStatus: 'AVAILABLE',
        zone: 'EXTERNAL',
        level: 'STREET',
        nearestGateCode: null,
        quantity: null,
        isAccessible: null,
        details: null,
        metadataJson: null,
        verificationLevel: 'DMRC_OFFICIAL',
      },
      {
        facilityId: 'F_LIFT',
        stationId: 'SYNTH_HUB',
        category: 'LIFT',
        title: 'Lift / Elevator',
        availabilityStatus: 'AVAILABLE',
        zone: 'BOTH',
        level: 'MULTI',
        nearestGateCode: null,
        quantity: null,
        isAccessible: true,
        details: null,
        metadataJson: null,
        verificationLevel: 'VERIFIED',
      },
    ],
    [
      {
        venueId: 'V_CAFE',
        stationId: 'SYNTH_HUB',
        name: 'Quick Cafe',
        venueType: 'CAFE',
        zone: 'UNKNOWN',
        level: null,
        nearestGateCode: null,
        summary: null,
        openingHours: null,
        verificationLevel: 'OSM_DERIVED',
        updatedAt: null,
      },
      {
        venueId: 'V_FC',
        stationId: 'SYNTH_HUB',
        name: 'Concourse Food Court',
        venueType: 'FOOD_COURT',
        zone: 'UNPAID',
        level: 'Concourse',
        nearestGateCode: null,
        summary: null,
        openingHours: null,
        verificationLevel: 'VERIFIED',
        updatedAt: null,
      },
    ],
    [
      {
        stationId: 'SYNTH_HUB',
        landmarkId: 'L_WALK',
        name: 'Walk Mall',
        aliasesText: '',
        category: 'MALL',
        locality: null,
        lat: null,
        lng: null,
        popularityScore: 70,
        externalMapsQuery: null,
        verificationLevel: 'VERIFIED',
        linkType: 'SHORT_WALK',
        recommendedGateCode: 'Gate No. 2',
        walkDistanceM: 220,
        walkTimeMin: 3,
        wayfindingNote: null,
        isPrimaryStation: true,
        displayOrder: 1,
      },
      {
        stationId: 'SYNTH_HUB',
        landmarkId: 'L_SKY',
        name: 'Skywalk Hub',
        aliasesText: '',
        category: 'OFFICE_HUB',
        locality: null,
        lat: null,
        lng: null,
        popularityScore: 80,
        externalMapsQuery: null,
        verificationLevel: 'VERIFIED',
        linkType: 'SKYWALK',
        recommendedGateCode: null,
        walkDistanceM: 180,
        walkTimeMin: 3,
        wayfindingNote: null,
        isPrimaryStation: true,
        displayOrder: 2,
      },
      {
        stationId: 'SYNTH_HUB',
        landmarkId: 'L_DIR',
        name: 'Direct Mall',
        aliasesText: '',
        category: 'MALL',
        locality: null,
        lat: null,
        lng: null,
        popularityScore: 85,
        externalMapsQuery: null,
        verificationLevel: 'VERIFIED',
        linkType: 'DIRECT_CONCOURSE',
        recommendedGateCode: 'Gate No. 1',
        walkDistanceM: 30,
        walkTimeMin: 1,
        wayfindingNote: null,
        isPrimaryStation: true,
        displayOrder: 3,
      },
    ],
  );

  assertEqual(hub.facilities[0]!.category, 'LIFT', 'LIFT prioritized before PARKING');
  assertEqual(hub.foodRetail[0]!.venueType, 'FOOD_COURT', 'FOOD_COURT sorted first');
  assertEqual(hub.linkedSpots[0]!.landmarkId, 'L_DIR', 'DIRECT_CONCOURSE sorted first');
  assertEqual(hub.linkedSpots[1]!.landmarkId, 'L_SKY', 'SKYWALK sorted second');
  assertEqual(hub.linkedSpots[2]!.landmarkId, 'L_WALK', 'SHORT_WALK sorted third');

  assertEqual(formatZonePillLabel('UNKNOWN'), null, 'UNKNOWN zone produces no pill');
  assertEqual(formatZonePillLabel('EXTERNAL'), null, 'EXTERNAL zone produces no pill');
  assertEqual(formatZonePillLabel('UNPAID'), 'Unpaid Area', 'UNPAID zone pill');
  assertEqual(formatZonePillLabel('PAID'), 'Paid Area', 'PAID zone pill');
  assertEqual(formatLinkBadgeLabel('DIRECT_CONCOURSE', 30).label, 'DIRECT LINK', 'direct badge');
  assertEqual(formatLinkBadgeLabel('SHORT_WALK', 220).label, 'Walk · 220 m', 'walk badge');

  const chips = getStationHighlights(hub);
  assert(chips.some((c) => c.label === 'Direct: Direct Mall' && c.accent), 'accent direct highlight');
  assert(chips.some((c) => c.label === 'Food Court'), 'food court highlight');

  const emptyHub = buildStationHubData('SYNTH_EMPTY', [], [], []);
  assertEqual(getStationHighlights(emptyHub).length, 0, 'minimal station has zero highlights');

  // Collapsed subtitles never leak Paid/Unpaid pills; zone drawer hides Lifts/Escalators
  assertEqual(
    formatCollapsedFacilitySubtitle(hub.facilities[0]!),
    'Street ↔ Platform',
    'MULTI lift shows Street ↔ Platform',
  );
  assertEqual(
    formatCollapsedFacilitySubtitle(hub.facilities[1]!),
    'Street level',
    'parking without gate shows Street level',
  );
  assertEqual(
    shouldShowFacilityZoneInDrawer(hub.facilities[0]!),
    false,
    'LIFT never shows Paid/Unpaid zone even in drawer',
  );
  assertEqual(
    shouldShowFacilityZoneInDrawer({
      ...hub.facilities[0]!,
      category: 'ATM',
      zone: 'UNPAID',
    }),
    true,
    'ATM with UNPAID shows zone in drawer',
  );
});

let passed = 0;
let failed = 0;

for (const test of tests) {
  try {
    test.fn();
    passed += 1;
    console.log(`PASS: ${test.name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL: ${test.name}`);
    console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  }
}

console.log(
  `\nSmart Planner & Station Explorer Tests: ${passed}/${tests.length} passed, ${failed} failed.`,
);

if (failed > 0) {
  throw new Error(`${failed} smart planner/station test(s) failed.`);
}
