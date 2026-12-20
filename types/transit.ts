import type { MetroLineTokenId } from '@/constants/metroLines';

export type DataIntegrationStatus = 'not_connected' | 'placeholder';

/**
 * Placeholder contract for future authoritative station records.
 * No transit records are fabricated in this initialization milestone.
 */
export interface StationRecord {
  id: string;
  code: string;
  name: string;
  lineIds: MetroLineTokenId[];
  isInterchange: boolean;
}

/**
 * Draft user input state for the journey planner screen.
 */
export interface JourneyDraft {
  originLabel: string | null;
  destinationLabel: string | null;
}

/**
 * Placeholder contract for saved commuter journeys stored in SQLite.
 */
export interface SavedJourneyRecord {
  id: string;
  label: string;
  originStationId: string;
  destinationStationId: string;
  createdAtIso: string;
}

/**
 * Route optimization preferences exposed in the Route Results screen.
 */
export type RoutePreferenceId =
  | 'smart'
  | 'fastest'
  | 'cheapest'
  | 'fewest_changes'
  | 'least_walk';

export interface RoutePreferenceOption {
  id: RoutePreferenceId;
  label: string;
}

export interface RouteLineSegmentItem {
  type: 'line';
  id: string;
  lineId: MetroLineTokenId;
  lineName: string;
  directionLabel: string;
  platformLabel?: string | null;
  fromStation: string;
  toStation: string;
  stopsLabel: string;
  durationLabel?: string | null;
  frequencyLabel?: string | null;
  intermediateStations?: readonly string[];
}

export interface RouteInterchangeItem {
  type: 'interchange';
  id: string;
  stationName: string;
  walkNote: string;
  transferDetail?: string | null;
  primaryAction?: string;
  secondaryDetail?: string;
}

export type RouteTimelineStep = RouteLineSegmentItem | RouteInterchangeItem;

/**
 * Presentation model for a single route option displayed on Route Results.
 */
export interface RouteOptionViewModel {
  id: string;
  isDevelopmentSample: boolean;
  verificationBadgeLabel?: string;
  originLabel: string;
  destinationLabel: string;
  durationLabel: string;
  fareLabel: string;
  fareBreakdownLabel?: string | null;
  fareOperatorNote?: string | null;
  includesNmrc?: boolean;
  stopsLabel: string;
  changesLabel: string;
  walkDistanceLabel?: string | null;
  lineRibbonIds?: readonly MetroLineTokenId[];
  isRecommended?: boolean;
  recommendationReason?: string | null;
  highlightTags?: readonly string[];
  alternativeSummaryDescriptor: string;
  steps: readonly RouteTimelineStep[];
}
