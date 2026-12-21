/**
 * Pure TypeScript unit tests for v1.3.0:
 * - Golden Ratio WCAG 2.2 AA contrast ratios (Dark & Light)
 * - Ride auto-prefill & relative timestamp helpers
 * - Scheduled frequency formatter (operating, outside hours, post-midnight)
 * - Action-first transfer copy & empty exit-gate guard
 * - Map zoom-tier label culling & GPS schematic projection
 * - Map -> Ride selection handoff store
 *
 * Strictly synthetic fixtures — zero React Native / Expo dependencies.
 */

import {
  AMBIENT_STOP_LOCATIONS,
  buildAmbientGradientStops,
  isYellowAmbientColor,
  normalizeAmbientColors,
  resolveAmbientPeakOpacity,
  resolveCatchLightColors,
  resolveLiveAmbientCorridors,
} from '../../theme/ambientLighting';
import { computeWcagContrastRatio } from '../../theme/contrast';
import { DARK_TOKENS, LIGHT_TOKENS } from '../../theme/tokens';
import {
  consumePendingAutoRoute,
  getRideSelectionState,
  resetRideSelectionForTests,
  setRideDestination,
  setRideOrigin,
  swapRideStations,
} from '../journey/rideSelectionStore';
import {
  computeMapVisualMetrics,
  MAP_HIGH_ZOOM_SCALE,
  MAP_MAX_SCALE,
  projectGpsToSchematicPoint,
  selectVisibleStationLabels,
  type SchematicStationPoint,
} from '../network/schematicLayout';
import {
  formatActionFirstTransfer,
  formatLegDurationMinutes,
  shouldShowExitGatesSection,
} from '../routing/routePresentation';
import {
  AUTO_PREFILL_MAX_DISTANCE_M,
  formatRelativeUpdatedLabel,
  shouldAutoPrefillOrigin,
} from '../stations/rideHelpers';
import { formatStationScheduledFrequency } from '../stations/timeFormatter';
import type { OfflineStationRecord } from '../storage/types';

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

function synthStation(id: string, name: string): OfflineStationRecord {
  return {
    stationId: id,
    stationName: name,
    normalizedName: name.toLowerCase(),
    latitude: 28.6139,
    longitude: 77.209,
    operatorId: 'SYNTH_OP',
  };
}

const tests: Array<{ name: string; fn: () => void }> = [];
function registerTest(name: string, fn: () => void): void {
  tests.push({ name, fn });
}

registerTest('WCAG 2.2 AA contrast ratios pass for Dark & Light Golden Ratio tokens', () => {
  const checks = [
    ['Dark textPrimary on background', DARK_TOKENS.textPrimary, DARK_TOKENS.background, 4.5],
    ['Dark textPrimary on surface', DARK_TOKENS.textPrimary, DARK_TOKENS.surface, 4.5],
    ['Dark textSecondary on background', DARK_TOKENS.textSecondary, DARK_TOKENS.background, 4.5],
    ['Dark textSecondary on surface', DARK_TOKENS.textSecondary, DARK_TOKENS.surface, 4.5],
    ['Dark borderStrong on background', DARK_TOKENS.borderStrong, DARK_TOKENS.background, 3.0],
    ['Dark borderStrong on surface', DARK_TOKENS.borderStrong, DARK_TOKENS.surface, 3.0],
    ['Light textPrimary on background', LIGHT_TOKENS.textPrimary, LIGHT_TOKENS.background, 4.5],
    ['Light textPrimary on surface', LIGHT_TOKENS.textPrimary, LIGHT_TOKENS.surface, 4.5],
    ['Light textSecondary on background', LIGHT_TOKENS.textSecondary, LIGHT_TOKENS.background, 4.5],
    ['Light textSecondary on surface', LIGHT_TOKENS.textSecondary, LIGHT_TOKENS.surface, 4.5],
    ['Light borderStrong on background', LIGHT_TOKENS.borderStrong, LIGHT_TOKENS.background, 3.0],
    ['Light borderStrong on surface', LIGHT_TOKENS.borderStrong, LIGHT_TOKENS.surface, 3.0],
  ] as const;

  for (const [label, fg, bg, floor] of checks) {
    const ratio = computeWcagContrastRatio(fg, bg);
    console.log(`  CONTRAST ${label}: ${ratio.toFixed(2)}:1 (min ${floor}:1)`);
    assert(
      ratio >= floor,
      `${label} ratio ${ratio.toFixed(2)}:1 is below WCAG floor ${floor}:1`,
    );
  }
});

