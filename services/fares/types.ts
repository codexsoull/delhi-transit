import type { RouteResult } from '../routing/types';
import type {
  DayType,
  FareRuleType,
  PaymentMethod,
  SnapshotMetadata,
} from '../storage/types';

export type OverallFareStatus = 'CALCULATED' | 'PARTIAL' | 'UNAVAILABLE';

export interface FareRequest {
  readonly route: RouteResult;
  /** ISO-8601 calendar date (YYYY-MM-DD). */
  readonly travelDateIso: string;
  readonly dayType?: DayType;
  readonly paymentMethod?: PaymentMethod;
  readonly isOffPeak?: boolean;
}

export interface TicketSegmentFare {
  readonly segmentIndex: number;
  readonly operatorId: string;
  readonly lineIds: readonly string[];
  readonly fromStationId: string;
  readonly toStationId: string;
  readonly trackDistanceM: number;
  readonly stopCount: number;
  readonly status: 'CALCULATED' | 'UNAVAILABLE';
  readonly matchedRuleId: string | null;
  readonly matchedRuleType: FareRuleType | null;
  readonly baseFarePaise: bigint | null;
  readonly discountPaise: bigint | null;
  readonly finalFarePaise: bigint | null;
  readonly baseFareInr: string | null;
  readonly discountInr: string | null;
  readonly finalFareInr: string | null;
  readonly currency: string;
  readonly unavailableReason: string | null;
}

export interface FareCalculationResult {
  readonly status: OverallFareStatus;
  readonly currency: string;
  readonly totalBaseFarePaise: bigint | null;
  readonly totalDiscountPaise: bigint | null;
  readonly totalFarePaise: bigint | null;
  readonly totalBaseFareInr: string | null;
  readonly totalDiscountInr: string | null;
  readonly totalFareInr: string | null;
  readonly segments: readonly TicketSegmentFare[];
  readonly routeProvenance: SnapshotMetadata;
}

export class InvalidFareValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidFareValueError';
  }
}
