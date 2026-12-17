import type { RouteLeg, RouteResult } from '../routing/types';
import type { DayType, FareRuleRecord, PaymentMethod } from '../storage/types';
import {
  InvalidFareValueError,
  type FareCalculationResult,
  type FareRequest,
  type OverallFareStatus,
  type TicketSegmentFare,
} from './types';

const PAISE_SCALE = 2;
const PCT_SCALE = 4;
const SLAB_SCALE = 4;
const HUNDRED_PCT_SCALED = 1_000_000n; // 100.0000% at scale 4

/**
 * Non-standard express corridors excluded from general operator distance slabs
 * unless explicit `CORRIDOR_OVERRIDE` rules are loaded for them.
 */
const EXCLUDED_FROM_GENERAL_SLABS: ReadonlySet<string> = new Set([
  'DMRC_AIRPORT',
  'DMRC_ORANGE',
]);

const INDIAN_NATIONAL_HOLIDAY_MONTH_DAYS: ReadonlySet<string> = new Set([
  '01-26',
  '08-15',
  '10-02',
]);

/**
 * Returns true on Indian National Holidays (26 Jan, 15 Aug, 2 Oct) when
 * DMRC and NMRC apply Sunday / National Holiday tariff slabs.
 */
export function isIndianNationalHoliday(travelDateIso: string): boolean {
  const match = /^\d{4}-(\d{2}-\d{2})$/.exec(travelDateIso.trim());
  if (!match) return false;
  return INDIAN_NATIONAL_HOLIDAY_MONTH_DAYS.has(match[1]!);
}

/**
 * Resolves the default tariff DayType (SUNDAY_HOLIDAY on Sundays or National
 * Holidays, otherwise WEEKDAY) from an ISO-8601 calendar date.
 */
export function resolveDefaultDayType(travelDateIso: string): DayType {
  if (isIndianNationalHoliday(travelDateIso)) {
    return 'SUNDAY_HOLIDAY';
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(travelDateIso.trim());
  if (match) {
    const utcDay = new Date(
      Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
    ).getUTCDay();
    if (utcDay === 0) {
      return 'SUNDAY_HOLIDAY';
    }
  }
  return 'WEEKDAY';
}

/**
 * Parses an exact decimal string (e.g. "40.00", "10.5", "2000") into a scaled
 * integer `BigInt` without ever passing through IEEE-754 floating point.
 */
export function parseDecimalToScaledInt(raw: string, scale: number): bigint {
  const trimmed = raw.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!match) {
    throw new InvalidFareValueError(`Invalid decimal value '${raw}'.`);
  }

  const sign = match[1] === '-' ? -1n : 1n;
  const intPart = match[2]!;
  const fracPart = match[3] ?? '';

  if (fracPart.length <= scale) {
    const padded = fracPart.padEnd(scale, '0');
    return sign * BigInt(`${intPart}${padded}`);
  }

  // Round half-up if extra fractional digits are provided.
  const kept = fracPart.slice(0, scale);
  const nextDigit = Number(fracPart[scale]!);
  let magnitude = BigInt(`${intPart}${kept}`);
  if (nextDigit >= 5) {
    magnitude += 1n;
  }
  return sign * magnitude;
}

export function parseInrToPaise(rawInr: string): bigint {
  return parseDecimalToScaledInt(rawInr, PAISE_SCALE);
}

export function formatPaiseToInr(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = abs / 100n;
  const remPaise = (abs % 100n).toString().padStart(2, '0');
  return `${negative ? '-' : ''}${rupees.toString()}.${remPaise}`;
}

export function formatPaiseForDisplay(paise: bigint, currency = 'INR'): string {
  const symbol = currency === 'INR' ? '₹' : `${currency} `;
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = abs / 100n;
  const remPaise = abs % 100n;
  if (remPaise === 0n) {
    return `${negative ? '-' : ''}${symbol}${rupees.toString()}`;
  }
  return `${negative ? '-' : ''}${symbol}${rupees.toString()}.${remPaise.toString().padStart(2, '0')}`;
}

function roundHalfUpDiv(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}

