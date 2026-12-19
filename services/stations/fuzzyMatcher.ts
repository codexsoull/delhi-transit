/**
 * Pure TypeScript typo-tolerant fuzzy text matcher and multi-source station/landmark
 * ranking engine (station names + aliases + exit gate landmarks + facilities).
 *
 * Kept free of React Native / Expo imports so it runs in Node.js CI.
 */

import type {
  OfflineStationRecord,
  StationAliasRecord,
  StationFacilityRecord,
  StationGateRecord,
} from '../storage/types';
import { formatGateLandmark } from './textFormatters';

export interface NormalizedFuzzyText {
  readonly normalized: string;
  readonly collapsed: string;
  readonly tokens: readonly string[];
}

export interface FuzzyStationCorpus {
  readonly stations: readonly OfflineStationRecord[];
  readonly aliases: readonly StationAliasRecord[];
  readonly gates: readonly StationGateRecord[];
  readonly facilities?: readonly StationFacilityRecord[];
}

export type FuzzyMatchSource = 'station' | 'alias' | 'landmark' | 'facility';

export interface RankedStationMatch {
  readonly station: OfflineStationRecord;
  readonly score: number;
  readonly matchSubtitle?: string;
  readonly matchedVia?: FuzzyMatchSource;
  readonly matchedAlias?: string;
  readonly primaryFormerName?: string;
}

export function normalizeFuzzyTokens(raw: string): NormalizedFuzzyText {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) {
    return { normalized: '', collapsed: '', tokens: [] };
  }
  const tokens = normalized.split(' ').filter((t) => t.length > 0);
  return {
    normalized,
    collapsed: normalized.replace(/\s+/g, ''),
    tokens,
  };
}

/**
 * Computes Levenshtein edit distance bounded by `maxDistance`.
 * Returns `null` immediately if edit distance exceeds `maxDistance`.
 */
export function boundedLevenshteinDistance(
  a: string,
  b: string,
  maxDistance: number,
): number | null {
  if (a === b) return 0;
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDistance) {
    return null;
  }
  if (lenA === 0) return lenB <= maxDistance ? lenB : null;
  if (lenB === 0) return lenA <= maxDistance ? lenA : null;

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);
  for (let j = 0; j <= lenB; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= lenA; i += 1) {
    curr[0] = i;
    let rowMin = curr[0]!;
    const charA = a.charCodeAt(i - 1);

    for (let j = 1; j <= lenB; j += 1) {
      const cost = charA === b.charCodeAt(j - 1) ? 0 : 1;
      const del = prev[j]! + 1;
      const ins = curr[j - 1]! + 1;
      const sub = prev[j - 1]! + cost;
      const val = Math.min(del, ins, sub);
      curr[j] = val;
      if (val < rowMin) {
        rowMin = val;
      }
    }

    if (rowMin > maxDistance) {
      return null;
    }

    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  const dist = prev[lenB]!;
  return dist <= maxDistance ? dist : null;
}

/**
 * Scores a query string against a candidate text with exact, prefix, substring,
 * collapsed-space, and bounded-Levenshtein multi-token matching.
 */
export function scoreFuzzyTextMatch(query: string, candidate: string): number {
  const q = normalizeFuzzyTokens(query);
  const c = normalizeFuzzyTokens(candidate);
  if (!q.normalized || !c.normalized) {
    return 0;
  }

  if (c.normalized === q.normalized) {
    return 200;
  }
  if (c.normalized.startsWith(q.normalized)) {
    return 160;
  }
  if (c.normalized.includes(q.normalized)) {
    return 130;
  }
  if (q.collapsed.length >= 4 && c.collapsed.includes(q.collapsed)) {
    return 115;
  }

  const queryTokens =
    q.tokens.filter((t) => t.length >= 2).length > 0
      ? q.tokens.filter((t) => t.length >= 2)
      : q.tokens;

  if (queryTokens.length === 0 || c.tokens.length === 0) {
    return 0;
  }

  let totalScore = 0;
  for (const qt of queryTokens) {
    let bestTokenScore = 0;
    const maxDist = qt.length >= 7 ? 2 : 1;

    for (const ct of c.tokens) {
      if (ct === qt) {
        bestTokenScore = Math.max(bestTokenScore, 50);
        break;
      }
      if (ct.startsWith(qt)) {
        bestTokenScore = Math.max(bestTokenScore, 40);
        continue;
      }
      if (qt.length >= 4 && Math.abs(qt.length - ct.length) <= maxDist) {
        const dist = boundedLevenshteinDistance(qt, ct, maxDist);
        if (dist === 1) {
          bestTokenScore = Math.max(bestTokenScore, 32);
        } else if (dist === 2) {
          bestTokenScore = Math.max(bestTokenScore, 22);
        }
      }
    }

    if (bestTokenScore === 0) {
      return 0;
    }
    totalScore += bestTokenScore;
  }

  return totalScore;
}

