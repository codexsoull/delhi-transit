/**
 * Pure TypeScript unit tests for MapLibre GeoJSON builders & offline style v8.
 * Zero React Native / Expo / MapLibre runtime imports.
 */

import {
  buildCorridorLayerSpecs,
  buildCorridorLinesGeoJson,
  buildOfflineFallbackStyle,
  buildStationLayerSpecs,
  buildStationsGeoJson,
  buildUserLocationGeoJson,
  buildUserLocationLayerSpecs,
  DELHI_NCR_CENTER,
  getBasemapStyleUrl,
  MAP_DEFAULT_ZOOM,
  MAP_MAX_ZOOM,
  MAP_MIN_ZOOM,
  OPENFREEMAP_FONT_BOLD,
  OPENFREEMAP_FONT_REGULAR,
  OPENFREEMAP_GLYPHS_URL,
  OPENFREEMAP_STYLE_URLS,
  YOU_ARE_HERE_BLUE,
  type MapLibreLayerSpec,
} from '../map/metroGeoJson';
import {
  SNAPSHOT_SCHEMA_VERSION,
  type BoardingNodeRecord,
  type GraphEdgeRecord,
  type OfflineStationRecord,
  type OfflineTransitGraph,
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

function makeStation(
  id: string,
  name: string,
  lat: number | null,
  lon: number | null,
): OfflineStationRecord {
  return {
    stationId: id,
    stationName: name,
    normalizedName: name.toLowerCase(),
    latitude: lat,
    longitude: lon,
    operatorId: 'DMRC',
  };
}

function makeNode(
  nodeId: string,
  stationId: string,
  lineId: string,
  lineCode: string,
  seq: number,
): BoardingNodeRecord {
  return {
    nodeId,
    stationId,
    lineId,
    lineCode,
    operatorId: lineId === 'RAPID_METRO' ? 'RAPID_METRO' : 'DMRC',
    sequenceOrder: seq,
    latitude: null,
    longitude: null,
  };
}

function makeEdge(
  edgeId: string,
  from: string,
  to: string,
  edgeType: 'TRACK' | 'WALK' | 'INTERCHANGE',
  lineId: string | null,
): GraphEdgeRecord {
  return {
    edgeId,
    fromNodeId: from,
    toNodeId: to,
    edgeType,
    lineId,
    durationSec: 180,
    distanceM: 1200,
    walkDistanceM: edgeType === 'WALK' ? 300 : null,
    isTransfer: edgeType !== 'TRACK',
    isOperatorChange: edgeType === 'WALK',
    isPaidArea: edgeType !== 'WALK',
    requiresNewTicket: edgeType === 'WALK',
  };
}

function buildSynthGraph(): OfflineTransitGraph {
  const stationsList = [
    makeStation('S_TERM_W', 'West Terminal Long Name Station', 28.62, 77.05),
    makeStation('S_HUB', 'Central Interchange Hub', 28.62, 77.21),
    makeStation('S_TERM_E', 'East Terminal Station', 28.62, 77.35),
    makeStation('S_RAPID_A', 'Cyber City Rapid', 28.495, 77.089),
    makeStation('S_RAPID_B', 'Phase 3 Rapid', 28.493, 77.093),
    makeStation('S_AQUA_A', 'Noida Sector 51', 28.584, 77.372),
    makeStation('S_GHOST', 'Ghost Station', null, null),
  ];
  const nodesList = [
    makeNode('N_W_B', 'S_TERM_W', 'DMRC_BLUE', 'BLUE', 1),
    makeNode('N_H_B', 'S_HUB', 'DMRC_BLUE', 'BLUE', 2),
    makeNode('N_E_B', 'S_TERM_E', 'DMRC_BLUE', 'BLUE', 3),
    makeNode('N_H_Y', 'S_HUB', 'DMRC_YELLOW', 'YELLOW', 1),
    makeNode('N_RA', 'S_RAPID_A', 'RAPID_METRO', 'RAPID', 1),
    makeNode('N_RB', 'S_RAPID_B', 'RAPID_METRO', 'RAPID', 2),
    makeNode('N_AQ', 'S_AQUA_A', 'NMRC_AQUA', 'AQUA', 1),
    makeNode('N_G', 'S_GHOST', 'DMRC_BLUE', 'BLUE', 4),
  ];
  const edgesList = [
    makeEdge('E1', 'N_W_B', 'N_H_B', 'TRACK', 'DMRC_BLUE'),
    makeEdge('E1R', 'N_H_B', 'N_W_B', 'TRACK', 'DMRC_BLUE'),
    makeEdge('E2', 'N_H_B', 'N_E_B', 'TRACK', 'DMRC_BLUE'),
    makeEdge('E3', 'N_RA', 'N_RB', 'TRACK', 'RAPID_METRO'),
    makeEdge('E4', 'N_E_B', 'N_AQ', 'WALK', null),
    makeEdge('E5', 'N_E_B', 'N_G', 'TRACK', 'DMRC_BLUE'),
    makeEdge('E6', 'N_H_B', 'N_H_Y', 'INTERCHANGE', null),
  ];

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
      datasetVersionId: 'SYNTH_MAPLIBRE',
      verificationStatus: 'verified',
      graphChecksumSha256: 'a'.repeat(64),
      rulesetChecksumSha256: null,
      operatorIds: ['DMRC', 'NMRC', 'RAPID_METRO'],
      compiledAtUtc: '2026-12-20T00:00:00Z',
    },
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

registerTest('buildStationsGeoJson emits valid [lng, lat] Points with full names and accurate flags', () => {
  const graph = buildSynthGraph();
  const fc = buildStationsGeoJson(graph, 'dark', 'S_HUB', 'DMRC_BLUE');

  assertEqual(fc.type, 'FeatureCollection', 'FeatureCollection');
  assertEqual(fc.features.length, 6, 'ghost station with null coords skipped');

  const byId = new Map(fc.features.map((f) => [f.properties.stationId, f] as const));
  const hub = byId.get('S_HUB')!;
  assertEqual(hub.geometry.type, 'Point', 'Point geometry');
  assertEqual(hub.geometry.coordinates[0], 77.21, 'longitude first');
  assertEqual(hub.geometry.coordinates[1], 28.62, 'latitude second');
  assertEqual(hub.properties.isInterchange, true, 'hub flagged interchange');
  assertEqual(hub.properties.lineCount, 2, 'hub serves 2 lines');
  assertEqual(hub.properties.priorityRank, 1, 'interchange gets priorityRank 1');
  assertEqual(hub.properties.isSelected, true, 'selected station flagged');
  assertEqual(hub.properties.isDimmed, false, 'blue hub not dimmed');

  for (const feature of fc.features) {
    for (const [key, value] of Object.entries(feature.properties)) {
      const t = typeof value;
      assert(
        t === 'string' || t === 'number' || t === 'boolean',
        `station property "${key}" must be a primitive, got ${t}`,
      );
    }
  }

  const termW = byId.get('S_TERM_W')!;
  assertEqual(termW.properties.name, 'West Terminal Long Name Station', 'full name preserved');
  assertEqual(termW.properties.isTerminus, true, 'west terminal flagged terminus');
  assertEqual(termW.properties.priorityRank, 1, 'terminus gets priorityRank 1');

  const rapidA = byId.get('S_RAPID_A')!;
  assertEqual(rapidA.properties.isDimmed, true, 'non-blue station dimmed under blue filter');
});

registerTest('buildCorridorLinesGeoJson deduplicates tracks, flags Rapid Metro & walk links, and dims cleanly', () => {
  const graph = buildSynthGraph();
  const fc = buildCorridorLinesGeoJson(graph, 'dark', 'DMRC_BLUE');

  // E1/E1R deduped (1) + E2 (1) + E3 Rapid (1) + E4 Walk (1); E5 ghost & E6 interchange skipped
  assertEqual(fc.features.length, 4, '4 unique LineString segments');

  const blueSeg = fc.features.find((f) => f.properties.segmentId === 'DMRC_BLUE|S_HUB|S_TERM_W')!;
  assert(blueSeg !== undefined, 'blue segment present');
  assertEqual(blueSeg.properties.isDimmed, false, 'selected line not dimmed');
  assertEqual(blueSeg.properties.isWalkConnector, false, 'track not walk');
  assertEqual(blueSeg.properties.isRapidMetro, false, 'blue not rapid');

  const rapidSeg = fc.features.find((f) => f.properties.lineId === 'RAPID_METRO')!;
  assert(rapidSeg !== undefined, 'rapid segment present');
  assertEqual(rapidSeg.properties.isRapidMetro, true, 'rapid metro flagged distinctly');
  assertEqual(rapidSeg.properties.isDimmed, true, 'non-selected rapid metro dimmed');

  const walkSeg = fc.features.find((f) => f.properties.isWalkConnector)!;
  assert(walkSeg !== undefined, 'walk connector emitted');
  assertEqual(walkSeg.properties.color, '#94A3B8', 'walk connector grey');
  assertEqual(walkSeg.properties.isDimmed, true, 'walk dimmed during single-line filter');
});

registerTest('OpenFreeMap style URLs, offline Yamuna fallback style, and camera constants validate', () => {
  assertEqual(getBasemapStyleUrl('dark'), OPENFREEMAP_STYLE_URLS.dark, 'dark URL');
  assertEqual(getBasemapStyleUrl('light'), OPENFREEMAP_STYLE_URLS.light, 'light URL');
  assert(OPENFREEMAP_STYLE_URLS.dark.startsWith('https://tiles.openfreemap.org/'), 'OpenFreeMap dark');
  assert(OPENFREEMAP_STYLE_URLS.light.startsWith('https://tiles.openfreemap.org/'), 'OpenFreeMap light');
  assertEqual(DELHI_NCR_CENTER[0], 77.2167, 'center lng');
  assertEqual(DELHI_NCR_CENTER[1], 28.6139, 'center lat');
  assert(MAP_MIN_ZOOM < MAP_DEFAULT_ZOOM && MAP_DEFAULT_ZOOM < MAP_MAX_ZOOM, 'zoom bounds ordered');

  const darkFallback = buildOfflineFallbackStyle('dark');
  assertEqual(darkFallback.version, 8, 'style spec v8');
  assertEqual(darkFallback.glyphs, OPENFREEMAP_GLYPHS_URL, 'dark fallback glyphs URL');
  assertEqual(darkFallback.layers[0].paint['background-color'], '#0E0E11', 'dark background');
  assertEqual(darkFallback.layers[1].paint['line-color'], '#172538', 'dark yamuna');
  assert(
    darkFallback.sources['yamuna-river'].data.features[0]!.geometry.coordinates.length >= 12,
    'yamuna geometry populated',
  );

  const lightFallback = buildOfflineFallbackStyle('light');
  assertEqual(lightFallback.glyphs, OPENFREEMAP_GLYPHS_URL, 'light fallback glyphs URL');
  assertEqual(lightFallback.layers[0].paint['background-color'], '#F5F6F8', 'light background');
  assertEqual(lightFallback.layers[1].paint['line-color'], '#CBD5E1', 'light yamuna');
});

const KNOWN_EXPRESSION_OPS = new Set([
  '==',
  '!=',
  'get',
  'case',
  'coalesce',
  'interpolate',
  'linear',
  'zoom',
  'literal',
]);

function assertNoBareStringArrays(
  record: Readonly<Record<string, unknown>> | undefined,
  layerId: string,
): void {
  if (!record) return;
  for (const [key, value] of Object.entries(record)) {
    assert(
      /^[a-z0-9-]+$/.test(key),
      `Layer ${layerId} style key "${key}" must be kebab-case`,
    );
    if (Array.isArray(value) && value.length > 0 && typeof value[0] === 'string') {
      assert(
        KNOWN_EXPRESSION_OPS.has(value[0]),
        `Layer ${layerId} key "${key}" passes bare string array starting with "${value[0]}" — wrap in ['literal', [...]] for Android MLRNStyleValue`,
      );
    }
  }
}

function assertValidLayerSpec(spec: MapLibreLayerSpec): void {
  assertNoBareStringArrays(spec.layout, spec.id);
  assertNoBareStringArrays(spec.paint, spec.id);
  if (spec.filter) {
    assert(
      Array.isArray(spec.filter) && typeof spec.filter[0] === 'string',
      `Layer ${spec.id} filter must be a valid expression array`,
    );
    assert(
      spec.filter[0] !== '!',
      `Layer ${spec.id} filter should use explicit ['==', ..., false] instead of un-coerced '!'`,
    );
  }
}

registerTest('buildCorridorLayerSpecs, buildStationLayerSpecs, and buildUserLocationLayerSpecs validate for MapLibre v11 Android', () => {
  for (const mode of ['dark', 'light'] as const) {
    const accent = mode === 'dark' ? '#7C5CFF' : '#6344E8';
    const corridors = buildCorridorLayerSpecs(mode);
    const stations = buildStationLayerSpecs(mode, accent);
    const gps = buildUserLocationLayerSpecs();

    assertEqual(corridors.length, 3, `${mode} corridor layers`);
    assertEqual(stations.length, 6, `${mode} station layers`);
    assertEqual(gps.length, 2, `${mode} gps layers`);

    const allSpecs = [...corridors, ...stations, ...gps];
    for (const spec of allSpecs) {
      assertValidLayerSpec(spec);
    }

    // Verify deterministic z-order chain anchored above metro-tracks
    assertEqual(corridors[2]!.id, 'metro-tracks', 'last corridor layer is metro-tracks');
    assertEqual(stations[0]!.afterId, 'metro-tracks', 'regular dots anchored above metro-tracks');
    for (let i = 1; i < stations.length; i++) {
      assertEqual(
        stations[i]!.afterId,
        stations[i - 1]!.id,
        `station layer ${stations[i]!.id} chained after ${stations[i - 1]!.id}`,
      );
    }
    assertEqual(gps[0]!.afterId, 'metro-labels-regular', 'GPS halo above station labels');
    assertEqual(gps[1]!.afterId, 'user-location-halo', 'GPS core above GPS halo');

    // Verify CircleLayer specs for dots, double-ring interchanges, selected ring
    const regularDots = stations[0]!;
    assertEqual(regularDots.id, 'metro-stations-regular', 'regular dots id');
    assertEqual(regularDots.type, 'circle', 'regular dots type');
    assertEqual(
      JSON.stringify(regularDots.filter),
      JSON.stringify(['==', ['get', 'isInterchange'], false]),
      'regular dots explicit false filter',
    );
    assertEqual(
      JSON.stringify(regularDots.paint?.['circle-stroke-color']),
      JSON.stringify(['coalesce', ['get', 'primaryColor'], '#94A3B8']),
      'regular dots coalesced stroke color',
    );

    const outer = stations[1]!;
    const inner = stations[2]!;
    assertEqual(outer.id, 'metro-interchanges-outer', 'interchange outer id');
    assertEqual(inner.id, 'metro-interchanges-inner', 'interchange inner id');
    assertEqual(inner.paint?.['circle-color'], '#FFFFFF', 'interchange white inner core');

    const selected = stations[3]!;
    assertEqual(selected.id, 'metro-station-selected-ring', 'selected ring id');
    assertEqual(selected.paint?.['circle-stroke-color'], accent, 'selected ring accent color');

    // Verify SymbolLayer font stacks (OpenFreeMap Noto Sans), zoom tiers, and halos
    const majorLabels = stations[4]!;
    const regularLabels = stations[5]!;
    assertEqual(majorLabels.type, 'symbol', 'major labels type');
    assertEqual(majorLabels.minzoom, 9, 'major labels minzoom 9');
    assertEqual(
      JSON.stringify(majorLabels.layout?.['text-font']),
      JSON.stringify(['literal', [OPENFREEMAP_FONT_BOLD]]),
      'major labels verified Noto Sans Bold wrapped in literal',
    );
    assertEqual(
      JSON.stringify(majorLabels.layout?.['text-field']),
      JSON.stringify(['get', 'name']),
      'major labels full name field',
    );
    assertEqual(majorLabels.layout?.['text-max-width'], 10, 'major labels max width');
    assertEqual(majorLabels.layout?.['text-radial-offset'], 0.9, 'major labels radial offset');
    assertEqual(majorLabels.layout?.['text-allow-overlap'], false, 'major labels collision enabled');
    assertEqual(
      JSON.stringify(majorLabels.layout?.['text-variable-anchor']),
      JSON.stringify(['literal', ['left', 'right', 'top', 'bottom']]),
      'major labels variable anchor wrapped in literal',
    );
    assertEqual(majorLabels.paint?.['text-halo-width'], 2.0, 'major labels halo width 2.0');

    assertEqual(regularLabels.type, 'symbol', 'regular labels type');
    assertEqual(regularLabels.minzoom, 11.2, 'regular labels minzoom 11.2');
    assertEqual(
      JSON.stringify(regularLabels.layout?.['text-font']),
      JSON.stringify(['literal', [OPENFREEMAP_FONT_REGULAR]]),
      'regular labels verified Noto Sans Regular wrapped in literal',
    );
    assertEqual(
      JSON.stringify(regularLabels.layout?.['text-field']),
      JSON.stringify(['get', 'name']),
      'regular labels full name field',
    );
    assertEqual(regularLabels.paint?.['text-halo-width'], 2.0, 'regular labels halo width 2.0');

    // Verify GPS locator colors
    assertEqual(gps[0]!.paint?.['circle-color'], YOU_ARE_HERE_BLUE, 'GPS halo blue');
    assertEqual(gps[1]!.paint?.['circle-color'], YOU_ARE_HERE_BLUE, 'GPS core blue');
    assertEqual(gps[1]!.paint?.['circle-stroke-color'], '#FFFFFF', 'GPS core white border');
  }
});

registerTest('buildUserLocationGeoJson handles valid coordinates and null safely', () => {
  const empty = buildUserLocationGeoJson(null);
  assertEqual(empty.features.length, 0, 'null yields empty collection');

  const populated = buildUserLocationGeoJson({ latitude: 28.6328, longitude: 77.2197 });
  assertEqual(populated.features.length, 1, 'valid coords yield 1 point');
  assertEqual(populated.features[0]!.geometry.coordinates[0], 77.2197, 'lng first');
  assertEqual(populated.features[0]!.geometry.coordinates[1], 28.6328, 'lat second');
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

console.log(`\nMapLibre GeoJSON Tests: ${passed}/${tests.length} passed, ${failed} failed.`);
if (failed > 0) {
  throw new Error(`${failed} MapLibre GeoJSON test(s) failed.`);
}
