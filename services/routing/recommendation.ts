import { calculateRouteFare } from '../fares/engine';
import type { FareCalculationResult } from '../fares/types';
import type {
  BoardingNodeRecord,
  DayType,
  FareRuleRecord,
  OfflineTransitGraph,
  PaymentMethod,
} from '../storage/types';
import { corridorSignature, findRoutesWithAlternatives } from './alternatives';
import { comparePriorityKeys, findRoute, makePriorityKey } from './engine';
import {
  RoutingError,
  type RouteLeg,
  type RoutePreference,
  type RouteResult,
} from './types';

export type SmartSortMode = 'SMART' | RoutePreference;

export type RouteHighlightTag =
  | 'Recommended'
  | 'Fastest'
  | 'Cheapest'
  | 'Fewest Changes'
  | 'Least Walk';

export interface EvaluatedRouteOption {
  readonly route: RouteResult;
  readonly fare: FareCalculationResult;
  readonly corridorKey: string;
  readonly smartUtilityCost: number;
  readonly isSmartRecommended: boolean;
  readonly recommendationReason: string | null;
  readonly tags: readonly RouteHighlightTag[];
}

export interface EvaluateSmartRoutesOptions {
  readonly originStationId: string;
  readonly destinationStationId: string;
  readonly travelDateIso: string;
  readonly dayType: DayType;
  readonly paymentMethod: PaymentMethod;
  readonly excludeLineIds?: readonly string[];
  readonly maxAlternatives?: number;
}

/**
 * Resolves the true corridor terminal headsign ("Towards <Terminal Station>")
 * by comparing `sequenceOrder` of the boarding and alighting nodes along `leg.lineId`.
 * Falls back to `Towards <alighting station>` when corridor ordering is absent
 * (e.g. single-edge synthetic fixtures).
 */
export function resolveLegTerminalDirection(
  graph: OfflineTransitGraph,
  leg: RouteLeg,
): string {
  if (leg.legType !== 'TRACK' || !leg.lineId) {
    return `Towards ${leg.toStationName}`;
  }

  const fromNode = graph.nodes.get(leg.fromNodeId);
  const toNode = graph.nodes.get(leg.toNodeId);
  if (
    !fromNode ||
    !toNode ||
    fromNode.sequenceOrder <= 0 ||
    toNode.sequenceOrder <= 0 ||
    fromNode.sequenceOrder === toNode.sequenceOrder
  ) {
    return `Towards ${leg.toStationName}`;
  }

  const lineNodes: BoardingNodeRecord[] = [];
  for (const node of graph.nodes.values()) {
    if (node.lineId === leg.lineId && node.sequenceOrder > 0) {
      lineNodes.push(node);
    }
  }
  if (lineNodes.length < 2) {
    return `Towards ${leg.toStationName}`;
  }

  const ascending = toNode.sequenceOrder > fromNode.sequenceOrder;
  lineNodes.sort((a, b) => {
    if (a.sequenceOrder !== b.sequenceOrder) {
      return ascending
        ? b.sequenceOrder - a.sequenceOrder
        : a.sequenceOrder - b.sequenceOrder;
    }
    return a.nodeId < b.nodeId ? -1 : a.nodeId > b.nodeId ? 1 : 0;
  });

  const terminalNode = lineNodes[0]!;
  const terminalName =
    graph.stations.get(terminalNode.stationId)?.stationName ?? leg.toStationName;
  return `Towards ${terminalName}`;
}

function totalTransfers(route: RouteResult): number {
  return route.interchangeCount + route.walkingTransferCount;
}

/**
 * Returns the single operator id when the whole journey is one standard
 * ticket (no separate-ticket corridor such as Airport Express, every TRACK
 * leg on the same operator); otherwise `null`.
 */
export function singleTicketOperatorId(route: RouteResult): string | null {
  if (route.separateTicketCount > 0) return null;
  let operatorId: string | null = null;
  for (const leg of route.legs) {
    if (leg.legType !== 'TRACK') continue;
    if (!leg.operatorId) return null;
    if (operatorId === null) {
      operatorId = leg.operatorId;
    } else if (operatorId !== leg.operatorId) {
      return null;
    }
  }
  return operatorId;
}

