import type { GraphEdgeRecord, OfflineTransitGraph } from '../storage/types';
import {
  InvalidGraphMetricError,
  NoRouteFoundError,
  StationNotFoundError,
  type RouteLeg,
  type RoutePreference,
  type RouteRequest,
  type RouteResult,
} from './types';

export interface PathMetrics {
  readonly durationSec: number;
  readonly transferCount: number;
  readonly walkDistanceM: number;
  readonly stopCount: number;
  readonly trackDistanceM: number;
  readonly separateTicketCount: number;
}

export const ZERO_METRICS: PathMetrics = {
  durationSec: 0,
  transferCount: 0,
  walkDistanceM: 0,
  stopCount: 0,
  trackDistanceM: 0,
  separateTicketCount: 0,
};

const SEPARATE_TICKET_LINES: ReadonlySet<string> = new Set([
  'DMRC_AIRPORT',
  'DMRC_ORANGE',
]);

export type PriorityKey = readonly [number, number, number, number, string];

export function makePriorityKey(
  preference: RoutePreference,
  metrics: PathMetrics,
  nodeId: string,
): PriorityKey {
  if (preference === 'FASTEST') {
    return [
      metrics.durationSec,
      metrics.transferCount,
      metrics.walkDistanceM,
      metrics.stopCount,
      nodeId,
    ];
  }
  if (preference === 'CHEAPEST') {
    return [
      metrics.separateTicketCount,
      metrics.trackDistanceM,
      metrics.durationSec,
      metrics.transferCount,
      nodeId,
    ];
  }
  if (preference === 'FEWEST_CHANGES') {
    return [
      metrics.transferCount,
      metrics.durationSec,
      metrics.walkDistanceM,
      metrics.stopCount,
      nodeId,
    ];
  }
  if (preference === 'LEAST_WALK') {
    return [
      metrics.walkDistanceM,
      metrics.transferCount,
      metrics.durationSec,
      metrics.stopCount,
      nodeId,
    ];
  }
  throw new Error(`Unsupported RoutePreference: ${String(preference)}`);
}

export function comparePriorityKeys(a: PriorityKey, b: PriorityKey): number {
  for (let i = 0; i < 4; i += 1) {
    const diff = (a[i] as number) - (b[i] as number);
    if (diff !== 0) {
      return diff;
    }
  }
  if (a[4] < b[4]) return -1;
  if (a[4] > b[4]) return 1;
  return 0;
}

export function advanceMetrics(
  current: PathMetrics,
  edge: GraphEdgeRecord,
): PathMetrics {
  if (edge.durationSec === null || !Number.isFinite(edge.durationSec)) {
    throw new InvalidGraphMetricError(
      `Edge '${edge.edgeId}' (${edge.edgeType}) is missing durationSec.`,
    );
  }

  const duration = edge.durationSec;
  if (edge.edgeType === 'TRACK') {
    if (duration <= 0) {
      throw new InvalidGraphMetricError(
        `TRACK edge '${edge.edgeId}' has non-positive durationSec (${edge.durationSec}).`,
      );
    }
    if (edge.distanceM !== null && edge.distanceM <= 0) {
      throw new InvalidGraphMetricError(
        `TRACK edge '${edge.edgeId}' has non-positive distanceM (${edge.distanceM}).`,
      );
    }
    const isInitialSeparateCorridor =
      current.stopCount === 0 &&
      current.transferCount === 0 &&
      edge.lineId !== null &&
      SEPARATE_TICKET_LINES.has(edge.lineId);

    return {
      durationSec: current.durationSec + duration,
      transferCount: current.transferCount,
      walkDistanceM: current.walkDistanceM,
      stopCount: current.stopCount + 1,
      trackDistanceM: current.trackDistanceM + (edge.distanceM ?? 0),
      separateTicketCount:
        current.separateTicketCount + (isInitialSeparateCorridor ? 1 : 0),
    };
  }

  // INTERCHANGE or WALK
  if (duration < 0) {
    throw new InvalidGraphMetricError(
      `${edge.edgeType} edge '${edge.edgeId}' has negative durationSec (${edge.durationSec}).`,
    );
  }
  if (edge.walkDistanceM === null || !Number.isFinite(edge.walkDistanceM)) {
    throw new InvalidGraphMetricError(
      `${edge.edgeType} edge '${edge.edgeId}' is missing walkDistanceM.`,
    );
  }
  if (edge.walkDistanceM < 0) {
    throw new InvalidGraphMetricError(
      `${edge.edgeType} edge '${edge.edgeId}' has negative walkDistanceM (${edge.walkDistanceM}).`,
    );
  }

  const requiresSeparateTicket =
    edge.requiresNewTicket === true ||
    edge.isPaidArea === false ||
    edge.isOperatorChange === true;

  return {
    durationSec: current.durationSec + duration,
    transferCount: current.transferCount + 1,
    walkDistanceM: current.walkDistanceM + edge.walkDistanceM,
    stopCount: current.stopCount,
    trackDistanceM: current.trackDistanceM,
    separateTicketCount:
      current.separateTicketCount + (requiresSeparateTicket ? 1 : 0),
  };
}

