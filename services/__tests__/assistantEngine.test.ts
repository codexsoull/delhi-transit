/**
 * Pure TypeScript unit tests for Milestone 18 AI Metro Assistant:
 * - Natural-language intent parser (`intentParser.ts`)
 * - Deterministic offline assistant answers (`offlineAssistantEngine.ts`)
 * - Optional Gemini enhancement grounding & fallback (`geminiClient.ts`)
 *
 * Strictly uses synthetic (`SYNTH_*`) fixtures — zero real transit data,
 * zero React Native / Expo / third-party test runner dependencies.
 */

import {
  enhanceWithGemini,
  GEMINI_GENERATE_ENDPOINT,
  type GeminiFetchFn,
} from '../assistant/geminiClient';
import { parseAssistantIntent } from '../assistant/intentParser';
import { answerAssistantQuery } from '../assistant/offlineAssistantEngine';
import type { AssistantDataProvider } from '../assistant/types';
import {
  SNAPSHOT_SCHEMA_VERSION,
  type BoardingNodeRecord,
  type FareRuleRecord,
  type GraphEdgeRecord,
  type OfflineStationRecord,
  type OfflineTransitGraph,
  type StationAliasRecord,
  type StationAmenityRecord,
  type StationFacilityRecord,
  type StationGateRecord,
  type StationPlatformRecord,
  type StationTimingRecord,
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
      datasetVersionId: 'SYNTH_VER_18',
      verificationStatus: 'unverified',
      graphChecksumSha256: 'f'.repeat(64),
      rulesetChecksumSha256: 'a'.repeat(64),
      operatorIds: ['SYNTH_OP'],
      compiledAtUtc: '2026-12-08T00:00:00Z',
    },
    stations,
    nodes,
    stationNodes,
    adjacency,
  };
}

