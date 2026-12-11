/**
 * Pure TypeScript contracts for the Offline-First AI Metro Assistant.
 *
 * Kept free of React Native / Expo imports and path aliases so it compiles
 * cleanly under `tsconfig.offline-tests.json` in Node.js CI.
 */

import type { GeoCoordinates } from '../location/nearbyStations';
import type { RoutePreference } from '../routing/types';
import type {
  DayType,
  FareRuleRecord,
  OfflineStationRecord,
  OfflineTransitGraph,
  PaymentMethod,
  StationAliasRecord,
  StationAmenityRecord,
  StationFacilityRecord,
  StationGateRecord,
  StationPlatformRecord,
  StationTimingRecord,
  TimingDayType,
} from '../storage/types';

export type AssistantIntentKind =
  | 'ROUTE_PLAN'
  | 'FARE_QUERY'
  | 'EXIT_GATE'
  | 'PLATFORM_QUERY'
  | 'TIMINGS'
  | 'FACILITIES'
  | 'LINE_INFO'
  | 'NEARBY_STATIONS'
  | 'LIVE_STATUS_LIMITATION'
  | 'HELP';

export type AssistantGroundingSource =
  | 'OFFLINE_SNAPSHOT'
  | 'OFFLINE_SNAPSHOT_PLUS_GEMINI';

export interface AssistantFactItem {
  readonly label: string;
  readonly value: string;
}

export type AssistantActionLink =
  | {
      readonly kind: 'OPEN_ROUTE';
      readonly label: string;
      readonly originStationId: string;
      readonly destinationStationId: string;
      readonly preference: RoutePreference;
      readonly excludeLineIds?: readonly string[];
    }
  | {
      readonly kind: 'START_LIVE_JOURNEY';
      readonly label: string;
      readonly originStationId: string;
      readonly destinationStationId: string;
      readonly preference: RoutePreference;
      readonly excludeLineIds?: readonly string[];
    }
  | {
      readonly kind: 'OPEN_STATION';
      readonly label: string;
      readonly stationId: string;
      readonly exitQuery?: string;
    }
  | {
      readonly kind: 'OPEN_MAP';
      readonly label: string;
    }
  | {
      readonly kind: 'OPEN_URL';
      readonly label: string;
      readonly url: string;
    };

export interface AssistantResponse {
  readonly intent: AssistantIntentKind;
  readonly summaryText: string;
  readonly facts: readonly AssistantFactItem[];
  readonly actions: readonly AssistantActionLink[];
  readonly groundingSource: AssistantGroundingSource;
  readonly groundingFactsText: string;
  readonly usedGemini: boolean;
}

export interface AssistantAvailableLine {
  readonly lineId: string;
  readonly lineCode: string;
}

export interface ParsedAssistantIntent {
  readonly kind: AssistantIntentKind;
  readonly rawQuery: string;
  readonly originQuery: string | null;
  readonly destinationQuery: string | null;
  readonly stationQuery: string | null;
  readonly landmarkQuery: string | null;
  readonly lineQuery: string | null;
  readonly excludeLineIds: readonly string[];
  readonly preferredRouteMode: RoutePreference;
  readonly dayType: DayType;
  readonly timingDayType: TimingDayType;
  readonly paymentHint: PaymentMethod | null;
}

export interface AssistantDataProvider {
  readonly graph: OfflineTransitGraph;
  readonly fareRules: readonly FareRuleRecord[];
  readonly stations: readonly OfflineStationRecord[];
  readonly aliases: readonly StationAliasRecord[];
  readonly gates: readonly StationGateRecord[];
  readonly facilities: readonly StationFacilityRecord[];
  readonly platforms?: readonly StationPlatformRecord[];
  readonly amenities?: readonly StationAmenityRecord[];
  getStationTimings(stationId: string): Promise<readonly StationTimingRecord[]>;
}

export interface AnswerAssistantQueryOptions {
  readonly travelDateIso?: string;
  readonly userCoords?: GeoCoordinates | null;
  readonly defaultDayType?: DayType;
  readonly defaultTimingDayType?: TimingDayType;
}
