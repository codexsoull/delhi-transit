/**
 * Pure TypeScript Live Journey Assistant state machine, GPS-estimated progress
 * matcher, and "Never Miss Your Stop" alert evaluator.
 *
 * Strictly distinguishes GPS-estimated proximity & manual stepping from
 * live train telemetry (no real-time train positions are fabricated).
 *
 * Kept free of React Native / Expo imports so it runs cleanly in Node.js CI.
 */

import {
  calculateHaversineDistanceMeters,
  type GeoCoordinates,
} from '../location/nearbyStations';
import { resolveLegTerminalDirection } from '../routing/recommendation';
import type { RouteLeg, RouteResult } from '../routing/types';
import { resolveBoardingPlatform } from '../stations/platformResolver';
import { formatMetroLineName } from '../stations/textFormatters';
import type {
  OfflineTransitGraph,
  StationPlatformRecord,
} from '../storage/types';

export type LiveCheckpointRole =
  | 'ORIGIN'
  | 'INTERMEDIATE'
  | 'INTERCHANGE'
  | 'DESTINATION';

export interface LiveTransferInstruction {
  readonly transferType: 'INTERCHANGE' | 'WALK';
  readonly toLineId: string;
  readonly toLineCode: string;
  readonly toDirectionLabel: string;
  readonly toPlatformLabel?: string | null;
  readonly walkDurationSec: number;
  readonly walkDistanceM: number;
  readonly requiresNewTicket: boolean;
}

export interface LiveJourneyCheckpoint {
  readonly index: number;
  readonly stationId: string;
  readonly stationName: string;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly lineId: string;
  readonly lineCode: string;
  readonly directionLabel: string;
  readonly platformLabel?: string | null;
  readonly role: LiveCheckpointRole;
  readonly cumulativeDurationSec: number;
  readonly transfer?: LiveTransferInstruction;
}

export interface LiveJourneyPlan {
  readonly originStationName: string;
  readonly destinationStationName: string;
  readonly totalStops: number;
  readonly totalDurationSec: number;
  readonly checkpoints: readonly LiveJourneyCheckpoint[];
}

export type GpsTrackingState =
  | 'GPS_LOCKED'
  | 'GPS_IN_TRANSIT'
  | 'WEAK_SIGNAL'
  | 'OFF_ROUTE';

export type StopProgressionPhase = 'EN_ROUTE' | 'APPROACHING' | 'ARRIVED';

export interface GpsProgressEvaluation {
  readonly nextIndex: number;
  readonly trackingState: GpsTrackingState;
  readonly progressionPhase: StopProgressionPhase;
  readonly approachingStationName: string | null;
  readonly nearestStationName: string | null;
  readonly nearestDistanceMeters: number | null;
  readonly distanceToNextMeters: number | null;
  readonly accuracyMeters: number | null;
  readonly isApproximateLocation: boolean;
  readonly advanced: boolean;
}

export interface TunnelFallbackEvaluation {
  readonly isTunnelFallbackActive: boolean;
  readonly estimatedIndex: number;
  readonly secondsSinceValidFix: number;
}

export type LiveGpsPillTone = 'green' | 'amber' | 'red';

export interface LiveGpsStatusPill {
  readonly tone: LiveGpsPillTone;
  readonly label: string;
  readonly showSettingsAction: boolean;
}

export type LiveAlertKind =
  | 'APPROACHING_INTERCHANGE'
  | 'AT_INTERCHANGE'
  | 'APPROACHING_DESTINATION'
  | 'ARRIVED_DESTINATION';

export interface LiveJourneyAlert {
  readonly key: string;
  readonly kind: LiveAlertKind;
  readonly title: string;
  readonly message: string;
}

interface MutableCheckpoint {
  stationId: string;
  stationName: string;
  latitude: number | null;
  longitude: number | null;
  lineId: string;
  lineCode: string;
  directionLabel: string;
  platformLabel?: string | null;
  role: LiveCheckpointRole;
  cumulativeDurationSec: number;
  transfer?: LiveTransferInstruction;
}

