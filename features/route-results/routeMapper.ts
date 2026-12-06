import type { MetroLineTokenId } from '@/constants/metroLines';
import { formatPaiseForDisplay } from '@/services/fares/engine';
import type { FareCalculationResult } from '@/services/fares/types';
import type { RoutePreference, RouteResult } from '@/services/routing/types';
import type { OfflineTransitGraph } from '@/services/storage/types';
import type {
  RouteOptionViewModel,
  RoutePreferenceId,
  RouteTimelineStep,
} from '@/types/transit';

export function toEnginePreference(id: RoutePreferenceId): RoutePreference {
  switch (id) {
    case 'fastest':
      return 'FASTEST';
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
  const candidate = `${lineCode ?? ''} ${lineId ?? ''}`.toLowerCase();
  if (candidate.includes('red')) return 'red';
  if (candidate.includes('yellow')) return 'yellow';
  if (candidate.includes('blue')) return 'blue';
  if (candidate.includes('green')) return 'green';
  if (candidate.includes('violet')) return 'violet';
  if (candidate.includes('pink')) return 'pink';
  if (candidate.includes('magenta')) return 'magenta';
  if (candidate.includes('orange') || candidate.includes('airport')) return 'orange';
  if (candidate.includes('aqua')) return 'aqua';
  return 'grey';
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

function formatFareLabel(fare: FareCalculationResult): string {
  if (fare.status === 'CALCULATED' && fare.totalFarePaise !== null) {
    return formatPaiseForDisplay(fare.totalFarePaise, fare.currency);
  }
  if (fare.status === 'PARTIAL') {
    return 'Partial fare';
  }
  return 'Fare unavailable';
}

function formatLineDisplayName(lineCode: string | null, lineId: string | null): string {
  if (lineCode && lineCode.trim().length > 0) {
    const clean = lineCode.trim();
    return clean.toLowerCase().includes('line') ? clean : `${clean} Line`;
  }
  return lineId ?? 'Transit Line';
}

export function mapRouteResultToViewModel(
  route: RouteResult,
  fare: FareCalculationResult,
  graph: OfflineTransitGraph,
  routeIndex: number,
): RouteOptionViewModel {
  const originStation = graph.stations.get(route.originStationId);
  const destinationStation = graph.stations.get(route.destinationStationId);
  const originLabel = originStation?.stationName ?? route.originStationId;
  const destinationLabel =
    destinationStation?.stationName ?? route.destinationStationId;

  const steps: RouteTimelineStep[] = route.legs.map((leg, idx) => {
    if (leg.legType === 'TRACK') {
      return {
        type: 'line',
        id: `seg-${routeIndex}-${idx}-${leg.fromNodeId}-${leg.toNodeId}`,
        lineId: resolveMetroLineToken(leg.lineCode, leg.lineId),
        lineName: formatLineDisplayName(leg.lineCode, leg.lineId),
        directionLabel: `Towards ${leg.toStationName}`,
        fromStation: leg.fromStationName,
        toStation: leg.toStationName,
        stopsLabel: formatStopsLabel(leg.stopCount),
      };
    }

    const walkMin = Math.max(1, Math.round(leg.durationSec / 60));
    const walkMeters = Math.round(leg.walkDistanceM);
    const walkTypeNote =
      leg.legType === 'WALK'
        ? `Walk to ${leg.toStationName} (~${walkMin} min, ${walkMeters} m)`
        : `Interchange (~${walkMin} min walk, ${walkMeters} m)`;
    const ticketSuffix =
      leg.requiresNewTicket === true || leg.isPaidArea === false
        ? ' • Separate ticket'
        : '';

    return {
      type: 'interchange',
      id: `xfer-${routeIndex}-${idx}-${leg.fromNodeId}-${leg.toNodeId}`,
      stationName:
        leg.legType === 'WALK'
          ? `${leg.fromStationName} → ${leg.toStationName}`
          : leg.fromStationName,
      walkNote: `${walkTypeNote}${ticketSuffix}`,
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

  return {
    id: `offline-route-${routeIndex}-${route.preference}`,
    isDevelopmentSample: false,
    verificationBadgeLabel,
    originLabel,
    destinationLabel,
    durationLabel: formatDurationMinutes(route.totalDurationSec),
    fareLabel: formatFareLabel(fare),
    stopsLabel: formatStopsLabel(route.totalStops),
    changesLabel: formatChangesLabel(totalChanges),
    alternativeSummaryDescriptor,
    steps,
  };
}
