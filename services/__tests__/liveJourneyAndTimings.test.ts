/**
 * Pure TypeScript unit tests for Milestone 16 Live Journey Assistant
 * (checkpoint expansion, GPS-estimated progress snapping, "Never Miss Your Stop"
 * alert deduplication) and v1.2.0 manifest schema upgrade detection.
 *
 * Strictly uses synthetic (`SYNTH_*`) fixtures — zero real transit data,
 * zero React Native / Expo / third-party test runner dependencies.
 */

import {
  buildLiveJourneyPlan,
  deriveLiveGpsStatusPill,
  evaluateGpsJourneyProgress,
  evaluateStopAlerts,
  evaluateTunnelFallbackProgress,
} from '../journey/liveJourneyTracker';
import { formatDistance } from '../location/nearbyStations';
import { findRoute } from '../routing/engine';
import { resolveBoardingPlatform } from '../stations/platformResolver';
import {
  formatGateLandmark,
  formatMetroLineName,
  formatMetroLineShortLabel,
} from '../stations/textFormatters';
import {
  estimateAverageHeadwayMinutes,
  formatScheduleTimeHHMM,
} from '../stations/timeFormatter';
import {
  evaluateSnapshotUpdate,
  parseSnapshotManifest,
} from '../storage/snapshotManifest';
import {
  SNAPSHOT_SCHEMA_VERSION,
  type BoardingNodeRecord,
  type GraphEdgeRecord,
  type OfflineStationRecord,
  type OfflineTransitGraph,
  type SnapshotMetadata,
  type StationPlatformRecord,
} from '../storage/types';

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion failed (${label}): expected ${String(expected)}, got ${String(actual)}`,
    );
  }
}

const SYNTH_META: SnapshotMetadata = {
  schemaVersion: SNAPSHOT_SCHEMA_VERSION,
  datasetVersionId: 'SYNTH_VER_16',
  verificationStatus: 'unverified',
  graphChecksumSha256: 'a'.repeat(64),
  rulesetChecksumSha256: 'b'.repeat(64),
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

function makeSamplePlan(platforms: readonly StationPlatformRecord[] = []) {
  // Corridor 1: S1 -> S2 -> S3 (Hub) ; Interchange at S3 -> Corridor 2: S3 -> S4 -> S5
  const graph = buildGraph(
    [
      { stationId: 'SYNTH_1', stationName: 'Synth Alpha', normalizedName: 'synth alpha', latitude: 28.600, longitude: 77.200, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_2', stationName: 'Synth Bravo', normalizedName: 'synth bravo', latitude: 28.610, longitude: 77.200, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_3', stationName: 'Synth Central Hub', normalizedName: 'synth central hub', latitude: 28.620, longitude: 77.200, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_4', stationName: 'Synth Delta', normalizedName: 'synth delta', latitude: 28.620, longitude: 77.212, operatorId: 'SYNTH_OP' },
      { stationId: 'SYNTH_5', stationName: 'Synth Terminal', normalizedName: 'synth terminal', latitude: 28.620, longitude: 77.224, operatorId: 'SYNTH_OP' },
    ],
    [
      { nodeId: 'N1', stationId: 'SYNTH_1', lineId: 'SYNTH_VIOLET', lineCode: 'Violet', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.600, longitude: 77.200 },
      { nodeId: 'N2', stationId: 'SYNTH_2', lineId: 'SYNTH_VIOLET', lineCode: 'Violet', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.610, longitude: 77.200 },
      { nodeId: 'N3_V', stationId: 'SYNTH_3', lineId: 'SYNTH_VIOLET', lineCode: 'Violet', operatorId: 'SYNTH_OP', sequenceOrder: 3, latitude: 28.620, longitude: 77.200 },
      { nodeId: 'N3_M', stationId: 'SYNTH_3', lineId: 'SYNTH_MAGENTA', lineCode: 'Magenta', operatorId: 'SYNTH_OP', sequenceOrder: 1, latitude: 28.620, longitude: 77.200 },
      { nodeId: 'N4', stationId: 'SYNTH_4', lineId: 'SYNTH_MAGENTA', lineCode: 'Magenta', operatorId: 'SYNTH_OP', sequenceOrder: 2, latitude: 28.620, longitude: 77.212 },
      { nodeId: 'N5', stationId: 'SYNTH_5', lineId: 'SYNTH_MAGENTA', lineCode: 'Magenta', operatorId: 'SYNTH_OP', sequenceOrder: 3, latitude: 28.620, longitude: 77.224 },
    ],
    [
      { edgeId: 'EV1', fromNodeId: 'N1', toNodeId: 'N2', edgeType: 'TRACK', lineId: 'SYNTH_VIOLET', durationSec: 120, distanceM: 1100, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'EV2', fromNodeId: 'N2', toNodeId: 'N3_V', edgeType: 'TRACK', lineId: 'SYNTH_VIOLET', durationSec: 120, distanceM: 1100, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'EX', fromNodeId: 'N3_V', toNodeId: 'N3_M', edgeType: 'INTERCHANGE', lineId: null, durationSec: 180, distanceM: null, walkDistanceM: 150, isTransfer: true, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'EM1', fromNodeId: 'N3_M', toNodeId: 'N4', edgeType: 'TRACK', lineId: 'SYNTH_MAGENTA', durationSec: 150, distanceM: 1200, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
      { edgeId: 'EM2', fromNodeId: 'N4', toNodeId: 'N5', edgeType: 'TRACK', lineId: 'SYNTH_MAGENTA', durationSec: 150, distanceM: 1200, walkDistanceM: null, isTransfer: false, isOperatorChange: false, isPaidArea: true, requiresNewTicket: false },
    ],
  );

  const route = findRoute(graph, {
    originStationId: 'SYNTH_1',
    destinationStationId: 'SYNTH_5',
  });
  return buildLiveJourneyPlan(route, graph, platforms);
}

registerTest('buildLiveJourneyPlan deduplicates interchange hub and attaches transfer instructions', () => {
  const plan = makeSamplePlan();
  assertEqual(plan.checkpoints.length, 5, '5 distinct physical station checkpoints for 4 stops');
  assertEqual(plan.totalStops, 4, 'totalStops=4');
  assertEqual(plan.checkpoints[0]!.role, 'ORIGIN', 'first checkpoint is ORIGIN');
  assertEqual(plan.checkpoints[1]!.role, 'INTERMEDIATE', 'second is INTERMEDIATE');
  assertEqual(plan.checkpoints[2]!.role, 'INTERCHANGE', 'hub is INTERCHANGE without duplicate node');
  assertEqual(plan.checkpoints[2]!.transfer?.toLineCode, 'Magenta', 'transfer points to Magenta');
  assertEqual(plan.checkpoints[2]!.transfer?.toDirectionLabel, 'Towards Synth Terminal', 'transfer headsign resolved');
  assertEqual(plan.checkpoints[4]!.role, 'DESTINATION', 'last checkpoint is DESTINATION');
});

registerTest('evaluateGpsJourneyProgress handles GPS_LOCKED, monotonic lock, WEAK_SIGNAL, and OFF_ROUTE', () => {
  const plan = makeSamplePlan();

  // Snaps forward near station index 2 (Synth Central Hub)
  const atHub = evaluateGpsJourneyProgress(plan, 0, {
    coords: { latitude: 28.6201, longitude: 77.2001 },
    accuracyMeters: 25,
  });
  assertEqual(atHub.trackingState, 'GPS_LOCKED', 'locked near hub');
  assertEqual(atHub.nextIndex, 2, 'advanced to hub index 2');
  assertEqual(atHub.advanced, true, 'advanced flag true');

  // Monotonic anti-jitter: GPS reading back near station index 1 does NOT jump backward from 2
  const noBacktrack = evaluateGpsJourneyProgress(plan, 2, {
    coords: { latitude: 28.610, longitude: 77.200 },
    accuracyMeters: 30,
  });
  assertEqual(noBacktrack.nextIndex, 2, 'monotonic lock keeps index 2');

  // Poor accuracy (> 100m) reports WEAK_SIGNAL cleanly without advancing
  const weak = evaluateGpsJourneyProgress(plan, 2, {
    coords: { latitude: 28.620, longitude: 77.224 },
    accuracyMeters: 420,
  });
  assertEqual(weak.trackingState, 'WEAK_SIGNAL', 'high accuracy radius reports WEAK_SIGNAL');
  assertEqual(weak.nextIndex, 2, 'weak signal preserves index');

  // Far away (> 1.5 km) reports OFF_ROUTE without losing manual position
  const offRoute = evaluateGpsJourneyProgress(plan, 1, {
    coords: { latitude: 28.700, longitude: 77.350 },
    accuracyMeters: 20,
  });
  assertEqual(offRoute.trackingState, 'OFF_ROUTE', 'far location reports OFF_ROUTE');
  assertEqual(offRoute.nextIndex, 1, 'off-route preserves manual index');
});

registerTest('Live Journey Tracker hysteresis: 500m EN_ROUTE -> 300m/180m APPROACHING -> 110m ARRIVED, noise gate & tunnel fallback', () => {
  const plan = makeSamplePlan();
  // SYNTH_1 is at (28.600, 77.200); SYNTH_2 is ~1113m north at (28.610, 77.200)
  // 500m before SYNTH_2 -> ~lat 28.6055 (501m south of 28.610)
  const at500 = evaluateGpsJourneyProgress(plan, 0, {
    coords: { latitude: 28.6055, longitude: 77.200 },
    accuracyMeters: 18,
  });
  assertEqual(at500.progressionPhase, 'EN_ROUTE', '500m stays EN_ROUTE');
  assertEqual(at500.nextIndex, 0, '500m does not advance early');
  assertEqual(at500.advanced, false, '500m advanced=false');

  // 300m before SYNTH_2 -> ~lat 28.6073 (300m south of 28.610)
  const at300 = evaluateGpsJourneyProgress(plan, 0, {
    coords: { latitude: 28.6073, longitude: 77.200 },
    accuracyMeters: 18,
  });
  assertEqual(at300.progressionPhase, 'APPROACHING', '300m transitions to APPROACHING');
  assertEqual(at300.approachingStationName, 'Synth Bravo', 'approaching station name set');
  assertEqual(at300.nextIndex, 0, '300m holds current index');

  // 180m before SYNTH_2 -> ~lat 28.60838 (180m south of 28.610)
  const at180 = evaluateGpsJourneyProgress(plan, 0, {
    coords: { latitude: 28.60838, longitude: 77.200 },
    accuracyMeters: 18,
  });
  assertEqual(at180.progressionPhase, 'APPROACHING', '180m stays APPROACHING');
  assertEqual(at180.nextIndex, 0, '180m holds current index');

  // 110m before SYNTH_2 -> ~lat 28.60901 (110m south of 28.610) -> ARRIVED
  const at110 = evaluateGpsJourneyProgress(plan, 0, {
    coords: { latitude: 28.60901, longitude: 77.200 },
    accuracyMeters: 18,
  });
  assertEqual(at110.progressionPhase, 'ARRIVED', '110m arrives at SYNTH_2');
  assertEqual(at110.nextIndex, 1, '110m advances to index 1');
  assertEqual(at110.advanced, true, '110m advanced=true');

  // Noisy jump with 350m accuracy right on top of next stop is rejected
  const noisy = evaluateGpsJourneyProgress(plan, 1, {
    coords: { latitude: 28.620, longitude: 77.200 },
    accuracyMeters: 350,
  });
  assertEqual(noisy.trackingState, 'WEAK_SIGNAL', '350m accuracy rejected');
  assertEqual(noisy.nextIndex, 1, 'noisy jump does not advance');

  // Coarse >500m accuracy flags approximate location
  const coarse = evaluateGpsJourneyProgress(plan, 1, {
    coords: { latitude: 28.620, longitude: 77.200 },
    accuracyMeters: 800,
  });
  assertEqual(coarse.isApproximateLocation, true, '800m accuracy flags approximate location');

  // 25s tunnel dropout enters tunnel fallback cleanly
  const tunnel = evaluateTunnelFallbackProgress(plan, 0, 25_000);
  assertEqual(tunnel.isTunnelFallbackActive, true, '25s activates tunnel fallback');
  assertEqual(tunnel.secondsSinceValidFix, 25, '25s elapsed recorded');

  const notTunnel = evaluateTunnelFallbackProgress(plan, 0, 12_000);
  assertEqual(notTunnel.isTunnelFallbackActive, false, '12s stays normal GPS');

  // Status pill tones
  const greenPill = deriveLiveGpsStatusPill({
    gpsEnabled: true,
    trackingState: 'GPS_LOCKED',
    accuracyMeters: 18,
    isTunnelFallbackActive: false,
  });
  assertEqual(greenPill.tone, 'green', 'valid tight fix -> green');
  assertEqual(greenPill.label, 'GPS Active · ±18 m', 'green label includes +- accuracy');

  const amberPill = deriveLiveGpsStatusPill({
    gpsEnabled: true,
    trackingState: 'WEAK_SIGNAL',
    accuracyMeters: 350,
    isTunnelFallbackActive: true,
  });
  assertEqual(amberPill.tone, 'amber', 'tunnel -> amber');
  assertEqual(amberPill.label, 'Weak GPS (Tunnel / Coach) · Using estimate', 'tunnel label');

  const redApprox = deriveLiveGpsStatusPill({
    gpsEnabled: true,
    trackingState: 'WEAK_SIGNAL',
    accuracyMeters: 800,
    isApproximateLocation: true,
    isTunnelFallbackActive: false,
  });
  assertEqual(redApprox.tone, 'red', 'coarse -> red');
  assertEqual(redApprox.label, 'Enable Precise Location', 'coarse label');
  assertEqual(redApprox.showSettingsAction, true, 'settings button shown');
});

registerTest('evaluateStopAlerts fires and deduplicates interchange & destination alerts', () => {
  const plan = makeSamplePlan();
  let fired = new Set<string>();

  // Step to index 1 -> 1 stop before interchange (index 2)
  const step1 = evaluateStopAlerts(plan, 1, 1, fired);
  fired = step1.updatedFiredKeys;
  assertEqual(step1.newAlerts.length, 1, '1 alert approaching interchange');
  assertEqual(step1.newAlerts[0]!.kind, 'APPROACHING_INTERCHANGE', 'kind APPROACHING_INTERCHANGE');

  // Re-evaluating same index does not duplicate alert
  const step1Dup = evaluateStopAlerts(plan, 1, 1, fired);
  assertEqual(step1Dup.newAlerts.length, 0, 'deduplicated on repeat check');

  // Step to index 2 -> AT_INTERCHANGE
  const step2 = evaluateStopAlerts(plan, 2, 1, fired);
  fired = step2.updatedFiredKeys;
  assertEqual(step2.newAlerts[0]!.kind, 'AT_INTERCHANGE', 'kind AT_INTERCHANGE');

  // Step to index 3 with alertLeadStops = 1 -> APPROACHING_DESTINATION
  const step3 = evaluateStopAlerts(plan, 3, 1, fired);
  fired = step3.updatedFiredKeys;
  assertEqual(step3.newAlerts[0]!.kind, 'APPROACHING_DESTINATION', 'kind APPROACHING_DESTINATION');

  // Step to index 4 -> ARRIVED_DESTINATION
  const step4 = evaluateStopAlerts(plan, 4, 1, fired);
  assertEqual(step4.newAlerts[0]!.kind, 'ARRIVED_DESTINATION', 'kind ARRIVED_DESTINATION');
});

registerTest('evaluateSnapshotUpdate detects 1.1.0 -> 1.2.0 schema upgrade even with same graph checksum', () => {
  const currentV11: SnapshotMetadata = {
    schemaVersion: '1.1.0',
    datasetVersionId: 'SYNTH_V1',
    verificationStatus: 'unverified',
    graphChecksumSha256: '1'.repeat(64),
    rulesetChecksumSha256: '2'.repeat(64),
    operatorIds: ['SYNTH_OP'],
    compiledAtUtc: '2026-12-06T00:00:00Z',
  };
  const candidateV12 = parseSnapshotManifest({
    schema_version: '1.2.0',
    snapshot_filename: 'synth_v1_2.sqlite',
    sqlite_sha256: '3'.repeat(64),
    sqlite_size_bytes: 12345,
    dataset_version_id: 'SYNTH_V1',
    verification_status: 'unverified',
    graph_checksum_sha256: '1'.repeat(64),
    ruleset_checksum_sha256: '2'.repeat(64),
    operator_ids: ['SYNTH_OP'],
    table_counts: {
      stations: 5,
      boarding_nodes: 6,
      graph_edges: 5,
      fare_rules: 0,
      station_timings: 10,
    },
    compiled_at_utc: '2026-12-07T00:00:00Z',
  });

  assertEqual(
    evaluateSnapshotUpdate(currentV11, candidateV12),
    'UPDATE_AVAILABLE',
    '1.1.0 -> 1.2.0 schema bump triggers UPDATE_AVAILABLE',
  );
});

registerTest('formatScheduleTimeHHMM trims seconds, wraps post-midnight GTFS hours, and handles blanks safely', () => {
  assertEqual(formatScheduleTimeHHMM('05:45:00'), '05:45', 'standard morning');
  assertEqual(formatScheduleTimeHHMM('23:15:00'), '23:15', 'late night');
  assertEqual(formatScheduleTimeHHMM('24:15:00'), '00:15', '24:xx wraps to 00:15');
  assertEqual(formatScheduleTimeHHMM('25:05:00'), '01:05', '25:xx wraps to 01:05');
  assertEqual(formatScheduleTimeHHMM('6:05'), '06:05', 'HH:MM without seconds');
  assertEqual(formatScheduleTimeHHMM(null), '—', 'null safe fallback');
  assertEqual(formatScheduleTimeHHMM('  '), '—', 'empty string safe fallback');
  assertEqual(formatScheduleTimeHHMM('invalid'), '—', 'malformed fallback');

  assertEqual(estimateAverageHeadwayMinutes('06:00', '23:00', 205), 5, '17h / 204 = 5 min freq');
  assertEqual(estimateAverageHeadwayMinutes('06:47', '00:20', 370), 3, 'post-midnight wrap headway');
  assertEqual(estimateAverageHeadwayMinutes('06:00', '06:00', 1), null, '<2 trips returns null');
});

registerTest('resolveBoardingPlatform handles exact, interchange disambiguation, branch fallback & empty snapshots', () => {
  const synthPlatforms: StationPlatformRecord[] = [
    { stationId: 'SYNTH_HUB', lineId: 'SYNTH_BLUE', directionHeadsign: 'Synth Noida City', platformCode: '3', platformLabel: 'Platform 3', notes: null, verificationStatus: 'verified' },
    { stationId: 'SYNTH_HUB', lineId: 'SYNTH_BLUE', directionHeadsign: 'Synth Vaishali', platformCode: '3', platformLabel: 'Platform 3', notes: null, verificationStatus: 'verified' },
    { stationId: 'SYNTH_HUB', lineId: 'SYNTH_BLUE', directionHeadsign: 'Synth Dwarka', platformCode: '4', platformLabel: 'Platform 4', notes: null, verificationStatus: 'verified' },
    { stationId: 'SYNTH_HUB', lineId: 'SYNTH_YELLOW', directionHeadsign: 'Synth Samaypur', platformCode: '1', platformLabel: 'Platform 1', notes: null, verificationStatus: 'verified' },
    { stationId: 'SYNTH_HUB', lineId: 'SYNTH_YELLOW', directionHeadsign: 'Synth Millennium', platformCode: '2', platformLabel: 'Platform 2', notes: null, verificationStatus: 'verified' },
  ];

  assertEqual(resolveBoardingPlatform([], 'SYNTH_HUB', 'SYNTH_BLUE', 'Synth Dwarka'), null, 'empty v1.1.0 snapshot returns null');
  assertEqual(resolveBoardingPlatform(synthPlatforms, 'SYNTH_HUB', 'SYNTH_YELLOW', 'Towards Synth Samaypur')?.platformLabel, 'Platform 1', 'exact match stripping Towards');
  assertEqual(resolveBoardingPlatform(synthPlatforms, 'SYNTH_HUB', 'SYNTH_BLUE', 'Synth Dwarka')?.platformCode, '4', 'multi-platform line disambiguation');
  assertEqual(resolveBoardingPlatform(synthPlatforms, 'SYNTH_HUB', 'SYNTH_BLUE', 'Noida')?.platformCode, '3', 'unambiguous branch-line substring fallback');
  assertEqual(resolveBoardingPlatform(synthPlatforms, 'SYNTH_HUB', 'SYNTH_BLUE', 'Unknown Terminus'), null, 'missing headsign returns null');
});

registerTest('formatDistance, formatGateLandmark & formatMetroLineName preserve acronyms and clean casing', () => {
  assertEqual(formatDistance(420), '420 m', 'sub-km in meters');
  assertEqual(formatDistance(1100), '1.1 km', 'km formatting');
  assertEqual(formatDistance(3294), '3.3 km', '3294 m -> 3.3 km');

  assertEqual(formatGateLandmark('GT ROAD, NORTH EAST DELHI'), 'GT Road, North East Delhi', 'ALL CAPS + GT acronym');
  assertEqual(formatGateLandmark('G.B.PANT HOSPITAL'), 'G.B. Pant Hospital', 'glued G.B. dotted acronym');
  assertEqual(formatGateLandmark('NEAR AIIMS & ISBT DTC BUS STAND'), 'Near AIIMS & ISBT DTC Bus Stand', 'acronyms preserved');
  assertEqual(formatGateLandmark('Palika Bazaar'), 'Palika Bazaar', 'already mixed-case preserved');

  assertEqual(formatMetroLineName('VIOLET', 'SYNTH_VIOLET'), 'Violet Line', 'upper line code -> Violet Line');
  assertEqual(formatMetroLineName('ORANGE', 'DMRC_AIRPORT'), 'Airport Express', 'airport line formatted');

  assertEqual(formatMetroLineShortLabel('BLUE', 'DMRC_BLUE'), 'Blue', 'short pill Blue');
  assertEqual(formatMetroLineShortLabel('GREEN', 'DMRC_GREEN'), 'Green', 'short pill Green');
  assertEqual(formatMetroLineShortLabel('GREY', 'DMRC_GREY'), 'Grey', 'short pill Grey');
  assertEqual(formatMetroLineShortLabel('RAPID', 'RAPID_METRO'), 'Rapid Metro', 'short pill Rapid Metro');
  assertEqual(formatMetroLineShortLabel('AQUA', 'NMRC_AQUA'), 'Aqua', 'short pill Aqua');
  assertEqual(formatMetroLineShortLabel('ORANGE', 'DMRC_AIRPORT'), 'Airport Express', 'short pill Airport Express');
});

registerTest('buildLiveJourneyPlan & evaluateStopAlerts attach verified boarding and transfer platforms', () => {
  const plan = makeSamplePlan([
    { stationId: 'SYNTH_1', lineId: 'SYNTH_VIOLET', directionHeadsign: 'Synth Central Hub', platformCode: '1', platformLabel: 'Platform 1', notes: null, verificationStatus: 'verified' },
    { stationId: 'SYNTH_3', lineId: 'SYNTH_MAGENTA', directionHeadsign: 'Synth Terminal', platformCode: '3', platformLabel: 'Platform 3', notes: null, verificationStatus: 'verified' },
  ]);
  assertEqual(plan.checkpoints[0]!.platformLabel, 'Platform 1', 'origin checkpoint gets Platform 1');
  assertEqual(plan.checkpoints[2]!.transfer?.toPlatformLabel, 'Platform 3', 'interchange transfer gets Platform 3');

  const alerts = evaluateStopAlerts(plan, 1, 1, new Set());
  assertEqual(alerts.newAlerts.length, 1, 'approaching interchange alert emitted');
  assertEqual(alerts.newAlerts[0]!.message.includes('Platform 3'), true, 'alert includes destination platform');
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
  `\nLive Journey & Timings Tests: ${passed}/${tests.length} passed, ${failed} failed.`,
);

if (failed > 0) {
  throw new Error(`${failed} live journey test(s) failed.`);
}
