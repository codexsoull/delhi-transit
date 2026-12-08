import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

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
import type { RoutePreference } from '@/services/routing/types';
import {
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  BoardingNodeRecord,
  SnapshotState,
} from '@/services/storage/types';
import {
  expoUserDataRepository,
  subscribeToUserDataChanges,
} from '@/services/storage/userDataRepository';
import type {
  FavoriteStationRecord,
  SavedJourneyRecord,
} from '@/services/storage/userDataTypes';

const PREFERENCE_LABELS: Record<RoutePreference, string> = {
  FASTEST: 'Fastest',
  CHEAPEST: 'Smart',
  FEWEST_CHANGES: 'Fewest Changes',
  LEAST_WALK: 'Least Walk',
};

export function SavedView() {
  const { theme } = useTheme();
  const [savedJourneys, setSavedJourneys] = useState<SavedJourneyRecord[]>([]);
  const [favoriteStations, setFavoriteStations] = useState<
    FavoriteStationRecord[]
  >([]);
  const [stationLineMap, setStationLineMap] = useState<
    Map<string, { lineIds: string[]; lineCodes: string[] }>
  >(() => new Map());
  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [journeys, favorites, snap] = await Promise.all([
        expoUserDataRepository.listSavedJourneys(),
        expoUserDataRepository.listFavoriteStations(),
        getActiveSnapshotState(),
      ]);
      setSavedJourneys(journeys);
      setFavoriteStations(favorites);
      setSnapshotState(snap);

      if (snap.status === 'ready' && favorites.length > 0) {
        const nodes: BoardingNodeRecord[] =
          await offlineTransitRepository.listAllBoardingNodes();
        const map = new Map<string, { lineIds: string[]; lineCodes: string[] }>();
        for (const node of nodes) {
          let entry = map.get(node.stationId);
          if (!entry) {
            entry = { lineIds: [], lineCodes: [] };
            map.set(node.stationId, entry);
          }
          entry.lineIds.push(node.lineId);
          entry.lineCodes.push(node.lineCode);
        }
        setStationLineMap(map);
      } else {
        setStationLineMap(new Map());
      }
    } catch {
      // Keep previous list if a transient read fails.
    }
  }, []);

  useEffect(() => {
    loadData();
    const unsubUser = subscribeToUserDataChanges(loadData);
    const unsubSnap = subscribeToSnapshotChanges(loadData);
    return () => {
      unsubUser();
      unsubSnap();
    };
  }, [loadData]);

  const isSnapshotReady = snapshotState?.status === 'ready';

  const handleOpenJourney = async (journey: SavedJourneyRecord) => {
    if (!isSnapshotReady) {
      setNotice(
        'Offline metro data is not installed. Go to Settings → Offline Metro Data to download it before launching saved routes.',
      );
      return;
    }
    setNotice(null);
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

  const handleRemoveJourney = async (id: string) => {
    setNotice(null);
    await expoUserDataRepository.removeSavedJourney(id);
  };

  const handleRemoveFavorite = async (station: FavoriteStationRecord) => {
    setNotice(null);
    await expoUserDataRepository.toggleFavoriteStation({
      stationId: station.stationId,
      stationName: station.stationName,
      operatorId: station.operatorId,
    });
  };

  const hasAnyBookmarks =
    savedJourneys.length > 0 || favoriteStations.length > 0;

  return (
    <Screen
      title="Saved"
      compactHeader
    >
      {notice ? (
        <Card variant="subtle" style={{ marginBottom: theme.spacing.md }}>
          <AppText variant="caption" tone="accent">
            {notice}
          </AppText>
        </Card>
      ) : null}

      {!hasAnyBookmarks ? (
        <Card style={{ marginBottom: theme.spacing.lg }}>
          <View style={styles.emptyState}>
            <View
              style={[
                styles.iconWrap,
                { backgroundColor: theme.colors.surfaceSubtle },
              ]}
            >
              <Ionicons
                name="bookmark-outline"
                size={24}
                color={theme.colors.textSecondary}
              />
            </View>
            <AppText
              variant="section"
              style={{ marginTop: theme.spacing.md, textAlign: 'center' }}
            >
              No Saved Journeys Yet
            </AppText>
            <AppText
              variant="caption"
              tone="secondary"
              style={{
                marginTop: theme.spacing.xs,
                marginBottom: theme.spacing.lg,
                textAlign: 'center',
                maxWidth: 290,
              }}
            >
              Plan a route and tap the bookmark icon in Route Results to pin it
              here for one-tap offline access.
            </AppText>
            <Button
              label="Plan a Ride"
              variant="secondary"
              onPress={() => router.push('/')}
            />
          </View>
        </Card>
      ) : null}

      {savedJourneys.length > 0 ? (
        <View style={{ marginBottom: theme.spacing.xl }}>
          <View style={styles.sectionHeader}>
            <AppText variant="label" tone="tertiary">
              PINNED ROUTES
            </AppText>
          </View>

          <Divider />
          {savedJourneys.map((journey) => {
            const originDots =
              stationLineMap.get(journey.originStationId)?.lineIds.slice(0, 2) ??
              [];
            const destDots =
              stationLineMap
                .get(journey.destinationStationId)
                ?.lineIds.slice(0, 2) ?? [];
            const dotIds = [...new Set([...originDots, ...destDots])].slice(0, 4);

            return (
              <View key={journey.id}>
                <View style={styles.itemRow}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Open route ${journey.originStationName} to ${journey.destinationStationName}`}
                    onPress={() => handleOpenJourney(journey)}
                    style={({ pressed }) => [
                      styles.itemMain,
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
                      {`${journey.originStationName} → ${journey.destinationStationName}`}
                    </AppText>
                    <View style={styles.itemMetaRow}>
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
                      <AppText variant="caption" tone="secondary">
                        {journey.label
                          ? `${PREFERENCE_LABELS[journey.preference]} · ${journey.label}`
                          : PREFERENCE_LABELS[journey.preference]}
                      </AppText>
                    </View>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Remove saved journey ${journey.originStationName} to ${journey.destinationStationName}`}
                    onPress={() => handleRemoveJourney(journey.id)}
                    hitSlop={8}
                    style={styles.removeButton}
                  >
                    <Ionicons
                      name="trash-outline"
                      size={17}
                      color={theme.colors.textTertiary}
                    />
                  </Pressable>
                </View>
                <Divider />
              </View>
            );
          })}
        </View>
      ) : null}

      {favoriteStations.length > 0 ? (
        <View style={{ marginBottom: theme.spacing.lg }}>
          <View style={styles.sectionHeader}>
            <AppText variant="label" tone="tertiary">
              FAVORITE STATIONS
            </AppText>
          </View>

          <Divider />
          {favoriteStations.map((station) => (
            <View key={station.stationId}>
              <View style={styles.itemRow}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Inspect ${station.stationName} details`}
                  onPress={() =>
                    router.push({
                      pathname: '/station-details',
                      params: { stationId: station.stationId },
                    })
                  }
                  style={({ pressed }) => [
                    styles.itemMain,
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
                    {station.stationName}
                  </AppText>
                  {(() => {
                    const lineInfo = stationLineMap.get(station.stationId);
                    if (lineInfo && lineInfo.lineIds.length > 0) {
                      return (
                        <StationLineBadges
                          lineIds={lineInfo.lineIds}
                          lineCodes={lineInfo.lineCodes}
                          compact
                        />
                      );
                    }
                    return station.operatorId ? (
                      <AppText variant="caption" tone="tertiary">
                        {station.operatorId}
                      </AppText>
                    ) : null;
                  })()}
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove favorite station ${station.stationName}`}
                  onPress={() => handleRemoveFavorite(station)}
                  hitSlop={8}
                  style={styles.removeButton}
                >
                  <Ionicons
                    name="close-circle-outline"
                    size={18}
                    color={theme.colors.textTertiary}
                  />
                </Pressable>
              </View>
              <Divider />
            </View>
          ))}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  emptyState: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  itemMain: {
    flex: 1,
    paddingHorizontal: 2,
    paddingVertical: 13,
    gap: 5,
  },
  itemMetaRow: {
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
  removeButton: {
    paddingLeft: 12,
    paddingRight: 2,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