/** True when at least two calculated fares in the pool differ. */
function faresDiffer(
  pool: readonly { readonly fare: FareCalculationResult }[],
): boolean {
  let seen: bigint | null = null;
  for (const item of pool) {
    if (item.fare.status !== 'CALCULATED' || item.fare.totalFarePaise === null) {
      continue;
    }
    if (seen === null) {
      seen = item.fare.totalFarePaise;
    } else if (seen !== item.fare.totalFarePaise) {
      return true;
    }
  }
  return false;
}

function compareCheapestPair(
  a: { readonly route: RouteResult; readonly fare: FareCalculationResult },
  b: { readonly route: RouteResult; readonly fare: FareCalculationResult },
): number {
  const aCalc = a.fare.status === 'CALCULATED' && a.fare.totalFarePaise !== null;
  const bCalc = b.fare.status === 'CALCULATED' && b.fare.totalFarePaise !== null;
  if (aCalc !== bCalc) {
    return aCalc ? -1 : 1;
  }
  if (aCalc && bCalc) {
    if (a.fare.totalFarePaise! < b.fare.totalFarePaise!) return -1;
    if (a.fare.totalFarePaise! > b.fare.totalFarePaise!) return 1;
  }
  if (a.route.separateTicketCount !== b.route.separateTicketCount) {
    return a.route.separateTicketCount - b.route.separateTicketCount;
  }
  if (a.route.totalTrackDistanceM !== b.route.totalTrackDistanceM) {
    return a.route.totalTrackDistanceM - b.route.totalTrackDistanceM;
  }
  return a.route.totalDurationSec - b.route.totalDurationSec;
}

function buildRecommendationReason(
  winner: RouteResult,
  winnerFare: FareCalculationResult,
  pool: readonly {
    readonly route: RouteResult;
    readonly fare: FareCalculationResult;
    readonly corridorKey: string;
  }[],
  fastestKey: string,
  cheapestKey: string,
  fewestChangesKey: string,
  hasFareDifference: boolean,
): string {
  const winnerKey = corridorSignature(winner);
  const transfers = totalTransfers(winner);

  if (pool.length <= 1) {
    return transfers === 0
      ? 'Direct optimal metro route'
      : 'Best available metro connection';
  }

  if (winnerKey === fastestKey && winnerKey === fewestChangesKey) {
    return 'Fastest route with fewest transfers';
  }
  if (hasFareDifference && winnerKey === fastestKey && winnerKey === cheapestKey) {
    return 'Fastest & lowest-fare option';
  }

  const fastestEntry = pool.find((p) => p.corridorKey === fastestKey);
  if (fastestEntry && transfers < totalTransfers(fastestEntry.route)) {
    return 'Avoids extra transfer for a smoother ride';
  }

  if (
    fastestEntry &&
    winnerFare.status === 'CALCULATED' &&
    fastestEntry.fare.status === 'CALCULATED' &&
    winnerFare.totalFarePaise !== null &&
    fastestEntry.fare.totalFarePaise !== null &&
    winnerFare.totalFarePaise < fastestEntry.fare.totalFarePaise
  ) {
    return 'Best balance of lower fare and travel time';
  }

  return 'Best overall balance of time, transfers & walk';
}

/**
 * Evaluates a unified, deduplicated pool of candidate routes across FASTEST,
 * CHEAPEST, FEWEST_CHANGES, and LEAST_WALK probes, attaches exact fare results,
 * winner tags, and deterministic Smart Route Recommendation scoring.
 */
