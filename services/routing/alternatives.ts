import type { GraphEdgeRecord, OfflineTransitGraph } from '../storage/types';
import {
  advanceMetrics,
  buildRouteResult,
  comparePriorityKeys,
  findRouteEdges,
  makePriorityKey,
  MinHeap,
  ZERO_METRICS,
  type PathMetrics,
  type PriorityKey,
} from './engine';
import {
  NoRouteFoundError,
  StationNotFoundError,
  type AlternativeRouteRequest,
  type RoutePreference,
  type RouteResult,
  type RouteSearchResponse,
} from './types';

export function corridorSignature(route: RouteResult): string {
  const tokens: string[] = [];
  for (const leg of route.legs) {
    let token: string | null = null;
    if (leg.legType === 'TRACK' && leg.lineId !== null) {
      token = `LINE:${leg.lineId}`;
    } else if (leg.legType === 'WALK') {
      token = `WALK:${leg.fromStationId}->${leg.toStationId}`;
    }
    if (token !== null && (tokens.length === 0 || tokens[tokens.length - 1] !== token)) {
      tokens.push(token);
    }
  }
  return tokens.join('|');
}

export function isStrictlyDominated(
  candidate: RouteResult,
  reference: RouteResult,
): boolean {
  const refVec = [
    reference.totalDurationSec,
    reference.interchangeCount + reference.walkingTransferCount,
    reference.totalWalkDistanceM,
    reference.totalStops,
    reference.totalTrackDistanceM,
    reference.separateTicketCount,
  ];
  const candVec = [
    candidate.totalDurationSec,
    candidate.interchangeCount + candidate.walkingTransferCount,
    candidate.totalWalkDistanceM,
    candidate.totalStops,
    candidate.totalTrackDistanceM,
    candidate.separateTicketCount,
  ];

  let strictlyBetterOnOne = false;
  for (let i = 0; i < refVec.length; i += 1) {
    if (refVec[i]! > candVec[i]!) {
      return false;
    }
    if (refVec[i]! < candVec[i]!) {
      strictlyBetterOnOne = true;
    }
  }
  return strictlyBetterOnOne;
}

export function hasPhysicalStationLoop(
  graph: OfflineTransitGraph,
  edges: readonly GraphEdgeRecord[],
): boolean {
  if (edges.length === 0) return false;
  let currentStation = graph.nodes.get(edges[0]!.fromNodeId)!.stationId;
  const visited = new Set<string>([currentStation]);

  for (const edge of edges) {
    const nextStation = graph.nodes.get(edge.toNodeId)!.stationId;
    if (nextStation !== currentStation) {
      if (visited.has(nextStation)) {
        return true;
      }
      visited.add(nextStation);
      currentStation = nextStation;
    }
  }
  return false;
}

function computePathMetrics(edges: readonly GraphEdgeRecord[]): PathMetrics {
  let metrics = ZERO_METRICS;
  for (const edge of edges) {
    metrics = advanceMetrics(metrics, edge);
  }
  return metrics;
}

function compareRoutesForPreference(
  a: RouteResult,
  b: RouteResult,
  preference: RoutePreference,
): number {
  const keyA = makePriorityKey(
    preference,
    {
      durationSec: a.totalDurationSec,
      transferCount: a.interchangeCount + a.walkingTransferCount,
      walkDistanceM: a.totalWalkDistanceM,
      stopCount: a.totalStops,
      trackDistanceM: a.totalTrackDistanceM,
      separateTicketCount: a.separateTicketCount,
    },
    a.legs.length > 0 ? a.legs[a.legs.length - 1]!.toNodeId : a.destinationStationId,
  );
  const keyB = makePriorityKey(
    preference,
    {
      durationSec: b.totalDurationSec,
      transferCount: b.interchangeCount + b.walkingTransferCount,
      walkDistanceM: b.totalWalkDistanceM,
      stopCount: b.totalStops,
      trackDistanceM: b.totalTrackDistanceM,
      separateTicketCount: b.separateTicketCount,
    },
    b.legs.length > 0 ? b.legs[b.legs.length - 1]!.toNodeId : b.destinationStationId,
  );

  const cmp = comparePriorityKeys(keyA, keyB);
  if (cmp !== 0) return cmp;
  const sigA = corridorSignature(a);
  const sigB = corridorSignature(b);
  if (sigA < sigB) return -1;
  if (sigA > sigB) return 1;
  return 0;
}