function getStationCoords(
  graph: OfflineTransitGraph,
  stationId: string,
): { readonly latitude: number | null; readonly longitude: number | null } {
  const stn = graph.stations.get(stationId);
  return {
    latitude: stn?.latitude ?? null,
    longitude: stn?.longitude ?? null,
  };
}

function getStationName(graph: OfflineTransitGraph, stationId: string): string {
  return graph.stations.get(stationId)?.stationName ?? stationId;
}

function nextTrackLeg(
  legs: readonly RouteLeg[],
  startIndex: number,
): RouteLeg | null {
  for (let i = startIndex; i < legs.length; i += 1) {
    if (legs[i]!.legType === 'TRACK') {
      return legs[i]!;
    }
  }
  return null;
}

/**
 * Expands a `RouteResult` into an ordered station-by-station checkpoint plan
 * without duplicating intra-station interchange nodes.
 */
export function buildLiveJourneyPlan(
  route: RouteResult,
  graph: OfflineTransitGraph,
  platforms: readonly StationPlatformRecord[] = [],
): LiveJourneyPlan {
  const checkpoints: MutableCheckpoint[] = [];
  let runningDurationSec = 0;

  for (let legIdx = 0; legIdx < route.legs.length; legIdx += 1) {
    const leg = route.legs[legIdx]!;

    if (leg.legType === 'TRACK') {
      const lineId = leg.lineId ?? 'UNKNOWN';
      const lineCode = leg.lineCode ?? lineId;
      const directionLabel = resolveLegTerminalDirection(graph, leg);
      const boardingPlatform = resolveBoardingPlatform(
        platforms,
        leg.fromStationId,
        lineId,
        directionLabel,
      );
      const platformLabel = boardingPlatform?.platformLabel ?? null;
      const stopCount = Math.max(1, leg.stopCount);
      const stepDurationSec = leg.durationSec / stopCount;

      const lastCheckpoint = checkpoints[checkpoints.length - 1];
      if (!lastCheckpoint || lastCheckpoint.stationId !== leg.fromStationId) {
        const fromCoords = getStationCoords(graph, leg.fromStationId);
        checkpoints.push({
          stationId: leg.fromStationId,
          stationName: getStationName(graph, leg.fromStationId),
          latitude: fromCoords.latitude,
          longitude: fromCoords.longitude,
          lineId,
          lineCode,
          directionLabel,
          platformLabel,
          role: 'INTERMEDIATE',
          cumulativeDurationSec: runningDurationSec,
        });
      } else if (!lastCheckpoint.platformLabel && platformLabel) {
        lastCheckpoint.platformLabel = platformLabel;
      }

      for (const interId of leg.intermediateStationIds) {
        runningDurationSec += stepDurationSec;
        const interCoords = getStationCoords(graph, interId);
        checkpoints.push({
          stationId: interId,
          stationName: getStationName(graph, interId),
          latitude: interCoords.latitude,
          longitude: interCoords.longitude,
          lineId,
          lineCode,
          directionLabel,
          platformLabel: null,
          role: 'INTERMEDIATE',
          cumulativeDurationSec: runningDurationSec,
        });
      }

      runningDurationSec += stepDurationSec;
      const toCoords = getStationCoords(graph, leg.toStationId);
      checkpoints.push({
        stationId: leg.toStationId,
        stationName: getStationName(graph, leg.toStationId),
        latitude: toCoords.latitude,
        longitude: toCoords.longitude,
        lineId,
        lineCode,
        directionLabel,
        platformLabel: null,
        role: 'INTERMEDIATE',
        cumulativeDurationSec: runningDurationSec,
      });
    } else {
      // INTERCHANGE or WALK transfer
      runningDurationSec += leg.durationSec;
      const followingTrack = nextTrackLeg(route.legs, legIdx + 1);
      const toLineId = followingTrack?.lineId ?? 'TRANSFER';
      const toLineCode = followingTrack?.lineCode ?? toLineId;
      const toDirectionLabel = followingTrack
        ? resolveLegTerminalDirection(graph, followingTrack)
        : `Towards ${leg.toStationName}`;
      const toPlatform = followingTrack
        ? resolveBoardingPlatform(
            platforms,
            followingTrack.fromStationId,
            followingTrack.lineId,
            toDirectionLabel,
          )
        : null;

      const transferInfo: LiveTransferInstruction = {
        transferType: leg.legType,
        toLineId,
        toLineCode,
        toDirectionLabel,
        toPlatformLabel: toPlatform?.platformLabel ?? null,
        walkDurationSec: leg.durationSec,
        walkDistanceM: leg.walkDistanceM,
        requiresNewTicket:
          leg.requiresNewTicket === true || leg.isPaidArea === false,
      };

      const prevCheckpoint = checkpoints[checkpoints.length - 1];
      if (prevCheckpoint && prevCheckpoint.stationId === leg.fromStationId) {
        prevCheckpoint.role = 'INTERCHANGE';
        prevCheckpoint.transfer = transferInfo;
      } else {
        const coords = getStationCoords(graph, leg.fromStationId);
        checkpoints.push({
          stationId: leg.fromStationId,
          stationName: getStationName(graph, leg.fromStationId),
          latitude: coords.latitude,
          longitude: coords.longitude,
          lineId: toLineId,
          lineCode: toLineCode,
          directionLabel: toDirectionLabel,
          platformLabel: transferInfo.toPlatformLabel,
          role: 'INTERCHANGE',
          cumulativeDurationSec: runningDurationSec - leg.durationSec,
          transfer: transferInfo,
        });
      }
    }
  }

  if (checkpoints.length === 0) {
    const originCoords = getStationCoords(graph, route.originStationId);
    checkpoints.push({
      stationId: route.originStationId,
      stationName: getStationName(graph, route.originStationId),
      latitude: originCoords.latitude,
      longitude: originCoords.longitude,
      lineId: 'ORIGIN',
      lineCode: 'Origin',
      directionLabel: '',
      role: 'DESTINATION',
      cumulativeDurationSec: 0,
    });
  } else {
    if (checkpoints.length > 1) {
      checkpoints[0]!.role = 'ORIGIN';
    }
    checkpoints[checkpoints.length - 1]!.role = 'DESTINATION';
  }

  const finalCheckpoints: LiveJourneyCheckpoint[] = checkpoints.map(
    (cp, index) => ({
      index,
      stationId: cp.stationId,
      stationName: cp.stationName,
      latitude: cp.latitude,
      longitude: cp.longitude,
      lineId: cp.lineId,
      lineCode: cp.lineCode,
      directionLabel: cp.directionLabel,
      platformLabel: cp.platformLabel ?? null,
      role: cp.role,
      cumulativeDurationSec: cp.cumulativeDurationSec,
      transfer: cp.transfer,
    }),
  );

  return {
    originStationName: getStationName(graph, route.originStationId),
    destinationStationName: getStationName(graph, route.destinationStationId),
    totalStops: route.totalStops,
    totalDurationSec: route.totalDurationSec,
    checkpoints: finalCheckpoints,
  };
}

