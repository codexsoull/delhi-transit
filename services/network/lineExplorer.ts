/**
 * Pure TypeScript offline network & line directory builder.
 *
 * Groups `boarding_nodes` by `lineId`, orders stations deterministically by
 * `sequenceOrder`, and identifies multi-line interchange stations without
 * any hardcoded line or station data.
 */

import type {
  BoardingNodeRecord,
  OfflineStationRecord,
} from '../storage/types';

export interface LineStationItem {
  readonly stationId: string;
  readonly stationName: string;
  readonly operatorId: string;
  readonly sequenceOrder: number | null;
  readonly isInterchange: boolean;
  readonly otherLineIds: readonly string[];
}

export interface NetworkLineSummary {
  readonly lineId: string;
  readonly lineCode: string;
  readonly operatorId: string;
  readonly stationCount: number;
  readonly interchangeCount: number;
  readonly stations: readonly LineStationItem[];
}

/**
 * Builds a deterministic directory of all metro lines present in the active
 * offline snapshot, ordered by `operatorId ASC`, `lineCode ASC`, `lineId ASC`.
 */
export function buildNetworkLineDirectory(
  stations: readonly OfflineStationRecord[],
  boardingNodes: readonly BoardingNodeRecord[],
): NetworkLineSummary[] {
  if (boardingNodes.length === 0) {
    return [];
  }

  const stationById = new Map<string, OfflineStationRecord>();
  for (const station of stations) {
    stationById.set(station.stationId, station);
  }

  // Track all distinct lines serving each physical station for interchange detection
  const linesPerStation = new Map<string, Set<string>>();
  for (const node of boardingNodes) {
    let set = linesPerStation.get(node.stationId);
    if (!set) {
      set = new Set<string>();
      linesPerStation.set(node.stationId, set);
    }
    set.add(node.lineId);
  }

  interface LineBucket {
    readonly lineId: string;
    readonly lineCode: string;
    readonly operatorId: string;
    readonly stationSeq: Map<string, number | null>;
  }

  const buckets = new Map<string, LineBucket>();
  for (const node of boardingNodes) {
    let bucket = buckets.get(node.lineId);
    if (!bucket) {
      bucket = {
        lineId: node.lineId,
        lineCode: node.lineCode,
        operatorId: node.operatorId,
        stationSeq: new Map<string, number | null>(),
      };
      buckets.set(node.lineId, bucket);
    }

    const existingSeq = bucket.stationSeq.get(node.stationId);
    const candidateSeq =
      typeof node.sequenceOrder === 'number' && Number.isFinite(node.sequenceOrder)
        ? node.sequenceOrder
        : null;

    if (existingSeq === undefined) {
      bucket.stationSeq.set(node.stationId, candidateSeq);
    } else if (
      candidateSeq !== null &&
      (existingSeq === null || candidateSeq < existingSeq)
    ) {
      bucket.stationSeq.set(node.stationId, candidateSeq);
    }
  }

  const summaries: NetworkLineSummary[] = [];

  for (const bucket of buckets.values()) {
    const lineStations: LineStationItem[] = [];
    let interchangeCount = 0;

    for (const [stationId, sequenceOrder] of bucket.stationSeq.entries()) {
      const stationRec = stationById.get(stationId);
      const stationName = stationRec?.stationName ?? stationId;
      const operatorId = stationRec?.operatorId ?? bucket.operatorId;
      const allLines = linesPerStation.get(stationId);
      const otherLineIds = allLines
        ? [...allLines].filter((lid) => lid !== bucket.lineId).sort()
        : [];
      const isInterchange = otherLineIds.length > 0;
      if (isInterchange) {
        interchangeCount += 1;
      }

      lineStations.push({
        stationId,
        stationName,
        operatorId,
        sequenceOrder,
        isInterchange,
        otherLineIds,
      });
    }

    lineStations.sort((a, b) => {
      if (a.sequenceOrder !== null && b.sequenceOrder !== null) {
        if (a.sequenceOrder !== b.sequenceOrder) {
          return a.sequenceOrder - b.sequenceOrder;
        }
      } else if (a.sequenceOrder !== null && b.sequenceOrder === null) {
        return -1;
      } else if (a.sequenceOrder === null && b.sequenceOrder !== null) {
        return 1;
      }

      if (a.stationName < b.stationName) return -1;
      if (a.stationName > b.stationName) return 1;
      if (a.stationId < b.stationId) return -1;
      if (a.stationId > b.stationId) return 1;
      return 0;
    });

    summaries.push({
      lineId: bucket.lineId,
      lineCode: bucket.lineCode,
      operatorId: bucket.operatorId,
      stationCount: lineStations.length,
      interchangeCount,
      stations: lineStations,
    });
  }

  summaries.sort((a, b) => {
    if (a.operatorId < b.operatorId) return -1;
    if (a.operatorId > b.operatorId) return 1;
    if (a.lineCode < b.lineCode) return -1;
    if (a.lineCode > b.lineCode) return 1;
    if (a.lineId < b.lineId) return -1;
    if (a.lineId > b.lineId) return 1;
    return 0;
  });

  return summaries;
}
