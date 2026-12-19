/**
 * Pure TypeScript snapshot-keyed in-memory cache and instant search helper for
 * offline SQLite reads. Kept free of React Native / Expo imports so unit tests
 * can run directly in Node.js CI.
 */

import {
  normalizeSearchQuery,
  type BoardingNodeRecord,
  type FareRuleRecord,
  type OfflineStationRecord,
  type OfflineTransitGraph,
  type SnapshotMetadata,
  type StationAliasRecord,
  type StationAmenityRecord,
  type StationFacilityRecord,
  type StationGateRecord,
  type StationPlatformRecord,
} from './types';

export function buildSnapshotCacheKey(
  databaseName: string,
  metadata: SnapshotMetadata,
): string {
  return [
    databaseName,
    metadata.schemaVersion,
    metadata.datasetVersionId,
    metadata.graphChecksumSha256,
    metadata.compiledAtUtc,
  ].join('|');
}

export class SnapshotRepositoryCache {
  private activeKey: string | null = null;
  private readonly slots = new Map<string, Promise<unknown>>();
  private readonly resolved = new Map<string, unknown>();

  get currentKey(): string | null {
    return this.activeKey;
  }

  clear(): void {
    this.activeKey = null;
    this.slots.clear();
    this.resolved.clear();
  }

  ensureKey(key: string): void {
    if (this.activeKey !== key) {
      this.activeKey = key;
      this.slots.clear();
      this.resolved.clear();
    }
  }

  async getOrLoad<T>(key: string, slot: string, loader: () => Promise<T>): Promise<T> {
    this.ensureKey(key);
    if (this.resolved.has(slot)) {
      return this.resolved.get(slot) as T;
    }
    const existing = this.slots.get(slot);
    if (existing) {
      return existing as Promise<T>;
    }
    const promise = loader()
      .then((value) => {
        if (this.activeKey === key) {
          this.resolved.set(slot, value);
        }
        return value;
      })
      .finally(() => {
        if (this.activeKey === key && this.slots.get(slot) === promise) {
          this.slots.delete(slot);
        }
      });
    this.slots.set(slot, promise);
    return promise;
  }

  getResolvedIfPresent<T>(key: string, slot: string): T | undefined {
    if (this.activeKey !== key) {
      return undefined;
    }
    return this.resolved.get(slot) as T | undefined;
  }

  setResolved<T>(key: string, slot: string, value: T): void {
    this.ensureKey(key);
    this.resolved.set(slot, value);
  }
}

export interface HydratedStationIndexes {
  readonly stationById: ReadonlyMap<string, OfflineStationRecord>;
  readonly nodesByStation: ReadonlyMap<string, readonly BoardingNodeRecord[]>;
  readonly gatesByStation: ReadonlyMap<string, readonly StationGateRecord[]>;
  readonly facilityByStation: ReadonlyMap<string, StationFacilityRecord>;
  readonly platformsByStation: ReadonlyMap<string, readonly StationPlatformRecord[]>;
  readonly amenityByStation: ReadonlyMap<string, StationAmenityRecord>;
  readonly fareRules?: readonly FareRuleRecord[];
  readonly graph?: OfflineTransitGraph;
}

export function indexByStation<T>(
  records: readonly T[],
  getStationId: (item: T) => string,
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of records) {
    const sid = getStationId(item);
    const list = map.get(sid);
    if (list) {
      list.push(item);
    } else {
      map.set(sid, [item]);
    }
  }
  return map;
}

function normalizeForSearch(raw: string): string {
  return normalizeSearchQuery(raw)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Performs synchronous in-memory station + alias prefix/substring search
 * matching hyphens/punctuation flexibly and prioritizing official names,
 * then `FORMER_NAME` aliases, then spelling/local aliases.
 */
export function filterCachedStations(
  query: string,
  stations: readonly OfflineStationRecord[],
  aliases: readonly StationAliasRecord[],
  limit = 25,
): OfflineStationRecord[] {
  const normalized = normalizeForSearch(query);
  const boundedLimit = Math.max(1, Math.min(limit, 100));

  if (normalized.length === 0) {
    return stations.slice(0, boundedLimit);
  }

  const aliasesByStation = new Map<
    string,
    { normAlias: string; isFormer: boolean }[]
  >();
  for (const alias of aliases) {
    const normAlias = normalizeForSearch(alias.aliasName);
    if (!normAlias) continue;
    const entry = { normAlias, isFormer: alias.aliasType === 'FORMER_NAME' };
    const list = aliasesByStation.get(alias.stationId);
    if (list) {
      list.push(entry);
    } else {
      aliasesByStation.set(alias.stationId, [entry]);
    }
  }

  const ranked: { station: OfflineStationRecord; tier: number }[] = [];
  for (const stn of stations) {
    const normName = normalizeForSearch(stn.normalizedName || stn.stationName);
    if (normName.startsWith(normalized)) {
      ranked.push({ station: stn, tier: 0 });
      continue;
    }
    const stAliases = aliasesByStation.get(stn.stationId) ?? [];
    if (stAliases.some((a) => a.isFormer && a.normAlias.startsWith(normalized))) {
      ranked.push({ station: stn, tier: 1 });
      continue;
    }
    if (stAliases.some((a) => a.normAlias.startsWith(normalized))) {
      ranked.push({ station: stn, tier: 2 });
      continue;
    }
    if (normName.includes(normalized)) {
      ranked.push({ station: stn, tier: 3 });
      continue;
    }
    if (stAliases.some((a) => a.normAlias.includes(normalized))) {
      ranked.push({ station: stn, tier: 4 });
    }
  }

  ranked.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.station.normalizedName < b.station.normalizedName) return -1;
    if (a.station.normalizedName > b.station.normalizedName) return 1;
    return a.station.stationId.localeCompare(b.station.stationId);
  });

  return ranked.slice(0, boundedLimit).map((item) => item.station);
}
