/**
 * Pure TypeScript schedule time formatter.
 *
 * Converts `HH:MM:SS` or `HH:MM` strings (including post-midnight GTFS hours
 * >= 24 such as `24:15:00` or `25:05:00`) into clean commuter-friendly `HH:MM`.
 */

export function formatScheduleTimeHHMM(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '—';
  const trimmed = raw.trim();
  if (!trimmed) return '—';

  const match = trimmed.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!match) return '—';

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (
    !Number.isInteger(hours) ||
    !Number.isInteger(minutes) ||
    hours < 0 ||
    hours > 47 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return '—';
  }

  const wrappedHours = hours % 24;
  return `${String(wrappedHours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function parseHHMMToMinutes(hhmm: string): number | null {
  const formatted = formatScheduleTimeHHMM(hhmm);
  if (formatted === '—') return null;
  const [hStr, mStr] = formatted.split(':');
  return Number(hStr) * 60 + Number(mStr);
}

/**
 * Estimates average service headway in whole minutes from first/last train
 * times and scheduled trip count (handling post-midnight wrap cleanly).
 */
export function estimateAverageHeadwayMinutes(
  firstTrainTime: string,
  lastTrainTime: string,
  tripCount: number,
): number | null {
  if (!Number.isFinite(tripCount) || tripCount < 2) {
    return null;
  }
  const firstMin = parseHHMMToMinutes(firstTrainTime);
  const lastMinRaw = parseHHMMToMinutes(lastTrainTime);
  if (firstMin === null || lastMinRaw === null) {
    return null;
  }
  const lastMin = lastMinRaw <= firstMin ? lastMinRaw + 1440 : lastMinRaw;
  const spanMinutes = lastMin - firstMin;
  if (spanMinutes <= 0) {
    return null;
  }
  return Math.max(1, Math.round(spanMinutes / Math.max(1, tripCount - 1)));
}

export interface ScheduledFrequencyTimingLike {
  readonly stationId: string;
  readonly lineId?: string;
  readonly dayType: string;
  readonly firstTrainTime: string;
  readonly lastTrainTime: string;
  readonly tripCount: number;
}

/**
 * Formats an offline scheduled frequency or service window label from
 * `station_timings` for the given clock time (`Every ~5 min` during operating
 * hours, or `Starts 06:00` outside operating hours).
 */
export function formatStationScheduledFrequency(
  timings: readonly ScheduledFrequencyTimingLike[],
  now: Date = new Date(),
  options?: {
    readonly lineId?: string | null;
    readonly includeNow?: boolean;
    readonly outsidePrefix?: 'Starts' | 'First train';
  },
): string | null {
  if (timings.length === 0) return null;

  const dow = now.getDay();
  const targetDay = dow === 0 ? 'SUNDAY' : dow === 6 ? 'SATURDAY' : 'WEEKDAY';
  const filtered = timings.filter(
    (t) =>
      (!options?.lineId || t.lineId === options.lineId) &&
      (t.dayType === targetDay || t.dayType === 'ALL'),
  );
  const candidates =
    filtered.length > 0
      ? filtered
      : timings.filter((t) => !options?.lineId || t.lineId === options.lineId);
  if (candidates.length === 0) return null;

  const nowMin = now.getHours() * 60 + now.getMinutes();
  let bestHeadway: number | null = null;
  let isOperatingNow = false;
  let earliestStartMin: number | null = null;
  let earliestStartStr: string | null = null;

  for (const t of candidates) {
    const firstStr = formatScheduleTimeHHMM(t.firstTrainTime);
    const firstMin = parseHHMMToMinutes(firstStr);
    const lastMinRaw = parseHHMMToMinutes(t.lastTrainTime);
    if (firstMin === null || lastMinRaw === null) continue;
    const lastMin = lastMinRaw <= firstMin ? lastMinRaw + 1440 : lastMinRaw;

    if (earliestStartMin === null || firstMin < earliestStartMin) {
      earliestStartMin = firstMin;
      earliestStartStr = firstStr;
    }

    const effectiveNow = nowMin < firstMin && lastMin >= 1440 && nowMin <= lastMin - 1440
      ? nowMin + 1440
      : nowMin;
    if (effectiveNow >= firstMin && effectiveNow <= lastMin) {
      isOperatingNow = true;
    }

    const hw = estimateAverageHeadwayMinutes(t.firstTrainTime, t.lastTrainTime, t.tripCount);
    if (hw !== null && (bestHeadway === null || hw < bestHeadway)) {
      bestHeadway = hw;
    }
  }

  if (isOperatingNow && bestHeadway !== null) {
    return options?.includeNow ? `Every ~${bestHeadway} min now` : `Every ~${bestHeadway} min`;
  }
  if (earliestStartStr !== null) {
    const prefix = options?.outsidePrefix ?? 'Starts';
    return `${prefix} ${earliestStartStr}`;
  }
  if (bestHeadway !== null) {
    return `Every ~${bestHeadway} min`;
  }
  return null;
}
