/**
 * Pure TypeScript station exit-gate recommender & landmark matcher.
 *
 * Kept free of React Native / Expo imports so it executes in Node.js CI.
 * Never fabricates landmark matches when no gate text or coordinates match.
 */

import {
  calculateHaversineDistanceMeters,
  type GeoCoordinates,
} from '../location/nearbyStations';
import type { StationGateRecord } from '../storage/types';

export interface GateRecommendation {
  readonly gate: StationGateRecord;
  readonly score: number;
  readonly textScore: number;
  readonly isRecommended: boolean;
  readonly matchReasons: readonly string[];
  readonly distanceMeters: number | null;
  readonly estimatedWalkMinutes: number | null;
}

export interface RecommendExitGatesOptions {
  readonly destinationQuery?: string;
  readonly targetCoords?: GeoCoordinates | null;
  readonly onlyAccessible?: boolean;
}

function normalizeTokens(raw: string): {
  readonly normalized: string;
  readonly tokens: readonly string[];
} {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) {
    return { normalized: '', tokens: [] };
  }
  const tokens = normalized.split(' ').filter((token) => token.length >= 2);
  return { normalized, tokens };
}

/**
 * Deterministically ranks a station's exit gates by landmark query match,
 * straight-line Haversine proximity to target coordinates, and accessibility.
 */
export function recommendExitGates(
  gates: readonly StationGateRecord[],
  options?: RecommendExitGatesOptions,
): readonly GateRecommendation[] {
  const onlyAccessible = options?.onlyAccessible === true;
  const filteredGates = onlyAccessible
    ? gates.filter((g) => g.isAccessible === true)
    : [...gates];

  const { normalized: queryNorm, tokens: queryTokens } = normalizeTokens(
    options?.destinationQuery ?? '',
  );
  const hasQuery = queryNorm.length > 0 && queryTokens.length > 0;
  const targetCoords = options?.targetCoords ?? null;

  const scored = filteredGates.map((gate) => {
    const landmarkRaw = gate.landmark ?? '';
    const { normalized: landmarkNorm, tokens: landmarkTokens } = normalizeTokens(
      `${gate.gateName} ${landmarkRaw}`,
    );

    let textScore = 0;
    const matchReasons: string[] = [];

    if (hasQuery && landmarkNorm.length > 0) {
      if (landmarkNorm.includes(queryNorm)) {
        textScore += 100;
      }

      let matchedTokenCount = 0;
      for (const qToken of queryTokens) {
        const matched = landmarkTokens.some(
          (lToken) => lToken === qToken || lToken.startsWith(qToken),
        );
        if (matched) {
          textScore += 40;
          matchedTokenCount += 1;
        }
      }

      if (textScore > 0 && landmarkRaw.trim().length > 0) {
        matchReasons.push(`Matches "${landmarkRaw.trim()}"`);
      } else if (matchedTokenCount > 0) {
        matchReasons.push(`Matches ${gate.gateName}`);
      }
    }

    let distanceMeters: number | null = null;
    let estimatedWalkMinutes: number | null = null;
    let proximityScore = 0;

    if (
      targetCoords !== null &&
      gate.latitude !== null &&
      gate.longitude !== null
    ) {
      distanceMeters = Math.round(
        calculateHaversineDistanceMeters(targetCoords, {
          latitude: gate.latitude,
          longitude: gate.longitude,
        }),
      );
      estimatedWalkMinutes = Math.max(1, Math.round(distanceMeters / 80));
      proximityScore = Math.max(0, 60 - distanceMeters / 25);
      matchReasons.push(
        `${distanceMeters} m (~${estimatedWalkMinutes} min walk)`,
      );
    }

    if (gate.isAccessible === true) {
      matchReasons.push('Step-free / Accessible');
    }

    const accessBonus = gate.isAccessible === true ? 10 : 0;
    const score = textScore + proximityScore + accessBonus;

    return {
      gate,
      score,
      textScore,
      distanceMeters,
      estimatedWalkMinutes,
      matchReasons,
    };
  });

  scored.sort((a, b) => {
    if (a.score !== b.score) {
      return b.score - a.score;
    }
    if (a.distanceMeters !== null && b.distanceMeters !== null) {
      if (a.distanceMeters !== b.distanceMeters) {
        return a.distanceMeters - b.distanceMeters;
      }
    }
    if (a.gate.gateName !== b.gate.gateName) {
      return a.gate.gateName < b.gate.gateName ? -1 : 1;
    }
    return a.gate.gateId < b.gate.gateId
      ? -1
      : a.gate.gateId > b.gate.gateId
        ? 1
        : 0;
  });

  const bestTextScore = scored.reduce(
    (max, item) => Math.max(max, item.textScore),
    0,
  );
  const canRecommendByQuery = hasQuery && bestTextScore > 0;
  const canRecommendByCoords = !hasQuery && targetCoords !== null;

  return scored.map((item, idx) => {
    let isRecommended = false;
    if (canRecommendByQuery) {
      isRecommended =
        item.textScore > 0 && item.score >= scored[0]!.score - 20 && idx < 2;
    } else if (canRecommendByCoords && item.distanceMeters !== null) {
      isRecommended = idx === 0;
    }

    return {
      gate: item.gate,
      score: item.score,
      textScore: item.textScore,
      isRecommended,
      matchReasons: item.matchReasons,
      distanceMeters: item.distanceMeters,
      estimatedWalkMinutes: item.estimatedWalkMinutes,
    };
  });
}
