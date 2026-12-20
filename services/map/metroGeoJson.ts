/**
 * Pure TypeScript GeoJSON builders & offline MapLibre Style Specification v8
 * factory for Delhi NCR Metro (11 corridors, 275 stations, walk connectors).
 *
 * Strictly zero React Native / Expo / MapLibre runtime imports so Node CI
 * unit tests run directly.
 */

import type { Feature, FeatureCollection, LineString, Point } from 'geojson';

import {
  getMetroLineColor,
  resolveMetroLineTokenId,
} from '../../constants/metroLines';
import type { OfflineTransitGraph } from '../storage/types';

export const DELHI_NCR_CENTER: readonly [number, number] = [77.2167, 28.6139];
export const MAP_DEFAULT_ZOOM = 10.8;
export const MAP_MIN_ZOOM = 9.2;
export const MAP_MAX_ZOOM = 17.5;
export const MAP_RECENTER_GPS_ZOOM = 13.5;

export const OPENFREEMAP_STYLE_URLS = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
} as const;

export const OPENFREEMAP_GLYPHS_URL =
  'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

export function getBasemapStyleUrl(themeMode: 'dark' | 'light'): string {
  return OPENFREEMAP_STYLE_URLS[themeMode];
}

export interface MetroCorridorFeatureProperties {
  readonly segmentId: string;
  readonly lineId: string;
  readonly lineCode: string;
  readonly color: string;
  readonly isRapidMetro: boolean;
  readonly isWalkConnector: boolean;
  readonly isDimmed: boolean;
}

export interface MetroStationFeatureProperties {
  readonly stationId: string;
  readonly name: string;
  readonly lineIds: readonly string[];
  readonly primaryLineId: string;
  readonly primaryColor: string;
  readonly isInterchange: boolean;
  readonly isTerminus: boolean;
  readonly priorityRank: 1 | 2;
  readonly isSelected: boolean;
  readonly isDimmed: boolean;
}

export interface OfflineFallbackStyleSpec {
  readonly version: 8;
  readonly name: string;
  readonly glyphs: string;
  readonly sources: {
    readonly 'yamuna-river': {
      readonly type: 'geojson';
      readonly data: FeatureCollection<LineString>;
    };
  };
  readonly layers: readonly [
    {
      readonly id: 'offline-background';
      readonly type: 'background';
      readonly paint: { readonly 'background-color': string };
    },
    {
      readonly id: 'offline-yamuna-river';
      readonly type: 'line';
      readonly source: 'yamuna-river';
      readonly layout: {
        readonly 'line-cap': 'round';
        readonly 'line-join': 'round';
      };
      readonly paint: {
        readonly 'line-color': string;
        readonly 'line-width': readonly [
          'interpolate',
          readonly ['linear'],
          readonly ['zoom'],
          number,
          number,
          number,
          number,
        ];
        readonly 'line-opacity': number;
      };
    },
  ];
}