registerTest('shouldAutoPrefillOrigin and formatRelativeUpdatedLabel handle bounds honestly', () => {
  assertEqual(AUTO_PREFILL_MAX_DISTANCE_M, 1500, 'default auto-prefill threshold');
  assertEqual(
    shouldAutoPrefillOrigin({ stationId: 'S1', distanceMeters: 318 }, null, false),
    true,
    'prefills when untouched and <= 1.5 km',
  );
  assertEqual(
    shouldAutoPrefillOrigin({ stationId: 'S1', distanceMeters: 1500 }, null, false),
    true,
    'prefills at exact 1500 m boundary',
  );
  assertEqual(
    shouldAutoPrefillOrigin({ stationId: 'S1', distanceMeters: 1501 }, null, false),
    false,
    'does not prefill beyond 1500 m',
  );
  assertEqual(
    shouldAutoPrefillOrigin({ stationId: 'S1', distanceMeters: 200 }, null, true),
    false,
    'does not override after user touched/cleared origin',
  );
  assertEqual(
    shouldAutoPrefillOrigin({ stationId: 'S1', distanceMeters: 200 }, 'S2', false),
    false,
    'does not overwrite existing origin',
  );

  const now = 1_700_000_000_000;
  assertEqual(formatRelativeUpdatedLabel(null, now), '', 'null timestamp empty');
  assertEqual(formatRelativeUpdatedLabel(now - 10_000, now), 'Updated just now', '10s ago');
  assertEqual(formatRelativeUpdatedLabel(now - 5 * 60_000, now), 'Updated 5m ago', '5m ago');
  assertEqual(formatRelativeUpdatedLabel(now - 2 * 3_600_000, now), 'Updated 2h ago', '2h ago');
});

registerTest('formatStationScheduledFrequency handles operating hours, outside hours, and post-midnight wrap', () => {
  const timings = [
    {
      stationId: 'SYNTH_A',
      lineId: 'SYNTH_YELLOW',
      dayType: 'WEEKDAY',
      firstTrainTime: '06:00:00',
      lastTrainTime: '24:15:00',
      tripCount: 184, // ~1095 min / 183 ≈ 6 min
    },
  ];

  // Wednesday 09:30 local
  const midday = new Date(2026, 11, 16, 9, 30, 0);
  const label = formatStationScheduledFrequency(timings, midday, { includeNow: true });
  assertEqual(label, 'Every ~6 min now', 'operating hours headway');

  // Wednesday 00:05 local (post-midnight service still running until 00:15)
  const postMidnight = new Date(2026, 11, 16, 0, 5, 0);
  const postMidnightLabel = formatStationScheduledFrequency(timings, postMidnight);
  assertEqual(postMidnightLabel, 'Every ~6 min', 'post-midnight wrap active');

  // Wednesday 03:00 local (outside operating hours)
  const overnight = new Date(2026, 11, 16, 3, 0, 0);
  const outsideLabel = formatStationScheduledFrequency(timings, overnight);
  assertEqual(outsideLabel, 'Starts 06:00', 'outside hours returns start time');
});

registerTest('routePresentation produces action-first copy with zero Interchange jargon and hides empty exit gates', () => {
  const intra = formatActionFirstTransfer({
    isWalkTransfer: false,
    fromStationName: 'Rajiv Chowk',
    toStationName: 'Rajiv Chowk',
    nextLineName: 'Blue Line',
    nextPlatformLabel: 'Platform 3',
    walkMinutes: 4,
    walkMeters: 150,
    requiresSeparateTicket: false,
  });
  assertEqual(intra.primaryAction, 'Switch to Blue Line · Platform 3', 'intra-station action');
  assert(!intra.primaryAction.toLowerCase().includes('interchange'), 'no Interchange jargon in primary');
  assert(!intra.secondaryDetail.toLowerCase().includes('interchange'), 'no Interchange jargon in secondary');
  assert(intra.secondaryDetail.includes('~4 min walk (150 m)'), 'walk detail included');

  const walk = formatActionFirstTransfer({
    isWalkTransfer: true,
    fromStationName: 'Noida Sector 52',
    toStationName: 'Noida Sector 51',
    nextLineName: 'Aqua Line',
    nextPlatformLabel: null,
    walkMinutes: 6,
    walkMeters: 300,
    requiresSeparateTicket: true,
  });
  assertEqual(walk.primaryAction, 'Walk to Noida Sector 51 · Aqua Line', 'walk transfer action');
  assert(walk.secondaryDetail.includes('Separate ticket'), 'separate ticket warning included');

  assertEqual(formatLegDurationMinutes(125), '~2 min', 'leg duration rounded');
  assertEqual(formatLegDurationMinutes(10), '~1 min', 'leg duration floor 1 min');

  assertEqual(shouldShowExitGatesSection([]), false, 'empty gates hidden');
  assertEqual(shouldShowExitGatesSection(null), false, 'null gates hidden');
  assertEqual(shouldShowExitGatesSection([{ gateId: 'G1' }]), true, 'non-empty gates shown');
});