function numberToSlabScaled(value: number): bigint {
  // Round to 4 decimal places safely via fixed decimal string representation.
  return parseDecimalToScaledInt(value.toFixed(SLAB_SCALE), SLAB_SCALE);
}

interface BillableSegment {
  readonly operatorId: string;
  readonly lineIds: readonly string[];
  readonly fromStationId: string;
  readonly toStationId: string;
  readonly trackDistanceM: number;
  readonly stopCount: number;
}

function flushSegment(trackLegs: readonly RouteLeg[]): BillableSegment {
  const operatorId = trackLegs[0]!.operatorId ?? '';
  const seenLines: string[] = [];
  let trackDistanceM = 0;
  let stopCount = 0;

  for (const leg of trackLegs) {
    if (leg.lineId && !seenLines.includes(leg.lineId)) {
      seenLines.push(leg.lineId);
    }
    trackDistanceM += leg.distanceM;
    stopCount += leg.stopCount;
  }

  return {
    operatorId,
    lineIds: seenLines,
    fromStationId: trackLegs[0]!.fromStationId,
    toStationId: trackLegs[trackLegs.length - 1]!.toStationId,
    trackDistanceM,
    stopCount,
  };
}

/**
 * Splits a `RouteResult` into billable ticket segments:
 * - Starts a new ticket segment whenever `operatorId` changes between `TRACK` legs, OR
 * - A transfer leg (`INTERCHANGE` / `WALK`) has `requiresNewTicket === true` or `isPaidArea === false`.
 * `WALK` distances are never included in `trackDistanceM`.
 */
function splitBillableSegments(route: RouteResult): BillableSegment[] {
  const segments: BillableSegment[] = [];
  let currentTracks: RouteLeg[] = [];

  for (const leg of route.legs) {
    if (leg.legType === 'TRACK') {
      if (
        currentTracks.length > 0 &&
        leg.operatorId !== currentTracks[0]!.operatorId
      ) {
        segments.push(flushSegment(currentTracks));
        currentTracks = [leg];
      } else {
        currentTracks.push(leg);
      }
    } else {
      if (
        (leg.requiresNewTicket === true || leg.isPaidArea === false) &&
        currentTracks.length > 0
      ) {
        segments.push(flushSegment(currentTracks));
        currentTracks = [];
      }
    }
  }

  if (currentTracks.length > 0) {
    segments.push(flushSegment(currentTracks));
  }

  return segments;
}

function isActiveOnDate(rule: FareRuleRecord, travelDateIso: string): boolean {
  if (travelDateIso < rule.validFrom) return false;
  if (rule.validTo !== null && travelDateIso > rule.validTo) return false;
  return true;
}

function matchesSlab(
  rule: FareRuleRecord,
  valueScaled: bigint,
  contiguousOpenUpper: boolean,
): boolean {
  const minScaled =
    rule.minValue !== null ? parseDecimalToScaledInt(rule.minValue, SLAB_SCALE) : null;
  const maxScaled =
    rule.maxValue !== null ? parseDecimalToScaledInt(rule.maxValue, SLAB_SCALE) : null;

  if (minScaled !== null && valueScaled < minScaled) {
    return false;
  }
  if (maxScaled !== null) {
    if (contiguousOpenUpper && (minScaled === null || minScaled !== maxScaled)) {
      return valueScaled < maxScaled;
    }
    return valueScaled <= maxScaled;
  }
  return true;
}

function pickSlabRule(
  candidates: readonly FareRuleRecord[],
  valueScaled: bigint,
): FareRuleRecord | null {
  const ordered = [...candidates].sort((a, b) => {
    const aMin =
      a.minValue !== null ? parseDecimalToScaledInt(a.minValue, SLAB_SCALE) : null;
    const bMin =
      b.minValue !== null ? parseDecimalToScaledInt(b.minValue, SLAB_SCALE) : null;
    if (aMin === null && bMin !== null) return -1;
    if (aMin !== null && bMin === null) return 1;
    if (aMin !== null && bMin !== null && aMin !== bMin) {
      return aMin < bMin ? -1 : 1;
    }
    if (a.ruleId < b.ruleId) return -1;
    if (a.ruleId > b.ruleId) return 1;
    return 0;
  });

  // Pass 1: half-open [min, max) so contiguous boundaries (e.g. 2000m) resolve cleanly.
  for (const rule of ordered) {
    if (matchesSlab(rule, valueScaled, true)) {
      return rule;
    }
  }
  // Pass 2: inclusive [min, max] for discrete/closed slabs.
  for (const rule of ordered) {
    if (matchesSlab(rule, valueScaled, false)) {
      return rule;
    }
  }
  return null;
}

