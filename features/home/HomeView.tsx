import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';

import {
  RouteInputField,
  StationPickerModal,
} from '@/components/journey';
import {
  AppText,
  Button,
  Card,
  Divider,
  Screen,
  StationLineBadges,
} from '@/components/ui';
import {
  getMetroLineColor,
  resolveMetroLineTokenId,
} from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';
import {
  consumePendingAutoRoute,
  getRideSelectionState,
  setRideDestination,
  setRideOrigin,
  subscribeToRideSelection,
  swapRideStations,
  type RideSelectionState,
} from '@/services/journey/rideSelectionStore';
import {
  getPassiveLocationState,
  requestCurrentLocation,
  type LocationLookupResult,
} from '@/services/location/deviceLocation';
import {
  findNearbyStations,
  type NearbyStationResult,
} from '@/services/location/nearbyStations';
import type { RoutePreference } from '@/services/routing/types';
import {
  formatRelativeUpdatedLabel,
  shouldAutoPrefillOrigin,
} from '@/services/stations/rideHelpers';
import { formatStationScheduledFrequency } from '@/services/stations/timeFormatter';
import {
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { syncDevLanSnapshot } from '@/services/storage/devLanSnapshot';
import {
  downloadAndInstallSnapshotOnDevice,
  getOfficialSnapshotManifestUrl,
} from '@/services/storage/expoSnapshotAdapter';
import { formatSnapshotSyncErrorMessage } from '@/services/storage/snapshotManifest';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import {
  SNAPSHOT_SCHEMA_VERSION,
  type OfflineStationRecord,
  type SnapshotState,
  type StationTimingRecord,
} from '@/services/storage/types';
import {
  expoUserDataRepository,
  subscribeToUserDataChanges,
} from '@/services/storage/userDataRepository';
import type { SavedJourneyRecord } from '@/services/storage/userDataTypes';
import { impactLight, selectionTick } from '@/utils/haptics';

type ActivePickerField = 'origin' | 'destination' | null;

const PREFERENCE_LABELS: Record<RoutePreference, string> = {
  FASTEST: 'Fastest',
  CHEAPEST: 'Smart',
  FEWEST_CHANGES: 'Min changes',
  LEAST_WALK: 'Least walk',
};

export function HomeView() {
  const { theme } = useTheme();
  const params = useLocalSearchParams<{
    originStationId?: string;
    destinationStationId?: string;
  }>();

  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [rideState, setRideState] = useState<RideSelectionState>(() =>
    getRideSelectionState(),
  );
  const [activeField, setActiveField] = useState<ActivePickerField>(null);
  const [inputNotice, setInputNotice] = useState<string | null>(null);

  const [locationResult, setLocationResult] =
    useState<LocationLookupResult | null>(null);
  const [nearbyStations, setNearbyStations] = useState<NearbyStationResult[]>(
    [],
  );
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(null);
  const [clockTick, setClockTick] = useState(0);
  const [timingsByStation, setTimingsByStation] = useState<
    Map<string, StationTimingRecord[]>
  >(() => new Map());
  const [stationLinesMap, setStationLinesMap] = useState<
    Map<string, { readonly lineIds: readonly string[]; readonly lineCodes: readonly string[] }>
  >(() => new Map());
  const [pinnedJourneys, setPinnedJourneys] = useState<SavedJourneyRecord[]>(
    [],
  );
  const [locating, setLocating] = useState(false);

  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);

  const swapRotation = useSharedValue(0);
  const swapAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${swapRotation.value}deg` }],
  }));

  useEffect(() => {
    const unsub = subscribeToRideSelection(setRideState);
    const interval = setInterval(() => setClockTick((t) => t + 1), 60_000);
    return () => {
      unsub();
      clearInterval(interval);
    };
  }, []);

  const originStation = rideState.origin;
  const destinationStation = rideState.destination;

  const navigateToRoute = useCallback(
    (from: OfflineStationRecord, to: OfflineStationRecord) => {
      if (from.stationId === to.stationId) {
        setInputNotice('Origin and destination stations must be different.');
        return;
      }
      setInputNotice(null);
      router.push({
        pathname: '/route-results',
        params: {
          originStationId: from.stationId,
          destinationStationId: to.stationId,
          preference: 'SMART',
        },
      });
    },
    [],
  );

  // Consume Map -> Ride handoff auto-route trigger cleanly
  useEffect(() => {
    const pair = consumePendingAutoRoute();
    if (pair) {
      navigateToRoute(pair.origin, pair.destination);
    }
  }, [navigateToRoute, rideState.pendingAutoRoute]);

  const computeNearby = useCallback(async (loc: LocationLookupResult) => {
    setLocationResult(loc);
    if (loc.status !== 'granted') {
      setNearbyStations([]);
      return;
    }

    try {
      const [stations, boardingNodes, allTimings] = await Promise.all([
        offlineTransitRepository.listAllStations(),
        offlineTransitRepository.listAllBoardingNodes(),
        offlineTransitRepository.listAllStationTimings().catch(() => []),
      ]);

      const linesMap = new Map<
        string,
        { lineIds: string[]; lineCodes: string[] }
      >();
      for (const node of boardingNodes) {
        let entry = linesMap.get(node.stationId);
        if (!entry) {
          entry = { lineIds: [], lineCodes: [] };
          linesMap.set(node.stationId, entry);
        }
        entry.lineIds.push(node.lineId);
        entry.lineCodes.push(node.lineCode);
      }
      setStationLinesMap(linesMap);

      const tMap = new Map<string, StationTimingRecord[]>();
      for (const t of allTimings) {
        const list = tMap.get(t.stationId);
        if (list) {
          list.push(t);
        } else {
          tMap.set(t.stationId, [t]);
        }
      }
      setTimingsByStation(tMap);

      const ranked = findNearbyStations(loc.coords, stations, boardingNodes, {
        limit: 5,
      });
      setNearbyStations(ranked);
      setLastUpdatedMs(Date.now());

      const closest = ranked[0];
      const curRide = getRideSelectionState();
      if (
        closest &&
        shouldAutoPrefillOrigin(
          {
            stationId: closest.station.stationId,
            distanceMeters: closest.distanceMeters,
          },
          curRide.origin?.stationId,
          curRide.originTouchedByUser,
        )
      ) {
        setRideOrigin(closest.station, { touchedByUser: false });
      }
    } catch {
      setNearbyStations([]);
    }
  }, []);

  const refreshSavedJourneys = useCallback(async () => {
    try {
      const saved = await expoUserDataRepository.listSavedJourneys();
      setPinnedJourneys(saved.slice(0, 3));
    } catch {
      setPinnedJourneys([]);
    }
  }, []);

  const refreshHomeState = useCallback(async () => {
    const state = await getActiveSnapshotState();
    setSnapshotState(state);
    await refreshSavedJourneys();
    if (state.status !== 'ready') {
      setNearbyStations([]);
      setLocationResult(null);
      setRideOrigin(null, { touchedByUser: false });
      setRideDestination(null);
      setActiveField(null);
      return;
    }

    offlineTransitRepository
      .listAllBoardingNodes()
      .then((nodes) => {
        const linesMap = new Map<
          string,
          { lineIds: string[]; lineCodes: string[] }
        >();
        for (const node of nodes) {
          let entry = linesMap.get(node.stationId);
          if (!entry) {
            entry = { lineIds: [], lineCodes: [] };
            linesMap.set(node.stationId, entry);
          }
          entry.lineIds.push(node.lineId);
          entry.lineCodes.push(node.lineCode);
        }
        setStationLinesMap(linesMap);
      })
      .catch(() => undefined);

    // Strictly silent location check — never auto-prompts on app launch.
    const passiveLoc = await getPassiveLocationState();
    await computeNearby(passiveLoc);
  }, [computeNearby, refreshSavedJourneys]);

  useEffect(() => {
    refreshHomeState();
    const unsubSnap = subscribeToSnapshotChanges(() => {
      refreshHomeState();
    });
    const unsubUser = subscribeToUserDataChanges(() => {
      refreshSavedJourneys();
    });
    return () => {
      unsubSnap();
      unsubUser();
    };
  }, [refreshHomeState, refreshSavedJourneys]);

  const isSnapshotReady = snapshotState?.status === 'ready';

  // Support incoming ?originStationId=... and ?destinationStationId=... params
  useEffect(() => {
    const originId =
      typeof params.originStationId === 'string' &&
      params.originStationId.trim().length > 0
        ? params.originStationId.trim()
        : null;
    if (!isSnapshotReady || !originId) return;

    let cancelled = false;
    offlineTransitRepository
      .getStationById(originId)
      .then((station) => {
        if (!cancelled && station) {
          setRideOrigin(station, { touchedByUser: true });
          setInputNotice(null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isSnapshotReady, params.originStationId]);

  useEffect(() => {
    const destId =
      typeof params.destinationStationId === 'string' &&
      params.destinationStationId.trim().length > 0
        ? params.destinationStationId.trim()
        : null;
    if (!isSnapshotReady || !destId) return;

    let cancelled = false;
    offlineTransitRepository
      .getStationById(destId)
      .then((station) => {
        if (!cancelled && station) {
          setRideDestination(station);
          setInputNotice(null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isSnapshotReady, params.destinationStationId]);

  const handleOpenPicker = (field: 'origin' | 'destination') => {
    if (!isSnapshotReady) {
      router.push('/settings');
      return;
    }
    selectionTick();
    setInputNotice(null);
    setActiveField(field);
  };

  const handleSelectStation = (station: OfflineStationRecord) => {
    const field = activeField;
    setActiveField(null);
    if (field === 'origin') {
      setRideOrigin(station, { touchedByUser: true });
      if (destinationStation && destinationStation.stationId !== station.stationId) {
        navigateToRoute(station, destinationStation);
      }
    } else if (field === 'destination') {
      setRideDestination(station);
      if (originStation && originStation.stationId !== station.stationId) {
        navigateToRoute(originStation, station);
      }
    }
  };

  const handleSwapStations = () => {
    if (!isSnapshotReady) return;
    impactLight();
    swapRotation.value = withSpring(swapRotation.value + 180, {
      damping: 14,
      stiffness: 180,
    });
    setInputNotice(null);
    swapRideStations();
  };

  const handleUseNearestOrigin = () => {
    const closest = nearbyStations[0]?.station;
    if (!closest) return;
    selectionTick();
    setRideOrigin(closest, { touchedByUser: true });
    setInputNotice(null);
    if (destinationStation && destinationStation.stationId !== closest.stationId) {
      navigateToRoute(closest, destinationStation);
    }
  };

  const handleClearOrigin = () => {
    selectionTick();
    setInputNotice(null);
    setRideOrigin(null, { touchedByUser: true });
  };

  const handleClearDestination = () => {
    selectionTick();
    setInputNotice(null);
    setRideDestination(null);
  };

  const handleFindNearby = async () => {
    impactLight();
    setLocating(true);
    try {
      const result = await requestCurrentLocation();
      await computeNearby(result);
    } finally {
      setLocating(false);
    }
  };

  const handleInstallOfflineData = async () => {
    setOnboardingError(null);
    let officialUrl: string | null = null;
    try {
      officialUrl = getOfficialSnapshotManifestUrl();
    } catch {
      officialUrl = null;
    }

    if (!officialUrl) {
      if (__DEV__) {
        setOnboardingBusy(true);
        try {
          await syncDevLanSnapshot();
          await refreshHomeState();
          return;
        } catch (err) {
          setOnboardingError(
            err instanceof Error
              ? err.message
              : 'Unable to sync local data. Check Settings.',
          );
          return;
        } finally {
          setOnboardingBusy(false);
        }
      }
      router.push('/settings');
      return;
    }

    setOnboardingBusy(true);
    try {
      await downloadAndInstallSnapshotOnDevice(officialUrl, {
        allowInsecureLocalDev: false,
      });
      await refreshHomeState();
    } catch (err) {
      setOnboardingError(formatSnapshotSyncErrorMessage(err));
    } finally {
      setOnboardingBusy(false);
    }
  };

  const handleLaunchPinnedJourney = async (journey: SavedJourneyRecord) => {
    if (!isSnapshotReady) {
      router.push('/settings');
      return;
    }
    selectionTick();
    await expoUserDataRepository.touchSavedJourney(journey.id);
    router.push({
      pathname: '/route-results',
      params: {
        originStationId: journey.originStationId,
        destinationStationId: journey.destinationStationId,
        preference: journey.preference,
      },
    });
  };

  const needsSettingsAttention =
    snapshotState !== null &&
    (!isSnapshotReady ||
      (__DEV__ &&
        snapshotState.metadata.schemaVersion !== SNAPSHOT_SCHEMA_VERSION));

  const originLineInfo = originStation
    ? stationLinesMap.get(originStation.stationId)
    : undefined;
  const destLineInfo = destinationStation
    ? stationLinesMap.get(destinationStation.stationId)
    : undefined;
  const closestNearby = nearbyStations[0];
  const originIsNearest =
    originStation !== null &&
    closestNearby !== undefined &&
    originStation.stationId === closestNearby.station.stationId;
  const showUseNearestButton =
    isSnapshotReady && closestNearby !== undefined && !originIsNearest;

  const updatedLabel = formatRelativeUpdatedLabel(
    lastUpdatedMs,
    lastUpdatedMs !== null ? Date.now() + clockTick * 0 : Date.now(),
  );
  const nowDate = new Date();

  return (
    <Screen
      title="Delhi Transit"
      compactHeader
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Settings"
          onPress={() => {
            selectionTick();
            router.push('/settings');
          }}
          style={({ pressed }) => [
            styles.settingsIconBtn,
            {
              backgroundColor: pressed
                ? theme.colors.surfacePressed
                : 'transparent',
            },
          ]}
        >
          <Ionicons
            name="settings-outline"
            size={22}
            color={theme.colors.textPrimary}
          />
          {needsSettingsAttention ? (
            <View
              style={[
                styles.attentionDot,
                { backgroundColor: theme.colors.statusWarning },
              ]}
            />
          ) : null}
        </Pressable>
      }
    >
      {/* Onboarding when offline metro data is missing */}
      {snapshotState !== null && !isSnapshotReady ? (
        <Card style={{ marginBottom: theme.spacing.lg, gap: theme.spacing.sm }}>
          <AppText variant="section">Offline Metro Data Required</AppText>
          <AppText variant="caption" tone="secondary">
            Download the offline network map, routes, fares, station gates, and
            schedules once to use Delhi Transit without internet.
          </AppText>
          <Button
            label={
              onboardingBusy
                ? 'Downloading...'
                : __DEV__
                  ? 'Download Metro Data'
                  : 'Download Offline Data'
            }
            variant="primary"
            fullWidth
            disabled={onboardingBusy}
            onPress={handleInstallOfflineData}
          />
          {onboardingError ? (
            <View style={{ gap: 6 }}>
              <AppText variant="caption" tone="secondary">
                {onboardingError}
              </AppText>
              <Button
                label="Open Settings"
                variant="secondary"
                onPress={() => router.push('/settings')}
              />
            </View>
          ) : null}
        </Card>
      ) : null}

      {/* Direct From -> To Selector Block */}
      <Card padding="md" style={{ marginBottom: theme.spacing.xl, gap: 10 }}>
        <RouteInputField
          label="From"
          placeholder="Origin station"
          value={originStation?.stationName ?? null}
          inlineTag={
            originIsNearest && closestNearby
              ? `Near you · ${closestNearby.formattedDistance}`
              : null
          }
          subtitle={
            originLineInfo && originLineInfo.lineIds.length > 0 ? (
              <StationLineBadges
                lineIds={originLineInfo.lineIds}
                lineCodes={originLineInfo.lineCodes}
                compact
              />
            ) : undefined
          }
          markerColor={theme.colors.textPrimary}
          onPress={() => handleOpenPicker('origin')}
          onClear={originStation ? handleClearOrigin : undefined}
        />

        <View style={styles.swapRow}>
          <Divider style={styles.swapDivider} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Swap origin and destination"
            onPress={handleSwapStations}
            style={({ pressed }) => [
              styles.swapBtn,
              {
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceContainerHigh,
                borderColor: theme.colors.borderStrong,
              },
            ]}
          >
            <Animated.View style={swapAnimatedStyle}>
              <Ionicons
                name="swap-vertical"
                size={20}
                color={theme.colors.textPrimary}
              />
            </Animated.View>
          </Pressable>
          <Divider style={styles.swapDivider} />
        </View>

        <RouteInputField
          label="To"
          placeholder="Where to?"
          value={destinationStation?.stationName ?? null}
          subtitle={
            destLineInfo && destLineInfo.lineIds.length > 0 ? (
              <StationLineBadges
                lineIds={destLineInfo.lineIds}
                lineCodes={destLineInfo.lineCodes}
                compact
              />
            ) : undefined
          }
          markerColor={theme.colors.brandAccent}
          onPress={() => handleOpenPicker('destination')}
          onClear={destinationStation ? handleClearDestination : undefined}
        />

        {showUseNearestButton && closestNearby ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Use nearest station ${closestNearby.station.stationName}`}
            onPress={handleUseNearestOrigin}
            style={({ pressed }) => [
              styles.nearestActionBtn,
              {
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.brandAccentSoft,
                borderColor: theme.colors.brandAccent,
                borderRadius: theme.radii.pill,
              },
            ]}
          >
            <Ionicons
              name="navigate"
              size={14}
              color={theme.colors.accentText}
            />
            <AppText
              variant="caption"
              tabular
              style={{
                color: theme.colors.accentText,
                fontWeight: '600',
              }}
            >
              {`Use nearest: ${closestNearby.station.stationName} (${closestNearby.formattedDistance})`}
            </AppText>
          </Pressable>
        ) : null}

        {inputNotice ? (
          <AppText variant="caption" tone="warning" style={{ marginTop: 2 }}>
            {inputNotice}
          </AppText>
        ) : null}

        {originStation && destinationStation ? (
          <Button
            label="Find Route"
            variant="primary"
            fullWidth
            onPress={() => navigateToRoute(originStation, destinationStation)}
            style={{ marginTop: 4 }}
          />
        ) : null}
      </Card>

      {/* Borderless Hairline List: Pinned Commutes */}
      {pinnedJourneys.length > 0 ? (
        <View style={{ marginBottom: theme.spacing.xl }}>
          <View style={styles.sectionHeader}>
            <AppText variant="label" tone="secondary">
              PINNED
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(tabs)/saved')}
              hitSlop={8}
            >
              <AppText variant="caption" tone="secondary" style={{ fontWeight: '600' }}>
                See all
              </AppText>
            </Pressable>
          </View>

          <Divider />
          {pinnedJourneys.map((journey) => {
            const originDots =
              stationLinesMap.get(journey.originStationId)?.lineIds.slice(0, 2) ??
              [];
            const destDots =
              stationLinesMap
                .get(journey.destinationStationId)
                ?.lineIds.slice(0, 2) ?? [];
            const dotIds = [...new Set([...originDots, ...destDots])].slice(0, 4);

            return (
              <View key={journey.id}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Open saved route ${journey.originStationName} to ${journey.destinationStationName}`}
                  onPress={() => handleLaunchPinnedJourney(journey)}
                  style={({ pressed }) => [
                    styles.listRow,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surfacePressed
                        : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.listRowMain}>
                    <AppText
                      variant="bodyMedium"
                      tone="primary"
                      numberOfLines={1}
                    >
                      {`${journey.originStationName} → ${journey.destinationStationName}`}
                    </AppText>
                    <View style={styles.pinnedSubRow}>
                      {dotIds.length > 0 ? (
                        <View style={styles.dotsRow}>
                          {dotIds.map((lineId) => (
                            <View
                              key={lineId}
                              style={[
                                styles.tinyDot,
                                {
                                  backgroundColor: getMetroLineColor(
                                    resolveMetroLineTokenId(null, lineId),
                                    theme.mode,
                                  ),
                                },
                              ]}
                            />
                          ))}
                        </View>
                      ) : null}
                      <AppText variant="caption" tone="secondary">
                        {journey.label ?? PREFERENCE_LABELS[journey.preference]}
                      </AppText>
                    </View>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={theme.colors.textSecondary}
                  />
                </Pressable>
                <Divider />
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Borderless Hairline List: Nearby Stations */}
      <View style={{ marginBottom: theme.spacing.lg }}>
        <View style={styles.sectionHeader}>
          <View style={styles.nearbyTitleCol}>
            <AppText variant="label" tone="secondary">
              NEARBY STATIONS
            </AppText>
            {updatedLabel ? (
              <AppText variant="caption" tone="secondary" style={{ fontSize: 12 }}>
                {updatedLabel}
              </AppText>
            ) : null}
          </View>
          {isSnapshotReady && locationResult?.status === 'granted' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh nearby stations"
              onPress={handleFindNearby}
              disabled={locating}
              style={({ pressed }) => [
                styles.refreshBtn,
                {
                  borderColor: theme.colors.borderStrong,
                  backgroundColor: pressed
                    ? theme.colors.surfacePressed
                    : theme.colors.surface,
                },
              ]}
            >
              <Ionicons
                name="refresh-outline"
                size={15}
                color={theme.colors.textPrimary}
              />
              <AppText
                variant="caption"
                tone="primary"
                style={{ fontWeight: '600' }}
              >
                {locating ? 'Updating...' : 'Refresh'}
              </AppText>
            </Pressable>
          ) : null}
        </View>

        <Divider />

        {!isSnapshotReady ? (
          <View style={styles.quietStateRow}>
            <AppText variant="caption" tone="secondary">
              Nearby stations appear once offline metro data is installed.
            </AppText>
          </View>
        ) : locationResult === null || locationResult.status !== 'granted' ? (
          <View style={styles.locationPromptRow}>
            <AppText variant="caption" tone="secondary" style={{ flex: 1 }}>
              {locationResult?.status === 'denied'
                ? locationResult.reason
                : locationResult?.reason ??
                  'Allow location to see the closest stations around you.'}
            </AppText>
            {(locationResult?.status === 'denied' && !locationResult.canAskAgain) ||
            locationResult?.status === 'unavailable' ? (
              <Button
                label="Open Settings"
                variant="secondary"
                onPress={() => Linking.openSettings().catch(() => undefined)}
              />
            ) : (
              <Button
                label={locating ? 'Locating...' : 'Allow Location'}
                variant="secondary"
                disabled={locating}
                onPress={handleFindNearby}
              />
            )}
          </View>
        ) : nearbyStations.length === 0 ? (
          <View style={styles.quietStateRow}>
            <AppText variant="caption" tone="secondary">
              No stations with coordinates found nearby.
            </AppText>
          </View>
        ) : (
          nearbyStations.map((item) => {
            const uniqueLineIds = [...new Set(item.lineIds)].slice(0, 4);
            const freq = formatStationScheduledFrequency(
              timingsByStation.get(item.station.stationId) ?? [],
              nowDate,
            );
            const metaText = freq
              ? `${freq} · ${item.formattedDistance}`
              : item.formattedDistance;

            return (
              <View key={item.station.stationId}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.station.stationName}, ${metaText}`}
                  onPress={() => {
                    selectionTick();
                    router.push({
                      pathname: '/station-details',
                      params: { stationId: item.station.stationId },
                    });
                  }}
                  style={({ pressed }) => [
                    styles.listRow,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surfacePressed
                        : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.nearbyCorridorBars}>
                    {uniqueLineIds.map((lineId) => (
                      <View
                        key={lineId}
                        style={[
                          styles.corridorDot,
                          {
                            backgroundColor: getMetroLineColor(
                              resolveMetroLineTokenId(null, lineId),
                              theme.mode,
                            ),
                          },
                        ]}
                      />
                    ))}
                  </View>
                  <View style={styles.listRowMain}>
                    <AppText
                      variant="bodyMedium"
                      tone="primary"
                      numberOfLines={1}
                    >
                      {item.station.stationName}
                    </AppText>
                    <AppText variant="caption" tone="secondary" tabular>
                      {metaText}
                    </AppText>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={theme.colors.textSecondary}
                  />
                </Pressable>
                <Divider />
              </View>
            );
          })
        )}
      </View>

      <StationPickerModal
        visible={activeField !== null}
        title={
          activeField === 'origin' ? 'Origin station' : 'Destination station'
        }
        excludeStationId={
          activeField === 'origin'
            ? destinationStation?.stationId
            : originStation?.stationId
        }
        onSelectStation={handleSelectStation}
        onClose={() => setActiveField(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  settingsIconBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attentionDot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  swapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: -2,
  },
  swapDivider: {
    flex: 1,
  },
  swapBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nearestActionBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 38,
    borderWidth: 1,
    marginTop: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    gap: 8,
  },
  nearbyTitleCol: {
    gap: 1,
  },
  refreshBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    minHeight: 36,
    borderRadius: 999,
    borderWidth: 1,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    paddingHorizontal: 2,
    gap: 12,
  },
  nearbyCorridorBars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minWidth: 14,
  },
  corridorDot: {
    width: 8,
    height: 18,
    borderRadius: 4,
  },
  listRowMain: {
    flex: 1,
    gap: 3,
  },
  pinnedSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tinyDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  quietStateRow: {
    paddingVertical: 14,
  },
  locationPromptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    gap: 12,
  },
});
