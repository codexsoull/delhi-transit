import {
  DARK_TOKENS,
  GOLDEN_RADII,
  GOLDEN_SPACING,
  GOLDEN_TYPOGRAPHY,
  LIGHT_TOKENS,
} from '@/theme/tokens';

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
  brandAccent: string;
  brandAccentSoft: string;
  glassFill: string;
  glassRim: string;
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

export const LIGHT_COLORS: ColorPalette = {
  ...LIGHT_TOKENS,
  surfaceSubtle: LIGHT_TOKENS.surfaceContainer,
};

export const DARK_COLORS: ColorPalette = {
  ...DARK_TOKENS,
  surfaceSubtle: DARK_TOKENS.surfaceContainer,
};

export const SPACING = GOLDEN_SPACING;
export const RADII = GOLDEN_RADII;
export const TYPOGRAPHY = GOLDEN_TYPOGRAPHY;

export const TABULAR_NUMS_STYLE = {
  fontVariant: ['tabular-nums'] as ('tabular-nums')[],
};

export const LAYOUT = {
  maxContentWidth: 640,
  routeResultsMaxWidth: 640,
  tabBarHeight: 68,
  floatingDockOffset: 108,
  minTouchTarget: 44,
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
