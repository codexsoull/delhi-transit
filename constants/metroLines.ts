/**
 * Visual color tokens for Delhi NCR Metro lines (all 11 operational corridors).
 * Tuned for unmistakable hue separation across Dark Graphite & Light Paper canvases.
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
  | 'aqua'
  | 'rapid';

export interface MetroLineVisualToken {
  id: MetroLineTokenId;
  label: string;
  color: string;
  textOnColor: '#FFFFFF' | '#0F1115';
}

const DARK_LINE_COLORS: Record<MetroLineTokenId, string> = {
  red: '#EF4444',
  yellow: '#FACC15',
  blue: '#3B82F6',
  green: '#22C55E',
  violet: '#8B5CF6',
  pink: '#F472B6',
  magenta: '#E879F9',
  grey: '#94A3B8',
  orange: '#F97316',
  aqua: '#06B6D4',
  rapid: '#38BDF8',
};

const LIGHT_LINE_COLORS: Record<MetroLineTokenId, string> = {
  red: '#EF4444',
  yellow: '#CA8A04',
  blue: '#2563EB',
  green: '#16A34A',
  violet: '#7C3AED',
  pink: '#DB2777',
  magenta: '#C026D3',
  grey: '#64748B',
  orange: '#F97316',
  aqua: '#0891B2',
  rapid: '#0284C7',
};

export const METRO_LINE_TOKENS: readonly MetroLineVisualToken[] = [
  { id: 'red', label: 'Red', color: DARK_LINE_COLORS.red, textOnColor: '#FFFFFF' },
  { id: 'yellow', label: 'Yellow', color: DARK_LINE_COLORS.yellow, textOnColor: '#0F1115' },
  { id: 'blue', label: 'Blue', color: DARK_LINE_COLORS.blue, textOnColor: '#FFFFFF' },
  { id: 'green', label: 'Green', color: DARK_LINE_COLORS.green, textOnColor: '#0F1115' },
  { id: 'violet', label: 'Violet', color: DARK_LINE_COLORS.violet, textOnColor: '#FFFFFF' },
  { id: 'pink', label: 'Pink', color: DARK_LINE_COLORS.pink, textOnColor: '#0F1115' },
  { id: 'magenta', label: 'Magenta', color: DARK_LINE_COLORS.magenta, textOnColor: '#0F1115' },
  { id: 'orange', label: 'Airport Express', color: DARK_LINE_COLORS.orange, textOnColor: '#FFFFFF' },
  { id: 'grey', label: 'Grey', color: DARK_LINE_COLORS.grey, textOnColor: '#0F1115' },
  { id: 'aqua', label: 'Aqua', color: DARK_LINE_COLORS.aqua, textOnColor: '#0F1115' },
  { id: 'rapid', label: 'Rapid Metro', color: DARK_LINE_COLORS.rapid, textOnColor: '#0F1115' },
] as const;

export function getMetroLineColor(
  lineId: MetroLineTokenId,
  mode: 'dark' | 'light' = 'dark',
): string {
  return mode === 'light' ? LIGHT_LINE_COLORS[lineId] : DARK_LINE_COLORS[lineId];
}

export function getMetroLineToken(
  lineId: MetroLineTokenId,
  mode: 'dark' | 'light' = 'dark',
): MetroLineVisualToken {
  const base =
    METRO_LINE_TOKENS.find((token) => token.id === lineId) ??
    METRO_LINE_TOKENS[8]!;
  if (mode === 'light') {
    const lightColor = LIGHT_LINE_COLORS[base.id];
    const darkTextIds: ReadonlySet<MetroLineTokenId> = new Set([]);
    return {
      ...base,
      color: lightColor,
      textOnColor: darkTextIds.has(base.id) ? '#0F1115' : '#FFFFFF',
    };
  }
  return base;
}

export function resolveMetroLineTokenId(
  lineCode?: string | null,
  lineId?: string | null,
): MetroLineTokenId {
  const candidate = `${lineCode ?? ''} ${lineId ?? ''}`.toLowerCase();
  if (candidate.includes('rapid')) return 'rapid';
  if (candidate.includes('red')) return 'red';
  if (candidate.includes('yellow')) return 'yellow';
  if (candidate.includes('blue')) return 'blue';
  if (candidate.includes('green')) return 'green';
  if (candidate.includes('violet')) return 'violet';
  if (candidate.includes('pink')) return 'pink';
  if (candidate.includes('magenta')) return 'magenta';
  if (candidate.includes('orange') || candidate.includes('airport')) return 'orange';
  if (candidate.includes('aqua')) return 'aqua';
  return 'grey';
}