export const MAX_ACCEPTABLE_GPS_ACCURACY_M = 100;
export const APPROACHING_RADIUS_M = 350;
export const ARRIVED_RADIUS_M = 120;
export const PROJECTION_LATERAL_TOLERANCE_M = 150;
export const PROJECTION_MAX_ACCURACY_M = 60;
export const MULTI_STOP_SKIP_MAX_ACCURACY_M = 50;
export const APPROXIMATE_LOCATION_THRESHOLD_M = 500;
export const TUNNEL_FALLBACK_TIMEOUT_MS = 20_000;
const CORRIDOR_MAX_DISTANCE_M = 1500;

function projectPointOntoSegmentMeters(
  prev: GeoCoordinates,
  next: GeoCoordinates,
  sample: GeoCoordinates,
): { readonly t: number; readonly lateralDistM: number } {
  const meanLatRad = (((prev.latitude + next.latitude) / 2) * Math.PI) / 180;
  const metersPerDegLat = 111_320;
  const metersPerDegLon = 111_320 * Math.cos(meanLatRad);

  const vx = (next.longitude - prev.longitude) * metersPerDegLon;
  const vy = (next.latitude - prev.latitude) * metersPerDegLat;
  const lenSq = vx * vx + vy * vy;
  if (lenSq < 1) {
    return { t: 0, lateralDistM: calculateHaversineDistanceMeters(next, sample) };
  }

  const px = (sample.longitude - prev.longitude) * metersPerDegLon;
  const py = (sample.latitude - prev.latitude) * metersPerDegLat;
  const t = (px * vx + py * vy) / lenSq;
  const projX = t * vx;
  const projY = t * vy;
  const lateralDistM = Math.hypot(px - projX, py - projY);
  return { t, lateralDistM };
}

