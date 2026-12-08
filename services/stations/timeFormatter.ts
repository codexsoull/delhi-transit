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