/**
 * Finds the primary optimal route plus deduplicated, non-dominated alternatives
 * using Yen's K-shortest loopless paths with physical-station loop prevention.
 */
export function findRoutesWithAlternatives(
  graph: OfflineTransitGraph,
  request: AlternativeRouteRequest,
): RouteSearchResponse {
  const preference: RoutePreference = request.preference ?? 'FASTEST';
  const allowWalkingTransfers = request.allowWalkingTransfers ?? true;
  const allowOperatorChanges = request.allowOperatorChanges ?? true;
  const maxAlternatives = request.maxAlternatives ?? 3;
  const maxDurationRatio = request.maxDurationRatio ?? 1.5;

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
    const primary = buildRouteResult(
      graph,
      request.originStationId,
      request.destinationStationId,
      preference,
      [],
    );
    return {
      originStationId: request.originStationId,
      destinationStationId: request.destinationStationId,
      preference,
      primaryRoute: primary,
      alternatives: [],
      candidateCount: 0,
      prunedCount: 0,
      provenance: graph.metadata,
    };
  }

  const excludedLineIds =
    request.excludeLineIds && request.excludeLineIds.length > 0
      ? new Set(request.excludeLineIds)
      : undefined;

  const destNodeSet = new Set(destinationNodes);
  const firstFound = findRouteEdges(graph, {
    sourceNodeIds: originNodes,
    destinationNodeIds: destNodeSet,
    preference,
    allowWalkingTransfers,
    allowOperatorChanges,
    excludedLineIds,
  });

  if (!firstFound) {
    throw new NoRouteFoundError(
      `No route found from '${request.originStationId}' to '${request.destinationStationId}' under preference '${preference}'.`,
    );
  }

  const primaryRoute = buildRouteResult(
    graph,
    request.originStationId,
    request.destinationStationId,
    preference,
    firstFound.edges,
  );

  if (maxAlternatives <= 0) {
    return {
      originStationId: request.originStationId,
      destinationStationId: request.destinationStationId,
      preference,
      primaryRoute,
      alternatives: [],
      candidateCount: 0,
      prunedCount: 0,
      provenance: graph.metadata,
    };
  }

  const maxRawPaths = Math.max(maxAlternatives * 6, 12);
  const acceptedRaw: { readonly startNodeId: string; readonly edges: GraphEdgeRecord[] }[] = [
    firstFound,
  ];
  const seenEdgeKeys = new Set<string>([
    firstFound.edges.map((e) => e.edgeId).join(','),
  ]);

  interface HeapCandidate {
    readonly priority: PriorityKey;
    readonly edgeKey: string;
    readonly startNodeId: string;
    readonly edges: GraphEdgeRecord[];
  }

  const candidateHeap = new MinHeap<HeapCandidate>((a, b) => {
    const cmp = comparePriorityKeys(a.priority, b.priority);
    if (cmp !== 0) return cmp;
    if (a.edgeKey < b.edgeKey) return -1;
    if (a.edgeKey > b.edgeKey) return 1;
    return 0;
  });

  while (acceptedRaw.length < maxRawPaths) {
    const prev = acceptedRaw[acceptedRaw.length - 1]!;

    for (let spurIdx = 0; spurIdx < prev.edges.length; spurIdx += 1) {
      const rootEdges = prev.edges.slice(0, spurIdx);
      const rootKey = rootEdges.map((e) => e.edgeId).join(',');

      const blockedEdges = new Set<string>();
      let spurSources: readonly string[];
      let excludedNodes: Set<string>;
      let excludedStations: Set<string>;
      let rootMetrics: PathMetrics;

      if (spurIdx === 0) {
        for (const existing of acceptedRaw) {
          if (existing.edges.length > 0) {
            blockedEdges.add(existing.edges[0]!.edgeId);
          }
        }
        spurSources = originNodes;
        excludedNodes = new Set<string>();
        excludedStations = new Set<string>();
        rootMetrics = ZERO_METRICS;
      } else {
        const spurNodeId = rootEdges[rootEdges.length - 1]!.toNodeId;
        const spurStationId = graph.nodes.get(spurNodeId)!.stationId;

        for (const existing of acceptedRaw) {
          if (
            existing.edges.length > spurIdx &&
            existing.edges
              .slice(0, spurIdx)
              .map((e) => e.edgeId)
              .join(',') === rootKey
          ) {
            blockedEdges.add(existing.edges[spurIdx]!.edgeId);
          }
        }

        const rootNodeIds = [
          prev.startNodeId,
          ...rootEdges.slice(0, -1).map((e) => e.toNodeId),
        ];
        excludedNodes = new Set<string>(rootNodeIds);
        excludedStations = new Set<string>();
        for (const nid of rootNodeIds) {
          const sid = graph.nodes.get(nid)!.stationId;
          if (sid !== spurStationId) {
            excludedStations.add(sid);
          }
        }
        spurSources = [spurNodeId];
        rootMetrics = computePathMetrics(rootEdges);
      }

      const spurFound = findRouteEdges(graph, {
        sourceNodeIds: spurSources,
        destinationNodeIds: destNodeSet,
        preference,
        allowWalkingTransfers,
        allowOperatorChanges,
        excludedLineIds,
        excludedEdgeIds: blockedEdges,
        excludedNodeIds: excludedNodes,
        excludedStationIds: excludedStations,
        initialMetrics: rootMetrics,
        throwOnSkippedUnpopulated: false,
      });

      if (!spurFound) continue;

      const totalEdges = [...rootEdges, ...spurFound.edges];
      if (totalEdges.length === 0) continue;

      const edgeKey = totalEdges.map((e) => e.edgeId).join(',');
      if (seenEdgeKeys.has(edgeKey)) continue;
      if (hasPhysicalStationLoop(graph, totalEdges)) continue;

      seenEdgeKeys.add(edgeKey);
      const totalMetrics = computePathMetrics(totalEdges);
      const endNodeId = totalEdges[totalEdges.length - 1]!.toNodeId;
      const totalStart = spurIdx > 0 ? prev.startNodeId : spurFound.startNodeId;
      const priority = makePriorityKey(preference, totalMetrics, endNodeId);

      candidateHeap.push({
        priority,
        edgeKey,
        startNodeId: totalStart,
        edges: totalEdges,
      });
    }

    const nextCandidate = candidateHeap.pop();
    if (!nextCandidate) break;
    acceptedRaw.push({
      startNodeId: nextCandidate.startNodeId,
      edges: nextCandidate.edges,
    });
  }

  const rawCandidates = acceptedRaw
    .slice(1)
    .map((entry) =>
      buildRouteResult(
        graph,
        request.originStationId,
        request.destinationStationId,
        preference,
        entry.edges,
      ),
    );

  const maxAllowedDuration = primaryRoute.totalDurationSec * maxDurationRatio;
  const acceptedRoutes: RouteResult[] = [primaryRoute];
  const seenCorridors = new Set<string>([corridorSignature(primaryRoute)]);
  const alternatives: RouteResult[] = [];
  let prunedCount = 0;

  for (const candidate of rawCandidates) {
    const sig = corridorSignature(candidate);
    if (seenCorridors.has(sig)) {
      prunedCount += 1;
      continue;
    }
    if (candidate.totalDurationSec > maxAllowedDuration) {
      prunedCount += 1;
      continue;
    }
    if (acceptedRoutes.some((ref) => isStrictlyDominated(candidate, ref))) {
      prunedCount += 1;
      continue;
    }

    seenCorridors.add(sig);
    acceptedRoutes.push(candidate);
    alternatives.push(candidate);
    if (alternatives.length >= maxAlternatives) {
      break;
    }
  }

  alternatives.sort((a, b) => compareRoutesForPreference(a, b, preference));

  return {
    originStationId: request.originStationId,
    destinationStationId: request.destinationStationId,
    preference,
    primaryRoute,
    alternatives,
    candidateCount: rawCandidates.length,
    prunedCount,
    provenance: graph.metadata,
  };
}