registerTest('selectVisibleStationLabels enforces zoom tiers and projectGpsToSchematicPoint handles range', () => {
  const stations: SchematicStationPoint[] = [
    { stationId: 'S_TERM', stationName: 'Terminal Station', x: 0.1, y: 0.5, lineIds: ['L1'], isInterchange: false, isTerminus: true, latitude: 28.60, longitude: 77.10 },
    { stationId: 'S_MID', stationName: 'Intermediate Stop', x: 0.5, y: 0.5, lineIds: ['L1'], isInterchange: false, isTerminus: false, latitude: 28.60, longitude: 77.20 },
    { stationId: 'S_IC', stationName: 'Central Hub', x: 0.85, y: 0.5, lineIds: ['L1', 'L2'], isInterchange: true, isTerminus: false, latitude: 28.60, longitude: 77.30 },
  ];

  const lowZoom = selectVisibleStationLabels(stations, {
    worldWidth: 360,
    worldHeight: 360,
    scale: 1.0,
    translateX: 0,
    translateY: 0,
    viewportWidth: 360,
    viewportHeight: 360,
    highlightLineId: null,
  });
  assert(lowZoom.some((l) => l.stationId === 'S_TERM'), 'terminus visible at 1.0x');
  assert(lowZoom.some((l) => l.stationId === 'S_IC'), 'interchange visible at 1.0x');
  assert(!lowZoom.some((l) => l.stationId === 'S_MID'), 'intermediate hidden at 1.0x');
  assert(lowZoom.every((l) => l.width >= 56), 'dynamic non-truncating width set');

  const highZoom = selectVisibleStationLabels(stations, {
    worldWidth: 360,
    worldHeight: 360,
    scale: 2.0,
    translateX: -180,
    translateY: -180,
    viewportWidth: 360,
    viewportHeight: 360,
    highlightLineId: null,
  });
  assert(highZoom.some((l) => l.stationId === 'S_MID'), 'intermediate revealed at 2.0x');

  const exact = projectGpsToSchematicPoint(stations, { latitude: 28.60, longitude: 77.20 });
  assert(exact !== null, 'nearby GPS projected');
  assert(Math.abs(exact!.x - 0.5) < 0.001 && Math.abs(exact!.y - 0.5) < 0.001, 'exact station match');

  const far = projectGpsToSchematicPoint(stations, { latitude: 29.50, longitude: 78.50 });
  assertEqual(far, null, 'distant GPS outside 3.5 km returns null');
});

registerTest('rideSelectionStore handles Map -> Ride handoff and single-shot auto-route', () => {
  resetRideSelectionForTests();
  const a = synthStation('S_A', 'Alpha');
  const b = synthStation('S_B', 'Beta');

  setRideOrigin(a, { touchedByUser: true, autoRoute: true });
  assertEqual(getRideSelectionState().pendingAutoRoute, false, 'no auto-route until destination set');
  setRideDestination(b, { autoRoute: true });
  assertEqual(getRideSelectionState().pendingAutoRoute, true, 'auto-route armed once pair complete');

  const pair = consumePendingAutoRoute();
  assert(pair !== null && pair.origin.stationId === 'S_A' && pair.destination.stationId === 'S_B', 'pair consumed');
  assertEqual(consumePendingAutoRoute(), null, 'single-shot consumed only once');

  swapRideStations();
  assertEqual(getRideSelectionState().origin?.stationId, 'S_B', 'origin swapped');
  assertEqual(getRideSelectionState().destination?.stationId, 'S_A', 'destination swapped');

  setRideDestination(b, { autoRoute: true });
  assertEqual(consumePendingAutoRoute(), null, 'same-station auto-route rejected');
  resetRideSelectionForTests();
});

