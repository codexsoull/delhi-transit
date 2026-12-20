export type PrimaryTabName = 'index' | 'map' | 'assistant' | 'saved';

export interface PrimaryTabConfig {
  name: PrimaryTabName;
  title: string;
  accessibilityLabel: string;
}

export const PRIMARY_TABS: readonly PrimaryTabConfig[] = [
  { name: 'index', title: 'Ride', accessibilityLabel: 'Ride and route planning tab' },
  { name: 'map', title: 'Map', accessibilityLabel: 'Metro map tab' },
  { name: 'assistant', title: 'AI Guide', accessibilityLabel: 'AI Guide metro assistant tab' },
  { name: 'saved', title: 'Saved', accessibilityLabel: 'Saved journeys tab' },
] as const;
