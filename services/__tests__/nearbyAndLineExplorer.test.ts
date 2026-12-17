/**
 * Pure TypeScript unit test suite for Milestone 12C Nearby Stations (Haversine)
 * and Offline Network & Line Explorer (`services/location/nearbyStations.ts`,
 * `services/network/lineExplorer.ts`).
 *
 * Strictly uses synthetic (`SYNTH_*`) fixtures — zero real transit data.
 */

import {
  checkLocationSilently,
  InMemoryCoordsCache,
  type PassiveLocationApi,
} from '../location/passiveLocation';
import {
  calculateHaversineDistanceMeters,
  findNearbyStations,
  formatStraightLineDistance,
} from '../location/nearbyStations';
import { buildNetworkLineDirectory } from '../network/lineExplorer';
import type {
  BoardingNodeRecord,
  OfflineStationRecord,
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

const SYNTH_STATIONS: readonly OfflineStationRecord[] = [
  {
    stationId: 'SYNTH_STN_A',
    stationName: 'Synth Alpha',
    normalizedName: 'synth alpha',
    latitude: 28.6100,
    longitude: 77.2100,
    operatorId: 'SYNTH_OP',
  },
  {
    stationId: 'SYNTH_STN_B',
    stationName: 'Synth Hub',
    normalizedName: 'synth hub',
    latitude: 28.6150,
    longitude: 77.2100,
    operatorId: 'SYNTH_OP',
  },
  {
    stationId: 'SYNTH_STN_C',
    stationName: 'Synth Far',
    normalizedName: 'synth far',
    latitude: 28.6300,
    longitude: 77.2100,
    operatorId: 'SYNTH_OP',
  },
  {
    stationId: 'SYNTH_STN_NULL',
    stationName: 'Synth Missing Coords',
    normalizedName: 'synth missing coords',
    latitude: null,
    longitude: null,
    operatorId: 'SYNTH_OP',
  },
];

const SYNTH_NODES: readonly BoardingNodeRecord[] = [
  {
    nodeId: 'N_A_RED',
    stationId: 'SYNTH_STN_A',
    lineId: 'SYNTH_RED',
    lineCode: 'RED',
    operatorId: 'SYNTH_OP',
    sequenceOrder: 2,
    latitude: 28.6100,
    longitude: 77.2100,
  },
  {
    nodeId: 'N_B_RED',
    stationId: 'SYNTH_STN_B',
    lineId: 'SYNTH_RED',
    lineCode: 'RED',
    operatorId: 'SYNTH_OP',
    sequenceOrder: 1,
    latitude: 28.6150,
    longitude: 77.2100,
  },
  {
    nodeId: 'N_B_BLUE',
    stationId: 'SYNTH_STN_B',
    lineId: 'SYNTH_BLUE',
    lineCode: 'BLUE',
    operatorId: 'SYNTH_OP',
    sequenceOrder: 1,
    latitude: 28.6150,
    longitude: 77.2100,
  },
  {
    nodeId: 'N_C_BLUE',
    stationId: 'SYNTH_STN_C',
    lineId: 'SYNTH_BLUE',
    lineCode: 'BLUE',
    operatorId: 'SYNTH_OP',
    sequenceOrder: 2,
    latitude: 28.6300,
    longitude: 77.2100,
  },
];

const tests: { readonly name: string; readonly fn: () => void }[] = [];

function registerTest(name: string, fn: () => void): void {
  tests.push({ name, fn });
}

registerTest('Haversine distance: zero for identical points & accurate known delta', () => {
  const same = calculateHaversineDistanceMeters(
    { latitude: 28.61, longitude: 77.21 },
    { latitude: 28.61, longitude: 77.21 },
  );
  assertEqual(same, 0, 'identical coordinates -> 0m');

  // 0.01 deg latitude ~ 1111.95 m
  const oneHundredthDeg = calculateHaversineDistanceMeters(
    { latitude: 28.61, longitude: 77.21 },
    { latitude: 28.62, longitude: 77.21 },
  );
  assert(
    Math.abs(oneHundredthDeg - 1111.95) < 5,
    `expected ~1111.95m, got ${oneHundredthDeg}`,
  );

  assertEqual(formatStraightLineDistance(420.4), '420 m', 'sub-km formatting');
  assertEqual(formatStraightLineDistance(1450), '1.5 km', 'km formatting');
});

registerTest('findNearbyStations excludes null coords, sorts deterministically, applies limit/maxDistance, attaches lineIds', () => {
  const userCoords = { latitude: 28.6105, longitude: 77.2100 };

  const allValid = findNearbyStations(userCoords, SYNTH_STATIONS, SYNTH_NODES, {
    limit: 10,
  });
  // SYNTH_STN_NULL must be excluded
  assertEqual(allValid.length, 3, 'null-coordinate station excluded');
  assertEqual(allValid[0]!.station.stationId, 'SYNTH_STN_A', 'closest is Alpha');
  assertEqual(allValid[1]!.station.stationId, 'SYNTH_STN_B', 'second is Hub');
  assertEqual(allValid[2]!.station.stationId, 'SYNTH_STN_C', 'third is Far');

  // Interchange Hub carries both serving lines sorted deterministically
  assertEqual(
    allValid[1]!.lineIds.join(','),
    'SYNTH_BLUE,SYNTH_RED',
    'serving lineIds attached and sorted',
  );

  // Limit & maxDistanceMeters filters
  const limited = findNearbyStations(userCoords, SYNTH_STATIONS, SYNTH_NODES, {
    limit: 2,
    maxDistanceMeters: 1000,
  });
  assertEqual(limited.length, 2, 'only 2 stations within 1000m');
  assert(limited[0]!.formattedDistance.endsWith(' m'), 'sub-km formattedDistance');
});

registerTest('buildNetworkLineDirectory sorts by sequenceOrder, detects interchanges, handles empty input', () => {
  assertEqual(buildNetworkLineDirectory([], []).length, 0, 'empty input -> []');

  const directory = buildNetworkLineDirectory(SYNTH_STATIONS, SYNTH_NODES);
  assertEqual(directory.length, 2, 'two lines present');

  // Sorted by operatorId ASC, lineCode ASC -> BLUE then RED
  assertEqual(directory[0]!.lineId, 'SYNTH_BLUE', 'BLUE sorted before RED');
  assertEqual(directory[1]!.lineId, 'SYNTH_RED', 'RED second');

  const redLine = directory[1]!;
  assertEqual(redLine.stationCount, 2, 'RED station count');
  assertEqual(redLine.interchangeCount, 1, 'RED interchange count');
  // Sequence order 1 (SYNTH_STN_B) comes before sequence order 2 (SYNTH_STN_A)
  assertEqual(redLine.stations[0]!.stationId, 'SYNTH_STN_B', 'seq 1 first');
  assertEqual(redLine.stations[0]!.isInterchange, true, 'Hub is interchange');
  assertEqual(
    redLine.stations[0]!.otherLineIds.join(','),
    'SYNTH_BLUE',
    'Hub connects to BLUE',
  );
  assertEqual(redLine.stations[1]!.stationId, 'SYNTH_STN_A', 'seq 2 second');
  assertEqual(redLine.stations[1]!.isInterchange, false, 'Alpha is not interchange');
});

registerTest('Passive silent location check never prompts requestForegroundPermissionsAsync', async () => {
  let getCalls = 0;
  let reqCalls = 0;
  let balancedCalls = 0;

  const mockDeniedApi: PassiveLocationApi = {
    async getForegroundPermissionsAsync() {
      getCalls += 1;
      return { granted: false, canAskAgain: true };
    },
    async hasServicesEnabledAsync() {
      return true;
    },
    async getLastKnownPositionAsync() {
      return null;
    },
    async getCurrentBalancedPositionAsync() {
      balancedCalls += 1;
      return { latitude: 28.61, longitude: 77.21 };
    },
    async requestForegroundPermissionsAsync() {
      reqCalls += 1;
      return { granted: true, canAskAgain: true };
    },
  };

  const cache = new InMemoryCoordsCache();
  const denied = await checkLocationSilently(mockDeniedApi, cache, 1000);
  assertEqual(getCalls, 1, 'calls getForegroundPermissionsAsync');
  assertEqual(reqCalls, 0, 'never calls requestForegroundPermissionsAsync');
  assertEqual(denied.status, 'denied', 'returns denied cleanly');

  const mockGrantedApi: PassiveLocationApi = {
    async getForegroundPermissionsAsync() {
      return { granted: true, canAskAgain: true };
    },
    async hasServicesEnabledAsync() {
      return true;
    },
    async getLastKnownPositionAsync() {
      return null;
    },
    async getCurrentBalancedPositionAsync() {
      balancedCalls += 1;
      return { latitude: 28.63, longitude: 77.22 };
    },
    async requestForegroundPermissionsAsync() {
      reqCalls += 1;
      return { granted: true, canAskAgain: true };
    },
  };

  const g1 = await checkLocationSilently(mockGrantedApi, cache, 2000);
  const g2 = await checkLocationSilently(mockGrantedApi, cache, 5000);
  assertEqual(reqCalls, 0, 'never prompts even when granted');
  assertEqual(g1.status, 'granted', 'first passive read granted');
  assertEqual(g2.status, 'granted', 'second passive read served from cache');
  assertEqual(balancedCalls, 1, 'second call within TTL hits in-memory coords cache');
});

async function runAll(): Promise<void> {
  let passed = 0;
  let failed = 0;

  for (const testCase of tests) {
    try {
      await testCase.fn();
      passed += 1;
      console.log(`PASS: ${testCase.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL: ${testCase.name}`);
      console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    }
  }

  console.log(`\nNearby & Line Explorer Tests: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    throw new Error(`${failed} nearby/line-explorer test(s) failed.`);
  }
}

runAll().catch((err) => {
  console.error(err);
  throw err;
});