/** Minimal deterministic binary min-heap used by Dijkstra and Yen's K-shortest paths. */
export class MinHeap<T> {
  private readonly items: T[] = [];
  private readonly compare: (a: T, b: T) => number;

  constructor(compare: (a: T, b: T) => number) {
    this.compare = compare;
  }

  get size(): number {
    return this.items.length;
  }

  push(item: T): void {
    this.items.push(item);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): T | undefined {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (this.items.length > 0) {
      this.items[0] = last;
      this.bubbleDown(0);
    }
    return top;
  }

  private bubbleUp(index: number): void {
    let idx = index;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.compare(this.items[idx]!, this.items[parent]!) < 0) {
        const tmp = this.items[idx]!;
        this.items[idx] = this.items[parent]!;
        this.items[parent] = tmp;
        idx = parent;
      } else {
        break;
      }
    }
  }

  private bubbleDown(index: number): void {
    let idx = index;
    const len = this.items.length;
    while (true) {
      const left = idx * 2 + 1;
      const right = left + 1;
      let smallest = idx;

      if (left < len && this.compare(this.items[left]!, this.items[smallest]!) < 0) {
        smallest = left;
      }
      if (right < len && this.compare(this.items[right]!, this.items[smallest]!) < 0) {
        smallest = right;
      }
      if (smallest !== idx) {
        const tmp = this.items[idx]!;
        this.items[idx] = this.items[smallest]!;
        this.items[smallest] = tmp;
        idx = smallest;
      } else {
        break;
      }
    }
  }
}

function getStationName(graph: OfflineTransitGraph, stationId: string): string {
  return graph.stations.get(stationId)?.stationName ?? stationId;
}

export function aggregateEdgesToLegs(
  graph: OfflineTransitGraph,
  edges: readonly GraphEdgeRecord[],
): readonly RouteLeg[] {
  const legs: RouteLeg[] = [];
  let idx = 0;
  const total = edges.length;

  while (idx < total) {
    const edge = edges[idx]!;
    if (edge.edgeType === 'TRACK') {
      const groupStart = idx;
      const lineId = edge.lineId;
      while (
        idx + 1 < total &&
        edges[idx + 1]!.edgeType === 'TRACK' &&
        edges[idx + 1]!.lineId === lineId
      ) {
        idx += 1;
      }

      const group = edges.slice(groupStart, idx + 1);
      const firstNode = graph.nodes.get(group[0]!.fromNodeId)!;
      const lastNode = graph.nodes.get(group[group.length - 1]!.toNodeId)!;
      const intermediateStationIds = group
        .slice(0, -1)
        .map((e) => graph.nodes.get(e.toNodeId)!.stationId);

      let legDuration = 0;
      let legDistance = 0;
      for (const e of group) {
        legDuration += e.durationSec ?? 0;
        legDistance += e.distanceM ?? 0;
      }

      legs.push({
        legType: 'TRACK',
        fromStationId: firstNode.stationId,
        fromStationName: getStationName(graph, firstNode.stationId),
        toStationId: lastNode.stationId,
        toStationName: getStationName(graph, lastNode.stationId),
        fromNodeId: firstNode.nodeId,
        toNodeId: lastNode.nodeId,
        lineId: firstNode.lineId,
        lineCode: firstNode.lineCode,
        operatorId: firstNode.operatorId,
        stopCount: group.length,
        durationSec: legDuration,
        distanceM: legDistance,
        walkDistanceM: 0,
        isPaidArea: group[0]!.isPaidArea,
        requiresNewTicket: group[0]!.requiresNewTicket,
        intermediateStationIds,
      });
    } else {
      const fromNode = graph.nodes.get(edge.fromNodeId)!;
      const toNode = graph.nodes.get(edge.toNodeId)!;
      legs.push({
        legType: edge.edgeType,
        fromStationId: fromNode.stationId,
        fromStationName: getStationName(graph, fromNode.stationId),
        toStationId: toNode.stationId,
        toStationName: getStationName(graph, toNode.stationId),
        fromNodeId: fromNode.nodeId,
        toNodeId: toNode.nodeId,
        lineId: null,
        lineCode: null,
        operatorId: null,
        stopCount: 0,
        durationSec: edge.durationSec ?? 0,
        distanceM: 0,
        walkDistanceM: edge.walkDistanceM ?? 0,
        isPaidArea: edge.isPaidArea,
        requiresNewTicket: edge.requiresNewTicket,
        intermediateStationIds: [],
      });
    }
    idx += 1;
  }

  return legs;
}