registerTest('Map deep zoom: MAX_SCALE >= 7, inverse scaling shrinks monotonically, and >= 3.2x guarantees 100% Central Delhi labels', () => {
  assert(MAP_MAX_SCALE >= 7, `MAP_MAX_SCALE (${MAP_MAX_SCALE}) should be >= 7`);
  assertEqual(MAP_MAX_SCALE, 8.0, 'MAP_MAX_SCALE set to 8.0');

  const scales = [1.0, 2.0, 4.0, 8.0];
  const mapFontSizes = scales.map((s) => computeMapVisualMetrics(s).mapSpaceFontSize);
  for (let i = 1; i < mapFontSizes.length; i += 1) {
    assert(
      mapFontSizes[i]! < mapFontSizes[i - 1]!,
      `mapSpaceFontSize must decrease monotonically (${mapFontSizes[i - 1]} -> ${mapFontSizes[i]})`,
    );
  }

  // Tightly packed Central Delhi hub cluster inside visible viewport
  const denseCluster: SchematicStationPoint[] = [
    { stationId: 'RC', stationName: 'Rajiv Chowk', x: 0.50, y: 0.50, lineIds: ['BLUE', 'YELLOW'], isInterchange: true, isTerminus: false, latitude: 28.6328, longitude: 77.2197 },
    { stationId: 'BK', stationName: 'Barakhamba Road', x: 0.515, y: 0.503, lineIds: ['BLUE'], isInterchange: false, isTerminus: false, latitude: 28.6301, longitude: 77.2249 },
    { stationId: 'JP', stationName: 'Janpath', x: 0.505, y: 0.515, lineIds: ['VIOLET'], isInterchange: false, isTerminus: false, latitude: 28.6248, longitude: 77.2197 },
    { stationId: 'PC', stationName: 'Patel Chowk', x: 0.495, y: 0.518, lineIds: ['YELLOW'], isInterchange: false, isTerminus: false, latitude: 28.6229, longitude: 77.2139 },
    { stationId: 'CS', stationName: 'Central Secretariat', x: 0.50, y: 0.530, lineIds: ['YELLOW', 'VIOLET'], isInterchange: true, isTerminus: false, latitude: 28.6149, longitude: 77.2119 },
  ];

  const worldWidth = 400;
  const worldHeight = 400;
  const scale = Math.max(3.5, MAP_HIGH_ZOOM_SCALE);
  const viewportWidth = 360;
  const viewportHeight = 420;
  const tx = viewportWidth / 2 - 0.50 * worldWidth * scale;
  const ty = viewportHeight / 2 - 0.515 * worldHeight * scale;

  const visible = selectVisibleStationLabels(denseCluster, {
    worldWidth,
    worldHeight,
    scale,
    translateX: tx,
    translateY: ty,
    viewportWidth,
    viewportHeight,
    highlightLineId: null,
  });

  assertEqual(visible.length, denseCluster.length, '100% of dense Central Delhi stations labeled at high zoom');
  for (const stn of denseCluster) {
    const match = visible.find((l) => l.stationId === stn.stationId);
    assert(match !== undefined, `missing label for ${stn.stationName}`);
    assertEqual(match!.stationName, stn.stationName, 'full non-truncated station name preserved');
    assert(!match!.stationName.includes('...'), 'zero ellipsis truncation');
    assert(
      match!.anchor === 'right' ||
        match!.anchor === 'left' ||
        match!.anchor === 'top' ||
        match!.anchor === 'bottom',
      'valid 4-way anchor assigned',
    );
  }
});

