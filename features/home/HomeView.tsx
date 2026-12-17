import { useCallback, useEffect, useState } from 'react';
import { Linking, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';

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
} from '@/services/storage/types';
import {
  expoUserDataRepository,
  subscribeToUserDataChanges,
} from '@/services/storage/userDataRepository';
import type { SavedJourneyRecord } from '@/services/storage/userDataTypes';

type ActivePickerField = 'origin' | 'destination' | null;

const PREFERENCE_LABELS: Record<RoutePreference, string> = {
  FASTEST: 'Fastest',
  CHEAPEST: 'Smart',
  FEWEST_CHANGES: 'Fewest changes',
  LEAST_WALK: 'Least walk',
};

export function HomeView() {
  const { theme } = useTheme();
  const params = useLocalSearchParams<{
    originStationId?: string;
    destinationStationId?: string;
  }>();

  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [originStation, setOriginStation] =
    useState<OfflineStationRecord | null>(null);
  const [destinationStation, setDestinationStation] =
    useState<OfflineStationRecord | null>(null);
  const [activeField, setActiveField] = useState<ActivePickerField>(null);
  const [inputNotice, setInputNotice] = useState<string | null>(null);

  const [locationResult, setLocationResult] =
    useState<LocationLookupResult | null>(null);
  const [nearbyStations, setNearbyStations] = useState<NearbyStationResult[]>(
    [],
  );
  const [stationLinesMap, setStationLinesMap] = useState<
    Map<string, { readonly lineIds: readonly string[]; readonly lineCodes: readonly string[] }>
  >(() => new Map());
  const [pinnedJourneys, setPinnedJourneys] = useState<SavedJourneyRecord[]>(
    [],
  );
  const [locating, setLocating] = useState(false);

  const [onboardingBusy, setOnboardingBusy] = useState(false);
  const [onboardingError, setOnboardingError] = useState<string | null>(null);

  const computeNearby = useCallback(async (loc: LocationLookupResult) => {
    setLocationResult(loc);
    if (loc.status !== 'granted') {
      setNearbyStations([]);
      return;
    }

    try {
      const [stations, boardingNodes] = await Promise.all([
        offlineTransitRepository.listAllStations(),
        offlineTransitRepository.listAllBoardingNodes(),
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

      const ranked = findNearbyStations(loc.coords, stations, boardingNodes, {
        limit: 5,
      });
      setNearbyStations(ranked);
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
      setOriginStation(null);
      setDestinationStation(null);
      setActiveField(null);
      return;
    }

    // Populate line lookup map even before location permission so Pinned rows
    // can show compact metro line dots cleanly.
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
          setOriginStation(station);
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
          setDestinationStation(station);
          setInputNotice(null);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [isSnapshotReady, params.destinationStationId]);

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

  const handleOpenPicker = (field: 'origin' | 'destination') => {
    if (!isSnapshotReady) {
      router.push('/settings');
      return;
    }
    setInputNotice(null);
    setActiveField(field);
  };

  const handleSelectStation = (station: OfflineStationRecord) => {
    const field = activeField;
    setActiveField(null);
    if (field === 'origin') {
      setOriginStation(station);
      if (destinationStation && destinationStation.stationId !== station.stationId) {
        navigateToRoute(station, destinationStation);
      }
    } else if (field === 'destination') {
      setDestinationStation(station);
      if (originStation && originStation.stationId !== station.stationId) {
        navigateToRoute(originStation, station);
      }
    }
  };

  const handleSwapStations = () => {
    if (!isSnapshotReady) return;
    setInputNotice(null);
    setOriginStation(destinationStation);
    setDestinationStation(originStation);
  };

  const handleUseNearestOrigin = () => {
    const closest = nearbyStations[0]?.station;
    if (!closest) return;
    setOriginStation(closest);
    setInputNotice(null);
    if (destinationStation && destinationStation.stationId !== closest.stationId) {
      navigateToRoute(closest, destinationStation);
    }
  };

  const handleFindNearby = async () => {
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
  const canSuggestNearestOrigin =
    isSnapshotReady && !originStation && closestNearby !== undefined;

  return (
    <Screen
      title="Delhi Transit"
      compactHeader
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open Settings"
          onPress={() => router.push('/settings')}
          hitSlop={8}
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
            size={21}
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
      <Card padding="md" style={{ marginBottom: theme.spacing.xl, gap: 8 }}>
        <RouteInputField
          label="From"
          placeholder="Origin station"
          value={originStation?.stationName ?? null}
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
                  : theme.colors.surfaceElevated,
                borderColor: theme.colors.hairline,
              },
            ]}
          >
            <Ionicons
              name="swap-vertical"
              size={16}
              color={theme.colors.textSecondary}
            />
          </Pressable>
          <Divider style={styles.swapDivider} />
        </View>

        <RouteInputField
          label="To"
          placeholder="Where to? (e.g. Connaught Place)"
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
          markerColor={theme.colors.statusPositive}
          onPress={() => handleOpenPicker('destination')}
        />

        {canSuggestNearestOrigin ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Use nearest station ${closestNearby.station.stationName}`}
            onPress={handleUseNearestOrigin}
            style={({ pressed }) => [
              styles.nearestFillChip,
              {
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceElevated,
                borderRadius: theme.radii.pill,
              },
            ]}
          >
            <Ionicons
              name="navigate-outline"
              size={13}
              color={theme.colors.textSecondary}
            />
            <AppText variant="caption" tone="primary" tabular>
              {`Near ${closestNearby.station.stationName} · ${closestNearby.formattedDistance}`}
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
            <AppText variant="label" tone="tertiary">
              PINNED
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(tabs)/saved')}
              hitSlop={6}
            >
              <AppText variant="caption" tone="secondary">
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
                                  ),
                                },
                              ]}
                            />
                          ))}
                        </View>
                      ) : null}
                      <AppText variant="caption" tone="tertiary">
                        {journey.label ?? PREFERENCE_LABELS[journey.preference]}
                      </AppText>
                    </View>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={theme.colors.textTertiary}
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
          <AppText variant="label" tone="tertiary">
            NEARBY STATIONS
          </AppText>
          {isSnapshotReady && locationResult?.status === 'granted' ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh nearby stations"
              onPress={handleFindNearby}
              disabled={locating}
              hitSlop={6}
            >
              <AppText variant="caption" tone="secondary">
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
            {locationResult?.status === 'denied' && !locationResult.canAskAgain ||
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
            const lineInfo = stationLinesMap.get(item.station.stationId);
            return (
              <View key={item.station.stationId}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`${item.station.stationName}, ${item.formattedDistance}`}
                  onPress={() =>
                    router.push({
                      pathname: '/station-details',
                      params: { stationId: item.station.stationId },
                    })
                  }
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
                      {item.station.stationName}
                    </AppText>
                    <StationLineBadges
                      lineIds={item.lineIds}
                      lineCodes={lineInfo?.lineCodes}
                      compact
                      maxVisible={4}
                    />
                  </View>
                  <AppText variant="caption" tone="secondary" tabular>
                    {item.formattedDistance}
                  </AppText>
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
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attentionDot: {
    position: 'absolute',
    top: 7,
    right: 7,
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  swapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  swapDivider: {
    flex: 1,
  },
  swapBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nearestFillChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 2,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    paddingHorizontal: 2,
    gap: 12,
  },
  listRowMain: {
    flex: 1,
    gap: 4,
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