function parseOdOverridePair(ruleId: string): readonly [string, string] | null {
  const marker = '_OD__';
  const idx = ruleId.indexOf(marker);
  if (idx === -1) return null;
  const parts = ruleId.slice(idx + marker.length).split('__');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return null;
  return [parts[0], parts[1]];
}

function resolveRuleForSegment(
  rules: readonly FareRuleRecord[],
  segment: BillableSegment,
  travelDateIso: string,
  dayType: DayType,
): { readonly rule: FareRuleRecord | null; readonly reason: string | null } {
  const activeOpRules = rules.filter(
    (rule) =>
      rule.operatorId === segment.operatorId && isActiveOnDate(rule, travelDateIso),
  );

  if (activeOpRules.length === 0) {
    return {
      rule: null,
      reason: `No active fare rules for operator '${segment.operatorId}' on ${travelDateIso}.`,
    };
  }

  // 1. CORRIDOR_OVERRIDE matching a line_id in this segment takes precedence
  //    (prefer exact dayType, fall back to ALL).
  const allOverrides = activeOpRules.filter(
    (r) =>
      r.ruleType === 'CORRIDOR_OVERRIDE' &&
      r.lineId !== null &&
      segment.lineIds.includes(r.lineId),
  );
  const exactOverrides = allOverrides.filter((r) => r.dayType === dayType);
  const overrides =
    exactOverrides.length > 0
      ? exactOverrides
      : allOverrides.filter((r) => r.dayType === 'ALL');

  let effectiveOverrides = overrides;
  if (effectiveOverrides.length > 0) {
    const odMatches: FareRuleRecord[] = [];
    let odRuleCount = 0;
    const nonOdOverrides: FareRuleRecord[] = [];
    const srcSt = segment.fromStationId;
    const dstSt = segment.toStationId;

    for (const r of effectiveOverrides) {
      const pair = parseOdOverridePair(r.ruleId);
      if (!pair) {
        nonOdOverrides.push(r);
        continue;
      }
      odRuleCount += 1;
      if (srcSt === dstSt) {
        if (pair[0] === 'SAME' && pair[1] === 'SAME') {
          odMatches.push(r);
        }
      } else if (
        (pair[0] === srcSt && pair[1] === dstSt) ||
        (pair[0] === dstSt && pair[1] === srcSt)
      ) {
        odMatches.push(r);
      }
    }

    if (odRuleCount > 0) {
      if (odMatches.length > 0) {
        const sorted = [...odMatches].sort((a, b) =>
          a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0,
        );
        return { rule: sorted[0]!, reason: null };
      }
      if (nonOdOverrides.length === 0) {
        return {
          rule: null,
          reason: `No station-to-station fare override covers '${srcSt}' -> '${dstSt}' on [${segment.lineIds.join(', ')}].`,
        };
      }
      effectiveOverrides = nonOdOverrides;
    }

    const hasBounds = effectiveOverrides.some(
      (r) => r.minValue !== null || r.maxValue !== null,
    );
    if (hasBounds) {
      const matched = pickSlabRule(
        effectiveOverrides,
        numberToSlabScaled(segment.trackDistanceM),
      );
      if (matched) return { rule: matched, reason: null };
    } else {
      const sorted = [...effectiveOverrides].sort((a, b) =>
        a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0,
      );
      return { rule: sorted[0]!, reason: null };
    }
  }

  // 2. Protect non-standard express corridors (e.g. Airport Express) from
  //    falling back to standard operator slabs when no CORRIDOR_OVERRIDE exists.
  const excludedLines = segment.lineIds.filter((lid) =>
    EXCLUDED_FROM_GENERAL_SLABS.has(lid),
  );
  if (excludedLines.length > 0) {
    return {
      rule: null,
      reason: `Corridor(s) [${excludedLines.join(', ')}] require dedicated CORRIDOR_OVERRIDE fare rules and are excluded from standard '${segment.operatorId}' slabs.`,
    };
  }

  // 3. General operator rules (lineId === null): prefer exact dayType, fall back to ALL.
  const allGeneral = activeOpRules.filter((r) => r.lineId === null);
  const exactGeneral = allGeneral.filter((r) => r.dayType === dayType);
  const generalRules =
    exactGeneral.length > 0
      ? exactGeneral
      : allGeneral.filter((r) => r.dayType === 'ALL');

  if (generalRules.length === 0) {
    return {
      rule: null,
      reason: `No fare rules matching day_type '${dayType}' for operator '${segment.operatorId}'.`,
    };
  }

  const distanceSlabs = generalRules.filter((r) => r.ruleType === 'DISTANCE_SLAB');
  if (distanceSlabs.length > 0) {
    if (segment.trackDistanceM <= 0) {
      return {
        rule: null,
        reason: 'Segment trackDistanceM is missing or zero for DISTANCE_SLAB evaluation.',
      };
    }
    const matched = pickSlabRule(
      distanceSlabs,
      numberToSlabScaled(segment.trackDistanceM),
    );
    if (matched) return { rule: matched, reason: null };
    return {
      rule: null,
      reason: `No DISTANCE_SLAB covers ${segment.trackDistanceM}m for operator '${segment.operatorId}'.`,
    };
  }

  const stationSlabs = generalRules.filter(
    (r) => r.ruleType === 'STATION_COUNT_SLAB',
  );
  if (stationSlabs.length > 0) {
    const matched = pickSlabRule(
      stationSlabs,
      numberToSlabScaled(segment.stopCount),
    );
    if (matched) return { rule: matched, reason: null };
    return {
      rule: null,
      reason: `No STATION_COUNT_SLAB covers ${segment.stopCount} stops for operator '${segment.operatorId}'.`,
    };
  }

  const flatRules = generalRules.filter((r) => r.ruleType === 'FLAT_FARE');
  if (flatRules.length > 0) {
    const sorted = [...flatRules].sort((a, b) =>
      a.ruleId < b.ruleId ? -1 : a.ruleId > b.ruleId ? 1 : 0,
    );
    return { rule: sorted[0]!, reason: null };
  }

  return {
    rule: null,
    reason: `No matching fare rule found for operator '${segment.operatorId}'.`,
  };
}