function createSynthProvider(): AssistantDataProvider {
  const stations: OfflineStationRecord[] = [
    { stationId: 'SYNTH_A', stationName: 'Synth Alpha', normalizedName: 'synth alpha', latitude: 28.61, longitude: 77.2, operatorId: 'SYNTH_OP' },
    { stationId: 'SYNTH_B', stationName: 'Synth Central', normalizedName: 'synth central', latitude: 28.62, longitude: 77.22, operatorId: 'SYNTH_OP' },
    { stationId: 'SYNTH_C', stationName: 'Synth Terminal', normalizedName: 'synth terminal', latitude: 28.63, longitude: 77.24, operatorId: 'SYNTH_OP' },
  ];
  const nodes: BoardingNodeRecord[] = [
    { nodeId: 'NA_Y', stationId: 'SYNTH_A', lineId: 'SYNTH_YELLOW', lineCode: 'Yellow', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.61, longitude: 77.2 },
    { nodeId: 'NB_Y', stationId: 'SYNTH_B', lineId: 'SYNTH_YELLOW', lineCode: 'Yellow', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.62, longitude: 77.22 },
    { nodeId: 'NC_Y', stationId: 'SYNTH_C', lineId: 'SYNTH_YELLOW', lineCode: 'Yellow', operatorId: 'SYNTH_OP', sequenceOrder: 3, latitude: 28.63, longitude: 77.24 },
    { nodeId: 'NA_B', stationId: 'SYNTH_A', lineId: 'SYNTH_BLUE', lineCode: 'Blue', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.61, longitude: 77.2 },
    { nodeId: 'NC_B', stationId: 'SYNTH_C', lineId: 'SYNTH_BLUE', lineCode: 'Blue', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.63, longitude: 77.24 },
  ];
  const edges: GraphEdgeRecord[] = [
    { edgeId: 'E1', fromNodeId: 'NA_Y', toNodeId: 'NB_Y', edgeType: 'TRACK', lineId: 'SYNTH_YELLOW', durationSec: 120, distanceM: 2000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    { edgeId: 'E2', fromNodeId: 'NB_Y', toNodeId: 'NC_Y', edgeType: 'TRACK', lineId: 'SYNTH_YELLOW', durationSec: 120, distanceM: 2000, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    { edgeId: 'E3', fromNodeId: 'NA_B', toNodeId: 'NC_B', edgeType: 'TRACK', lineId: 'SYNTH_BLUE', durationSec: 360, distanceM: 4500, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
  ];

  const fareRules: FareRuleRecord[] = [
    { ruleId: 'FR1', operatorId: 'SYNTH_OP', lineId: null, ruleType: 'DISTANCE_SLAB', dayType: 'ALL', minValue: '0', maxValue: '10000', baseFareInr: '30.00', smartCardDiscountPct: '10.00', offPeakDiscountPct: '0.00', validFrom: '2026-01-01', validTo: null, currency: 'INR' },
  ];

  const aliases: StationAliasRecord[] = [
    { stationId: 'SYNTH_C', aliasName: 'Synth Plaza Hub' },
  ];

  const gates: StationGateRecord[] = [
    { gateId: 'G1', stationId: 'SYNTH_B', gateName: 'Gate 1', landmark: 'Synth Main Market', latitude: 28.6205, longitude: 77.2205, isAccessible: true },
    { gateId: 'G2', stationId: 'SYNTH_B', gateName: 'Gate 2', landmark: 'Synth Bus Depot', latitude: 28.621, longitude: 77.221, isAccessible: false },
  ];

  const facilities: StationFacilityRecord[] = [
    {
      stationId: 'SYNTH_B',
      hasParking: true,
      parkingDetails: 'Car, 2W & Cycle',
      rawAttributesJson: JSON.stringify({
        elevated: '0',
        toilet: 'Available near concourse',
        parking_car: 40,
        parking_motorcycle: 120,
        parking_cycle: 80,
        gate_location: 'Gate 2',
      }),
    },
  ];

  const timings: StationTimingRecord[] = [
    { timingId: 'T1', stationId: 'SYNTH_B', lineId: 'SYNTH_YELLOW', lineCode: 'Yellow', directionHeadsign: 'Towards Synth Terminal', dayType: 'WEEKDAY', firstTrainTime: '05:45:00', lastTrainTime: '23:15:00', tripCount: 120 },
  ];

  const platforms: StationPlatformRecord[] = [
    { stationId: 'SYNTH_A', lineId: 'SYNTH_YELLOW', directionHeadsign: 'Synth Terminal', platformCode: '1', platformLabel: 'Platform 1', notes: null, verificationStatus: 'verified' },
    { stationId: 'SYNTH_B', lineId: 'SYNTH_YELLOW', directionHeadsign: 'Synth Terminal', platformCode: '2', platformLabel: 'Platform 2', notes: 'Upper concourse', verificationStatus: 'verified' },
  ];
  const amenities: StationAmenityRecord[] = [
    {
      stationId: 'SYNTH_B',
      hasFoodCourt: true,
      hasSnackShops: true,
      hasWashroom: true,
      hasAtm: true,
      hasLift: true,
      retailHubName: 'Synth Epicuria Plaza',
      areaAccess: 'unpaid',
      sourceAttribution: 'OpenStreetMap contributors (ODbL)',
      lastVerifiedDate: '2026-12-11',
    },
  ];

  return {
    graph: buildGraph(stations, nodes, edges),
    fareRules,
    stations,
    aliases,
    gates,
    facilities,
    platforms,
    amenities,
    async getStationTimings(stationId: string) {
      return timings.filter((t) => t.stationId === stationId);
    },
  };
}

const tests: Array<{ readonly name: string; readonly fn: () => Promise<void> }> = [];
function registerTest(name: string, fn: () => Promise<void>): void {
  tests.push({ name, fn });
}

registerTest('Intent parser handles route, avoid-line, fare, exit-gate, timings, facilities, nearby & live guardrail', async () => {
  const lines = [
    { lineId: 'SYNTH_YELLOW', lineCode: 'Yellow' },
    { lineId: 'SYNTH_BLUE', lineCode: 'Blue' },
  ];

  const avoidIntent = parseAssistantIntent(
    'Route from Synth Alpha to Synth Terminal avoiding Yellow line',
    lines,
  );
  assertEqual(avoidIntent.kind, 'ROUTE_PLAN', 'avoid-line detected as ROUTE_PLAN');
  assertEqual(avoidIntent.excludeLineIds[0], 'SYNTH_YELLOW', 'yellow line excluded');
  assertEqual(avoidIntent.originQuery, 'Synth Alpha', 'origin parsed');
  assertEqual(avoidIntent.destinationQuery, 'Synth Terminal', 'destination parsed');

  const fareIntent = parseAssistantIntent(
    'What is the fare from Synth Alpha to Synth Plaza Hub on Sunday?',
    lines,
  );
  assertEqual(fareIntent.kind, 'FARE_QUERY', 'fare query classified');
  assertEqual(fareIntent.dayType, 'SUNDAY_HOLIDAY', 'Sunday detected');

  const gateIntent = parseAssistantIntent(
    'Which gate at Synth Central for Main Market?',
    lines,
  );
  assertEqual(gateIntent.kind, 'EXIT_GATE', 'gate query classified');
  assertEqual(gateIntent.stationQuery, 'Synth Central', 'station parsed for gate query');
  assertEqual(gateIntent.landmarkQuery, 'Main Market', 'landmark parsed for gate query');

  const timingsIntent = parseAssistantIntent(
    'First and last metro at Synth Central',
    lines,
  );
  assertEqual(timingsIntent.kind, 'TIMINGS', 'timings query classified');

  const facilityIntent = parseAssistantIntent(
    'Does Synth Central have parking?',
    lines,
  );
  assertEqual(facilityIntent.kind, 'FACILITIES', 'facilities query classified');

  const nearbyIntent = parseAssistantIntent('Nearest metro station near me', lines);
  assertEqual(nearbyIntent.kind, 'NEARBY_STATIONS', 'nearby query classified');

  const liveIntent = parseAssistantIntent(
    'Is Yellow line delayed right now? Live status please',
    lines,
  );
  assertEqual(liveIntent.kind, 'LIVE_STATUS_LIMITATION', 'live status triggers honest boundary');

  const platformIntent = parseAssistantIntent(
    'Which platform at Synth Central for Synth Terminal?',
    lines,
  );
  assertEqual(platformIntent.kind, 'PLATFORM_QUERY', 'platform query classified');
  assertEqual(platformIntent.stationQuery, 'Synth Central', 'platform station parsed');
  assertEqual(platformIntent.destinationQuery, 'Synth Terminal', 'platform direction parsed');
});

registerTest('Offline assistant engine computes grounded route, avoid-line detour, fares, gate, timings, facilities & nearby', async () => {
  const provider = createSynthProvider();

  const yellowRoute = await answerAssistantQuery(
    'Synth Alpha to Synth Terminal',
    provider,
    { travelDateIso: '2026-12-08' },
  );
  assertEqual(yellowRoute.intent, 'ROUTE_PLAN', 'direct route planned');
  assert(yellowRoute.summaryText.includes('Platform 1'), 'boarding platform included on route leg');

  const landmarkRoute = await answerAssistantQuery(
    'Synth Alpha to Synth Main Market',
    provider,
    { travelDateIso: '2026-12-08' },
  );
  assertEqual(landmarkRoute.intent, 'ROUTE_PLAN', 'landmark route planned');
  assert(
    landmarkRoute.summaryText.includes('Nearest station to Synth Main Market: Synth Central'),
    'landmark resolution prefix shown before route',
  );

  const platformResp = await answerAssistantQuery(
    'Which platform at Synth Central for Synth Terminal?',
    provider,
  );
  assertEqual(platformResp.intent, 'PLATFORM_QUERY', 'platform response intent');
  assert(platformResp.summaryText.includes('Platform 2'), 'returns verified platform 2');

  const missingPlatform = await answerAssistantQuery(
    'Which platform at Synth Terminal?',
    provider,
  );
  assert(
    missingPlatform.summaryText.includes('Platform number not yet verified'),
    'missing platform answered honestly',
  );

  const routeResp = await answerAssistantQuery(
    'Route from Synth Alpha to Synth Plaza Hub avoiding Yellow line',
    provider,
    { travelDateIso: '2026-12-08' },
  );
  assertEqual(routeResp.intent, 'ROUTE_PLAN', 'route intent');
  assertEqual(routeResp.usedGemini, false, 'pure offline');
  assert(routeResp.summaryText.includes('Blue'), 'rerouted onto Blue line');
  assert(routeResp.summaryText.includes('₹30'), 'shortest-path fare attached');
  assert(
    routeResp.actions.some((a) => a.kind === 'OPEN_ROUTE' && a.excludeLineIds?.includes('SYNTH_YELLOW')),
    'OPEN_ROUTE carries excludeLineIds',
  );

  const gateResp = await answerAssistantQuery(
    'Which gate at Synth Central for Synth Main Market?',
    provider,
  );
  assertEqual(gateResp.intent, 'EXIT_GATE', 'gate intent');
  assert(gateResp.summaryText.includes('Gate 1'), 'recommends Gate 1');
  assert(gateResp.actions.some((a) => a.kind === 'OPEN_URL'), 'includes walk Maps link');

  const timingsResp = await answerAssistantQuery(
    'First and last metro at Synth Central',
    provider,
  );
  assertEqual(timingsResp.intent, 'TIMINGS', 'timings intent');
  assert(timingsResp.summaryText.includes('05:45:00'), 'surfaces exact first train');
  assert(timingsResp.summaryText.includes('23:15:00'), 'surfaces exact last train');

  const facResp = await answerAssistantQuery(
    'Does Synth Central have parking?',
    provider,
  );
  assertEqual(facResp.intent, 'FACILITIES', 'facilities intent');
  assert(facResp.summaryText.toLowerCase().includes('parking available'), 'confirms parking availability');
  assert(facResp.summaryText.includes('Gate 2'), 'includes parking entrance');
  assert(!facResp.summaryText.includes('40 Car'), 'numeric slot counts omitted from parking summary');
  assert(facResp.summaryText.includes('Underground'), 'surfaces station structure type');

  const foodListResp = await answerAssistantQuery(
    'Which stations have a food court?',
    provider,
  );
  assertEqual(foodListResp.intent, 'FACILITIES', 'network food query classified as FACILITIES');
  assert(
    foodListResp.summaryText.includes('Synth Central (Synth Epicuria Plaza)'),
    'lists verified food court station and retail hub',
  );

  const foodStationResp = await answerAssistantQuery(
    'Does Synth Central have food courts?',
    provider,
  );
  assertEqual(foodStationResp.intent, 'FACILITIES', 'station food query classified as FACILITIES');
  assert(foodStationResp.summaryText.includes('Synth Epicuria Plaza'), 'surfaces station retail hub');
  assert(foodStationResp.summaryText.includes('Unpaid area'), 'surfaces area access honestly');

  const foodMissingResp = await answerAssistantQuery(
    'Food near Synth Alpha',
    provider,
  );
  assert(
    foodMissingResp.summaryText.includes('not yet verified'),
    'missing station food data answered honestly',
  );

  const nearbyResp = await answerAssistantQuery(
    'Nearest metro station near me',
    provider,
    { userCoords: { latitude: 28.6102, longitude: 77.2002 } },
  );
  assertEqual(nearbyResp.intent, 'NEARBY_STATIONS', 'nearby intent');
  assert(nearbyResp.summaryText.includes('Synth Alpha'), 'closest station ranked first');

  const missingTimings = await answerAssistantQuery(
    'First and last metro at Synth Alpha',
    provider,
  );
  assert(
    missingTimings.summaryText.includes('No first/last metro schedule records'),
    'missing timings never fabricated',
  );
});

registerTest('Gemini client sends x-goog-api-key + VERIFIED_FACTS and falls back cleanly on network failure', async () => {
  const provider = createSynthProvider();
  const offline = await answerAssistantQuery(
    'Route from Synth Alpha to Synth Terminal',
    provider,
    { travelDateIso: '2026-12-08' },
  );

  let capturedUrl = '';
  let capturedKey = '';
  let capturedBody = '';
  const mockSuccessFetch: GeminiFetchFn = async (url, init) => {
    capturedUrl = url;
    capturedKey = init.headers['x-goog-api-key'] ?? '';
    capturedBody = init.body;
    return {
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              content: {
                parts: [{ text: 'Take the Yellow Line from Synth Alpha to Synth Terminal (~4 min, ₹30 Token).' }],
              },
            },
          ],
        };
      },
    };
  };

  const enhanced = await enhanceWithGemini({
    userQuery: 'Route from Synth Alpha to Synth Terminal',
    offlineResponse: offline,
    apiKey: 'SYNTH_TEST_KEY',
    fetchImpl: mockSuccessFetch,
  });

  assertEqual(capturedUrl, GEMINI_GENERATE_ENDPOINT, 'endpoint excludes API key');
  assertEqual(capturedKey, 'SYNTH_TEST_KEY', 'API key sent in header');
  assert(capturedBody.includes('VERIFIED_FACTS:'), 'grounded facts included in prompt');
  assertEqual(enhanced.usedGemini, true, 'gemini flag set');
  assertEqual(enhanced.groundingSource, 'OFFLINE_SNAPSHOT_PLUS_GEMINI', 'source upgraded');
  assertEqual(enhanced.actions.length, offline.actions.length, 'preserves deterministic navigation actions');

  const mockFailFetch: GeminiFetchFn = async () => {
    throw new Error('offline');
  };
  const fallback = await enhanceWithGemini({
    userQuery: 'Route from Synth Alpha to Synth Terminal',
    offlineResponse: offline,
    apiKey: 'SYNTH_TEST_KEY',
    fetchImpl: mockFailFetch,
  });
  assertEqual(fallback.usedGemini, false, 'falls back to offline on network error');
  assertEqual(fallback.summaryText, offline.summaryText, 'offline summary preserved unchanged');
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
  console.log(`\nAI Metro Assistant Tests: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    throw new Error(`${failed} assistant test(s) failed.`);
  }
}

runAll().catch((err) => {
  console.error(err);
  throw err;
});
