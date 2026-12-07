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
  outline: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  textOnAccent: string;
  primaryAction: string;
  onPrimaryAction: string;
  primaryActionPressed: string;
  accent: string;
  accentSoft: string;
  accentText: string;
  successSoft: string;
  successText: string;
  warningSoft: string;
  warningText: string;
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
  background: '#F6F7F9',
  surface: '#FFFFFF',
  surfaceElevated: '#FFFFFF',
  surfaceContainer: '#EEF1F5',
  surfaceContainerHigh: '#E2E7EE',
  surfaceSubtle: '#EEF1F5',
  surfacePressed: '#E6EAF0',
  border: '#E2E7EE',
  borderStrong: '#CBD4E1',
  outline: '#94A3B8',
  textPrimary: '#0F1115',
  textSecondary: '#475569',
  textTertiary: '#64748B',
  textOnAccent: '#FFFFFF',
  primaryAction: '#0F1115',
  onPrimaryAction: '#F8FAFC',
  primaryActionPressed: '#1E222B',
  accent: '#1254D8',
  accentSoft: '#EBF2FF',
  accentText: '#0F44B0',
  successSoft: '#DCFCE7',
  successText: '#15803D',
  warningSoft: '#FEF3C7',
  warningText: '#B45309',
  tabBarBackground: '#FFFFFF',
  tabBarBorder: '#E2E7EE',
  tabActive: '#1254D8',
  tabInactive: '#64748B',
  tabIndicator: '#EBF2FF',
  placeholderBackground: '#F8FAFC',
  placeholderBorder: '#CBD5E1',
  placeholderText: '#475569',
  statusPositive: '#16A34A',
  statusWarning: '#B45309',
  statusNeutral: '#475569',
};

export const DARK_COLORS: ColorPalette = {
  background: '#0F1115',
  surface: '#12151B',
  surfaceElevated: '#181C24',
  surfaceContainer: '#161920',
  surfaceContainerHigh: '#1E222B',
  surfaceSubtle: '#161920',
  surfacePressed: '#1E222B',
  border: '#242934',
  borderStrong: '#334155',
  outline: '#64748B',
  textPrimary: '#F8FAFC',
  textSecondary: '#94A3B8',
  textTertiary: '#64748B',
  textOnAccent: '#FFFFFF',
  primaryAction: '#F8FAFC',
  onPrimaryAction: '#0F1115',
  primaryActionPressed: '#E2E8F0',
  accent: '#4C8DFF',
  accentSoft: '#162744',
  accentText: '#8AB4FF',
  successSoft: '#112A1E',
  successText: '#4ADE80',
  warningSoft: '#2D230E',
  warningText: '#FBBF24',
  tabBarBackground: '#0B0D10',
  tabBarBorder: '#242934',
  tabActive: '#F8FAFC',
  tabInactive: '#64748B',
  tabIndicator: '#1E222B',
  placeholderBackground: '#12151B',
  placeholderBorder: '#242934',
  placeholderText: '#94A3B8',
  statusPositive: '#16A34A',
  statusWarning: '#FACC15',
  statusNeutral: '#94A3B8',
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
  sm: 6,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const;

export const TYPOGRAPHY = {
  display: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700' as const,
    letterSpacing: -0.5,
  },
  title: {
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '700' as const,
    letterSpacing: -0.3,
  },
  headlineMd: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '600' as const,
    letterSpacing: -0.2,
  },
  section: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600' as const,
    letterSpacing: -0.1,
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
    letterSpacing: 0,
  },
  caption: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: '400' as const,
  },
  label: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500' as const,
    letterSpacing: 0.2,
  },
} as const;

export const LAYOUT = {
  maxContentWidth: 640,
  routeResultsMaxWidth: 640,
  tabBarHeight: 64,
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