/**
 * Evaluates a device GPS reading against the active journey checkpoints using
 * 3-state hysteresis (`EN_ROUTE` -> `APPROACHING` [121-350m] -> `ARRIVED` [<=120m]),
 * an accuracy gate (<= 100m), and strictly monotonic forward locking.
 */
export function evaluateGpsJourneyProgress(
  plan: LiveJourneyPlan,
  currentIndex: number,
  sample: {
    readonly coords: GeoCoordinates;
    readonly accuracyMeters: number | null;
  },
): GpsProgressEvaluation {
  const acc = sample.accuracyMeters;
  const validCoords =
    Number.isFinite(sample.coords.latitude) &&
    Number.isFinite(sample.coords.longitude);
  const isApprox =
    acc !== null && Number.isFinite(acc) && acc > APPROXIMATE_LOCATION_THRESHOLD_M;

  if (!validCoords || acc === null || !Number.isFinite(acc) || acc > MAX_ACCEPTABLE_GPS_ACCURACY_M) {
    return {
      nextIndex: currentIndex,
      trackingState: 'WEAK_SIGNAL',
      progressionPhase: 'EN_ROUTE',
      approachingStationName: null,
      nearestStationName: null,
      nearestDistanceMeters: null,
      distanceToNextMeters: null,
      accuracyMeters: acc !== null && Number.isFinite(acc) ? Math.round(acc) : null,
      isApproximateLocation: isApprox,
      advanced: false,
    };
  }

  let overallBestDist = Number.POSITIVE_INFINITY;
  let overallBestName: string | null = null;

  for (const cp of plan.checkpoints) {
    if (cp.latitude === null || cp.longitude === null) {
      continue;
    }
    const dist = calculateHaversineDistanceMeters(sample.coords, {
      latitude: cp.latitude,
      longitude: cp.longitude,
    });
    if (dist < overallBestDist) {
      overallBestDist = dist;
      overallBestName = cp.stationName;
    }
  }

  if (!Number.isFinite(overallBestDist)) {
    return {
      nextIndex: currentIndex,
      trackingState: 'OFF_ROUTE',
      progressionPhase: 'EN_ROUTE',
      approachingStationName: null,
      nearestStationName: null,
      nearestDistanceMeters: null,
      distanceToNextMeters: null,
      accuracyMeters: Math.round(acc),
      isApproximateLocation: false,
      advanced: false,
    };
  }

  const roundedOverall = Math.round(overallBestDist);
  const currentCp = plan.checkpoints[currentIndex];
  const nextCp = plan.checkpoints[currentIndex + 1];

  // Multi-stop skip ahead (>= 2 stops) permitted only with tight GPS accuracy <= 50m and <= 120m from station.
  if (acc <= MULTI_STOP_SKIP_MAX_ACCURACY_M) {
    let skipTargetIndex = -1;
    for (let idx = currentIndex + 2; idx < plan.checkpoints.length; idx += 1) {
      const candidate = plan.checkpoints[idx]!;
      if (candidate.latitude === null || candidate.longitude === null) {
        continue;
      }
      const distToSkip = calculateHaversineDistanceMeters(sample.coords, {
        latitude: candidate.latitude,
        longitude: candidate.longitude,
      });
      if (distToSkip <= ARRIVED_RADIUS_M) {
        skipTargetIndex = idx;
      }
    }
    if (skipTargetIndex > currentIndex) {
      return {
        nextIndex: skipTargetIndex,
        trackingState: 'GPS_LOCKED',
        progressionPhase: 'ARRIVED',
        approachingStationName: null,
        nearestStationName: overallBestName,
        nearestDistanceMeters: roundedOverall,
        distanceToNextMeters: roundedOverall,
        accuracyMeters: Math.round(acc),
        isApproximateLocation: false,
        advanced: true,
      };
    }
  }

  let distToNext: number | null = null;
  if (nextCp && nextCp.latitude !== null && nextCp.longitude !== null) {
    distToNext = calculateHaversineDistanceMeters(sample.coords, {
      latitude: nextCp.latitude,
      longitude: nextCp.longitude,
    });

    let passedViaProjection = false;
    if (
      acc <= PROJECTION_MAX_ACCURACY_M &&
      distToNext <= APPROACHING_RADIUS_M &&
      currentCp &&
      currentCp.latitude !== null &&
      currentCp.longitude !== null
    ) {
      const proj = projectPointOntoSegmentMeters(
        { latitude: currentCp.latitude, longitude: currentCp.longitude },
        { latitude: nextCp.latitude, longitude: nextCp.longitude },
        sample.coords,
      );
      if (proj.t >= 1.0 && proj.lateralDistM <= PROJECTION_LATERAL_TOLERANCE_M) {
        passedViaProjection = true;
      }
    }

    if (distToNext <= ARRIVED_RADIUS_M || passedViaProjection) {
      return {
        nextIndex: currentIndex + 1,
        trackingState: 'GPS_LOCKED',
        progressionPhase: 'ARRIVED',
        approachingStationName: null,
        nearestStationName: overallBestName,
        nearestDistanceMeters: roundedOverall,
        distanceToNextMeters: Math.round(distToNext),
        accuracyMeters: Math.round(acc),
        isApproximateLocation: false,
        advanced: true,
      };
    }

    if (distToNext <= APPROACHING_RADIUS_M) {
      return {
        nextIndex: currentIndex,
        trackingState: 'GPS_IN_TRANSIT',
        progressionPhase: 'APPROACHING',
        approachingStationName: nextCp.stationName,
        nearestStationName: overallBestName,
        nearestDistanceMeters: roundedOverall,
        distanceToNextMeters: Math.round(distToNext),
        accuracyMeters: Math.round(acc),
        isApproximateLocation: false,
        advanced: false,
      };
    }
  }

  let distToCurrent = Number.POSITIVE_INFINITY;
  if (currentCp && currentCp.latitude !== null && currentCp.longitude !== null) {
    distToCurrent = calculateHaversineDistanceMeters(sample.coords, {
      latitude: currentCp.latitude,
      longitude: currentCp.longitude,
    });
  }

  const state: GpsTrackingState =
    distToCurrent <= ARRIVED_RADIUS_M
      ? 'GPS_LOCKED'
      : overallBestDist <= CORRIDOR_MAX_DISTANCE_M
        ? 'GPS_IN_TRANSIT'
        : 'OFF_ROUTE';

  return {
    nextIndex: currentIndex,
    trackingState: state,
    progressionPhase: 'EN_ROUTE',
    approachingStationName: null,
    nearestStationName: overallBestName,
    nearestDistanceMeters: roundedOverall,
    distanceToNextMeters: distToNext !== null ? Math.round(distToNext) : null,
    accuracyMeters: Math.round(acc),
    isApproximateLocation: false,
    advanced: false,
  };
}