export function rankFuzzyStationSearch(
  query: string,
  corpus: FuzzyStationCorpus,
  options?: {
    readonly excludeStationId?: string | null;
    readonly limit?: number;
  },
): readonly RankedStationMatch[] {
  const { normalized } = normalizeFuzzyTokens(query);
  if (!normalized) {
    return [];
  }

  const limit = options?.limit ?? 25;
  const excludeStationId = options?.excludeStationId ?? null;

  const aliasesByStation = new Map<string, StationAliasRecord[]>();
  for (const alias of corpus.aliases) {
    const list = aliasesByStation.get(alias.stationId);
    if (list) {
      list.push(alias);
    } else {
      aliasesByStation.set(alias.stationId, [alias]);
    }
  }

  const gatesByStation = new Map<string, StationGateRecord[]>();
  for (const gate of corpus.gates) {
    const list = gatesByStation.get(gate.stationId);
    if (list) {
      list.push(gate);
    } else {
      gatesByStation.set(gate.stationId, [gate]);
    }
  }

  const facilityByStation = new Map<string, StationFacilityRecord>();
  if (corpus.facilities) {
    for (const fac of corpus.facilities) {
      facilityByStation.set(fac.stationId, fac);
    }
  }

  const ranked: RankedStationMatch[] = [];

  for (const station of corpus.stations) {
    if (excludeStationId && station.stationId === excludeStationId) {
      continue;
    }

    let bestScore = scoreFuzzyTextMatch(query, station.stationName);
    let bestSubtitle: string | undefined;
    let matchedVia: FuzzyMatchSource = 'station';
    let matchedAlias: string | undefined;

    const stationAliases = aliasesByStation.get(station.stationId) ?? [];
    const primaryFormer = stationAliases.find((a) => a.isPrimaryFormerName)?.aliasName;

    for (const alias of stationAliases) {
      const weight = alias.aliasType === 'FORMER_NAME' ? 0.98 : 0.95;
      const aliasScore = scoreFuzzyTextMatch(query, alias.aliasName) * weight;
      if (aliasScore > bestScore) {
        bestScore = aliasScore;
        matchedAlias = alias.aliasName;
        bestSubtitle =
          alias.aliasType === 'FORMER_NAME'
            ? `Formerly ${alias.aliasName}`
            : `Also known as "${alias.aliasName}"`;
        matchedVia = 'alias';
      }
    }

    if (!bestSubtitle && primaryFormer) {
      bestSubtitle = `Formerly ${primaryFormer}`;
    }

    for (const gate of gatesByStation.get(station.stationId) ?? []) {
      const targetText = `${gate.gateName} ${gate.landmark ?? ''}`.trim();
      const gateScore = scoreFuzzyTextMatch(query, targetText) * 0.9;
      if (gateScore > bestScore) {
        bestScore = gateScore;
        const cleanLandmark = gate.landmark ? formatGateLandmark(gate.landmark) : '';
        bestSubtitle = cleanLandmark
          ? `Near ${gate.gateName} · ${cleanLandmark}`
          : `Gate ${gate.gateName}`;
        matchedVia = 'landmark';
      }
    }

    const fac = facilityByStation.get(station.stationId);
    if (fac?.parkingDetails) {
      const facScore = scoreFuzzyTextMatch(query, fac.parkingDetails) * 0.85;
      if (facScore > bestScore) {
        bestScore = facScore;
        bestSubtitle = `Near ${fac.parkingDetails}`;
        matchedVia = 'facility';
      }
    }

    if (bestScore > 0) {
      ranked.push({
        station,
        score: bestScore,
        matchSubtitle: bestSubtitle,
        matchedVia,
        matchedAlias,
        primaryFormerName: primaryFormer,
      });
    }
  }

  ranked.sort((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score;
    }
    if (a.station.normalizedName !== b.station.normalizedName) {
      return a.station.normalizedName < b.station.normalizedName ? -1 : 1;
    }
    return a.station.stationId < b.station.stationId
      ? -1
      : a.station.stationId > b.station.stationId
        ? 1
        : 0;
  });

  return ranked.slice(0, limit);
}
