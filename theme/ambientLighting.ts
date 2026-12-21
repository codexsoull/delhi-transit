/**
 * Pure TypeScript Direction A ambient lighting math and color tokens.
 *
 * Implements a banding-free 5-stop eased exponential alpha decay curve,
 * Yellow Line luminance capping, dual-corridor deduplication, specular
 * top catch-light tinting, and Live Guidance approaching-interchange
 * corridor previews.
 *
 * Zero React Native / Expo imports so it executes directly in Node offline tests.
 */

export type AmbientThemeMode = 'dark' | 'light';

export const AMBIENT_STOP_LOCATIONS: readonly [number, number, number, number, number] = [
  0, 0.24, 0.48, 0.74, 1,
];

export const AMBIENT_STOP_WEIGHTS: readonly [number, number, number, number, number] = [
  1.0, 0.65, 0.28, 0.08, 0.0,
];

export const AMBIENT_SCROLL_FADE_END_PX = 140;
export const AMBIENT_BREATHING_HALF_CYCLE_MS = 2000;
export const AMBIENT_CROSSFADE_DURATION_MS = 450;

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface LiveAmbientCheckpoint {
  readonly lineId: string;
  readonly lineCode: string;
  readonly role: string;
  readonly transfer?: {
    readonly toLineId: string;
    readonly toLineCode: string;
  };
}

export interface CorridorRef {
  readonly lineId: string;
  readonly lineCode: string;
}

function roundAlpha(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000;
}

export function parseHexRgb(hex: string): RgbColor | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return null;
  }
  return {
    r: Number.parseInt(cleaned.slice(0, 2), 16),
    g: Number.parseInt(cleaned.slice(2, 4), 16),
    b: Number.parseInt(cleaned.slice(4, 6), 16),
  };
}

function normalizeHexString(hex: string): string | null {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return null;
  }
  return `#${cleaned.toUpperCase()}`;
}

/**
 * Detects Yellow Line / high-luminance yellow hues (`#FACC15`, `#CA8A04`, etc.)
 * so peak ambient opacity stays crisp instead of looking muddy on OLED dark surfaces.
 */
export function isYellowAmbientColor(hex: string): boolean {
  const rgb = parseHexRgb(hex);
  if (!rgb) {
    return false;
  }
  return rgb.r >= 180 && rgb.g >= 130 && rgb.b <= 90;
}

export function resolveAmbientPeakOpacity(
  hex: string,
  mode: AmbientThemeMode,
): number {
  const isYellow = isYellowAmbientColor(hex);
  if (mode === 'dark') {
    return isYellow ? 0.13 : 0.17;
  }
  return isYellow ? 0.09 : 0.1;
}

/**
 * Produces 5 eased exponential RGBA gradient stops fading smoothly to alpha 0.
 */
export function buildAmbientGradientStops(
  hex: string,
  mode: AmbientThemeMode,
): readonly [string, string, string, string, string] {
  const rgb = parseHexRgb(hex) ?? { r: 124, g: 92, b: 255 };
  const peak = resolveAmbientPeakOpacity(hex, mode);
  return AMBIENT_STOP_WEIGHTS.map(
    (weight) => `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${roundAlpha(peak * weight)})`,
  ) as unknown as readonly [string, string, string, string, string];
}

/**
 * Deduplicates valid 6-digit hex colors (case-insensitive) and returns 1 or 2
 * corridor colors, falling back to `fallbackHex` when none are valid.
 */
export function normalizeAmbientColors(
  colors: readonly (string | null | undefined)[],
  fallbackHex: string,
): readonly string[] {
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const candidate of colors) {
    if (typeof candidate !== 'string') continue;
    const normalized = normalizeHexString(candidate);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    unique.push(normalized);
    if (unique.length === 2) break;
  }

  if (unique.length === 0) {
    return [normalizeHexString(fallbackHex) ?? '#7C5CFF'];
  }
  return unique;
}

/**
 * Resolves 1 or 2 specular top catch-light RGBA strings for hero `GlassSurface` cards.
 */
export function resolveCatchLightColors(
  accentColors: readonly (string | null | undefined)[],
  mode: AmbientThemeMode,
): readonly string[] {
  const unique: string[] = [];
  const seen = new Set<string>();

  for (const candidate of accentColors) {
    if (typeof candidate !== 'string') continue;
    const normalized = normalizeHexString(candidate);
    if (!normalized || seen.has(normalized)) continue;
    const rgb = parseHexRgb(normalized);
    if (!rgb) continue;
    seen.add(normalized);

    const isYellow = isYellowAmbientColor(normalized);
    const alpha =
      mode === 'dark' ? (isYellow ? 0.19 : 0.22) : isYellow ? 0.16 : 0.18;
    unique.push(`rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`);
    if (unique.length === 2) break;
  }

  return unique;
}

/**
 * Resolves active-leg corridor (and upcoming transfer corridor within 2 stops)
 * for calm Live Guidance crossfades.
 */
export function resolveLiveAmbientCorridors(
  checkpoints: readonly LiveAmbientCheckpoint[],
  currentIndex: number,
): readonly CorridorRef[] {
  if (checkpoints.length === 0) {
    return [];
  }
  const safeIndex = Math.max(0, Math.min(checkpoints.length - 1, currentIndex));
  const current = checkpoints[safeIndex]!;
  const result: CorridorRef[] = [
    { lineId: current.lineId, lineCode: current.lineCode },
  ];

  // If currently at or within 2 stops of an interchange, preview the next corridor.
  const maxLookahead = Math.min(checkpoints.length - 1, safeIndex + 2);
  for (let i = safeIndex; i <= maxLookahead; i += 1) {
    const cp = checkpoints[i]!;
    if (cp.role === 'INTERCHANGE' && cp.transfer) {
      if (
        cp.transfer.toLineId !== current.lineId ||
        cp.transfer.toLineCode !== current.lineCode
      ) {
        result.push({
          lineId: cp.transfer.toLineId,
          lineCode: cp.transfer.toLineCode,
        });
      }
      break;
    }
  }

  return result;
}
