export type PrimaryTabName =
  | 'index'
  | 'plan'
  | 'map'
  | 'assistant'
  | 'saved'
  | 'profile';

export interface PrimaryTabConfig {
  name: PrimaryTabName;
  title: string;
  accessibilityLabel: string;
}

export const PRIMARY_TABS: readonly PrimaryTabConfig[] = [
  { name: 'index', title: 'Home', accessibilityLabel: 'Home tab' },
  { name: 'plan', title: 'Plan', accessibilityLabel: 'Journey planner tab' },
  { name: 'map', title: 'Map', accessibilityLabel: 'Metro map tab' },
  { name: 'assistant', title: 'Ask AI', accessibilityLabel: 'AI Metro Assistant tab' },
  { name: 'saved', title: 'Saved', accessibilityLabel: 'Saved journeys tab' },
  { name: 'profile', title: 'Profile', accessibilityLabel: 'Profile and settings tab' },
] as const;
