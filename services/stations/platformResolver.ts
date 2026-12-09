/**
 * Pure TypeScript station platform lookup & disambiguation helper.
 *
 * Strictly zero-hallucination: matches exact normalized direction headsign first,
 * then falls back to unambiguous substring/token matching within the same
 * `(stationId, lineId)`. Returns `null` whenever absent or ambiguous.
 *
 * Kept free of React Native / Expo imports and `@/` aliases for Node CI.
 */

import type { StationPlatformRecord } from '../storage/types';

export function normalizeDirectionHeadsign(raw: string): string {
  let cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  cleaned = cleaned.replace(/^(?:towards|to|bound for)\s+/i, '').trim();
  return cleaned;
}

const TOKEN_STOP_WORDS = new Set([
  'metro',
  'station',
  'city',
  'sector',
  'phase',
  'marg',
  'road',
  'chowk',
  'vihar',
  'nagar',
  'enclave',
  'park',
]);

function significantTokens(normalized: string): string[] {
  return normalized
    .split(' ')
    .filter((t) => t.length >= 2 && !TOKEN_STOP_WORDS.has(t));
}

/**
 * Resolves the boarding platform for `(stationId, lineId, headsign)`.
 * Never guesses when multiple candidates match or when `station_platforms` is empty.
 */
export function resolveBoardingPlatform(
  platforms: readonly StationPlatformRecord[],
  stationId: string,
  lineId: string | null | undefined,
  headsign: string | null | undefined,
): StationPlatformRecord | null {
  if (!stationId || !lineId || !headsign || platforms.length === 0) {
    return null;
  }

  const normTarget = normalizeDirectionHeadsign(headsign);
  if (!normTarget) {
    return null;
  }

  const scoped = platforms.filter(
    (p) => p.stationId === stationId && p.lineId === lineId,
  );
  if (scoped.length === 0) {
    return null;
  }

  // Pass 1: exact normalized direction headsign match
  const exactMatches = scoped.filter(
    (p) => normalizeDirectionHeadsign(p.directionHeadsign) === normTarget,
  );
  if (exactMatches.length === 1) {
    return exactMatches[0]!;
  }
  if (exactMatches.length > 1) {
    return null;
  }

  // Pass 2: unambiguous terminal/corridor substring match
  const substringMatches = scoped.filter((p) => {
    const normCand = normalizeDirectionHeadsign(p.directionHeadsign);
    return (
      normCand.length > 0 &&
      (normCand.includes(normTarget) || normTarget.includes(normCand))
    );
  });
  if (substringMatches.length === 1) {
    return substringMatches[0]!;
  }
  if (substringMatches.length > 1) {
    return null;
  }

  // Pass 3: unambiguous significant-token match (e.g. "Noida Electronic City" -> "Noida")
  const targetTokens = significantTokens(normTarget);
  if (targetTokens.length === 0) {
    return null;
  }
  const tokenMatches = scoped.filter((p) => {
    const candTokens = significantTokens(
      normalizeDirectionHeadsign(p.directionHeadsign),
    );
    return candTokens.some((ct) => targetTokens.includes(ct));
  });
  return tokenMatches.length === 1 ? tokenMatches[0]! : null;
}

/**
 * Finds all matching platform rows for a station, optionally narrowed by line
 * or direction/destination query tokens.
 */
export function resolvePlatformsForDirectionQuery(
  platforms: readonly StationPlatformRecord[],
  stationId: string,
  directionQuery: string | null,
  preferredLineId?: string | null,
): readonly StationPlatformRecord[] {
  const scoped = platforms.filter(
    (p) =>
      p.stationId === stationId &&
      (!preferredLineId || p.lineId === preferredLineId),
  );
  if (scoped.length === 0) {
    return [];
  }
  if (!directionQuery || directionQuery.trim().length === 0) {
    return scoped;
  }

  const normQuery = normalizeDirectionHeadsign(directionQuery);
  if (!normQuery) {
    return scoped;
  }

  const exact = scoped.filter(
    (p) => normalizeDirectionHeadsign(p.directionHeadsign) === normQuery,
  );
  if (exact.length > 0) {
    return exact;
  }

  const sub = scoped.filter((p) => {
    const normCand = normalizeDirectionHeadsign(p.directionHeadsign);
    return normCand.includes(normQuery) || normQuery.includes(normCand);
  });
  if (sub.length > 0) {
    return sub;
  }

  const qTokens = significantTokens(normQuery);
  if (qTokens.length === 0) {
    return [];
  }
  return scoped.filter((p) => {
    const candTokens = normalizeDirectionHeadsign(p.directionHeadsign).split(' ');
    return qTokens.some((qt) =>
      candTokens.some((ct) => ct === qt || (qt.length >= 4 && ct.startsWith(qt))),
    );
  });
}