export function evaluateSmartRoutes(
  graph: OfflineTransitGraph,
  fareRules: readonly FareRuleRecord[],
  options: EvaluateSmartRoutesOptions,
): readonly EvaluatedRouteOption[] {
  const searchResponse = findRoutesWithAlternatives(graph, {
    originStationId: options.originStationId,
    destinationStationId: options.destinationStationId,
    preference: 'FASTEST',
    maxAlternatives: options.maxAlternatives ?? 3,
    excludeLineIds: options.excludeLineIds,
  });

  const poolMap = new Map<string, RouteResult>();
  const addRoute = (route: RouteResult) => {
    const key = corridorSignature(route);
    if (!poolMap.has(key)) {
      poolMap.set(key, route);
    }
  };

  addRoute(searchResponse.primaryRoute);
  for (const alt of searchResponse.alternatives) {
    addRoute(alt);
  }

  // The CHEAPEST probe (fewest separate tickets, then shortest track distance)
  // doubles as the official fare-basis path: DMRC charges a single-ticket
  // journey by the shortest route between origin and destination, regardless
  // of the corridor the commuter actually rides.
  let fareBasisRoute: RouteResult | null = null;
  const extraProbes: readonly RoutePreference[] = [
    'CHEAPEST',
    'FEWEST_CHANGES',
    'LEAST_WALK',
  ];
  for (const pref of extraProbes) {
    try {
      const probed = findRoute(graph, {
        originStationId: options.originStationId,
        destinationStationId: options.destinationStationId,
        preference: pref,
        excludeLineIds: options.excludeLineIds,
      });
      addRoute(probed);
      if (pref === 'CHEAPEST') {
        fareBasisRoute = probed;
      }
    } catch (error: unknown) {
      if (!(error instanceof RoutingError)) {
        throw error;
      }
    }
  }

  const fareRequestFor = (route: RouteResult) => ({
    route,
    travelDateIso: options.travelDateIso,
    dayType: options.dayType,
    paymentMethod: options.paymentMethod,
  });

  const basisOperatorId = fareBasisRoute
    ? singleTicketOperatorId(fareBasisRoute)
    : null;
  const basisFare =
    fareBasisRoute && basisOperatorId !== null
      ? calculateRouteFare(fareRules, fareRequestFor(fareBasisRoute))
      : null;

  const withFares = [...poolMap.entries()].map(([corridorKey, route]) => {
    const fare =
      basisFare !== null &&
      basisFare.status === 'CALCULATED' &&
      singleTicketOperatorId(route) === basisOperatorId
        ? basisFare
        : calculateRouteFare(fareRules, fareRequestFor(route));
    return { corridorKey, route, fare };
  });

  if (withFares.length === 0) {
    return [];
  }

  const fastestWinner = [...withFares].sort((a, b) => {
    if (a.route.totalDurationSec !== b.route.totalDurationSec) {
      return a.route.totalDurationSec - b.route.totalDurationSec;
    }
    return totalTransfers(a.route) - totalTransfers(b.route);
  })[0]!;

  const cheapestWinner = [...withFares].sort(compareCheapestPair)[0]!;

  const fewestChangesWinner = [...withFares].sort((a, b) => {
    const diff = totalTransfers(a.route) - totalTransfers(b.route);
    if (diff !== 0) return diff;
    return a.route.totalDurationSec - b.route.totalDurationSec;
  })[0]!;

  const leastWalkWinner = [...withFares].sort((a, b) => {
    if (a.route.totalWalkDistanceM !== b.route.totalWalkDistanceM) {
      return a.route.totalWalkDistanceM - b.route.totalWalkDistanceM;
    }
    return a.route.totalDurationSec - b.route.totalDurationSec;
  })[0]!;

  let minFarePaise: bigint | null = null;
  for (const item of withFares) {
    if (item.fare.status === 'CALCULATED' && item.fare.totalFarePaise !== null) {
      if (minFarePaise === null || item.fare.totalFarePaise < minFarePaise) {
        minFarePaise = item.fare.totalFarePaise;
      }
    }
  }

  const scored = withFares.map((item) => {
    const { route, fare } = item;
    let farePenaltySec = 0;
    if (
      fare.status === 'CALCULATED' &&
      fare.totalFarePaise !== null &&
      minFarePaise !== null
    ) {
      const extraInr = Number((fare.totalFarePaise - minFarePaise) / 100n);
      farePenaltySec = Math.max(0, extraInr) * 18;
    } else if (route.separateTicketCount > 0) {
      farePenaltySec = route.separateTicketCount * 180;
    }

    const smartUtilityCost =
      route.totalDurationSec +
      route.interchangeCount * 240 +
      route.walkingTransferCount * 360 +
      route.totalWalkDistanceM * 0.8 +
      route.separateTicketCount * 420 +
      farePenaltySec;

    return {
      ...item,
      smartUtilityCost,
    };
  });

  let smartWinner = scored[0]!;
  for (const item of scored) {
    if (item.smartUtilityCost < smartWinner.smartUtilityCost) {
      smartWinner = item;
    } else if (
      item.smartUtilityCost === smartWinner.smartUtilityCost &&
      item.corridorKey < smartWinner.corridorKey
    ) {
      smartWinner = item;
    }
  }

  const showCheapestTag = faresDiffer(withFares);

  const reason = buildRecommendationReason(
    smartWinner.route,
    smartWinner.fare,
    withFares,
    fastestWinner.corridorKey,
    cheapestWinner.corridorKey,
    fewestChangesWinner.corridorKey,
    showCheapestTag,
  );

  return scored.map((item) => {
    const isSmartRecommended = item.corridorKey === smartWinner.corridorKey;
    const tags: RouteHighlightTag[] = [];
    if (isSmartRecommended) tags.push('Recommended');
    if (item.corridorKey === fastestWinner.corridorKey) tags.push('Fastest');
    if (showCheapestTag && item.corridorKey === cheapestWinner.corridorKey) {
      tags.push('Cheapest');
    }
    if (item.corridorKey === fewestChangesWinner.corridorKey) {
      tags.push('Fewest Changes');
    }
    if (item.corridorKey === leastWalkWinner.corridorKey) {
      tags.push('Least Walk');
    }

    return {
      route: item.route,
      fare: item.fare,
      corridorKey: item.corridorKey,
      smartUtilityCost: item.smartUtilityCost,
      isSmartRecommended,
      recommendationReason: isSmartRecommended ? reason : null,
      tags,
    };
  });
}