export function buildRouteResult(
  graph: OfflineTransitGraph,
  originStationId: string,
  destinationStationId: string,
  preference: RoutePreference,
  pathEdges: readonly GraphEdgeRecord[],
): RouteResult {
  const legs = aggregateEdgesToLegs(graph, pathEdges);
  let totalDurationSec = 0;
  let totalTrackDistanceM = 0;
  let totalWalkDistanceM = 0;
  let totalStops = 0;
  let interchangeCount = 0;
  let walkingTransferCount = 0;

  for (const leg of legs) {
    totalDurationSec += leg.durationSec;
    if (leg.legType === 'TRACK') {
      totalTrackDistanceM += leg.distanceM;
    } else if (leg.legType === 'INTERCHANGE') {
      interchangeCount += 1;
    } else if (leg.legType === 'WALK') {
      walkingTransferCount += 1;
    }
    totalWalkDistanceM += leg.walkDistanceM;
    totalStops += leg.stopCount;
  }

  let operatorChangeCount = 0;
  for (const edge of pathEdges) {
    if (edge.isOperatorChange) {
      operatorChangeCount += 1;
    }
  }

  let separateTicketCount = 0;
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i]!;
    if (
      leg.legType === 'TRACK' &&
      i === 0 &&
      leg.lineId !== null &&
      SEPARATE_TICKET_LINES.has(leg.lineId)
    ) {
      separateTicketCount += 1;
    } else if (
      (leg.legType === 'INTERCHANGE' || leg.legType === 'WALK') &&
      (leg.requiresNewTicket === true || leg.isPaidArea === false)
    ) {
      separateTicketCount += 1;
    }
  }

  return {
    originStationId,
    destinationStationId,
    preference,
    totalDurationSec,
    totalTrackDistanceM,
    totalWalkDistanceM,
    totalStops,
    interchangeCount,
    walkingTransferCount,
    operatorChangeCount,
    separateTicketCount,
    legs,
    provenance: graph.metadata,
  };
}

export interface FindRouteEdgesOptions {
  readonly sourceNodeIds: readonly string[];
  readonly destinationNodeIds: ReadonlySet<string>;
  readonly preference: RoutePreference;
  readonly allowWalkingTransfers: boolean;
  readonly allowOperatorChanges: boolean;
  readonly excludedLineIds?: ReadonlySet<string>;
  readonly excludedEdgeIds?: ReadonlySet<string>;
  readonly excludedNodeIds?: ReadonlySet<string>;
  readonly excludedStationIds?: ReadonlySet<string>;
  readonly initialMetrics?: PathMetrics;
  readonly throwOnSkippedUnpopulated?: boolean;
}

