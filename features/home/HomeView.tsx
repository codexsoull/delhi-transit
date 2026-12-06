import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import {
  AppText,
  Badge,
  Button,
  Card,
  Divider,
  Screen,
} from '@/components/ui';
import { getMetroLineColor } from '@/constants/metroLines';
import { resolveMetroLineToken } from '@/features/route-results/routeMapper';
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
import {
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type { SnapshotState } from '@/services/storage/types';

export function HomeView() {
  const { theme } = useTheme();
  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [locationResult, setLocationResult] =
    useState<LocationLookupResult | null>(null);
  const [nearbyStations, setNearbyStations] = useState<NearbyStationResult[]>(
    [],
  );
  const [locating, setLocating] = useState(false);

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
      const ranked = findNearbyStations(loc.coords, stations, boardingNodes, {
        limit: 5,
      });
      setNearbyStations(ranked);
    } catch {
      setNearbyStations([]);
    }
  }, []);

  const refreshHomeState = useCallback(async () => {
    const state = await getActiveSnapshotState();
    setSnapshotState(state);
    if (state.status !== 'ready') {
      setNearbyStations([]);
      setLocationResult(null);
      return;
    }

    const granted = await getLocationIfAlreadyGranted();
    if (granted) {
      await computeNearby(granted);
    }
  }, [computeNearby]);

  useEffect(() => {
    refreshHomeState();
    return subscribeToSnapshotChanges(() => {
      refreshHomeState();
    });
  }, [refreshHomeState]);

  const handleFindNearby = async () => {
    setLocating(true);
    try {
      const result = await requestCurrentLocation();
      await computeNearby(result);
    } finally {
      setLocating(false);
    }
  };

  const isSnapshotReady = snapshotState?.status === 'ready';

  return (
    <Screen
      title="Delhi Transit"
      subtitle="Delhi NCR Metro companion"
      headerRight={
        <Badge
          label={isSnapshotReady ? 'OFFLINE READY' : 'NO SNAPSHOT'}
          tone={isSnapshotReady ? 'accent' : 'neutral'}
        />
      }
    >
      <Card style={{ marginBottom: theme.spacing.lg }}>
        <AppText variant="section">Where are you headed?</AppText>
        <AppText
          variant="caption"
          tone="secondary"
          style={{ marginTop: theme.spacing.xs, marginBottom: theme.spacing.md }}
        >
          Plan an offline metro route or explore lines and stations directly on
          your device.
        </AppText>
        <View style={styles.actionRow}>
          <Button
            label="Plan Journey"
            variant="primary"
            leadingIcon={
              <Ionicons
                name="navigate-outline"
                size={18}
                color={theme.colors.textOnAccent}
              />
            }
            onPress={() => router.push('/(tabs)/plan')}
            style={styles.actionButton}
          />
          <Button
            label="Open Map"
            variant="secondary"
            leadingIcon={
              <Ionicons
                name="map-outline"
                size={18}
                color={theme.colors.textPrimary}
              />
            }
            onPress={() => router.push('/(tabs)/map')}
            style={styles.actionButton}
          />
        </View>
      </Card>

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
              Install an offline transit snapshot from Profile to find nearby
              metro stations without an internet connection.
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
                    styles.nearbyRow,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surfacePressed
                        : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.nearbyInfo}>
                    <AppText
                      variant="bodyMedium"
                      tone="primary"
                      numberOfLines={1}
                    >
                      {item.station.stationName}
                    </AppText>
                    <View style={styles.dotsRow}>
                      {item.lineIds.map((lineId) => (
                        <View
                          key={lineId}
                          style={[
                            styles.lineDot,
                            {
                              backgroundColor: getMetroLineColor(
                                resolveMetroLineToken(null, lineId),
                              ),
                            },
                          ]}
                        />
                      ))}
                      <AppText variant="caption" tone="tertiary">
                        {`${item.formattedDistance} away (straight-line)`}
                      </AppText>
                    </View>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={theme.colors.textTertiary}
                  />
                </Pressable>
              </View>
            ))}
          </Card>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionButton: {
    flex: 1,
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
  nearbyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
  },
  nearbyInfo: {
    flex: 1,
    gap: 4,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  lineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
