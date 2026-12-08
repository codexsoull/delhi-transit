/**
 * Pure TypeScript offline network map layout.
 *
 * Projects station coordinates from the active snapshot onto a normalised
 * 0..1 canvas and derives line segments from real TRACK edges, so the drawn
 * topology (including branches) is exactly the routable graph. Stations
 * without coordinates are never placed or guessed; they are counted in
 * `unplacedStationCount` so the UI can say so honestly.
 */

import type { OfflineTransitGraph } from '../storage/types';

export interface SchematicStationPoint {
  readonly stationId: string;
  readonly stationName: string;
  /** Normalised horizontal position, 0 (west) .. 1 (east). */
  readonly x: number;
  /** Normalised vertical position, 0 (north) .. 1 (south). */
  readonly y: number;
  readonly lineIds: readonly string[];
  readonly isInterchange: boolean;
}

export interface SchematicLineSegment {
  readonly segmentId: string;
  readonly lineId: string;
  readonly lineCode: string;
  readonly fromStationId: string;
  readonly toStationId: string;
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface SchematicLineInfo {
  readonly lineId: string;
  readonly lineCode: string;
}

export interface SchematicLayout {
  readonly stations: readonly SchematicStationPoint[];
  readonly segments: readonly SchematicLineSegment[];
  readonly lines: readonly SchematicLineInfo[];
  /** Canvas width divided by height after equal-distance projection. */
  readonly aspectRatio: number;
  readonly unplacedStationCount: number;
}

export const EMPTY_SCHEMATIC_LAYOUT: SchematicLayout = {
  stations: [],
  segments: [],
  lines: [],
  aspectRatio: 1,
  unplacedStationCount: 0,
};

const PADDING_RATIO = 0.04;

function isFiniteCoord(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

export function buildSchematicLayout(graph: OfflineTransitGraph): SchematicLayout {
  // Lines serving each station + line codes, from boarding nodes.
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

  // Only stations with real coordinates are placed.
  const placeable: { id: string; name: string; lat: number; lon: number }[] = [];
  let unplacedStationCount = 0;
  for (const station of graph.stations.values()) {
    if (isFiniteCoord(station.latitude) && isFiniteCoord(station.longitude)) {
      placeable.push({
        id: station.stationId,
        name: station.stationName,
        lat: station.latitude,
        lon: station.longitude,
      });
    } else {
      unplacedStationCount += 1;
    }
  }

  if (placeable.length === 0) {
    return { ...EMPTY_SCHEMATIC_LAYOUT, unplacedStationCount };
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const p of placeable) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
  }

  // Equirectangular projection: scale longitude by cos(mean latitude) so
  // east-west and north-south distances share one unit.
  const meanLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const lonScale = Math.cos(meanLatRad);
  const spanX = Math.max((maxLon - minLon) * lonScale, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const aspectRatio = spanX / spanY;

  const usable = 1 - PADDING_RATIO * 2;
  const position = new Map<string, { x: number; y: number }>();
  const stations: SchematicStationPoint[] = [];
  for (const p of placeable) {
    const x = PADDING_RATIO + (((p.lon - minLon) * lonScale) / spanX) * usable;
    const y = PADDING_RATIO + ((maxLat - p.lat) / spanY) * usable;
    position.set(p.id, { x, y });
    const lineIds = [...(linesByStation.get(p.id) ?? [])].sort();
    stations.push({
      stationId: p.id,
      stationName: p.name,
      x,
      y,
      lineIds,
      isInterchange: lineIds.length > 1,
    });
  }
  stations.sort((a, b) => (a.stationId < b.stationId ? -1 : a.stationId > b.stationId ? 1 : 0));

  // Segments from TRACK edges, deduplicated per line + unordered station pair.
  const segmentMap = new Map<string, SchematicLineSegment>();
  for (const edges of graph.adjacency.values()) {
    for (const edge of edges) {
      if (edge.edgeType !== 'TRACK' || !edge.lineId) continue;
      const fromNode = graph.nodes.get(edge.fromNodeId);
      const toNode = graph.nodes.get(edge.toNodeId);
      if (!fromNode || !toNode || fromNode.stationId === toNode.stationId) continue;
      const a = position.get(fromNode.stationId);
      const b = position.get(toNode.stationId);
      if (!a || !b) continue;

      const [s1, s2] =
        fromNode.stationId < toNode.stationId
          ? [fromNode.stationId, toNode.stationId]
          : [toNode.stationId, fromNode.stationId];
      const segmentId = `${edge.lineId}|${s1}|${s2}`;
      if (segmentMap.has(segmentId)) continue;
      const p1 = position.get(s1)!;
      const p2 = position.get(s2)!;
      segmentMap.set(segmentId, {
        segmentId,
        lineId: edge.lineId,
        lineCode: lineCodes.get(edge.lineId) ?? edge.lineId,
        fromStationId: s1,
        toStationId: s2,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
      });
    }
  }
  const segments = [...segmentMap.values()].sort((a, b) =>
    a.segmentId < b.segmentId ? -1 : a.segmentId > b.segmentId ? 1 : 0,
  );

  const lines = [...lineCodes.entries()]
    .map(([lineId, lineCode]) => ({ lineId, lineCode }))
    .sort((a, b) =>
      a.lineCode < b.lineCode ? -1 : a.lineCode > b.lineCode ? 1 : a.lineId < b.lineId ? -1 : 1,
    );

  return { stations, segments, lines, aspectRatio, unplacedStationCount };
}