/**
 * Estimates scheduled progression during a tunnel or coach GPS dropout (>= 20s
 * without a valid fix <= 100 m) using cumulative route-leg durations.
 */
export function evaluateTunnelFallbackProgress(
  plan: LiveJourneyPlan,
  anchorIndex: number,
  elapsedMsSinceValidFix: number,
): TunnelFallbackEvaluation {
  const secondsSinceValidFix = Math.max(0, Math.round(elapsedMsSinceValidFix / 1000));
  if (
    elapsedMsSinceValidFix < TUNNEL_FALLBACK_TIMEOUT_MS ||
    plan.checkpoints.length === 0
  ) {
    return {
      isTunnelFallbackActive: false,
      estimatedIndex: anchorIndex,
      secondsSinceValidFix,
    };
  }

  const clampedAnchor = Math.max(0, Math.min(anchorIndex, plan.checkpoints.length - 1));
  const baseSec = plan.checkpoints[clampedAnchor]?.cumulativeDurationSec ?? 0;
  const elapsedSec = elapsedMsSinceValidFix / 1000;

  let estimatedIndex = clampedAnchor;
  for (let i = clampedAnchor + 1; i < plan.checkpoints.length; i += 1) {
    const deltaSec = plan.checkpoints[i]!.cumulativeDurationSec - baseSec;
    if (deltaSec <= elapsedSec) {
      estimatedIndex = i;
    } else {
      break;
    }
  }

  return {
    isTunnelFallbackActive: true,
    estimatedIndex,
    secondsSinceValidFix,
  };
}

