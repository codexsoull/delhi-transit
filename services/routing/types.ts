import type { EdgeType, SnapshotMetadata } from '../storage/types';

export type RoutePreference =
  | 'FASTEST'
  | 'CHEAPEST'
  | 'FEWEST_CHANGES'
  | 'LEAST_WALK';

export interface RouteRequest {
  readonly originStationId: string;
  readonly destinationStationId: string;
  readonly preference?: RoutePreference;
  readonly allowWalkingTransfers?: boolean;
  readonly allowOperatorChanges?: boolean;
  readonly excludeLineIds?: readonly string[];
}

export interface AlternativeRouteRequest extends RouteRequest {
  readonly maxAlternatives?: number;
  readonly maxDurationRatio?: number;
}

export interface RouteLeg {
  readonly legType: EdgeType;
  readonly fromStationId: string;
  readonly fromStationName: string;
  readonly toStationId: string;
  readonly toStationName: string;
  readonly fromNodeId: string;
  readonly toNodeId: string;
  readonly lineId: string | null;
  readonly lineCode: string | null;
  readonly operatorId: string | null;
  readonly stopCount: number;
  readonly durationSec: number;
  readonly distanceM: number;
  readonly walkDistanceM: number;
  readonly isPaidArea: boolean | null;
  readonly requiresNewTicket: boolean | null;
  readonly intermediateStationIds: readonly string[];
}

export interface RouteResult {
  readonly originStationId: string;
  readonly destinationStationId: string;
  readonly preference: RoutePreference;
  readonly totalDurationSec: number;
  readonly totalTrackDistanceM: number;
  readonly totalWalkDistanceM: number;
  readonly totalStops: number;
  readonly interchangeCount: number;
  readonly walkingTransferCount: number;
  readonly operatorChangeCount: number;
  readonly separateTicketCount: number;
  readonly legs: readonly RouteLeg[];
  readonly provenance: SnapshotMetadata;
}

export interface RouteSearchResponse {
  readonly originStationId: string;
  readonly destinationStationId: string;
  readonly preference: RoutePreference;
  readonly primaryRoute: RouteResult;
  readonly alternatives: readonly RouteResult[];
  readonly candidateCount: number;
  readonly prunedCount: number;
  readonly provenance: SnapshotMetadata;
}

export class RoutingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RoutingError';
  }
}

export class StationNotFoundError extends RoutingError {
  constructor(message: string) {
    super(message);
    this.name = 'StationNotFoundError';
  }
}

export class NoRouteFoundError extends RoutingError {
  constructor(message: string) {
    super(message);
    this.name = 'NoRouteFoundError';
  }
}

export class InvalidGraphMetricError extends RoutingError {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidGraphMetricError';
  }
}