function applyDiscountsPaise(
  rule: FareRuleRecord,
  paymentMethod: PaymentMethod,
  isOffPeak: boolean,
): {
  readonly basePaise: bigint;
  readonly discountPaise: bigint;
  readonly finalPaise: bigint;
} {
  const basePaise = parseInrToPaise(rule.baseFareInr);
  let totalPctScaled = 0n;

  if (paymentMethod === 'SMART_CARD') {
    totalPctScaled += parseDecimalToScaledInt(rule.smartCardDiscountPct, PCT_SCALE);
    if (isOffPeak) {
      totalPctScaled += parseDecimalToScaledInt(rule.offPeakDiscountPct, PCT_SCALE);
    }
  }

  if (totalPctScaled > HUNDRED_PCT_SCALED) {
    totalPctScaled = HUNDRED_PCT_SCALED;
  }
  if (totalPctScaled < 0n) {
    totalPctScaled = 0n;
  }

  const discountPaise = roundHalfUpDiv(basePaise * totalPctScaled, HUNDRED_PCT_SCALED);
  const finalPaise = basePaise > discountPaise ? basePaise - discountPaise : 0n;

  return { basePaise, discountPaise, finalPaise };
}

/**
 * Evaluates multi-operator ticket fares for a `RouteResult` against loaded
 * `FareRuleRecord[]` using exact integer-paise `BigInt` arithmetic.
 */
