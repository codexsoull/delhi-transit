import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import { StationPickerModal } from '@/components/journey';
import {
  AppText,
  Badge,
  Button,
  Card,
  Divider,
  Screen,
  StationLineBadges,
} from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import {
  getLocationIfAlreadyGranted,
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

const PREFERENCE_LABELS: Record<RoutePreference, string> = {
  FASTEST: 'Fastest',
  CHEAPEST: 'Cheapest',
  FEWEST_CHANGES: 'Fewest Changes',
  LEAST_WALK: 'Least Walk',
};

export function HomeView() {
  const { theme } = useTheme();
  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [locationResult, setLocationResult] =
    useState<LocationLookupResult | null>(null);
  const [nearbyStations, setNearbyStations] = useState<NearbyStationResult[]>(
    [],
  );
  const [stationLineCodes, setStationLineCodes] = useState<
    Map<string, string[]>
  >(() => new Map());
  const [pinnedJourneys, setPinnedJourneys] = useState<SavedJourneyRecord[]>(
    [],
  );
  const [locating, setLocating] = useState(false);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [devSyncing, setDevSyncing] = useState(false);
  const [devSyncError, setDevSyncError] = useState<string | null>(null);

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
      const codeMap = new Map<string, string[]>();
      for (const node of boardingNodes) {
        const list = codeMap.get(node.stationId) ?? [];
        list.push(node.lineCode);
        codeMap.set(node.stationId, list);
      }
      setStationLineCodes(codeMap);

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
      return;
    }

    const granted = await getLocationIfAlreadyGranted();
    if (granted) {
      await computeNearby(granted);
    }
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

  const handleFindNearby = async () => {
    setLocating(true);
    try {
      const result = await requestCurrentLocation();
      await computeNearby(result);
    } finally {
      setLocating(false);
    }
  };

  const handleQuickLanSync = async () => {
    setDevSyncing(true);
    setDevSyncError(null);
    try {
      await syncDevLanSnapshot();
      await refreshHomeState();
    } catch (error) {
      setDevSyncError(
        error instanceof Error
          ? error.message
          : 'Unable to sync v1.1 dev snapshot from PC.',
      );
    } finally {
      setDevSyncing(false);
    }
  };

  const isSnapshotReady = snapshotState?.status === 'ready';
  const showDevUpgradeBanner =
    __DEV__ &&
    snapshotState !== null &&
    (!isSnapshotReady ||
      snapshotState.metadata.schemaVersion !== SNAPSHOT_SCHEMA_VERSION);

  const handleWhereToPress = () => {
    if (!isSnapshotReady) {
      router.push('/(tabs)/profile');
      return;
    }
    setPickerVisible(true);
  };

  const handleSelectQuickDestination = (station: OfflineStationRecord) => {
    setPickerVisible(false);
    const closestNearby = nearbyStations[0];
    const shouldPrefillOrigin =
      closestNearby !== undefined &&
      closestNearby.distanceMeters <= 3000 &&
      closestNearby.station.stationId !== station.stationId;

    router.push({
      pathname: '/(tabs)/plan',
      params: shouldPrefillOrigin
        ? {
            originStationId: closestNearby.station.stationId,
            destinationStationId: station.stationId,
          }
        : {
            destinationStationId: station.stationId,
          },
    });
  };

  const handleLaunchPinnedJourney = async (journey: SavedJourneyRecord) => {
    if (!isSnapshotReady) {
      router.push('/(tabs)/profile');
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

  return (
    <Screen
      title="Delhi Transit"
      subtitle="Offline NCR Metro companion"
      headerRight={
        <Badge
          label={isSnapshotReady ? 'OFFLINE READY' : 'NO SNAPSHOT'}
          tone={isSnapshotReady ? 'accent' : 'neutral'}
        />
      }
    >
      {showDevUpgradeBanner ? (
        <Card
          variant="subtle"
          style={{ marginBottom: theme.spacing.md, gap: 8 }}
        >
          <AppText variant="label" tone="accent">
            DEV SNAPSHOT UPDATE AVAILABLE
          </AppText>
          <AppText variant="caption" tone="secondary">
            Sync the latest v1.2.0 dev snapshot (First/Last Metro timings, 2025
            fares, interchanges, 595 gates, facilities & landmark aliases) from your PC.
          </AppText>
          <Button
            label={devSyncing ? 'Syncing Snapshot...' : 'Sync v1.2 Dev Snapshot from PC'}
            variant="primary"
            fullWidth
            disabled={devSyncing}
            onPress={handleQuickLanSync}
          />
          {devSyncError ? (
            <AppText variant="caption" tone="secondary">
              {`Error: ${devSyncError}`}
            </AppText>
          ) : null}
        </Card>
      ) : null}

      {/* Hero Commuter Search Card */}
      <Card
        style={{
          marginBottom: theme.spacing.lg,
          backgroundColor: theme.colors.surfaceElevated,
        }}
      >
        <AppText variant="section">Where are you headed?</AppText>
        <AppText
          variant="caption"
          tone="secondary"
          style={{ marginTop: theme.spacing.xs, marginBottom: theme.spacing.md }}
        >
          Search any metro station, alias, or exit landmark — 100% offline.
        </AppText>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            isSnapshotReady
              ? 'Where to? Search station or landmark'
              : 'Install offline snapshot to search stations'
          }
          onPress={handleWhereToPress}
          style={({ pressed }) => [
            styles.heroSearchBar,
            {
              backgroundColor: pressed
                ? theme.colors.surfaceContainerHigh
                : theme.colors.surfaceContainer,
              borderColor: isSnapshotReady
                ? theme.colors.accent
                : theme.colors.borderStrong,
              borderRadius: theme.radii.md,
            },
          ]}
        >
          <Ionicons
            name="search"
            size={18}
            color={
              isSnapshotReady
                ? theme.colors.accent
                : theme.colors.textTertiary
            }
          />
          <AppText
            variant="bodyMedium"
            tone={isSnapshotReady ? 'primary' : 'secondary'}
            style={styles.heroSearchText}
            numberOfLines={1}
          >
            {isSnapshotReady
              ? 'Where to? Station or landmark...'
              : 'Load offline snapshot in Profile first...'}
          </AppText>
          <Ionicons
            name="arrow-forward-circle"
            size={20}
            color={
              isSnapshotReady
                ? theme.colors.accent
                : theme.colors.textTertiary
            }
          />
        </Pressable>

        {/* Quick Tools Row */}
        <View style={styles.quickToolsRow}>
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(tabs)/plan')}
            style={({ pressed }) => [
              styles.quickToolChip,
              {
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
                borderRadius: theme.radii.md,
              },
            ]}
          >
            <Ionicons
              name="git-branch-outline"
              size={16}
              color={theme.colors.accent}
            />
            <AppText variant="caption" tone="primary" style={styles.toolLabel}>
              Plan Route
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(tabs)/map')}
            style={({ pressed }) => [
              styles.quickToolChip,
              {
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
                borderRadius: theme.radii.md,
              },
            ]}
          >
            <Ionicons
              name="map-outline"
              size={16}
              color={theme.colors.accent}
            />
            <AppText variant="caption" tone="primary" style={styles.toolLabel}>
              Lines & Gates
            </AppText>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(tabs)/profile')}
            style={({ pressed }) => [
              styles.quickToolChip,
              {
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
                borderRadius: theme.radii.md,
              },
            ]}
          >
            <Ionicons
              name="cloud-offline-outline"
              size={16}
              color={theme.colors.accent}
            />
            <AppText variant="caption" tone="primary" style={styles.toolLabel}>
              Offline Data
            </AppText>
          </Pressable>
        </View>
      </Card>

      {/* Pinned Commutes Section */}
      {pinnedJourneys.length > 0 ? (
        <View style={{ marginBottom: theme.spacing.lg }}>
          <View style={styles.sectionHeader}>
            <AppText variant="label" tone="tertiary">
              PINNED COMMUTES
            </AppText>
            <Pressable
              accessibilityRole="button"
              onPress={() => router.push('/(tabs)/saved')}
              hitSlop={6}
            >
              <AppText variant="caption" tone="accent">
                See all
              </AppText>
            </Pressable>
          </View>

          <Card padding="none">
            {pinnedJourneys.map((journey, idx) => (
              <View key={journey.id}>
                {idx > 0 ? <Divider /> : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Launch saved route ${journey.originStationName} to ${journey.destinationStationName}`}
                  onPress={() => handleLaunchPinnedJourney(journey)}
                  style={({ pressed }) => [
                    styles.pinnedRow,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surfacePressed
                        : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.pinnedMain}>
                    <AppText
                      variant="bodyMedium"
                      tone="primary"
                      numberOfLines={1}
                    >
                      {`${journey.originStationName} → ${journey.destinationStationName}`}
                    </AppText>
                    <View style={styles.pinnedMetaRow}>
                      <Badge
                        label={PREFERENCE_LABELS[journey.preference]}
                        tone="accent"
                      />
                      {journey.label ? (
                        <AppText variant="caption" tone="tertiary">
                          {journey.label}
                        </AppText>
                      ) : null}
                    </View>
                  </View>
                  <Ionicons
                    name="play-circle-outline"
                    size={22}
                    color={theme.colors.accent}
                  />
                </Pressable>
              </View>
            ))}
          </Card>
        </View>
      ) : null}

      {/* Nearby Stations Section */}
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
              style={styles.refreshRow}
            >
              <Ionicons
                name="refresh-outline"
                size={14}
                color={theme.colors.accent}
              />
              <AppText variant="caption" tone="accent">
                {locating ? 'Locating...' : 'Refresh'}
              </AppText>
            </Pressable>
          ) : null}
        </View>

        {!isSnapshotReady ? (
          <Card variant="subtle">
            <AppText variant="bodyMedium">No Offline Snapshot Installed</AppText>
            <AppText
              variant="caption"
              tone="secondary"
              style={{
                marginTop: theme.spacing.xs,
                marginBottom: theme.spacing.md,
              }}
            >
              Install an offline transit snapshot from Profile to unlock nearby
              stations, smart routing, exit gate search, and fares offline.
            </AppText>
            <Button
              label="Open Profile"
              variant="secondary"
              onPress={() => router.push('/(tabs)/profile')}
            />
          </Card>
        ) : locationResult === null ? (
          <Card>
            <AppText variant="bodyMedium">Find Closest Metro Stations</AppText>
            <AppText
              variant="caption"
              tone="secondary"
              style={{
                marginTop: theme.spacing.xs,
                marginBottom: theme.spacing.md,
              }}
            >
              Uses on-device GPS to rank stations by straight-line distance from
              your current location.
            </AppText>
            <Button
              label={locating ? 'Locating...' : 'Find Nearby Stations'}
              variant="primary"
              fullWidth
              disabled={locating}
              onPress={handleFindNearby}
            />
          </Card>
        ) : locationResult.status !== 'granted' ? (
          <Card variant="subtle">
            <AppText variant="bodyMedium">
              {locationResult.status === 'denied'
                ? 'Location Permission Needed'
                : 'Location Unavailable'}
            </AppText>
            <AppText
              variant="caption"
              tone="secondary"
              style={{
                marginTop: theme.spacing.xs,
                marginBottom: theme.spacing.md,
              }}
            >
              {locationResult.reason}
            </AppText>
            <Button
              label={locating ? 'Checking...' : 'Try Again'}
              variant="secondary"
              disabled={locating}
              onPress={handleFindNearby}
            />
          </Card>
        ) : nearbyStations.length === 0 ? (
          <Card variant="subtle">
            <AppText variant="caption" tone="secondary">
              No stations with valid coordinates were found in the active
              offline snapshot.
            </AppText>
          </Card>
        ) : (
          <Card padding="none">
            {nearbyStations.map((item, index) => (
              <View key={item.station.stationId}>
                {index > 0 ? <Divider /> : null}
                <View style={styles.nearbyRowWrap}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Inspect ${item.station.stationName}, ${item.formattedDistance} away`}
                    onPress={() =>
                      router.push({
                        pathname: '/station-details',
                        params: { stationId: item.station.stationId },
                      })
                    }
                    style={({ pressed }) => [
                      styles.nearbyMain,
                      {
                        backgroundColor: pressed
                          ? theme.colors.surfacePressed
                          : 'transparent',
                      },
                    ]}
                  >
                    <AppText
                      variant="bodyMedium"
                      tone="primary"
                      numberOfLines={1}
                    >
                      {item.station.stationName}
                    </AppText>
                    <View style={styles.nearbyMeta}>
                      <StationLineBadges
                        lineIds={item.lineIds}
                        lineCodes={stationLineCodes.get(item.station.stationId)}
                        compact
                        maxVisible={3}
                      />
                      <AppText variant="caption" tone="tertiary">
                        {`${item.formattedDistance} (GPS)`}
                      </AppText>
                    </View>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Depart from ${item.station.stationName}`}
                    onPress={() =>
                      router.push({
                        pathname: '/(tabs)/plan',
                        params: { originStationId: item.station.stationId },
                      })
                    }
                    style={({ pressed }) => [
                      styles.departChip,
                      {
                        backgroundColor: pressed
                          ? theme.colors.surfaceContainerHigh
                          : theme.colors.accentSoft,
                        borderRadius: theme.radii.pill,
                      },
                    ]}
                  >
                    <AppText
                      variant="label"
                      style={{ color: theme.colors.accentText, fontWeight: '600' }}
                    >
                      Depart
                    </AppText>
                  </Pressable>
                </View>
              </View>
            ))}
          </Card>
        )}
      </View>

      <StationPickerModal
        visible={pickerVisible}
        title="Where to?"
        onSelectStation={handleSelectQuickDestination}
        onClose={() => setPickerVisible(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  heroSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    minHeight: 50,
    borderWidth: 1.5,
  },
  heroSearchText: {
    flex: 1,
  },
  quickToolsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
  },
  quickToolChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderWidth: 1,
  },
  toolLabel: {
    fontWeight: '600',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  refreshRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  pinnedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 12,
  },
  pinnedMain: {
    flex: 1,
    gap: 4,
  },
  pinnedMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nearbyRowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 12,
  },
  nearbyMain: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 13,
    gap: 5,
  },
  nearbyMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  departChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
});
