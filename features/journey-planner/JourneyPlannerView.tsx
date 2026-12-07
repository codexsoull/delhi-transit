import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';

import {
  RouteInputField,
  StationPickerModal,
} from '@/components/journey';
import {
  AppText,
  Badge,
  Button,
  Card,
  Divider,
  PlaceholderBanner,
  Screen,
  StationLineBadges,
} from '@/components/ui';
import { ROUTE_PREFERENCE_OPTIONS } from '@/features/route-results/devRouteFixtures';
import { useTheme } from '@/hooks/useTheme';
import {
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  BoardingNodeRecord,
  OfflineStationRecord,
  SnapshotState,
} from '@/services/storage/types';
import type { RoutePreferenceId } from '@/types/transit';

type ActivePickerField = 'origin' | 'destination' | null;

export function JourneyPlannerView() {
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
  const [originNodes, setOriginNodes] = useState<BoardingNodeRecord[]>([]);
  const [destinationNodes, setDestinationNodes] = useState<
    BoardingNodeRecord[]
  >([]);
  const [selectedPreference, setSelectedPreference] =
    useState<RoutePreferenceId>('smart');
  const [activeField, setActiveField] = useState<ActivePickerField>(null);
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
            setOriginNodes([]);
            setDestinationNodes([]);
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
    const prefillOriginId =
      typeof params.originStationId === 'string' &&
      params.originStationId.trim().length > 0
        ? params.originStationId.trim()
        : null;
    if (!isSnapshotReady || !prefillOriginId) return;

    let cancelled = false;
    offlineTransitRepository
      .getStationById(prefillOriginId)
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
    const prefillDestId =
      typeof params.destinationStationId === 'string' &&
      params.destinationStationId.trim().length > 0
        ? params.destinationStationId.trim()
        : null;
    if (!isSnapshotReady || !prefillDestId) return;

    let cancelled = false;
    offlineTransitRepository
      .getStationById(prefillDestId)
      .then((station) => {
        if (!cancelled && station) {
          setDestinationStation(station);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [isSnapshotReady, params.destinationStationId]);

  useEffect(() => {
    if (!isSnapshotReady || !originStation) {
      setOriginNodes([]);
      return;
    }
    let cancelled = false;
    offlineTransitRepository
      .getBoardingNodesByStation(originStation.stationId)
      .then((rows) => {
        if (!cancelled) setOriginNodes(rows);
      })
      .catch(() => {
        if (!cancelled) setOriginNodes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [isSnapshotReady, originStation]);

  useEffect(() => {
    if (!isSnapshotReady || !destinationStation) {
      setDestinationNodes([]);
      return;
    }
    let cancelled = false;
    offlineTransitRepository
      .getBoardingNodesByStation(destinationStation.stationId)
      .then((rows) => {
        if (!cancelled) setDestinationNodes(rows);
      })
      .catch(() => {
        if (!cancelled) setDestinationNodes([]);
      });
    return () => {
      cancelled = true;
    };
  }, [destinationStation, isSnapshotReady]);

  const handleOpenSelector = (field: 'origin' | 'destination') => {
    if (!isSnapshotReady) {
      setNotice(
        'Station search requires an installed offline transit snapshot on this device.',
      );
      return;
    }
    setNotice(null);
    setActiveField(field);
  };

  const handleSelectStation = (station: OfflineStationRecord) => {
    if (activeField === 'origin') {
      setOriginStation(station);
    } else if (activeField === 'destination') {
      setDestinationStation(station);
    }
    setActiveField(null);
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
        preference: selectedPreference.toUpperCase(),
      },
    });
  };

  return (
    <Screen title="Plan" subtitle="Compare smart, fastest, cheapest & fewest-change routes">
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

      <Card
        style={{
          marginBottom: theme.spacing.lg,
          backgroundColor: theme.colors.surfaceElevated,
        }}
      >
        <View style={styles.inputsStack}>
          <RouteInputField
            label="From"
            value={originStation?.stationName ?? null}
            subtitle={
              originNodes.length > 0 ? (
                <StationLineBadges
                  lineIds={originNodes.map((n) => n.lineId)}
                  lineCodes={originNodes.map((n) => n.lineCode)}
                  compact
                />
              ) : undefined
            }
            placeholder={
              isSnapshotReady
                ? 'Search origin station or landmark'
                : 'Select origin station'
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
            subtitle={
              destinationNodes.length > 0 ? (
                <StationLineBadges
                  lineIds={destinationNodes.map((n) => n.lineId)}
                  lineCodes={destinationNodes.map((n) => n.lineCode)}
                  compact
                />
              ) : undefined
            }
            placeholder={
              isSnapshotReady
                ? 'Search destination station or landmark'
                : 'Select destination station'
            }
            markerColor={theme.colors.statusPositive}
            onPress={() => handleOpenSelector('destination')}
          />
        </View>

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

      {/* Interactive Priority Selector */}
      <View style={{ marginBottom: theme.spacing.lg }}>
        <View style={styles.sectionHeader}>
          <AppText variant="label" tone="tertiary">
            ROUTE PRIORITY
          </AppText>
          <Badge
            label={isSnapshotReady ? 'OFFLINE READY' : 'AWAITING SNAPSHOT'}
            tone={isSnapshotReady ? 'accent' : 'neutral'}
          />
        </View>
        <Card variant="subtle">
          <View style={styles.pillRow} accessibilityRole="radiogroup">
            {ROUTE_PREFERENCE_OPTIONS.map((option) => {
              const selected = option.id === selectedPreference;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedPreference(option.id)}
                  style={({ pressed }) => [
                    styles.prefChip,
                    {
                      borderRadius: theme.radii.pill,
                      backgroundColor: selected
                        ? theme.colors.primaryAction
                        : pressed
                          ? theme.colors.surfaceContainerHigh
                          : theme.colors.surfaceContainer,
                      borderColor: selected
                        ? 'transparent'
                        : theme.colors.borderStrong,
                    },
                  ]}
                >
                  <AppText
                    variant="caption"
                    style={{
                      color: selected
                        ? theme.colors.onPrimaryAction
                        : theme.colors.textSecondary,
                      fontWeight: selected ? '600' : '500',
                    }}
                  >
                    {option.label}
                  </AppText>
                </Pressable>
              );
            })}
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

      <StationPickerModal
        visible={activeField !== null}
        title={
          activeField === 'origin'
            ? 'Select Origin Station'
            : 'Select Destination Station'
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
  prefChip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    minHeight: 34,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
