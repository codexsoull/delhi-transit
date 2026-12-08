export type ThemeMode = 'light' | 'dark';
export type ThemePreference = 'system' | ThemeMode;

export interface ColorPalette {
  background: string;
  surface: string;
  surfaceElevated: string;
  surfaceContainer: string;
  surfaceContainerHigh: string;
  surfaceSubtle: string;
  surfacePressed: string;
  border: string;
  borderStrong: string;
  hairline: string;
  outline: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  textMuted: string;
  textOnAccent: string;
  primaryAction: string;
  primaryActionBg: string;
  primaryActionText: string;
  onPrimaryAction: string;
  primaryActionPressed: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  successSoft: string;
  successText: string;
  warningSoft: string;
  warningText: string;
  danger: string;
  dangerSoft: string;
  tabBarBackground: string;
  tabBarBorder: string;
  tabActive: string;
  tabInactive: string;
  tabIndicator: string;
  placeholderBackground: string;
  placeholderBorder: string;
  placeholderText: string;
  statusPositive: string;
  statusWarning: string;
  statusNeutral: string;
}

/**
 * Warm Paper light palette — neutral architectural ink so only metro lines
 * and semantic status alerts carry saturation.
 */
export const LIGHT_COLORS: ColorPalette = {
  background: '#FAF9F6',
  surface: '#FFFFFF',
  surfaceElevated: '#F2F0EC',
  surfaceContainer: '#F2F0EC',
  surfaceContainerHigh: '#E7E4DE',
  surfaceSubtle: '#F2F0EC',
  surfacePressed: '#E7E4DE',
  border: 'rgba(17, 17, 19, 0.08)',
  borderStrong: 'rgba(17, 17, 19, 0.16)',
  hairline: 'rgba(17, 17, 19, 0.08)',
  outline: '#A1A1AA',
  textPrimary: '#111113',
  textSecondary: '#52525B',
  textTertiary: '#71717A',
  textMuted: '#71717A',
  textOnAccent: '#FAF9F6',
  primaryAction: '#111113',
  primaryActionBg: '#111113',
  primaryActionText: '#FAF9F6',
  onPrimaryAction: '#FAF9F6',
  primaryActionPressed: '#27272A',
  accent: '#111113',
  accentSoft: 'rgba(17, 17, 19, 0.06)',
  accentText: '#111113',
  successSoft: 'rgba(22, 163, 74, 0.10)',
  successText: '#15803D',
  warningSoft: 'rgba(180, 83, 9, 0.10)',
  warningText: '#B45309',
  danger: '#DC2626',
  dangerSoft: 'rgba(220, 38, 38, 0.10)',
  tabBarBackground: '#FAF9F6',
  tabBarBorder: 'rgba(17, 17, 19, 0.08)',
  tabActive: '#111113',
  tabInactive: '#71717A',
  tabIndicator: 'rgba(17, 17, 19, 0.07)',
  placeholderBackground: '#F2F0EC',
  placeholderBorder: 'rgba(17, 17, 19, 0.10)',
  placeholderText: '#52525B',
  statusPositive: '#16A34A',
  statusWarning: '#B45309',
  statusNeutral: '#71717A',
};

/**
 * Architectural Graphite dark palette — outdoor-legible OLED dark surfaces with
 * monochrome high-contrast controls so DMRC line colors stay unmistakable.
 */
export const DARK_COLORS: ColorPalette = {
  background: '#0A0A0B',
  surface: '#141416',
  surfaceElevated: '#1C1C20',
  surfaceContainer: '#1C1C20',
  surfaceContainerHigh: '#27272C',
  surfaceSubtle: '#1C1C20',
  surfacePressed: '#27272C',
  border: 'rgba(255, 255, 255, 0.08)',
  borderStrong: 'rgba(255, 255, 255, 0.16)',
  hairline: 'rgba(255, 255, 255, 0.08)',
  outline: '#52525B',
  textPrimary: '#F5F5F7',
  textSecondary: '#A1A1AA',
  textTertiary: '#71717A',
  textMuted: '#71717A',
  textOnAccent: '#0A0A0B',
  primaryAction: '#F4F4F5',
  primaryActionBg: '#F4F4F5',
  primaryActionText: '#0A0A0B',
  onPrimaryAction: '#0A0A0B',
  primaryActionPressed: '#D4D4D8',
  accent: '#F4F4F5',
  accentSoft: 'rgba(255, 255, 255, 0.09)',
  accentText: '#F5F5F7',
  successSoft: 'rgba(34, 197, 94, 0.14)',
  successText: '#4ADE80',
  warningSoft: 'rgba(245, 158, 11, 0.14)',
  warningText: '#FBBF24',
  danger: '#EF4444',
  dangerSoft: 'rgba(239, 68, 68, 0.14)',
  tabBarBackground: '#0A0A0B',
  tabBarBorder: 'rgba(255, 255, 255, 0.08)',
  tabActive: '#F5F5F7',
  tabInactive: '#71717A',
  tabIndicator: 'rgba(255, 255, 255, 0.09)',
  placeholderBackground: '#141416',
  placeholderBorder: 'rgba(255, 255, 255, 0.08)',
  placeholderText: '#A1A1AA',
  statusPositive: '#22C55E',
  statusWarning: '#FBBF24',
  statusNeutral: '#71717A',
};

export const SPACING = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const RADII = {
  sm: 8,
  md: 12,
  lg: 14,
  xl: 18,
  pill: 999,
} as const;

export const TABULAR_NUMS_STYLE = {
  fontVariant: ['tabular-nums'] as ('tabular-nums')[],
};

export const TYPOGRAPHY = {
  display: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700' as const,
    letterSpacing: -0.6,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700' as const,
    letterSpacing: -0.4,
  },
  headlineMd: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600' as const,
    letterSpacing: -0.25,
  },
  section: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600' as const,
    letterSpacing: -0.15,
  },
  body: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '400' as const,
  },
  bodyMedium: {
    fontSize: 15,
    lineHeight: 22,
    fontWeight: '500' as const,
  },
  labelLg: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600' as const,
    letterSpacing: -0.1,
  },
  caption: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400' as const,
  },
  label: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: '600' as const,
    letterSpacing: 0.4,
  },
} as const;

export const LAYOUT = {
  maxContentWidth: 640,
  routeResultsMaxWidth: 640,
  tabBarHeight: 62,
  minTouchTarget: 48,
} as const;

export interface AppTheme {
  mode: ThemeMode;
  colors: ColorPalette;
  spacing: typeof SPACING;
  radii: typeof RADII;
  typography: typeof TYPOGRAPHY;
  layout: typeof LAYOUT;
}

export function createTheme(mode: ThemeMode): AppTheme {
  return {
    mode,
    colors: mode === 'dark' ? DARK_COLORS : LIGHT_COLORS,
    spacing: SPACING,
    radii: RADII,
    typography: TYPOGRAPHY,
    layout: LAYOUT,
  };
}