export function findRouteEdges(
  graph: OfflineTransitGraph,
  options: FindRouteEdgesOptions,
): { readonly startNodeId: string; readonly edges: GraphEdgeRecord[] } | null {
  const startMetrics = options.initialMetrics ?? ZERO_METRICS;
  const throwOnSkippedUnpopulated = options.throwOnSkippedUnpopulated ?? true;
  const bestKey = new Map<string, PriorityKey>();
  const bestMetrics = new Map<string, PathMetrics>();
  const cameFrom = new Map<string, { readonly prevNodeId: string; readonly edge: GraphEdgeRecord }>();
  const skippedUnpopulatedEdgeIds: string[] = [];

  const heap = new MinHeap<{ readonly key: PriorityKey; readonly nodeId: string }>(
    (a, b) => comparePriorityKeys(a.key, b.key),
  );

  for (const nodeId of options.sourceNodeIds) {
    if (options.excludedNodeIds?.has(nodeId)) {
      continue;
    }
    const sourceNode = graph.nodes.get(nodeId);
    if (sourceNode && options.excludedLineIds?.has(sourceNode.lineId)) {
      continue;
    }
    const key = makePriorityKey(options.preference, startMetrics, nodeId);
    bestKey.set(nodeId, key);
    bestMetrics.set(nodeId, startMetrics);
    heap.push({ key, nodeId });
  }

  let targetNodeId: string | null = null;

  while (heap.size > 0) {
    const popped = heap.pop()!;
    const currentBest = bestKey.get(popped.nodeId);
    if (!currentBest || comparePriorityKeys(popped.key, currentBest) !== 0) {
      continue;
    }

    if (options.destinationNodeIds.has(popped.nodeId)) {
      targetNodeId = popped.nodeId;
      break;
    }

    const currentMetrics = bestMetrics.get(popped.nodeId)!;
    const outgoing = graph.adjacency.get(popped.nodeId) ?? [];

    for (const edge of outgoing) {
      if (options.excludedEdgeIds?.has(edge.edgeId)) continue;
      if (edge.edgeType === 'WALK' && !options.allowWalkingTransfers) continue;
      if (edge.isOperatorChange && !options.allowOperatorChanges) continue;
      if (edge.fromNodeId === edge.toNodeId) continue;

      const nextNodeId = edge.toNodeId;
      if (options.excludedNodeIds?.has(nextNodeId)) continue;

      const nextNode = graph.nodes.get(nextNodeId);
      if (!nextNode) continue;
      if (options.excludedStationIds?.has(nextNode.stationId)) continue;
      if (options.excludedLineIds && options.excludedLineIds.size > 0) {
        if (edge.lineId !== null && options.excludedLineIds.has(edge.lineId)) {
          continue;
        }
        if (options.excludedLineIds.has(nextNode.lineId)) {
          continue;
        }
      }

      // Resilient transfer handling: skip unpopulated INTERCHANGE/WALK edges
      // during expansion rather than aborting same-line journeys.
      if (
        (edge.edgeType === 'INTERCHANGE' || edge.edgeType === 'WALK') &&
        edge.durationSec === null
      ) {
        skippedUnpopulatedEdgeIds.push(edge.edgeId);
        continue;
      }

      const nextMetrics = advanceMetrics(currentMetrics, edge);
      const nextKey = makePriorityKey(options.preference, nextMetrics, nextNodeId);

      const existingKey = bestKey.get(nextNodeId);
      if (!existingKey || comparePriorityKeys(nextKey, existingKey) < 0) {
        bestKey.set(nextNodeId, nextKey);
        bestMetrics.set(nextNodeId, nextMetrics);
        cameFrom.set(nextNodeId, { prevNodeId: popped.nodeId, edge });
        heap.push({ key: nextKey, nodeId: nextNodeId });
      }
    }
  }

  if (targetNodeId === null) {
    if (throwOnSkippedUnpopulated && skippedUnpopulatedEdgeIds.length > 0) {
      const uniqueSkipped = [...new Set(skippedUnpopulatedEdgeIds)].sort();
      const preview = uniqueSkipped.slice(0, 5).join(', ');
      const suffix =
        uniqueSkipped.length > 5
          ? ` (+${uniqueSkipped.length - 5} more)`
          : '';
      throw new InvalidGraphMetricError(
        `No populated route available; transfer requires unpopulated interchange/walk edge(s) missing durationSec: ${preview}${suffix}.`,
      );
    }
    return null;
  }

  const pathEdges: GraphEdgeRecord[] = [];
  let cursor = targetNodeId;
  while (cameFrom.has(cursor)) {
    const step = cameFrom.get(cursor)!;
    pathEdges.push(step.edge);
    cursor = step.prevNodeId;
  }
  pathEdges.reverse();

  return { startNodeId: cursor, edges: pathEdges };
}

export function findRoute(
  graph: OfflineTransitGraph,
  request: RouteRequest,
): RouteResult {
  const preference: RoutePreference = request.preference ?? 'FASTEST';
  const allowWalkingTransfers = request.allowWalkingTransfers ?? true;
  const allowOperatorChanges = request.allowOperatorChanges ?? true;

  const originNodes = graph.stationNodes.get(request.originStationId);
  if (!originNodes || originNodes.length === 0) {
    throw new StationNotFoundError(
      `Origin station '${request.originStationId}' not found in transit graph.`,
    );
  }

  const destinationNodes = graph.stationNodes.get(request.destinationStationId);
  if (!destinationNodes || destinationNodes.length === 0) {
    throw new StationNotFoundError(
      `Destination station '${request.destinationStationId}' not found in transit graph.`,
    );
  }

  if (request.originStationId === request.destinationStationId) {
    return buildRouteResult(
      graph,
      request.originStationId,
      request.destinationStationId,
      preference,
      [],
    );
  }

  const excludedLineIds =
    request.excludeLineIds && request.excludeLineIds.length > 0
      ? new Set(request.excludeLineIds)
      : undefined;

  const found = findRouteEdges(graph, {
    sourceNodeIds: originNodes,
    destinationNodeIds: new Set(destinationNodes),
    preference,
    allowWalkingTransfers,
    allowOperatorChanges,
    excludedLineIds,
  });

  if (!found) {
    throw new NoRouteFoundError(
      `No route found from '${request.originStationId}' to '${request.destinationStationId}' under preference '${preference}'.`,
    );
  }

  return buildRouteResult(
    graph,
    request.originStationId,
    request.destinationStationId,
    preference,
    found.edges,
  );
}
