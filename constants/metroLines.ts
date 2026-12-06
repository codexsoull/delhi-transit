/**
 * Visual color tokens for Delhi NCR Metro lines.
 *
 * DATA INTEGRITY NOTE:
 * These entries define UI color tokens only (for badges, legends, and
 * visual system testing). Station lists, route graphs, schedules, and fares
 * must be loaded from validated authoritative datasets in future milestones.
 */

export type MetroLineTokenId =
  | 'red'
  | 'yellow'
  | 'blue'
  | 'green'
  | 'violet'
  | 'pink'
  | 'magenta'
  | 'grey'
  | 'orange'
  | 'aqua';

export interface MetroLineVisualToken {
  id: MetroLineTokenId;
  label: string;
  color: string;
  textOnColor: '#FFFFFF' | '#0F1115';
}

export const METRO_LINE_TOKENS: readonly MetroLineVisualToken[] = [
  { id: 'red', label: 'Red', color: '#EF4444', textOnColor: '#FFFFFF' },
  { id: 'yellow', label: 'Yellow', color: '#FACC15', textOnColor: '#0F1115' },
  { id: 'blue', label: 'Blue', color: '#2563EB', textOnColor: '#FFFFFF' },
  { id: 'green', label: 'Green', color: '#16A34A', textOnColor: '#FFFFFF' },
  { id: 'violet', label: 'Violet', color: '#7C3AED', textOnColor: '#FFFFFF' },
  { id: 'pink', label: 'Pink', color: '#EC4899', textOnColor: '#FFFFFF' },
  { id: 'magenta', label: 'Magenta', color: '#C026D3', textOnColor: '#FFFFFF' },
  { id: 'grey', label: 'Grey', color: '#64748B', textOnColor: '#FFFFFF' },
  { id: 'orange', label: 'Orange', color: '#F97316', textOnColor: '#FFFFFF' },
  { id: 'aqua', label: 'Aqua', color: '#0891B2', textOnColor: '#FFFFFF' },
] as const;

const LINE_COLOR_MAP: Record<MetroLineTokenId, string> = {
  red: '#EF4444',
  yellow: '#FACC15',
  blue: '#2563EB',
  green: '#16A34A',
  violet: '#7C3AED',
  pink: '#EC4899',
  magenta: '#C026D3',
  grey: '#64748B',
  orange: '#F97316',
  aqua: '#0891B2',
};

export function getMetroLineColor(lineId: MetroLineTokenId): string {
  return LINE_COLOR_MAP[lineId];
}
