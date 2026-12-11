/**
 * Pure TypeScript deterministic natural-language intent parser for the
 * Offline AI Metro Assistant.
 */

import type { RoutePreference } from '../routing/types';
import type { DayType, PaymentMethod, TimingDayType } from '../storage/types';
import type {
  AssistantAvailableLine,
  ParsedAssistantIntent,
} from './types';

function cleanPhrase(raw: string): string {
  return raw
    .replace(/[?.!,;:]+$/g, '')
    .replace(/\b(metro station|metro|station|please|pls|bhai|ji)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanEntityPhrase(raw: string): string {
  return cleanPhrase(raw)
    .replace(/^(?:and|or|the|a|an|of|at|in|on|for|to|from)\s+/gi, '')
    .replace(/\s+(?:and|or|the|a|an|of|at|in|on|for|to|from)$/gi, '')
    .replace(/\s+\b(?:and|the)\b\s+/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripQueryModifiers(raw: string): string {
  let out = ` ${raw} `;
  const patterns: readonly RegExp[] = [
    /\b(?:avoid(?:ing)?|skip(?:ping)?|without|excluding)\s+[a-z0-9\s-]*?\b(?:line|corridor)\b/gi,
    /\b(?:avoid(?:ing)?|skip(?:ping)?|without|excluding)\s+(?:red|yellow|blue|green|violet|pink|magenta|grey|gray|orange|aqua|airport)\b/gi,
    /\b(?:by|using|via|on|with)?\s*(?:smart\s*card|token|qr)\b/gi,
    /\b(?:on|for)?\s*(?:sunday|sundays|holiday|holidays|saturday|saturdays|weekday|weekdays|today)\b/gi,
    /\b(?:fastest|quickest|least\s*walk(?:ing)?|min(?:imum)?\s*(?:changes?|interchanges?|transfers?)|fewer?\s*(?:changes?|transfers?)|cheapest|lowest\s*fare)\b/gi,
    /\b(?:route|fare|ticket\s*price|cost|price|how\s*much|ticket|how\s*to\s*(?:go|reach|travel)|directions?|take\s*me|way)\b/gi,
  ];
  for (const re of patterns) {
    out = out.replace(re, ' ');
  }
  return cleanPhrase(out);
}

function extractExcludedLines(
  query: string,
  availableLines: readonly AssistantAvailableLine[],
): { readonly excludeLineIds: readonly string[]; readonly hadAvoidPhrase: boolean } {
  const lower = query.toLowerCase();
  const avoidMatches = [
    ...lower.matchAll(
      /\b(?:avoid(?:ing)?|skip(?:ping)?|without|excluding)\s+([a-z0-9\s-]+?)(?=\s+(?:line|corridor|route|from|to|and|$|,|\.|and\b))/gi,
    ),
    ...lower.matchAll(
      /\b(?:avoid(?:ing)?|skip(?:ping)?|without|excluding)\s+([a-z0-9]+)\b/gi,
    ),
  ];

  const excluded = new Set<string>();
  let hadAvoidPhrase = avoidMatches.length > 0;

  // Also handle "<line> line is closed / disrupted / down"
  const closedMatches = [
    ...lower.matchAll(
      /\b([a-z0-9]+)\s+line\s+(?:is\s+)?(?:closed|down|delayed|disrupted|blocked|shut)\b/gi,
    ),
  ];
  if (closedMatches.length > 0) {
    hadAvoidPhrase = true;
  }

  const allTokens = [
    ...avoidMatches.map((m) => (m[1] ?? '').trim()),
    ...closedMatches.map((m) => (m[1] ?? '').trim()),
  ];

  for (const phrase of allTokens) {
    if (!phrase) continue;
    for (const line of availableLines) {
      const code = line.lineCode.toLowerCase();
      const id = line.lineId.toLowerCase();
      if (
        phrase === code ||
        phrase.includes(code) ||
        code.includes(phrase) ||
        phrase === id ||
        id.endsWith(`_${phrase}`)
      ) {
        excluded.add(line.lineId);
      }
    }
  }

  return {
    excludeLineIds: [...excluded].sort(),
    hadAvoidPhrase,
  };
}

function detectPreference(query: string): RoutePreference {
  const lower = query.toLowerCase();
  if (/\b(min(?:imum)?|fewest|fewer|less)\s*(changes?|interchanges?|transfers?)\b|\bdirect\b/.test(lower)) {
    return 'FEWEST_CHANGES';
  }
  if (/\b(least|minimum|less)\s*walk(?:ing)?\b/.test(lower)) {
    return 'LEAST_WALK';
  }
  return 'FASTEST';
}

function detectDays(query: string): {
  readonly dayType: DayType;
  readonly timingDayType: TimingDayType;
} {
  const lower = query.toLowerCase();
  if (/\b(sunday|sundays|holiday|holidays)\b/.test(lower)) {
    return { dayType: 'SUNDAY_HOLIDAY', timingDayType: 'SUNDAY' };
  }
  if (/\b(saturday|saturdays)\b/.test(lower)) {
    return { dayType: 'WEEKDAY', timingDayType: 'SATURDAY' };
  }
  return { dayType: 'WEEKDAY', timingDayType: 'WEEKDAY' };
}

function detectPaymentHint(query: string): PaymentMethod | null {
  const lower = query.toLowerCase();
  if (/\bsmart\s*card\b/.test(lower)) return 'SMART_CARD';
  if (/\b(token|qr)\b/.test(lower)) return 'TOKEN';
  return null;
}

function extractRouteEndpoints(query: string): {
  readonly originQuery: string | null;
  readonly destinationQuery: string | null;
} {
  const stripped = query
    .replace(/\b(?:avoid(?:ing)?|skip(?:ping)?|without|excluding)\s+[a-z0-9\s-]*?\b(?:line|corridor)\b/gi, ' ')
    .replace(/\b(?:avoid(?:ing)?|skip(?:ping)?|without|excluding)\s+(?:red|yellow|blue|green|violet|pink|magenta|grey|gray|orange|aqua|airport)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // "from A to B"
  const fromTo = stripped.match(
    /\bfrom\s+(.+?)\s+to\s+(.+?)(?:\s+(?:on|via|using|by|with|in)\b.*)?$/i,
  );
  if (fromTo) {
    const o = stripQueryModifiers(fromTo[1] ?? '');
    const d = stripQueryModifiers(fromTo[2] ?? '');
    if (o && d) return { originQuery: o, destinationQuery: d };
  }

  // "reach/go to B from A"
  const toFrom = stripped.match(
    /\b(?:reach|go\s+to|travel\s+to|get\s+to|to)\s+(.+?)\s+from\s+(.+)$/i,
  );
  if (toFrom) {
    const d = stripQueryModifiers(toFrom[1] ?? '');
    const o = stripQueryModifiers(toFrom[2] ?? '');
    if (o && d) return { originQuery: o, destinationQuery: d };
  }

  // "between A and B"
  const betweenAnd = stripped.match(/\bbetween\s+(.+?)\s+and\s+(.+)$/i);
  if (betweenAnd) {
    const o = stripQueryModifiers(betweenAnd[1] ?? '');
    const d = stripQueryModifiers(betweenAnd[2] ?? '');
    if (o && d) return { originQuery: o, destinationQuery: d };
  }

  // "A -> B" or "A to B"
  const arrowOrTo = stripped.match(/^(.+?)\s*(?:->|→|\bto\b)\s*(.+)$/i);
  if (arrowOrTo) {
    const o = stripQueryModifiers(arrowOrTo[1] ?? '');
    const d = stripQueryModifiers(arrowOrTo[2] ?? '');
    if (o && d) return { originQuery: o, destinationQuery: d };
  }

  return { originQuery: null, destinationQuery: null };
}

function extractLineQuery(
  query: string,
  availableLines: readonly AssistantAvailableLine[],
): string | null {
  const lower = query.toLowerCase();
  for (const line of availableLines) {
    const code = line.lineCode.toLowerCase();
    if (lower.includes(`${code} line`) || lower === code) {
      return line.lineId;
    }
  }
  return null;
}

function extractStationAfterKeywords(
  query: string,
  stripPatterns: readonly RegExp[],
): string | null {
  let out = ` ${query} `;
  for (const re of stripPatterns) {
    out = out.replace(re, ' ');
  }
  const cleaned = cleanEntityPhrase(out);
  return cleaned.length >= 2 ? cleaned : null;
}

export function parseAssistantIntent(
  rawQuery: string,
  availableLines: readonly AssistantAvailableLine[] = [],
): ParsedAssistantIntent {
  const query = rawQuery.trim();
  const lower = query.toLowerCase();
  const { excludeLineIds, hadAvoidPhrase } = extractExcludedLines(
    query,
    availableLines,
  );
  const preferredRouteMode = detectPreference(query);
  const { dayType, timingDayType } = detectDays(query);
  const paymentHint = detectPaymentHint(query);
  const endpoints = extractRouteEndpoints(query);

  const hasRoutePair =
    endpoints.originQuery !== null && endpoints.destinationQuery !== null;
  const isFareQuestion =
    /\b(fare|cost|price|ticket|how\s+much|charges?|token|smart\s*card)\b/.test(
      lower,
    );
  const isLiveTelemetryQuestion =
    /\b(delay(?:ed)?|live\s*(?:status|train|metro|tracking)|running\s+on\s+time|where\s+is\s+(?:the\s+)?(?:train|metro)|next\s+train|frequency|crowded|crowd)\b/.test(
      lower,
    );

  // If the user explicitly asks to route between two stations (even if avoiding a closed line),
  // handle it as ROUTE_PLAN / FARE_QUERY. Otherwise live delay queries hit the limitation guardrail.
  if (isLiveTelemetryQuestion && !hasRoutePair) {
    return {
      kind: 'LIVE_STATUS_LIMITATION',
      rawQuery: query,
      originQuery: null,
      destinationQuery: null,
      stationQuery: null,
      landmarkQuery: null,
      lineQuery: null,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  // Platform query intent: "Which platform at Rajiv Chowk for Noida?" or "Platform at Kashmere Gate towards Rithala"
  if (/\b(platform|platforms)\b/i.test(lower)) {
    const matchedLine = extractLineQuery(query, availableLines);
    const atForMatch = query.match(
      /\b(?:at|from|in)\s+(.+?)\s+(?:for|towards|to)\s+(.+)$/i,
    );
    const forAtMatch = query.match(
      /\b(?:for|towards|to)\s+(.+?)\s+(?:at|from|in)\s+(.+)$/i,
    );
    if (atForMatch) {
      return {
        kind: 'PLATFORM_QUERY',
        rawQuery: query,
        originQuery: null,
        destinationQuery: cleanEntityPhrase(atForMatch[2] ?? '') || null,
        stationQuery: cleanEntityPhrase(atForMatch[1] ?? '') || null,
        landmarkQuery: null,
        lineQuery: matchedLine,
        excludeLineIds,
        preferredRouteMode,
        dayType,
        timingDayType,
        paymentHint,
      };
    }
    if (forAtMatch) {
      return {
        kind: 'PLATFORM_QUERY',
        rawQuery: query,
        originQuery: null,
        destinationQuery: cleanEntityPhrase(forAtMatch[1] ?? '') || null,
        stationQuery: cleanEntityPhrase(forAtMatch[2] ?? '') || null,
        landmarkQuery: null,
        lineQuery: matchedLine,
        excludeLineIds,
        preferredRouteMode,
        dayType,
        timingDayType,
        paymentHint,
      };
    }
    const stationOnly = extractStationAfterKeywords(query, [
      /\b(which|what|what\s+is|tell\s+me|find|check|metro|train|platforms?|number|no|at|from|in|for|the)\b/gi,
    ]);
    return {
      kind: 'PLATFORM_QUERY',
      rawQuery: query,
      originQuery: null,
      destinationQuery: null,
      stationQuery: stationOnly,
      landmarkQuery: null,
      lineQuery: matchedLine,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  if (
    hasRoutePair ||
    (hadAvoidPhrase && endpoints.originQuery && endpoints.destinationQuery)
  ) {
    return {
      kind: isFareQuestion && !/\b(route|fastest|changes?|walk|avoid|via)\b/.test(lower)
        ? 'FARE_QUERY'
        : 'ROUTE_PLAN',
      rawQuery: query,
      originQuery: endpoints.originQuery,
      destinationQuery: endpoints.destinationQuery,
      stationQuery: null,
      landmarkQuery: null,
      lineQuery: null,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  // Exit gate intent: "which gate should I exit from at Rajiv Chowk for Palika Bazaar" or "exit gate for India Gate"
  if (/\b(gate|gates|exit|exit\s+for)\b/.test(lower)) {
    const atForMatch = query.match(
      /\b(?:at|from)\s+(.+?)\s+(?:for|to|near|towards)\s+(.+)$/i,
    );
    const forAtMatch = query.match(
      /\b(?:for|to|near|towards)\s+(.+?)\s+(?:at|from)\s+(.+)$/i,
    );
    if (atForMatch) {
      return {
        kind: 'EXIT_GATE',
        rawQuery: query,
        originQuery: null,
        destinationQuery: null,
        stationQuery: cleanPhrase(atForMatch[1] ?? '') || null,
        landmarkQuery: cleanPhrase(atForMatch[2] ?? '') || null,
        lineQuery: null,
        excludeLineIds,
        preferredRouteMode,
        dayType,
        timingDayType,
        paymentHint,
      };
    }
    if (forAtMatch) {
      return {
        kind: 'EXIT_GATE',
        rawQuery: query,
        originQuery: null,
        destinationQuery: null,
        stationQuery: cleanPhrase(forAtMatch[2] ?? '') || null,
        landmarkQuery: cleanPhrase(forAtMatch[1] ?? '') || null,
        lineQuery: null,
        excludeLineIds,
        preferredRouteMode,
        dayType,
        timingDayType,
        paymentHint,
      };
    }

    const landmark = extractStationAfterKeywords(query, [
      /\b(which|what|best|nearest|recommended|should\s+i|take|use|exit|from|at|for|to|gate|gates)\b/gi,
    ]);
    return {
      kind: 'EXIT_GATE',
      rawQuery: query,
      originQuery: null,
      destinationQuery: null,
      stationQuery: landmark,
      landmarkQuery: landmark,
      lineQuery: null,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  // Nearby stations
  if (
    /\b(near\s+me|nearby|nearest\s+(?:metro|station)|closest\s+(?:metro|station))\b/.test(
      lower,
    )
  ) {
    return {
      kind: 'NEARBY_STATIONS',
      rawQuery: query,
      originQuery: null,
      destinationQuery: null,
      stationQuery: null,
      landmarkQuery: null,
      lineQuery: null,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  // First / last metro timings
  if (
    /\b(first|last|early|late|timing|timings|schedule|opening|closing|time)\b/.test(
      lower,
    ) &&
    !/\b(travel\s+time|how\s+long)\b/.test(lower)
  ) {
    const stationQuery = extractStationAfterKeywords(query, [
      /\b(what\s+is|tell\s+me|when\s+is|first|last|metro|train|timings?|schedule|opening|closing|time|at|from|for|on|sunday|saturday|weekday|today)\b/gi,
    ]);
    return {
      kind: 'TIMINGS',
      rawQuery: query,
      originQuery: null,
      destinationQuery: null,
      stationQuery,
      landmarkQuery: null,
      lineQuery: null,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  // Facilities / parking / washroom / food courts / snacks / ATM / lift
  if (
    /\b(parking|park|toilet|toilets|washroom|washrooms|restroom|elevated|underground|facility|facilities|amenities|cycle|motorcycle|two\s*wheeler|food\s*court|food\s*courts|food|snack|snacks|cafe|eat|eating|atm|atms|lift|lifts|elevator|elevators)\b/.test(
      lower,
    )
  ) {
    const stationQuery = extractStationAfterKeywords(query, [
      /\b(does|is|are|have|has|any|which|what|where|stations?|parking|park|toilet|toilets|washroom|washrooms|restroom|elevated|underground|facility|facilities|amenities|food\s*courts?|food|snacks?|cafes?|eat|eating|atms?|lifts?|elevators?|metro|available|near|at|in|for|with)\b/gi,
    ]);
    return {
      kind: 'FACILITIES',
      rawQuery: query,
      originQuery: null,
      destinationQuery: null,
      stationQuery,
      landmarkQuery: null,
      lineQuery: null,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  // Line / interchange queries
  const matchedLine = extractLineQuery(query, availableLines);
  if (
    matchedLine !== null ||
    /\b(which\s+line|lines\s+(?:at|serve|connect)|interchange|stations\s+on)\b/.test(
      lower,
    )
  ) {
    const stationQuery =
      matchedLine === null
        ? extractStationAfterKeywords(query, [
            /\b(which|what|lines?|interchange|interchanges|connect|serve|at|on|in|for|station)\b/gi,
          ])
        : null;
    return {
      kind: 'LINE_INFO',
      rawQuery: query,
      originQuery: null,
      destinationQuery: null,
      stationQuery,
      landmarkQuery: null,
      lineQuery: matchedLine,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  if (isFareQuestion) {
    return {
      kind: 'FARE_QUERY',
      rawQuery: query,
      originQuery: endpoints.originQuery,
      destinationQuery: endpoints.destinationQuery,
      stationQuery: null,
      landmarkQuery: null,
      lineQuery: null,
      excludeLineIds,
      preferredRouteMode,
      dayType,
      timingDayType,
      paymentHint,
    };
  }

  return {
    kind: 'HELP',
    rawQuery: query,
    originQuery: null,
    destinationQuery: null,
    stationQuery: null,
    landmarkQuery: null,
    lineQuery: null,
    excludeLineIds,
    preferredRouteMode,
    dayType,
    timingDayType,
    paymentHint,
  };
}
