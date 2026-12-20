/**
 * Pure TypeScript offline network map layout & label culling.
 *
 * Projects station coordinates from the active snapshot onto a normalised
 * 0..1 canvas and derives line segments from real TRACK edges, so the drawn
 * topology (including branches) is exactly the routable graph. Stations
 * without coordinates are never placed or guessed; they are counted in
 * `unplacedStationCount` so the UI can say so honestly.
 *
 * For dense real networks (>= 15 stations), a gentle radial core expansion
 * plus deterministic minimum-spacing relaxation prevents tight downtown
 * clusters while keeping compass directions intact.
 */

import {
  calculateHaversineDistanceMeters,
  type GeoCoordinates,
} from '../location/nearbyStations';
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
  readonly isTerminus: boolean;
  readonly latitude: number | null;
  readonly longitude: number | null;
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
  readonly isWalkConnector?: boolean;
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

const PADDING_RATIO = 0.08;
const DENSE_NETWORK_THRESHOLD = 15;
const RADIAL_EXPANSION_EXPONENT = 0.72;
const RELAXATION_ITERATIONS = 14;
const MIN_STATION_GAP = 0.022;

function isFiniteCoord(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function median(sorted: readonly number[]): number {
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function renormalizeCoords(
  coords: { id: string; x: number; y: number }[],
): void {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const c of coords) {
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
  }
  const spanX = Math.max(maxX - minX, 1e-6);
  const spanY = Math.max(maxY - minY, 1e-6);
  const usable = 1 - PADDING_RATIO * 2;
  for (const c of coords) {
    c.x = PADDING_RATIO + ((c.x - minX) / spanX) * usable;
    c.y = PADDING_RATIO + ((c.y - minY) / spanY) * usable;
  }
}

function relaxCloseStations(
  coords: { id: string; x: number; y: number }[],
  minGap: number,
  iterations: number,
  damping: number,
): void {
  for (let iter = 0; iter < iterations; iter += 1) {
    for (let i = 0; i < coords.length; i += 1) {
      const a = coords[i]!;
      for (let j = i + 1; j < coords.length; j += 1) {
        const b = coords[j]!;
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.hypot(dx, dy);
        if (dist >= minGap) continue;

        const separation = dist;
        if (dist < 1e-6) {
          dx = 1;
          dy = 0;
          dist = 1;
        }
        const push = (minGap - separation) * damping;
        const nx = dx / dist;
        const ny = dy / dist;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
  }
}

function expandAndRelaxDenseCore(
  coords: { id: string; x: number; y: number }[],
): void {
  coords.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const xs = coords.map((c) => c.x).sort((a, b) => a - b);
  const ys = coords.map((c) => c.y).sort((a, b) => a - b);
  const cx = median(xs);
  const cy = median(ys);

  let maxRadius = 1e-6;
  for (const c of coords) {
    const r = Math.hypot(c.x - cx, c.y - cy);
    if (r > maxRadius) maxRadius = r;
  }

  // Gentle monotonic radial expansion spreads dense core stations apart
  // while keeping bearings from the centroid unchanged.
  for (const c of coords) {
    const dx = c.x - cx;
    const dy = c.y - cy;
    const r = Math.hypot(dx, dy);
    if (r > 1e-6) {
      const rNorm = r / maxRadius;
      const expanded = Math.pow(rNorm, RADIAL_EXPANSION_EXPONENT) * maxRadius;
      const factor = expanded / r;
      c.x = cx + dx * factor;
      c.y = cy + dy * factor;
    }
  }

  renormalizeCoords(coords);
  relaxCloseStations(coords, MIN_STATION_GAP, RELAXATION_ITERATIONS, 0.45);
  renormalizeCoords(coords);
}

function straightenSubchain(
  chain: readonly string[],
  coordById: Map<string, { id: string; x: number; y: number }>,
  blend: number,
  depth = 0,
): void {
  if (chain.length <= 2) return;
  const start = coordById.get(chain[0]!)!;
  const end = coordById.get(chain[chain.length - 1]!)!;

  // Closed loop starting & ending at the same anchor: split at farthest station.
  if (chain[0] === chain[chain.length - 1] && chain.length >= 4) {
    let farIdx = Math.floor(chain.length / 2);
    let farDist = -1;
    for (let i = 1; i < chain.length - 1; i += 1) {
      const p = coordById.get(chain[i]!)!;
      const d = Math.hypot(p.x - start.x, p.y - start.y);
      if (d > farDist) {
        farDist = d;
        farIdx = i;
      }
    }
    straightenSubchain(chain.slice(0, farIdx + 1), coordById, blend, depth + 1);
    straightenSubchain(chain.slice(farIdx), coordById, blend, depth + 1);
    return;
  }

  const abx = end.x - start.x;
  const aby = end.y - start.y;
  const abLen = Math.hypot(abx, aby);
  if (abLen < 1e-6) return;

  // Preserve natural corridor corners when intermediate stations bend >13% off-chord.
  if (depth < 2 && chain.length >= 4) {
    let bestIdx = -1;
    let bestPerp = 0;
    for (let i = 1; i < chain.length - 1; i += 1) {
      const p = coordById.get(chain[i]!)!;
      const perp = Math.abs((p.x - start.x) * aby - (p.y - start.y) * abx) / abLen;
      if (perp > bestPerp) {
        bestPerp = perp;
        bestIdx = i;
      }
    }
    if (bestIdx !== -1 && bestPerp > 0.13 * abLen) {
      straightenSubchain(chain.slice(0, bestIdx + 1), coordById, blend, depth + 1);
      straightenSubchain(chain.slice(bestIdx), coordById, blend, depth + 1);
      return;
    }
  }

  const n = chain.length - 1;
  for (let i = 1; i < n; i += 1) {
    const p = coordById.get(chain[i]!)!;
    const t = i / n;
    const targetX = start.x + abx * t;
    const targetY = start.y + aby * t;
    p.x += (targetX - p.x) * blend;
    p.y += (targetY - p.y) * blend;
  }
}

function straightenCorridorChains(
  coords: { id: string; x: number; y: number }[],
  graph: OfflineTransitGraph,
  linesByStation: Map<string, Set<string>>,
): void {
  const coordById = new Map(coords.map((c) => [c.id, c] as const));
  const adjAll = new Map<string, Set<string>>();
  const adjByLine = new Map<string, Map<string, Set<string>>>();

  for (const edges of graph.adjacency.values()) {
    for (const edge of edges) {
      if (edge.edgeType !== 'TRACK' || !edge.lineId) continue;
      const fromNode = graph.nodes.get(edge.fromNodeId);
      const toNode = graph.nodes.get(edge.toNodeId);
      if (!fromNode || !toNode || fromNode.stationId === toNode.stationId) continue;
      const u = fromNode.stationId;
      const v = toNode.stationId;
      if (!coordById.has(u) || !coordById.has(v)) continue;

      if (!adjAll.has(u)) adjAll.set(u, new Set());
      if (!adjAll.has(v)) adjAll.set(v, new Set());
      adjAll.get(u)!.add(v);
      adjAll.get(v)!.add(u);

      let lineAdj = adjByLine.get(edge.lineId);
      if (!lineAdj) {
        lineAdj = new Map();
        adjByLine.set(edge.lineId, lineAdj);
      }
      if (!lineAdj.has(u)) lineAdj.set(u, new Set());
      if (!lineAdj.has(v)) lineAdj.set(v, new Set());
      lineAdj.get(u)!.add(v);
      lineAdj.get(v)!.add(u);
    }
  }

  const anchors = new Set<string>();
  for (const c of coords) {
    const lineCount = linesByStation.get(c.id)?.size ?? 0;
    const degree = adjAll.get(c.id)?.size ?? 0;
    if (lineCount > 1 || degree !== 2) {
      anchors.add(c.id);
    }
  }

  const chains: string[][] = [];
  const visitedEdges = new Set<string>();
  const lineIds = [...adjByLine.keys()].sort();
  const sortedAnchors = [...anchors].sort();

  for (const lineId of lineIds) {
    const lineAdj = adjByLine.get(lineId)!;
    for (const u of sortedAnchors) {
      const nbrsU = lineAdj.get(u);
      if (!nbrsU) continue;
      for (const v of [...nbrsU].sort()) {
        const edgeKey = u < v ? `${lineId}|${u}|${v}` : `${lineId}|${v}|${u}`;
        if (visitedEdges.has(edgeKey)) continue;
        visitedEdges.add(edgeKey);

        const chain = [u, v];
        let prev = u;
        let curr = v;
        while (!anchors.has(curr)) {
          const nextCandidates = [...(lineAdj.get(curr) ?? [])]
            .filter((w) => w !== prev)
            .sort();
          if (nextCandidates.length === 0) break;
          const nxt = nextCandidates[0]!;
          const nextKey =
            curr < nxt ? `${lineId}|${curr}|${nxt}` : `${lineId}|${nxt}|${curr}`;
          visitedEdges.add(nextKey);
          chain.push(nxt);
          prev = curr;
          curr = nxt;
          if (chain.length > coords.length) break;
        }
        if (chain.length >= 3) {
          chains.push(chain);
        }
      }
    }
  }

  for (const chain of chains) {
    straightenSubchain(chain, coordById, 1.0);
  }
  relaxCloseStations(coords, 0.015, 8, 0.35);
  for (const chain of chains) {
    straightenSubchain(chain, coordById, 0.65);
  }
  renormalizeCoords(coords);
}

export function buildSchematicLayout(graph: OfflineTransitGraph): SchematicLayout {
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

  const meanLatRad = (((minLat + maxLat) / 2) * Math.PI) / 180;
  const lonScale = Math.cos(meanLatRad);
  const spanX = Math.max((maxLon - minLon) * lonScale, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const aspectRatio = spanX / spanY;

  const usable = 1 - PADDING_RATIO * 2;
  const coords = placeable.map((p) => ({
    id: p.id,
    x: PADDING_RATIO + (((p.lon - minLon) * lonScale) / spanX) * usable,
    y: PADDING_RATIO + ((maxLat - p.lat) / spanY) * usable,
  }));

  if (coords.length >= DENSE_NETWORK_THRESHOLD) {
    expandAndRelaxDenseCore(coords);
    straightenCorridorChains(coords, graph, linesByStation);
  }

  const nameById = new Map(placeable.map((p) => [p.id, p.name] as const));
  const geoById = new Map(
    placeable.map((p) => [p.id, { lat: p.lat, lon: p.lon }] as const),
  );

  // Track undirected per-line degree so terminal stations get priority labels at low zoom
  const lineNeighbors = new Map<string, Map<string, Set<string>>>();
  for (const edges of graph.adjacency.values()) {
    for (const edge of edges) {
      if (edge.edgeType !== 'TRACK' || !edge.lineId) continue;
      const fromNode = graph.nodes.get(edge.fromNodeId);
      const toNode = graph.nodes.get(edge.toNodeId);
      if (!fromNode || !toNode || fromNode.stationId === toNode.stationId) continue;
      let byStation = lineNeighbors.get(edge.lineId);
      if (!byStation) {
        byStation = new Map();
        lineNeighbors.set(edge.lineId, byStation);
      }
      if (!byStation.has(fromNode.stationId)) byStation.set(fromNode.stationId, new Set());
      if (!byStation.has(toNode.stationId)) byStation.set(toNode.stationId, new Set());
      byStation.get(fromNode.stationId)!.add(toNode.stationId);
      byStation.get(toNode.stationId)!.add(fromNode.stationId);
    }
  }

  const position = new Map<string, { x: number; y: number }>();
  const stations: SchematicStationPoint[] = [];
  for (const c of coords) {
    position.set(c.id, { x: c.x, y: c.y });
    const lineIds = [...(linesByStation.get(c.id) ?? [])].sort();
    const isTerminus = lineIds.some(
      (lid) => (lineNeighbors.get(lid)?.get(c.id)?.size ?? 0) === 1,
    );
    const geo = geoById.get(c.id);
    stations.push({
      stationId: c.id,
      stationName: nameById.get(c.id)!,
      x: c.x,
      y: c.y,
      lineIds,
      isInterchange: lineIds.length > 1,
      isTerminus,
      latitude: geo ? geo.lat : null,
      longitude: geo ? geo.lon : null,
    });
  }
  stations.sort((a, b) => (a.stationId < b.stationId ? -1 : a.stationId > b.stationId ? 1 : 0));

  const segmentMap = new Map<string, SchematicLineSegment>();
  for (const edges of graph.adjacency.values()) {
    for (const edge of edges) {
      const isWalk = edge.edgeType === 'WALK';
      if (!isWalk && (edge.edgeType !== 'TRACK' || !edge.lineId)) continue;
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
      const lineId = isWalk ? 'WALK' : edge.lineId!;
      const segmentId = `${lineId}|${s1}|${s2}`;
      if (segmentMap.has(segmentId)) continue;
      const p1 = position.get(s1)!;
      const p2 = position.get(s2)!;
      segmentMap.set(segmentId, {
        segmentId,
        lineId,
        lineCode: isWalk ? 'WALK' : (lineCodes.get(lineId) ?? lineId),
        fromStationId: s1,
        toStationId: s2,
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        ...(isWalk ? { isWalkConnector: true } : {}),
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

export const MAP_MIN_SCALE = 1.0;
export const MAP_MAX_SCALE = 8.0;
export const MAP_MEDIUM_ZOOM_SCALE = 1.55;
export const MAP_HIGH_ZOOM_SCALE = 3.2;

export type LabelAnchor = 'right' | 'left' | 'top' | 'bottom';

export interface MapVisualMetrics {
  readonly invScale: number;
  readonly screenFontSize: number;
  readonly mapSpaceFontSize: number;
  readonly haloPaddingH: number;
  readonly haloStrokeWidth: number;
  readonly trackThickness: number;
  readonly stationDiameter: number;
  readonly interchangeOuterDiameter: number;
  readonly labelBoxHeight: number;
}

/**
 * Gentle inverse-scale factor so labels, halos, tracks, and markers breathe
 * smoothly as the commuter zooms in up to `MAP_MAX_SCALE` (8.0x).
 */
export function computeMapInverseScale(scale: number): number {
  const safeScale = Math.max(scale, 1);
  return Math.max(0.22, Math.min(1, 1 / Math.pow(safeScale, 0.72)));
}

/**
 * Computes screen-space visual metrics alongside map-space font size (which
 * shrinks monotonically as zoom climbs, opening whitespace between dense hubs).
 */
export function computeMapVisualMetrics(scale: number): MapVisualMetrics {
  const safeScale = Math.max(scale, 1);
  const invScale = computeMapInverseScale(safeScale);
  const screenFontSize = Math.max(
    9.5,
    Math.min(
      11.5,
      10.5 * (0.9 + 0.1 * invScale) + (safeScale >= MAP_HIGH_ZOOM_SCALE ? 0.4 : 0),
    ),
  );
  const mapSpaceFontSize = screenFontSize / safeScale;
  const haloPaddingH = Math.max(3, Math.round(4 * (0.75 + 0.25 * invScale)));
  const haloStrokeWidth = Math.max(1.0, 2.2 * invScale);
  const trackThickness = Math.max(2.4, Math.min(4.0, 2.8 * Math.pow(safeScale, 0.18)));
  const stationDiameter = Math.max(4.2, Math.min(8.0, 4.4 * Math.pow(safeScale, 0.28)));
  const interchangeOuterDiameter = Math.max(
    10,
    Math.min(15, 10 * Math.pow(safeScale, 0.2)),
  );
  const labelBoxHeight = Math.max(15, Math.round(screenFontSize + 5.5));
  return {
    invScale,
    screenFontSize,
    mapSpaceFontSize,
    haloPaddingH,
    haloStrokeWidth,
    trackThickness,
    stationDiameter,
    interchangeOuterDiameter,
    labelBoxHeight,
  };
}

export interface VisibleLabelOptions {
  readonly worldWidth: number;
  readonly worldHeight: number;
  readonly scale: number;
  readonly translateX: number;
  readonly translateY: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly highlightLineId: string | null;
}

export interface VisibleStationLabel {
  readonly stationId: string;
  readonly stationName: string;
  readonly screenX: number;
  readonly screenY: number;
  readonly isInterchange: boolean;
  readonly isTerminus: boolean;
  readonly width: number;
  readonly anchor: LabelAnchor;
  readonly fontSize: number;
  readonly leaderFromX?: number;
  readonly leaderFromY?: number;
}

interface LabelBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

const MAX_GPS_PROJECTION_DISTANCE_M = 3500;
const CULL_PADDING_PX = 120;

function boxesOverlap(a: LabelBox, b: LabelBox): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function overlapArea(a: LabelBox, b: LabelBox): number {
  const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
  const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  return ox * oy;
}

function buildAnchorBox(
  anchor: LabelAnchor,
  sx: number,
  sy: number,
  offset: number,
  width: number,
  height: number,
): LabelBox {
  switch (anchor) {
    case 'right': {
      const left = sx + offset;
      const top = sy - height / 2;
      return { left, top, right: left + width, bottom: top + height };
    }
    case 'left': {
      const left = sx - offset - width;
      const top = sy - height / 2;
      return { left, top, right: left + width, bottom: top + height };
    }
    case 'top': {
      const left = sx - width / 2;
      const top = sy - offset - height;
      return { left, top, right: left + width, bottom: top + height };
    }
    case 'bottom': {
      const left = sx - width / 2;
      const top = sy + offset;
      return { left, top, right: left + width, bottom: top + height };
    }
  }
}

function clampBoxToViewport(
  box: LabelBox,
  viewportWidth: number,
  viewportHeight: number,
): LabelBox {
  const w = box.right - box.left;
  const h = box.bottom - box.top;
  const maxLeft = Math.max(2, viewportWidth - w - 2);
  const maxTop = Math.max(2, viewportHeight - h - 2);
  const left = Math.max(2, Math.min(maxLeft, box.left));
  const top = Math.max(2, Math.min(maxTop, box.top));
  return { left, top, right: left + w, bottom: top + h };
}

/**
 * Projects a real WGS-84 GPS coordinate onto the schematic 0..1 map canvas
 * via inverse-distance weighting over the 3 nearest stations within 3.5 km.
 */
export function projectGpsToSchematicPoint(
  stations: readonly SchematicStationPoint[],
  coords: GeoCoordinates,
  maxDistanceMeters: number = MAX_GPS_PROJECTION_DISTANCE_M,
): { readonly x: number; readonly y: number } | null {
  if (
    !Number.isFinite(coords.latitude) ||
    !Number.isFinite(coords.longitude)
  ) {
    return null;
  }

  const nearest: { readonly station: SchematicStationPoint; readonly distM: number }[] = [];
  for (const stn of stations) {
    if (!isFiniteCoord(stn.latitude) || !isFiniteCoord(stn.longitude)) continue;
    const distM = calculateHaversineDistanceMeters(coords, {
      latitude: stn.latitude,
      longitude: stn.longitude,
    });
    if (distM > maxDistanceMeters) continue;
    nearest.push({ station: stn, distM });
  }

  if (nearest.length === 0) return null;
  nearest.sort((a, b) => a.distM - b.distM);

  const closest = nearest[0]!;
  if (closest.distM < 5) {
    return { x: closest.station.x, y: closest.station.y };
  }

  const top = nearest.slice(0, 3);
  let weightSum = 0;
  let xSum = 0;
  let ySum = 0;
  for (const item of top) {
    const w = 1 / Math.max(item.distM, 1);
    weightSum += w;
    xSum += item.station.x * w;
    ySum += item.station.y * w;
  }
  if (weightSum <= 0) return null;
  return { x: xSum / weightSum, y: ySum / weightSum };
}

const ANCHOR_ORDER: readonly LabelAnchor[] = ['right', 'left', 'top', 'bottom'];

/**
 * Selects station labels inside the active viewport using 3 zoom tiers and
 * 4-way anchor placement:
 * - Low zoom (`< 1.55`): interchanges & termini only.
 * - Medium zoom (`1.55 <= scale < 3.2`): reveals intermediates, testing 4
 *   anchor slots before hiding an overlapping label.
 * - High zoom (`>= 3.2`): disables collision-based hiding completely so 100%
 *   of visible stations display their full, non-truncated name (using least-
 *   overlapping primary or extended leader slot).
 */
export function selectVisibleStationLabels(
  stations: readonly SchematicStationPoint[],
  options: VisibleLabelOptions,
): readonly VisibleStationLabel[] {
  const {
    worldWidth,
    worldHeight,
    scale,
    translateX,
    translateY,
    viewportWidth,
    viewportHeight,
    highlightLineId,
  } = options;

  const metrics = computeMapVisualMetrics(scale);
  const boxH = metrics.labelBoxHeight;
  const isHighZoom = scale >= MAP_HIGH_ZOOM_SCALE;
  const showRegular =
    isHighZoom ||
    scale >= MAP_MEDIUM_ZOOM_SCALE ||
    (highlightLineId !== null && scale >= 1.15);

  interface Candidate {
    readonly station: SchematicStationPoint;
    readonly sx: number;
    readonly sy: number;
    readonly priority: number;
    readonly width: number;
    readonly dotOffset: number;
    readonly strictlyInside: boolean;
  }

  const candidates: Candidate[] = [];
  for (const stn of stations) {
    const onHighlight =
      highlightLineId === null || stn.lineIds.includes(highlightLineId);
    if (highlightLineId !== null && !onHighlight) continue;
    if (!stn.isInterchange && !stn.isTerminus && !showRegular) continue;

    const sx = stn.x * worldWidth * scale + translateX;
    const sy = stn.y * worldHeight * scale + translateY;

    if (
      sx < -CULL_PADDING_PX ||
      sx > viewportWidth + CULL_PADDING_PX ||
      sy < -CULL_PADDING_PX ||
      sy > viewportHeight + CULL_PADDING_PX
    ) {
      continue;
    }

    const strictlyInside =
      sx >= 0 && sx <= viewportWidth && sy >= 0 && sy <= viewportHeight;
    if (isHighZoom && !strictlyInside) {
      continue;
    }

    const priority =
      (stn.isInterchange ? 10 : 0) +
      (stn.isTerminus ? 6 : 0) +
      (highlightLineId !== null && onHighlight ? 5 : 0) +
      stn.lineIds.length;
    const width = Math.max(
      48,
      Math.ceil(
        stn.stationName.length * (metrics.screenFontSize * 0.58) +
          metrics.haloPaddingH * 2 +
          6,
      ),
    );
    const dotDiameter = stn.isInterchange
      ? metrics.interchangeOuterDiameter
      : metrics.stationDiameter;
    const dotOffset = Math.ceil(dotDiameter / 2) + 4;
    candidates.push({
      station: stn,
      sx,
      sy,
      priority,
      width,
      dotOffset,
      strictlyInside,
    });
  }

  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return b.priority - a.priority;
    return a.station.stationId < b.station.stationId
      ? -1
      : a.station.stationId > b.station.stationId
        ? 1
        : 0;
  });

  const placedBoxes: LabelBox[] = [];
  const visible: VisibleStationLabel[] = [];

  for (const cand of candidates) {
    if (isHighZoom) {
      // Never hide a visible station at high zoom: evaluate 4 primary slots
      // plus 4 extended leader slots and pick the least-overlapping position.
      let bestBox: LabelBox | null = null;
      let bestAnchor: LabelAnchor = 'right';
      let bestArea = Infinity;
      let bestIsExtended = false;

      const extendedOffset = cand.dotOffset + 14;
      const attempts: { anchor: LabelAnchor; offset: number; extended: boolean }[] = [];
      for (const anchor of ANCHOR_ORDER) {
        attempts.push({ anchor, offset: cand.dotOffset, extended: false });
      }
      for (const anchor of ANCHOR_ORDER) {
        attempts.push({ anchor, offset: extendedOffset, extended: true });
      }

      for (const attempt of attempts) {
        const raw = buildAnchorBox(
          attempt.anchor,
          cand.sx,
          cand.sy,
          attempt.offset,
          cand.width,
          boxH,
        );
        const clamped = clampBoxToViewport(raw, viewportWidth, viewportHeight);
        let area = 0;
        for (const placed of placedBoxes) {
          area += overlapArea(clamped, placed);
        }
        // Slight preference for primary slots on exact ties (especially 0 overlap)
        const better =
          area < bestArea ||
          (area === bestArea && bestIsExtended && !attempt.extended);
        if (better) {
          bestArea = area;
          bestBox = clamped;
          bestAnchor = attempt.anchor;
          bestIsExtended = attempt.extended;
          if (area === 0 && !attempt.extended) break;
        }
      }

      const chosen = bestBox!;
      placedBoxes.push(chosen);
      const nearestX = Math.max(chosen.left, Math.min(cand.sx, chosen.right));
      const nearestY = Math.max(chosen.top, Math.min(cand.sy, chosen.bottom));
      const distFromDot = Math.hypot(nearestX - cand.sx, nearestY - cand.sy);
      const showLeader = bestIsExtended && distFromDot > cand.dotOffset + 4;

      visible.push({
        stationId: cand.station.stationId,
        stationName: cand.station.stationName,
        screenX: chosen.left,
        screenY: chosen.top,
        isInterchange: cand.station.isInterchange,
        isTerminus: cand.station.isTerminus,
        width: cand.width,
        anchor: bestAnchor,
        fontSize: metrics.screenFontSize,
        ...(showLeader
          ? { leaderFromX: cand.sx, leaderFromY: cand.sy }
          : {}),
      });
      continue;
    }

    // Low / Medium zoom: test 4 anchor slots around the dot before hiding.
    let placedSlot: { box: LabelBox; anchor: LabelAnchor } | null = null;
    for (const anchor of ANCHOR_ORDER) {
      const box = buildAnchorBox(
        anchor,
        cand.sx,
        cand.sy,
        cand.dotOffset,
        cand.width,
        boxH,
      );
      if (
        box.left < 2 ||
        box.right > viewportWidth - 2 ||
        box.top < 2 ||
        box.bottom > viewportHeight - 2
      ) {
        continue;
      }
      let collides = false;
      for (const existing of placedBoxes) {
        if (boxesOverlap(box, existing)) {
          collides = true;
          break;
        }
      }
      if (!collides) {
        placedSlot = { box, anchor };
        break;
      }
    }

    if (!placedSlot) continue;

    placedBoxes.push(placedSlot.box);
    visible.push({
      stationId: cand.station.stationId,
      stationName: cand.station.stationName,
      screenX: placedSlot.box.left,
      screenY: placedSlot.box.top,
      isInterchange: cand.station.isInterchange,
      isTerminus: cand.station.isTerminus,
      width: cand.width,
      anchor: placedSlot.anchor,
      fontSize: metrics.screenFontSize,
    });
  }

  return visible;
}
