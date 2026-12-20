import {
  resolveMetroLineTokenId,
  type MetroLineTokenId,
} from '@/constants/metroLines';
import { formatPaiseForDisplay } from '@/services/fares/engine';
import type { FareCalculationResult } from '@/services/fares/types';
import {
  resolveLegTerminalDirection,
  type EvaluatedRouteOption,
  type SmartSortMode,
} from '@/services/routing/recommendation';
import type { RoutePreference, RouteResult } from '@/services/routing/types';
import {
  formatActionFirstTransfer,
  formatLegDurationMinutes,
} from '@/services/routing/routePresentation';
import { resolveBoardingPlatform } from '@/services/stations/platformResolver';
import { formatMetroLineName } from '@/services/stations/textFormatters';
import { formatStationScheduledFrequency } from '@/services/stations/timeFormatter';
import type {
  OfflineTransitGraph,
  StationPlatformRecord,
  StationTimingRecord,
} from '@/services/storage/types';
import type {
  RouteOptionViewModel,
  RoutePreferenceId,
  RouteTimelineStep,
} from '@/types/transit';

export function toSmartSortMode(id: RoutePreferenceId): SmartSortMode {
  switch (id) {
    case 'smart':
      return 'SMART';
    case 'fastest':
      return 'FASTEST';
    case 'cheapest':
      return 'CHEAPEST';
    case 'fewest_changes':
      return 'FEWEST_CHANGES';
    case 'least_walk':
      return 'LEAST_WALK';
  }
}

export function toEnginePreference(id: RoutePreferenceId): RoutePreference {
  switch (id) {
    case 'smart':
    case 'fastest':
      return 'FASTEST';
    case 'cheapest':
      return 'CHEAPEST';
    case 'fewest_changes':
      return 'FEWEST_CHANGES';
    case 'least_walk':
      return 'LEAST_WALK';
  }
}

export function resolveMetroLineToken(
  lineCode: string | null,
  lineId: string | null,
): MetroLineTokenId {
  return resolveMetroLineTokenId(lineCode, lineId);
}

function formatDurationMinutes(durationSec: number): string {
  const minutes = Math.max(1, Math.round(durationSec / 60));
  return `${minutes} min`;
}

function formatStopsLabel(stopCount: number): string {
  return stopCount === 1 ? '1 stop' : `${stopCount} stops`;
}

function formatChangesLabel(totalChanges: number): string {
  if (totalChanges === 0) return '0 changes';
  return totalChanges === 1 ? '1 change' : `${totalChanges} changes`;
}

function formatOperatorDisplayName(
  operatorId: string,
  lineIds: readonly string[],
): string {
  if (operatorId === 'RAPID_METRO') return 'Rapid Metro';
  if (operatorId === 'NMRC') return 'NMRC Aqua';
  if (
    operatorId === 'DMRC' &&
    lineIds.some((lid) => lid === 'DMRC_AIRPORT' || lid === 'DMRC_ORANGE')
  ) {
    return 'Airport Express';
  }
  return operatorId;
}

function formatFareLabel(fare: FareCalculationResult): string {
  if (fare.status === 'CALCULATED' && fare.totalFarePaise !== null) {
    return formatPaiseForDisplay(fare.totalFarePaise, fare.currency);
  }
  if (fare.status === 'PARTIAL') {
    return 'Partial fare';
  }
  return 'Fare unavailable';
}

function formatFareBreakdownLabel(fare: FareCalculationResult): string | null {
  if (fare.segments.length <= 1) {
    return null;
  }
  const parts = fare.segments.map((seg) => {
    const opName = formatOperatorDisplayName(seg.operatorId, seg.lineIds);
    if (seg.status === 'CALCULATED' && seg.finalFarePaise !== null) {
      return `${opName} ${formatPaiseForDisplay(seg.finalFarePaise, seg.currency)}`;
    }
    return `${opName} unavailable`;
  });
  return parts.join(' + ');
}

export interface RouteMapperMeta {
  readonly isSmartRecommended?: boolean;
  readonly recommendationReason?: string | null;
  readonly highlightTags?: readonly string[];
  readonly stableKey?: string;
  readonly platforms?: readonly StationPlatformRecord[];
  readonly timings?: readonly StationTimingRecord[];
  readonly now?: Date;
}