export function deriveLiveGpsStatusPill(input: {
  readonly locationServicesOff?: boolean;
  readonly permissionDenied?: boolean;
  readonly isApproximateLocation?: boolean;
  readonly gpsEnabled: boolean;
  readonly trackingState: GpsTrackingState | 'INITIALIZING';
  readonly accuracyMeters: number | null;
  readonly isTunnelFallbackActive: boolean;
}): LiveGpsStatusPill {
  if (input.locationServicesOff || input.permissionDenied) {
    return {
      tone: 'red',
      label: 'Location Off',
      showSettingsAction: true,
    };
  }
  if (input.isApproximateLocation) {
    return {
      tone: 'red',
      label: 'Enable Precise Location',
      showSettingsAction: true,
    };
  }
  if (!input.gpsEnabled) {
    return {
      tone: 'amber',
      label: 'Schedule Mode · GPS off',
      showSettingsAction: false,
    };
  }
  if (input.isTunnelFallbackActive || input.trackingState === 'WEAK_SIGNAL') {
    return {
      tone: 'amber',
      label: 'Weak GPS (Tunnel / Coach) · Using estimate',
      showSettingsAction: false,
    };
  }
  if (
    (input.trackingState === 'GPS_LOCKED' ||
      input.trackingState === 'GPS_IN_TRANSIT' ||
      input.trackingState === 'OFF_ROUTE') &&
    input.accuracyMeters !== null &&
    input.accuracyMeters <= MAX_ACCEPTABLE_GPS_ACCURACY_M
  ) {
    return {
      tone: 'green',
      label: `GPS Active · ±${Math.round(input.accuracyMeters)} m`,
      showSettingsAction: false,
    };
  }
  return {
    tone: 'amber',
    label: 'Acquiring GPS signal…',
    showSettingsAction: false,
  };
}

/**
 * Evaluates "Never Miss Your Stop" alerts for upcoming interchanges,
 * interchange arrivals, and approaching/arrived final destination.
 */