function isFiniteCoord(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Simplified Yamuna River corridor through Delhi NCR (`[lng, lat]`) so the
 * offline fallback canvas stays geographically anchored even underground.
 */
const YAMUNA_RIVER_COORDS: readonly (readonly [number, number])[] = [
  [77.2248, 28.765],
  [77.2312, 28.737],
  [77.2335, 28.7115],
  [77.2382, 28.6915],
  [77.2378, 28.6745],
  [77.2462, 28.6598],
  [77.2535, 28.642],
  [77.2562, 28.6262],
  [77.2625, 28.6095],
  [77.271, 28.5912],
  [77.2895, 28.5735],
  [77.3055, 28.5542],
  [77.3185, 28.532],
  [77.334, 28.5085],
  [77.3502, 28.481],
  [77.369, 28.449],
];

export function buildCorridorLinesGeoJson(
  graph: OfflineTransitGraph,
  themeMode: 'dark' | 'light',
  selectedLineId: string | null = null,
): FeatureCollection<LineString, MetroCorridorFeatureProperties> {
  const lineCodes = new Map<string, string>();
  for (const node of graph.nodes.values()) {
    if (!lineCodes.has(node.lineId)) {
      lineCodes.set(node.lineId, node.lineCode);
    }
  }

  const featureMap = new Map<
    string,
    Feature<LineString, MetroCorridorFeatureProperties>
  >();

  for (const edges of graph.adjacency.values()) {
    for (const edge of edges) {
      const isWalk = edge.edgeType === 'WALK';
      if (!isWalk && (edge.edgeType !== 'TRACK' || !edge.lineId)) continue;

      const fromNode = graph.nodes.get(edge.fromNodeId);
      const toNode = graph.nodes.get(edge.toNodeId);
      if (!fromNode || !toNode || fromNode.stationId === toNode.stationId) {
        continue;
      }

      const stnA = graph.stations.get(fromNode.stationId);
      const stnB = graph.stations.get(toNode.stationId);
      if (
        !stnA ||
        !stnB ||
        !isFiniteCoord(stnA.latitude) ||
        !isFiniteCoord(stnA.longitude) ||
        !isFiniteCoord(stnB.latitude) ||
        !isFiniteCoord(stnB.longitude)
      ) {
        continue;
      }

      const [s1, s2] =
        stnA.stationId < stnB.stationId ? [stnA, stnB] : [stnB, stnA];
      const lineId = isWalk ? 'WALK' : edge.lineId!;
      const segmentId = `${lineId}|${s1.stationId}|${s2.stationId}`;
      if (featureMap.has(segmentId)) continue;

      const lineCode = isWalk ? 'WALK' : (lineCodes.get(lineId) ?? lineId);
      const tokenId = resolveMetroLineTokenId(lineCode, lineId);
      const color = isWalk ? '#94A3B8' : getMetroLineColor(tokenId, themeMode);
      const isRapidMetro = !isWalk && tokenId === 'rapid';
      const isDimmed =
        selectedLineId !== null && (isWalk || lineId !== selectedLineId);

      featureMap.set(segmentId, {
        type: 'Feature',
        id: segmentId,
        properties: {
          segmentId,
          lineId,
          lineCode,
          color,
          isRapidMetro,
          isWalkConnector: isWalk,
          isDimmed,
        },
        geometry: {
          type: 'LineString',
          coordinates: [
            [s1.longitude!, s1.latitude!],
            [s2.longitude!, s2.latitude!],
          ],
        },
      });
    }
  }

  const features = [...featureMap.values()].sort((a, b) =>
    a.properties.segmentId < b.properties.segmentId
      ? -1
      : a.properties.segmentId > b.properties.segmentId
        ? 1
        : 0,
  );

  return { type: 'FeatureCollection', features };
}

export function buildStationsGeoJson(
  graph: OfflineTransitGraph,
  themeMode: 'dark' | 'light',
  selectedStationId: string | null = null,
  selectedLineId: string | null = null,
): FeatureCollection<Point, MetroStationFeatureProperties> {
  const linesByStation = new Map<string, Set<string>>();
  const lineCodes = new Map<string, string>();
  for (const node of graph.nodes.values()) {
    let set = linesByStation.get(node.stationId);
    if (!set) {
      set = new Set<string>();
      linesByStation.set(node.stationId, set);
    }
    set.add(node.lineId);
    if (!lineCodes.has(node.lineId)) {
      lineCodes.set(node.lineId, node.lineCode);
    }
  }

  const lineNeighbors = new Map<string, Map<string, Set<string>>>();
  for (const edges of graph.adjacency.values()) {
    for (const edge of edges) {
      if (edge.edgeType !== 'TRACK' || !edge.lineId) continue;
      const fromNode = graph.nodes.get(edge.fromNodeId);
      const toNode = graph.nodes.get(edge.toNodeId);
      if (!fromNode || !toNode || fromNode.stationId === toNode.stationId) {
        continue;
      }
      let byStation = lineNeighbors.get(edge.lineId);
      if (!byStation) {
        byStation = new Map();
        lineNeighbors.set(edge.lineId, byStation);
      }
      if (!byStation.has(fromNode.stationId)) {
        byStation.set(fromNode.stationId, new Set());
      }
      if (!byStation.has(toNode.stationId)) {
        byStation.set(toNode.stationId, new Set());
      }
      byStation.get(fromNode.stationId)!.add(toNode.stationId);
      byStation.get(toNode.stationId)!.add(fromNode.stationId);
    }
  }

  const features: Feature<Point, MetroStationFeatureProperties>[] = [];
  for (const station of graph.stations.values()) {
    if (!isFiniteCoord(station.latitude) || !isFiniteCoord(station.longitude)) {
      continue;
    }
    const lineIds = [...(linesByStation.get(station.stationId) ?? [])].sort();
    const isInterchange = lineIds.length > 1;
    const isTerminus = lineIds.some(
      (lid) => (lineNeighbors.get(lid)?.get(station.stationId)?.size ?? 0) === 1,
    );
    const primaryLineId =
      selectedLineId && lineIds.includes(selectedLineId)
        ? selectedLineId
        : (lineIds[0] ?? 'GREY');
    const primaryColor = getMetroLineColor(
      resolveMetroLineTokenId(lineCodes.get(primaryLineId), primaryLineId),
      themeMode,
    );
    const priorityRank: 1 | 2 = isInterchange || isTerminus ? 1 : 2;
    const isSelected = station.stationId === selectedStationId;
    const isDimmed =
      selectedLineId !== null && !lineIds.includes(selectedLineId);

    features.push({
      type: 'Feature',
      id: station.stationId,
      properties: {
        stationId: station.stationId,
        name: station.stationName,
        lineIds,
        primaryLineId,
        primaryColor,
        isInterchange,
        isTerminus,
        priorityRank,
        isSelected,
        isDimmed,
      },
      geometry: {
        type: 'Point',
        coordinates: [station.longitude, station.latitude],
      },
    });
  }

  features.sort((a, b) =>
    a.properties.stationId < b.properties.stationId
      ? -1
      : a.properties.stationId > b.properties.stationId
        ? 1
        : 0,
  );

  return { type: 'FeatureCollection', features };
}

export function buildUserLocationGeoJson(
  coords: { readonly latitude: number; readonly longitude: number } | null,
): FeatureCollection<Point> {
  if (
    !coords ||
    !isFiniteCoord(coords.latitude) ||
    !isFiniteCoord(coords.longitude)
  ) {
    return { type: 'FeatureCollection', features: [] };
  }
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'user-location',
        properties: {},
        geometry: {
          type: 'Point',
          coordinates: [coords.longitude, coords.latitude],
        },
      },
    ],
  };
}

export function buildOfflineFallbackStyle(
  themeMode: 'dark' | 'light',
): OfflineFallbackStyleSpec {
  const isDark = themeMode === 'dark';
  return {
    version: 8,
    name: isDark ? 'Delhi Transit Offline Dark' : 'Delhi Transit Offline Light',
    glyphs: OPENFREEMAP_GLYPHS_URL,
    sources: {
      'yamuna-river': {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 'yamuna-ncr',
              properties: { name: 'Yamuna River' },
              geometry: {
                type: 'LineString',
                coordinates: YAMUNA_RIVER_COORDS.map(([lng, lat]) => [lng, lat]),
              },
            },
          ],
        },
      },
    },
    layers: [
      {
        id: 'offline-background',
        type: 'background',
        paint: {
          'background-color': isDark ? '#0E0E11' : '#F5F6F8',
        },
      },
      {
        id: 'offline-yamuna-river',
        type: 'line',
        source: 'yamuna-river',
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': isDark ? '#172538' : '#CBD5E1',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 4, 15, 18],
          'line-opacity': isDark ? 0.95 : 0.85,
        },
      },
    ],
  };
}
