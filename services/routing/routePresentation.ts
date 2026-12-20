/**
 * Pure TypeScript presentation helpers for Route Results (v1.3.0 Batch 1).
 *
 * Keeps zero `"Interchange"` jargon in transfer cards and hides empty exit-gate
 * sections honestly.
 */

export interface ActionFirstTransferParams {
  readonly isWalkTransfer: boolean;
  readonly fromStationName: string;
  readonly toStationName: string;
  readonly nextLineName: string | null;
  readonly nextPlatformLabel: string | null;
  readonly walkMinutes: number;
  readonly walkMeters: number;
  readonly requiresSeparateTicket: boolean;
}

export interface ActionFirstTransferCopy {
  readonly primaryAction: string;
  readonly secondaryDetail: string;
}

export function formatActionFirstTransfer(
  params: ActionFirstTransferParams,
): ActionFirstTransferCopy {
  const walkMin = Math.max(1, Math.round(params.walkMinutes));
  const walkM = Math.max(0, Math.round(params.walkMeters));
  const walkPart =
    walkM > 0 ? `~${walkMin} min walk (${walkM} m)` : `~${walkMin} min walk`;
  const ticketSuffix = params.requiresSeparateTicket ? ' · Separate ticket' : '';

  if (params.isWalkTransfer) {
    const linePart = params.nextLineName ? ` · ${params.nextLineName}` : '';
    return {
      primaryAction: `Walk to ${params.toStationName}${linePart}`,
      secondaryDetail: `From ${params.fromStationName} · ${walkPart}${ticketSuffix}`,
    };
  }

  const targetLine = params.nextLineName ?? 'next line';
  const platformPart = params.nextPlatformLabel
    ? ` · ${params.nextPlatformLabel}`
    : '';
  return {
    primaryAction: `Switch to ${targetLine}${platformPart}`,
    secondaryDetail: `At ${params.fromStationName} · ${walkPart}${ticketSuffix}`,
  };
}

export function formatLegDurationMinutes(durationSec: number): string {
  const minutes = Math.max(1, Math.round(durationSec / 60));
  return `~${minutes} min`;
}

export function shouldShowExitGatesSection(
  gates: readonly unknown[] | null | undefined,
): boolean {
  return Array.isArray(gates) && gates.length > 0;
}