registerTest('Direction A ambient lighting: 5-stop eased curve, Yellow cap, dual corridors, catch-light & live preview', () => {
  assertEqual(AMBIENT_STOP_LOCATIONS.length, 5, '5 stop locations');
  assertEqual(AMBIENT_STOP_LOCATIONS[0], 0, 'first stop at 0');
  assertEqual(AMBIENT_STOP_LOCATIONS[1], 0.24, 'second stop at 0.24');
  assertEqual(AMBIENT_STOP_LOCATIONS[2], 0.48, 'third stop at 0.48');
  assertEqual(AMBIENT_STOP_LOCATIONS[3], 0.74, 'fourth stop at 0.74');
  assertEqual(AMBIENT_STOP_LOCATIONS[4], 1, 'final stop at 1');

  assertEqual(isYellowAmbientColor('#FACC15'), true, 'dark yellow detected');
  assertEqual(isYellowAmbientColor('#CA8A04'), true, 'light yellow detected');
  assertEqual(isYellowAmbientColor('#7C5CFF'), false, 'violet is not yellow');

  assertEqual(resolveAmbientPeakOpacity('#7C5CFF', 'dark'), 0.17, 'dark non-yellow peak');
  assertEqual(resolveAmbientPeakOpacity('#FACC15', 'dark'), 0.13, 'dark yellow capped at 0.13');
  assertEqual(resolveAmbientPeakOpacity('#7C5CFF', 'light'), 0.1, 'light non-yellow peak');
  assertEqual(resolveAmbientPeakOpacity('#CA8A04', 'light'), 0.09, 'light yellow capped at 0.09');

  const violetStops = buildAmbientGradientStops('#7C5CFF', 'dark');
  assertEqual(violetStops.length, 5, '5 gradient stops generated');
  const alphas = violetStops.map((s) => Number(s.split(',')[3]!.replace(')', '').trim()));
  for (let i = 1; i < alphas.length; i += 1) {
    assert(
      alphas[i]! < alphas[i - 1]!,
      `ambient stop alpha must strictly decrease (${alphas[i - 1]} -> ${alphas[i]})`,
    );
  }
  assertEqual(alphas[4], 0, 'final stop fades cleanly to alpha 0');

  const deduped = normalizeAmbientColors(['#7c5cff', '#7C5CFF', '#ec4899', '#10b981'], '#000000');
  assertEqual(deduped.length, 2, 'dual corridor capped at 2 unique colors');
  assertEqual(deduped[0], '#7C5CFF', 'first corridor preserved');
  assertEqual(deduped[1], '#EC4899', 'second distinct corridor preserved');
  assertEqual(normalizeAmbientColors(['bad', null], '#7C5CFF')[0], '#7C5CFF', 'invalid colors fall back');

  const darkCatch = resolveCatchLightColors(['#7C5CFF', '#EC4899'], 'dark');
  const lightCatch = resolveCatchLightColors(['#7C5CFF'], 'light');
  assert(darkCatch[0]!.includes('0.22)'), 'dark catch-light alpha is 0.22');
  assert(lightCatch[0]!.includes('0.18)'), 'light catch-light alpha is 0.18');

  const checkpoints = [
    { lineId: 'DMRC_VIOLET', lineCode: 'VIOLET', role: 'ORIGIN' },
    { lineId: 'DMRC_VIOLET', lineCode: 'VIOLET', role: 'INTERMEDIATE' },
    {
      lineId: 'DMRC_VIOLET',
      lineCode: 'VIOLET',
      role: 'INTERCHANGE',
      transfer: { toLineId: 'DMRC_MAGENTA', toLineCode: 'MAGENTA' },
    },
    { lineId: 'DMRC_MAGENTA', lineCode: 'MAGENTA', role: 'DESTINATION' },
  ];
  assertEqual(
    resolveLiveAmbientCorridors(checkpoints, 0).length,
    2,
    'within 2 stops of interchange previews next corridor',
  );
  assertEqual(
    resolveLiveAmbientCorridors(checkpoints, 0)[1]!.lineCode,
    'MAGENTA',
    'upcoming corridor is MAGENTA',
  );
  assertEqual(
    resolveLiveAmbientCorridors(checkpoints, 3).length,
    1,
    'after interchange returns single active corridor',
  );
  assertEqual(
    resolveLiveAmbientCorridors(checkpoints, 3)[0]!.lineCode,
    'MAGENTA',
    'final leg corridor is MAGENTA',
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

console.log(`\nv1.3.0 Design & UX Tests: ${passed}/${tests.length} passed, ${failed} failed.`);

if (failed > 0) {
  throw new Error(`${failed} v1.3.0 design/UX test(s) failed.`);
}