export function mapRouteResultToViewModel(
  route: RouteResult,
  fare: FareCalculationResult,
  graph: OfflineTransitGraph,
  routeIndex: number,
  meta?: RouteMapperMeta,
): RouteOptionViewModel {
  const originStation = graph.stations.get(route.originStationId);
  const destinationStation = graph.stations.get(route.destinationStationId);
  const originLabel = originStation?.stationName ?? route.originStationId;
  const destinationLabel =
    destinationStation?.stationName ?? route.destinationStationId;
  const platforms = meta?.platforms ?? [];
  const timings = meta?.timings ?? [];
  const now = meta?.now ?? new Date();

  const lineRibbonIds: MetroLineTokenId[] = [];
  const steps: RouteTimelineStep[] = route.legs.map((leg, idx) => {
    if (leg.legType === 'TRACK') {
      const tokenId = resolveMetroLineToken(leg.lineCode, leg.lineId);
      if (
        lineRibbonIds.length === 0 ||
        lineRibbonIds[lineRibbonIds.length - 1] !== tokenId
      ) {
        lineRibbonIds.push(tokenId);
      }

      const intermediateStations = leg.intermediateStationIds.map(
        (stationId) => graph.stations.get(stationId)?.stationName ?? stationId,
      );
      const directionLabel = resolveLegTerminalDirection(graph, leg);
      const platform = resolveBoardingPlatform(
        platforms,
        leg.fromStationId,
        leg.lineId,
        directionLabel,
      );
      const stationTimings = timings.filter(
        (t) => t.stationId === leg.fromStationId,
      );
      const frequencyLabel = formatStationScheduledFrequency(stationTimings, now, {
        lineId: leg.lineId,
        includeNow: true,
        outsidePrefix: 'First train',
      });

      return {
        type: 'line',
        id: `seg-${routeIndex}-${idx}-${leg.fromNodeId}-${leg.toNodeId}`,
        lineId: tokenId,
        lineName: formatMetroLineName(leg.lineCode, leg.lineId),
        directionLabel,
        platformLabel: platform?.platformLabel ?? null,
        fromStation: leg.fromStationName,
        toStation: leg.toStationName,
        stopsLabel: formatStopsLabel(leg.stopCount),
        durationLabel: formatLegDurationMinutes(leg.durationSec),
        frequencyLabel,
        intermediateStations,
      };
    }

    const walkMin = Math.max(1, Math.round(leg.durationSec / 60));
    const walkMeters = Math.round(leg.walkDistanceM);
    const requiresSeparateTicket =
      leg.requiresNewTicket === true || leg.isPaidArea === false;

    const followingTrack = route.legs
      .slice(idx + 1)
      .find((candidate) => candidate.legType === 'TRACK');
    let nextLineName: string | null = null;
    let nextPlatformLabel: string | null = null;
    let transferDetail: string | null = null;
    if (followingTrack) {
      nextLineName = formatMetroLineName(
        followingTrack.lineCode,
        followingTrack.lineId,
      );
      const nextDirection = resolveLegTerminalDirection(graph, followingTrack);
      const nextPlatform = resolveBoardingPlatform(
        platforms,
        followingTrack.fromStationId,
        followingTrack.lineId,
        nextDirection,
      );
      if (nextPlatform && nextPlatform.verificationStatus === 'verified') {
        nextPlatformLabel = nextPlatform.platformLabel;
        transferDetail = `Switch to ${nextLineName} · ${nextPlatform.platformLabel} · ${nextDirection}`;
      }
    }

    const actionFirst = formatActionFirstTransfer({
      isWalkTransfer: leg.legType === 'WALK',
      fromStationName: leg.fromStationName,
      toStationName: leg.toStationName,
      nextLineName,
      nextPlatformLabel,
      walkMinutes: walkMin,
      walkMeters,
      requiresSeparateTicket,
    });

    return {
      type: 'interchange',
      id: `xfer-${routeIndex}-${idx}-${leg.fromNodeId}-${leg.toNodeId}`,
      stationName:
        leg.legType === 'WALK'
          ? `${leg.fromStationName} → ${leg.toStationName}`
          : leg.fromStationName,
      walkNote: actionFirst.secondaryDetail,
      transferDetail,
      primaryAction: actionFirst.primaryAction,
      secondaryDetail: actionFirst.secondaryDetail,
    };
  });

  const totalChanges = route.interchangeCount + route.walkingTransferCount;
  const transferStations = route.legs
    .filter((leg) => leg.legType === 'INTERCHANGE' || leg.legType === 'WALK')
    .map((leg) => leg.fromStationName);

  const alternativeSummaryDescriptor =
    totalChanges === 0
      ? `Direct • ${formatStopsLabel(route.totalStops)}`
      : transferStations.length > 0
        ? `Via ${transferStations[0]} • ${formatChangesLabel(totalChanges)}`
        : formatChangesLabel(totalChanges);

  const verificationBadgeLabel =
    route.provenance.verificationStatus !== 'verified'
      ? 'Unverified / Dev Snapshot'
      : undefined;

  const walkDistanceLabel =
    route.totalWalkDistanceM > 0
      ? `${Math.round(route.totalWalkDistanceM)} m walk`
      : null;

  const includesNmrc = route.legs.some(
    (leg) => leg.operatorId === 'NMRC' || leg.lineId === 'NMRC_AQUA',
  );
  const fareBreakdownLabel = formatFareBreakdownLabel(fare);
  const fareOperatorNote = includesNmrc
    ? 'DMRC Smart Card is separate from NMRC QR / RuPay NCMC ticketing.'
    : null;

  return {
    id: meta?.stableKey ?? `offline-route-${routeIndex}-${route.preference}`,
    isDevelopmentSample: false,
    verificationBadgeLabel,
    originLabel,
    destinationLabel,
    durationLabel: formatDurationMinutes(route.totalDurationSec),
    fareLabel: formatFareLabel(fare),
    fareBreakdownLabel,
    fareOperatorNote,
    includesNmrc,
    stopsLabel: formatStopsLabel(route.totalStops),
    changesLabel: formatChangesLabel(totalChanges),
    walkDistanceLabel,
    lineRibbonIds,
    isRecommended: meta?.isSmartRecommended ?? false,
    recommendationReason: meta?.recommendationReason ?? null,
    highlightTags: meta?.highlightTags ?? [],
    alternativeSummaryDescriptor,
    steps,
  };
}

export function mapEvaluatedOptionToViewModel(
  evaluated: EvaluatedRouteOption,
  graph: OfflineTransitGraph,
  routeIndex: number,
  platforms: readonly StationPlatformRecord[] = [],
  timings: readonly StationTimingRecord[] = [],
): RouteOptionViewModel {
  return mapRouteResultToViewModel(
    evaluated.route,
    evaluated.fare,
    graph,
    routeIndex,
    {
      isSmartRecommended: evaluated.isSmartRecommended,
      recommendationReason: evaluated.recommendationReason,
      highlightTags: evaluated.tags,
      stableKey: `corridor::${evaluated.corridorKey}`,
      platforms,
      timings,
    },
  );
}