export function sortEvaluatedRoutes(
  evaluated: readonly EvaluatedRouteOption[],
  mode: SmartSortMode,
): readonly EvaluatedRouteOption[] {
  const copy = [...evaluated];

  if (mode === 'SMART') {
    return copy.sort((a, b) => {
      if (a.isSmartRecommended !== b.isSmartRecommended) {
        return a.isSmartRecommended ? -1 : 1;
      }
      if (a.smartUtilityCost !== b.smartUtilityCost) {
        return a.smartUtilityCost - b.smartUtilityCost;
      }
      return a.corridorKey < b.corridorKey
        ? -1
        : a.corridorKey > b.corridorKey
          ? 1
          : 0;
    });
  }

  if (mode === 'CHEAPEST') {
    return copy.sort(compareCheapestPair);
  }

  return copy.sort((a, b) => {
    const keyA = makePriorityKey(
      mode,
      {
        durationSec: a.route.totalDurationSec,
        transferCount: totalTransfers(a.route),
        walkDistanceM: a.route.totalWalkDistanceM,
        stopCount: a.route.totalStops,
        trackDistanceM: a.route.totalTrackDistanceM,
        separateTicketCount: a.route.separateTicketCount,
      },
      a.corridorKey,
    );
    const keyB = makePriorityKey(
      mode,
      {
        durationSec: b.route.totalDurationSec,
        transferCount: totalTransfers(b.route),
        walkDistanceM: b.route.totalWalkDistanceM,
        stopCount: b.route.totalStops,
        trackDistanceM: b.route.totalTrackDistanceM,
        separateTicketCount: b.route.separateTicketCount,
      },
      b.corridorKey,
    );
    return comparePriorityKeys(keyA, keyB);
  });
}
