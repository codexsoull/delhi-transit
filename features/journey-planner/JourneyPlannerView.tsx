import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';

import { RouteInputField } from '@/components/journey/RouteInputField';
import {
  AppText,
  Badge,
  Button,
  Card,
  Divider,
  PlaceholderBanner,
  Screen,
} from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import {
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  OfflineStationRecord,
  SnapshotState,
} from '@/services/storage/types';

type ActiveSearchField = 'origin' | 'destination' | null;

export function JourneyPlannerView() {
  const { theme } = useTheme();
  const params = useLocalSearchParams<{ originStationId?: string }>();
  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [originStation, setOriginStation] =
    useState<OfflineStationRecord | null>(null);
  const [destinationStation, setDestinationStation] =
    useState<OfflineStationRecord | null>(null);
  const [activeField, setActiveField] = useState<ActiveSearchField>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<OfflineStationRecord[]>([]);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      getActiveSnapshotState().then((state) => {
        if (mounted) {
          setSnapshotState(state);
          if (state.status !== 'ready') {
            setOriginStation(null);
            setDestinationStation(null);
            setActiveField(null);
          }
        }
      });
    };
    refresh();
    const unsubscribe = subscribeToSnapshotChanges(refresh);
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  const isSnapshotReady = snapshotState?.status === 'ready';

  useEffect(() => {
    const prefillId =
      typeof params.originStationId === 'string' &&
      params.originStationId.trim().length > 0
        ? params.originStationId.trim()
        : null;
    if (!isSnapshotReady || !prefillId) return;

    let cancelled = false;
    offlineTransitRepository
      .getStationById(prefillId)
      .then((station) => {
        if (!cancelled && station) {
          setOriginStation(station);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [isSnapshotReady, params.originStationId]);

  useEffect(() => {
    if (!isSnapshotReady || !activeField) {
      setSearchResults([]);
      return;
    }

    let cancelled = false;
    offlineTransitRepository
      .searchStations(searchQuery, 20)
      .then((rows) => {
        if (!cancelled) {
          setSearchResults(rows);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSearchResults([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeField, isSnapshotReady, searchQuery]);

  const handleOpenSelector = (field: 'origin' | 'destination') => {
    if (!isSnapshotReady) {
      setNotice(
        'Station search requires an installed offline transit snapshot on this device.',
      );
      return;
    }
    setNotice(null);
    setSearchQuery('');
    setActiveField((prev) => (prev === field ? null : field));
  };

  const handleSelectStation = (station: OfflineStationRecord) => {
    if (activeField === 'origin') {
      setOriginStation(station);
    } else if (activeField === 'destination') {
      setDestinationStation(station);
    }
    setActiveField(null);
    setSearchQuery('');
    setNotice(null);
  };

  const handleSwap = () => {
    if (!isSnapshotReady) {
      setNotice(
        'Swap will switch selected stations once an offline transit snapshot is loaded.',
      );
      return;
    }
    setOriginStation(destinationStation);
    setDestinationStation(originStation);
    setNotice(null);
  };

  const handleFindRoutes = () => {
    if (!originStation || !destinationStation) {
      setNotice('Select both origin and destination stations to plan a route.');
      return;
    }
    if (originStation.stationId === destinationStation.stationId) {
      setNotice('Origin and destination stations must be different.');
      return;
    }
    setNotice(null);
    router.push({
      pathname: '/route-results',
      params: {
        originStationId: originStation.stationId,
        destinationStationId: destinationStation.stationId,
      },
    });
  };

  return (
    <Screen title="Plan" subtitle="Compare routes, interchanges, and fares">
      {snapshotState?.status === 'ready' &&
      snapshotState.metadata.verificationStatus !== 'verified' ? (
        <Card variant="subtle" style={{ marginBottom: theme.spacing.md }}>
          <View style={styles.provenanceRow}>
            <Badge label="UNVERIFIED / DEV SNAPSHOT" tone="neutral" />
            <AppText
              variant="caption"
              tone="tertiary"
              numberOfLines={1}
              ellipsizeMode="tail"
              style={styles.provenanceVersion}
            >
              {snapshotState.metadata.datasetVersionId}
            </AppText>
          </View>
        </Card>
      ) : null}

      <Card style={{ marginBottom: theme.spacing.lg }}>
        <View style={styles.inputsStack}>
          <RouteInputField
            label="From"
            value={originStation?.stationName ?? null}
            placeholder={
              isSnapshotReady ? 'Search origin station' : 'Select origin station'
            }
            markerColor={theme.colors.accent}
            onPress={() => handleOpenSelector('origin')}
          />
          <View style={styles.swapRow}>
            <Divider style={styles.swapDivider} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Swap origin and destination"
              onPress={handleSwap}
              style={({ pressed }) => [
                styles.swapButton,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfacePressed
                    : theme.colors.surfaceSubtle,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Ionicons
                name="swap-vertical"
                size={18}
                color={theme.colors.textSecondary}
              />
            </Pressable>
            <Divider style={styles.swapDivider} />
          </View>
          <RouteInputField
            label="To"
            value={destinationStation?.stationName ?? null}
            placeholder={
              isSnapshotReady
                ? 'Search destination station'
                : 'Select destination station'
            }
            markerColor={theme.colors.statusPositive}
            onPress={() => handleOpenSelector('destination')}
          />
        </View>

        {isSnapshotReady && activeField ? (
          <View
            style={[
              styles.searchPanel,
              {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
                borderRadius: theme.radii.md,
              },
            ]}
          >
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder={`Type ${activeField} station name...`}
              placeholderTextColor={theme.colors.textTertiary}
              autoFocus
              style={[
                styles.searchInput,
                {
                  color: theme.colors.textPrimary,
                  borderBottomColor: theme.colors.border,
                },
              ]}
            />
            {searchResults.length === 0 ? (
              <AppText
                variant="caption"
                tone="tertiary"
                style={styles.emptySearchText}
              >
                No matching stations in active offline snapshot.
              </AppText>
            ) : (
              searchResults.map((station) => (
                <View key={station.stationId} style={styles.searchResultRow}>
                  <Pressable
                    onPress={() => handleSelectStation(station)}
                    style={({ pressed }) => [
                      styles.searchResultMain,
                      {
                        backgroundColor: pressed
                          ? theme.colors.surfacePressed
                          : 'transparent',
                      },
                    ]}
                  >
                    <AppText variant="bodyMedium" tone="primary" numberOfLines={1}>
                      {station.stationName}
                    </AppText>
                    <AppText variant="caption" tone="tertiary">
                      {station.operatorId}
                    </AppText>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`View details for ${station.stationName}`}
                    onPress={() =>
                      router.push({
                        pathname: '/station-details',
                        params: { stationId: station.stationId },
                      })
                    }
                    hitSlop={6}
                    style={styles.infoIconButton}
                  >
                    <Ionicons
                      name="information-circle-outline"
                      size={18}
                      color={theme.colors.textTertiary}
                    />
                  </Pressable>
                </View>
              ))
            )}
          </View>
        ) : null}

        {isSnapshotReady ? (
          <Button
            label="Find Routes"
            variant="primary"
            fullWidth
            onPress={handleFindRoutes}
            style={{ marginTop: theme.spacing.lg }}
          />
        ) : null}

        {__DEV__ ? (
          <Button
            label="Preview Route Results (Dev)"
            variant={isSnapshotReady ? 'secondary' : 'primary'}
            fullWidth
            onPress={() =>
              router.push({
                pathname: '/route-results',
                params: { preview: 'dev' },
              })
            }
            style={{ marginTop: theme.spacing.md }}
          />
        ) : null}

        {notice ? (
          <AppText
            variant="caption"
            tone="accent"
            style={{ marginTop: theme.spacing.md }}
          >
            {notice}
          </AppText>
        ) : null}
      </Card>

      <View style={{ marginBottom: theme.spacing.lg }}>
        <View style={styles.sectionHeader}>
          <AppText variant="label" tone="tertiary">
            ROUTE PREFERENCES
          </AppText>
          <Badge
            label={isSnapshotReady ? 'OFFLINE READY' : 'AWAITING SNAPSHOT'}
            tone={isSnapshotReady ? 'accent' : 'neutral'}
          />
        </View>
        <Card variant="subtle">
          <View style={styles.pillRow}>
            <Badge label="Fastest" tone="accent" />
            <Badge label="Fewest Changes" tone="neutral" />
            <Badge label="Least Walk" tone="neutral" />
          </View>
        </Card>
      </View>

      {snapshotState?.status === 'no_snapshot' ? (
        <PlaceholderBanner
          tag="OFFLINE SNAPSHOT PENDING"
          title="No Verified Offline Snapshot Loaded"
          description={snapshotState.reason}
        />
      ) : snapshotState?.status === 'error' ? (
        <PlaceholderBanner
          tag="SNAPSHOT ERROR"
          title="Offline Snapshot Unavailable"
          description={snapshotState.errorMessage}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  provenanceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  provenanceVersion: {
    flex: 1,
    flexShrink: 1,
    textAlign: 'right',
  },
  inputsStack: {
    gap: 8,
  },
  swapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  swapDivider: {
    flex: 1,
  },
  swapButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchPanel: {
    marginTop: 12,
    borderWidth: 1,
    overflow: 'hidden',
  },
  searchInput: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchResultRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  searchResultMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  infoIconButton: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptySearchText: {
    padding: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
