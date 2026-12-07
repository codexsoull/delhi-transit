import type {
  RouteOptionViewModel,
  RoutePreferenceId,
  RoutePreferenceOption,
} from '@/types/transit';

/**
 * DEVELOPMENT-ONLY UI PREVIEW DATA
 *
 * These sample records exist strictly to exercise the Route Results layout,
 * preference switching, and alternative route selection prior to integrating
 * the validated Delhi NCR routing engine and official fare/schedule tables.
 * Do not treat these values as live or authoritative transit calculations.
 */

export const ROUTE_PREFERENCE_OPTIONS: readonly RoutePreferenceOption[] = [
  { id: 'smart', label: 'Smart' },
  { id: 'fastest', label: 'Fastest' },
  { id: 'cheapest', label: 'Cheapest' },
  { id: 'fewest_changes', label: 'Min Changes' },
  { id: 'least_walk', label: 'Least Walk' },
] as const;

export const DEV_SAMPLE_ROUTES: readonly RouteOptionViewModel[] = [
  {
    id: 'dev-route-primary',
    isDevelopmentSample: true,
    originLabel: 'Sample Origin',
    destinationLabel: 'Sample Destination',
    durationLabel: '54 min',
    fareLabel: '₹--',
    stopsLabel: '24 stops',
    changesLabel: '1 change',
    walkDistanceLabel: '280 m walk',
    lineRibbonIds: ['blue', 'magenta'],
    isRecommended: true,
    recommendationReason: 'Balanced time & comfort (dev sample)',
    highlightTags: ['Recommended', 'Fastest'],
    alternativeSummaryDescriptor: '1 interchange (dev sample)',
    steps: [
      {
        type: 'line',
        id: 'dev-seg-1',
        lineId: 'blue',
        lineName: 'Blue Line',
        directionLabel: 'Towards Terminal A (dev sample)',
        fromStation: 'Sample Origin',
        toStation: 'Sample Interchange',
        stopsLabel: '12 stops',
        intermediateStations: ['Sample Stop 2', 'Sample Stop 3'],
      },
      {
        type: 'interchange',
        id: 'dev-int-1',
        stationName: 'Sample Interchange',
        walkNote: '~4 min walk',
      },
      {
        type: 'line',
        id: 'dev-seg-2',
        lineId: 'magenta',
        lineName: 'Magenta Line',
        directionLabel: 'Towards Terminal B (dev sample)',
        fromStation: 'Sample Interchange',
        toStation: 'Sample Destination',
        stopsLabel: '12 stops',
      },
    ],
  },
  {
    id: 'dev-route-direct',
    isDevelopmentSample: true,
    originLabel: 'Sample Origin',
    destinationLabel: 'Sample Destination',
    durationLabel: '61 min',
    fareLabel: '₹--',
    stopsLabel: '26 stops',
    changesLabel: '0 changes',
    lineRibbonIds: ['blue'],
    highlightTags: ['Fewest Changes', 'Cheapest'],
    alternativeSummaryDescriptor: '0 changes (dev sample)',
    steps: [
      {
        type: 'line',
        id: 'dev-seg-direct-1',
        lineId: 'blue',
        lineName: 'Blue Line',
        directionLabel: 'Towards Terminal B (dev sample)',
        fromStation: 'Sample Origin',
        toStation: 'Sample Destination',
        stopsLabel: '26 stops',
      },
    ],
  },
  {
    id: 'dev-route-central',
    isDevelopmentSample: true,
    originLabel: 'Sample Origin',
    destinationLabel: 'Sample Destination',
    durationLabel: '58 min',
    fareLabel: '₹--',
    stopsLabel: '23 stops',
    changesLabel: '1 change',
    walkDistanceLabel: '140 m walk',
    lineRibbonIds: ['yellow', 'violet'],
    highlightTags: ['Least Walk'],
    alternativeSummaryDescriptor: 'Via Central Hub (dev sample)',
    steps: [
      {
        type: 'line',
        id: 'dev-seg-central-1',
        lineId: 'yellow',
        lineName: 'Yellow Line',
        directionLabel: 'Towards Central Hub (dev sample)',
        fromStation: 'Sample Origin',
        toStation: 'Central Hub',
        stopsLabel: '11 stops',
      },
      {
        type: 'interchange',
        id: 'dev-int-central-1',
        stationName: 'Central Hub',
        walkNote: '~2 min walk',
      },
      {
        type: 'line',
        id: 'dev-seg-central-2',
        lineId: 'violet',
        lineName: 'Violet Line',
        directionLabel: 'Towards Terminal B (dev sample)',
        fromStation: 'Central Hub',
        toStation: 'Sample Destination',
        stopsLabel: '12 stops',
      },
    ],
  },
] as const;

export const DEV_PREFERENCE_DEFAULT_ROUTE_ID: Record<RoutePreferenceId, string> = {
  smart: 'dev-route-primary',
  fastest: 'dev-route-primary',
  cheapest: 'dev-route-direct',
  fewest_changes: 'dev-route-direct',
  least_walk: 'dev-route-central',
};
