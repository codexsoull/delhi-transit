/**
 * Pure TypeScript unit tests for Milestone 17: offline network map layout
 * and last-mile helpers (place→gate finder, walk estimates, map deep links).
 *
 * Strictly synthetic (`SYNTH_*`) fixtures — zero real transit data,
 * zero React Native / Expo / third-party test runner dependencies.
 */

import { buildSchematicLayout } from '../network/schematicLayout';
import {
  buildDirectionsUrl,
  estimateWalk,
  findGatesForPlace,
} from '../stations/lastMile';
import {
  SNAPSHOT_SCHEMA_VERSION,
  type BoardingNodeRecord,
  type GraphEdgeRecord,
  type OfflineStationRecord,
  type OfflineTransitGraph,
  type StationGateRecord,
} from '../storage/types';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion failed (${label}): expected ${String(expected)}, got ${String(actual)}`,
    );
  }
}

function track(
  edgeId: string,
  from: string,
  to: string,
  lineId: string,
): GraphEdgeRecord {
  return {
    edgeId,
    fromNodeId: from,
    toNodeId: to,
    edgeType: 'TRACK',
    lineId,
    durationSec: 120,
    distanceM: 1500,
    walkDistanceM: null,
    isTransfer: false,
    isOperatorChange: false,
    isPaidArea: true,
    requiresNewTicket: false,
  };
}

function buildGraph(
  stationsList: readonly OfflineStationRecord[],
  nodesList: readonly BoardingNodeRecord[],
  edgesList: readonly GraphEdgeRecord[],
): OfflineTransitGraph {
  const stations = new Map(stationsList.map((s) => [s.stationId, s] as const));
  const nodes = new Map(nodesList.map((n) => [n.nodeId, n] as const));
  const stationNodes = new Map<string, string[]>();
  for (const n of nodesList) {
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
    metadata: {
      schemaVersion: SNAPSHOT_SCHEMA_VERSION,
      datasetVersionId: 'SYNTH_VER_17',
      verificationStatus: 'unverified',
      graphChecksumSha256: 'e'.repeat(64),
      rulesetChecksumSha256: null,
      operatorIds: ['SYNTH_OP'],
      compiledAtUtc: '2026-12-07T00:00:00Z',
    },
    stations,
    nodes,
    stationNodes,
    adjacency,
  };
}

function station(
  id: string,
  lat: number | null,
  lon: number | null,
): OfflineStationRecord {
  return {
    stationId: id,
    stationName: `Synth ${id}`,
    normalizedName: `synth ${id.toLowerCase()}`,
    latitude: lat,
    longitude: lon,
    operatorId: 'SYNTH_OP',
  };
}

function node(
  nodeId: string,
  stationId: string,
  lineId: string,
  seq: number,
): BoardingNodeRecord {
  return {
    nodeId,
    stationId,
    lineId,
    lineCode: lineId === 'SYNTH_L1' ? 'Red' : 'Blue',
    operatorId: 'SYNTH_OP',
    sequenceOrder: seq,
    latitude: null,
    longitude: null,
  };
}

const tests: Array<{ name: string; fn: () => void }> = [];
function registerTest(name: string, fn: () => void): void {
  tests.push({ name, fn });
}

registerTest('buildSchematicLayout projects real coords, derives segments from TRACK edges, never places coordinate-less stations', () => {
  const graph = buildGraph(
    [
      station('SYNTH_W', 28.6, 77.0),
      station('SYNTH_HUB', 28.6, 77.1),
      station('SYNTH_E', 28.6, 77.2),
      station('SYNTH_N', 28.7, 77.1),
      station('SYNTH_GHOST', null, null),
    ],
    [
      node('W1', 'SYNTH_W', 'SYNTH_L1', 1),
      node('H1', 'SYNTH_HUB', 'SYNTH_L1', 2),
      node('E1', 'SYNTH_E', 'SYNTH_L1', 3),
      node('H2', 'SYNTH_HUB', 'SYNTH_L2', 1),
      node('N2', 'SYNTH_N', 'SYNTH_L2', 2),
      node('G2', 'SYNTH_GHOST', 'SYNTH_L2', 3),
    ],
    [
      track('T1', 'W1', 'H1', 'SYNTH_L1'),
      track('T1R', 'H1', 'W1', 'SYNTH_L1'),
      track('T2', 'H1', 'E1', 'SYNTH_L1'),
      track('T3', 'H2', 'N2', 'SYNTH_L2'),
      track('T4', 'N2', 'G2', 'SYNTH_L2'),
    ],
  );

  const layout = buildSchematicLayout(graph);
  assertEqual(layout.stations.length, 4, 'only stations with coordinates are placed');
  assertEqual(layout.unplacedStationCount, 1, 'coordinate-less station counted, not guessed');
  assertEqual(layout.segments.length, 3, 'bidirectional edges deduplicated; ghost segment skipped');
  assertEqual(layout.lines.length, 2, 'both lines listed');

  const byId = new Map(layout.stations.map((s) => [s.stationId, s] as const));
  const west = byId.get('SYNTH_W')!;
  const east = byId.get('SYNTH_E')!;
  const north = byId.get('SYNTH_N')!;
  const hub = byId.get('SYNTH_HUB')!;
  assert(west.x < hub.x && hub.x < east.x, 'west→east ordering preserved on x');
  assert(north.y < hub.y, 'north is drawn above (smaller y)');
  assertEqual(hub.isInterchange, true, 'two-line station flagged interchange');
  assertEqual(west.isInterchange, false, 'single-line station not interchange');
  for (const s of layout.stations) {
    assert(s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1, 'coordinates normalised to 0..1');
  }
  assert(layout.aspectRatio > 1, 'wide east-west network yields aspect > 1');
});

registerTest('buildSchematicLayout returns empty layout when no station has coordinates', () => {
  const graph = buildGraph([station('SYNTH_X', null, null)], [], []);
  const layout = buildSchematicLayout(graph);
  assertEqual(layout.stations.length, 0, 'nothing placed');
  assertEqual(layout.unplacedStationCount, 1, 'unplaced counted');
});

registerTest('findGatesForPlace ranks typo-tolerant landmark matches network-wide, one gate per station', () => {
  const stations = [station('SYNTH_A', 28.6, 77.2), station('SYNTH_B', 28.61, 77.21)];
  const gates: StationGateRecord[] = [
    { gateId: 'A1', stationId: 'SYNTH_A', gateName: 'Gate 1', landmark: 'Synth Central Market', latitude: 28.6, longitude: 77.2, isAccessible: true },
    { gateId: 'A2', stationId: 'SYNTH_A', gateName: 'Gate 2', landmark: 'Synth Market Road', latitude: 28.6, longitude: 77.2, isAccessible: false },
    { gateId: 'B1', stationId: 'SYNTH_B', gateName: 'Gate 1', landmark: 'Synth Riverside Park', latitude: 28.61, longitude: 77.21, isAccessible: null },
    { gateId: 'B2', stationId: 'SYNTH_B', gateName: 'Gate 2', landmark: null, latitude: null, longitude: null, isAccessible: null },
  ];

  const market = findGatesForPlace('Centrl Market', gates, stations);
  assertEqual(market.length, 1, 'only one station matches the market query');
  assertEqual(market[0]!.gate.gateId, 'A1', 'typo "Centrl" still matches Central Market gate');

  const park = findGatesForPlace('riverside park', gates, stations);
  assertEqual(park[0]!.station.stationId, 'SYNTH_B', 'park resolves to station B');

  assertEqual(findGatesForPlace('Synth Unknown Fort', gates, stations).length, 0, 'no fabricated match');
  assertEqual(findGatesForPlace('a', gates, stations).length, 0, 'too-short query ignored');
});

registerTest('estimateWalk and buildDirectionsUrl produce honest approximate values and valid deep links', () => {
  const walk = estimateWalk(
    { latitude: 28.6, longitude: 77.2 },
    { latitude: 28.6045, longitude: 77.2 },
  );
  assert(walk.straightLineMeters > 450 && walk.straightLineMeters < 550, 'about 500m straight line');
  assert(walk.approxWalkMeters > walk.straightLineMeters, 'walk distance includes detour factor');
  assert(walk.approxWalkMinutes >= 7 && walk.approxWalkMinutes <= 10, 'walk minutes plausible');

  const url = buildDirectionsUrl({ latitude: 28.6, longitude: 77.2 }, 'walking');
  assertEqual(
    url,
    'https://www.google.com/maps/dir/?api=1&destination=28.600000,77.200000&travelmode=walking',
    'walking deep link format',
  );
  const withOrigin = buildDirectionsUrl(
    { latitude: 28.6, longitude: 77.2 },
    'driving',
    { latitude: 28.5, longitude: 77.1 },
  );
  assert(withOrigin.includes('origin=28.500000,77.100000'), 'origin included when provided');
  assert(withOrigin.endsWith('travelmode=driving'), 'driving mode set');

  const toPlace = buildDirectionsUrl('Synth Plaza & Park', 'walking', {
    latitude: 28.6,
    longitude: 77.2,
  });
  assert(toPlace.includes('destination=Synth%20Plaza%20%26%20Park'), 'free-text destination URL-encoded');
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

console.log(`\nNetwork Map & Last-Mile Tests: ${passed}/${tests.length} passed, ${failed} failed.`);

if (failed > 0) {
  throw new Error(`${failed} network map/last-mile test(s) failed.`);
}