export function evaluateStopAlerts(
  plan: LiveJourneyPlan,
  currentIndex: number,
  alertLeadStops: 1 | 2,
  firedKeys: ReadonlySet<string>,
): {
  readonly newAlerts: readonly LiveJourneyAlert[];
  readonly updatedFiredKeys: Set<string>;
} {
  const updatedFiredKeys = new Set(firedKeys);
  const newAlerts: LiveJourneyAlert[] = [];

  const cp = plan.checkpoints[currentIndex];
  if (!cp || plan.checkpoints.length <= 1) {
    return { newAlerts, updatedFiredKeys };
  }

  const lastIndex = plan.checkpoints.length - 1;
  const stopsRemaining = lastIndex - currentIndex;

  if (cp.role === 'INTERCHANGE' && cp.transfer) {
    const key = `AT_INTERCHANGE::${cp.index}`;
    if (!updatedFiredKeys.has(key)) {
      updatedFiredKeys.add(key);
      const toLineName = formatMetroLineName(
        cp.transfer.toLineCode,
        cp.transfer.toLineId,
      );
      const platPart = cp.transfer.toPlatformLabel
        ? ` · ${cp.transfer.toPlatformLabel}`
        : '';
      const walkPrefix =
        cp.transfer.transferType === 'WALK'
          ? `Exit station & walk (~${Math.max(1, Math.round(cp.transfer.walkDurationSec / 60))} min) · `
          : '';
      newAlerts.push({
        key,
        kind: 'AT_INTERCHANGE',
        title: `Change trains at ${cp.stationName}`,
        message: `${walkPrefix}Board ${toLineName}${platPart} (${cp.transfer.toDirectionLabel})${
          cp.transfer.requiresNewTicket ? ' · Separate ticket required' : ''
        }.`,
      });
    }
  }

  const nextInterchange = plan.checkpoints.find(
    (item) => item.index > currentIndex && item.role === 'INTERCHANGE',
  );
  if (nextInterchange && nextInterchange.index - currentIndex === 1) {
    const key = `APPROACHING_INTERCHANGE::${nextInterchange.index}`;
    if (!updatedFiredKeys.has(key)) {
      updatedFiredKeys.add(key);
      const toLineName = nextInterchange.transfer
        ? formatMetroLineName(
            nextInterchange.transfer.toLineCode,
            nextInterchange.transfer.toLineId,
          )
        : 'connecting line';
      const platPart = nextInterchange.transfer?.toPlatformLabel
        ? ` → ${nextInterchange.transfer.toPlatformLabel}`
        : '';
      newAlerts.push({
        key,
        kind: 'APPROACHING_INTERCHANGE',
        title: `Next stop is interchange: ${nextInterchange.stationName}`,
        message: `Change at ${nextInterchange.stationName}${platPart} (${toLineName}).`,
      });
    }
  }

  if (currentIndex === lastIndex) {
    const key = `ARRIVED_DESTINATION::${lastIndex}`;
    if (!updatedFiredKeys.has(key)) {
      updatedFiredKeys.add(key);
      newAlerts.push({
        key,
        kind: 'ARRIVED_DESTINATION',
        title: `Arrived at ${cp.stationName}`,
        message: 'You have reached your destination. Check Exit Gates below.',
      });
    }
  } else if (stopsRemaining > 0 && stopsRemaining <= alertLeadStops) {
    const key = `APPROACHING_DESTINATION::${lastIndex}::${stopsRemaining}`;
    if (!updatedFiredKeys.has(key)) {
      updatedFiredKeys.add(key);
      newAlerts.push({
        key,
        kind: 'APPROACHING_DESTINATION',
        title:
          stopsRemaining === 1
            ? `Next stop is your destination!`
            : `${stopsRemaining} stops until ${plan.destinationStationName}`,
        message:
          stopsRemaining === 1
            ? `Prepare to exit at ${plan.destinationStationName}.`
            : `Approaching ${plan.destinationStationName} in ${stopsRemaining} stops.`,
      });
    }
  }

  return { newAlerts, updatedFiredKeys };
}