export function calculateRouteFare(
  rules: readonly FareRuleRecord[],
  request: FareRequest,
): FareCalculationResult {
  const dayType: DayType =
    request.dayType ?? resolveDefaultDayType(request.travelDateIso);
  const paymentMethod: PaymentMethod = request.paymentMethod ?? 'TOKEN';
  const isOffPeak = request.isOffPeak ?? false;

  if (request.route.legs.length === 0) {
    return {
      status: 'CALCULATED',
      currency: 'INR',
      totalBaseFarePaise: 0n,
      totalDiscountPaise: 0n,
      totalFarePaise: 0n,
      totalBaseFareInr: '0.00',
      totalDiscountInr: '0.00',
      totalFareInr: '0.00',
      segments: [],
      routeProvenance: request.route.provenance,
    };
  }

  const billableSegments = splitBillableSegments(request.route);
  const segmentResults: TicketSegmentFare[] = [];

  for (let i = 0; i < billableSegments.length; i += 1) {
    const seg = billableSegments[i]!;
    const { rule, reason } = resolveRuleForSegment(
      rules,
      seg,
      request.travelDateIso,
      dayType,
    );

    if (!rule) {
      segmentResults.push({
        segmentIndex: i + 1,
        operatorId: seg.operatorId,
        lineIds: seg.lineIds,
        fromStationId: seg.fromStationId,
        toStationId: seg.toStationId,
        trackDistanceM: seg.trackDistanceM,
        stopCount: seg.stopCount,
        status: 'UNAVAILABLE',
        matchedRuleId: null,
        matchedRuleType: null,
        baseFarePaise: null,
        discountPaise: null,
        finalFarePaise: null,
        baseFareInr: null,
        discountInr: null,
        finalFareInr: null,
        currency: 'INR',
        unavailableReason: reason,
      });
      continue;
    }

    const { basePaise, discountPaise, finalPaise } = applyDiscountsPaise(
      rule,
      paymentMethod,
      isOffPeak,
    );
    segmentResults.push({
      segmentIndex: i + 1,
      operatorId: seg.operatorId,
      lineIds: seg.lineIds,
      fromStationId: seg.fromStationId,
      toStationId: seg.toStationId,
      trackDistanceM: seg.trackDistanceM,
      stopCount: seg.stopCount,
      status: 'CALCULATED',
      matchedRuleId: rule.ruleId,
      matchedRuleType: rule.ruleType,
      baseFarePaise: basePaise,
      discountPaise: discountPaise,
      finalFarePaise: finalPaise,
      baseFareInr: formatPaiseToInr(basePaise),
      discountInr: formatPaiseToInr(discountPaise),
      finalFareInr: formatPaiseToInr(finalPaise),
      currency: rule.currency,
      unavailableReason: null,
    });
  }

  const calculatedCount = segmentResults.filter((s) => s.status === 'CALCULATED').length;
  let overallStatus: OverallFareStatus;
  if (calculatedCount === segmentResults.length && segmentResults.length > 0) {
    overallStatus = 'CALCULATED';
  } else if (calculatedCount === 0) {
    overallStatus = 'UNAVAILABLE';
  } else {
    overallStatus = 'PARTIAL';
  }

  if (overallStatus === 'CALCULATED') {
    let totalBase = 0n;
    let totalDiscount = 0n;
    let totalFinal = 0n;
    for (const seg of segmentResults) {
      totalBase += seg.baseFarePaise!;
      totalDiscount += seg.discountPaise!;
      totalFinal += seg.finalFarePaise!;
    }
    return {
      status: 'CALCULATED',
      currency: segmentResults[0]!.currency,
      totalBaseFarePaise: totalBase,
      totalDiscountPaise: totalDiscount,
      totalFarePaise: totalFinal,
      totalBaseFareInr: formatPaiseToInr(totalBase),
      totalDiscountInr: formatPaiseToInr(totalDiscount),
      totalFareInr: formatPaiseToInr(totalFinal),
      segments: segmentResults,
      routeProvenance: request.route.provenance,
    };
  }

  return {
    status: overallStatus,
    currency: 'INR',
    totalBaseFarePaise: null,
    totalDiscountPaise: null,
    totalFarePaise: null,
    totalBaseFareInr: null,
    totalDiscountInr: null,
    totalFareInr: null,
    segments: segmentResults,
    routeProvenance: request.route.provenance,
  };
}
