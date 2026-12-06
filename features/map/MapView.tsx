import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import { AppText, Badge, Button, Card, Screen } from '@/components/ui';
import { getMetroLineColor } from '@/constants/metroLines';
import { resolveMetroLineToken } from '@/features/route-results/routeMapper';
import { useTheme } from '@/hooks/useTheme';
import {
  buildNetworkLineDirectory,
  type NetworkLineSummary,
} from '@/services/network/lineExplorer';
import {
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type { SnapshotState } from '@/services/storage/types';

export function MapView() {
  const { theme } = useTheme();
  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [lines, setLines] = useState<NetworkLineSummary[]>([]);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');

  const loadDirectory = useCallback(async () => {
    const state = await getActiveSnapshotState();
    setSnapshotState(state);
    if (state.status !== 'ready') {
      setLines([]);
      setSelectedLineId(null);
      return;
    }

    try {
      const [stations, boardingNodes] = await Promise.all([
        offlineTransitRepository.listAllStations(),
        offlineTransitRepository.listAllBoardingNodes(),
      ]);
      const directory = buildNetworkLineDirectory(stations, boardingNodes);
      setLines(directory);
      setSelectedLineId((prev) =>
        prev && directory.some((l) => l.lineId === prev)
          ? prev
          : directory[0]?.lineId ?? null,
      );
    } catch {
      setLines([]);
      setSelectedLineId(null);
    }
  }, []);

  useEffect(() => {
    loadDirectory();
    return subscribeToSnapshotChanges(() => {
      loadDirectory();
    });
  }, [loadDirectory]);

  const activeLine = useMemo(() => {
    if (lines.length === 0) return null;
    return lines.find((l) => l.lineId === selectedLineId) ?? lines[0]!;
  }, [lines, selectedLineId]);

  const filteredStations = useMemo(() => {
    if (!activeLine) return [];
    const normalized = filterQuery.trim().toLowerCase();
    if (!normalized) return activeLine.stations;
    return activeLine.stations.filter((stn) =>
      stn.stationName.toLowerCase().includes(normalized),
    );
  }, [activeLine, filterQuery]);

  const isSnapshotReady = snapshotState?.status === 'ready';
  const activeLineColor = activeLine
    ? getMetroLineColor(
        resolveMetroLineToken(activeLine.lineCode, activeLine.lineId),
      )
    : theme.colors.accent;

  return (
    <Screen
      title="Map"
      subtitle="Offline network & line explorer"
      headerRight={
        <Badge
          label={isSnapshotReady ? `${lines.length} LINES` : 'NO SNAPSHOT'}
          tone={isSnapshotReady ? 'accent' : 'neutral'}
        />
      }
    >
      {!isSnapshotReady ? (
        <Card variant="subtle">
          <AppText variant="section">Network Explorer Awaits Snapshot</AppText>
          <AppText
            variant="caption"
            tone="secondary"
            style={{
              marginTop: theme.spacing.xs,
              marginBottom: theme.spacing.md,
            }}
          >
            Install an offline transit snapshot in Profile to browse all metro
            lines, ordered station lists, and interchanges offline.
          </AppText>
          <Button
            label="Open Profile"
            variant="secondary"
            onPress={() => router.push('/(tabs)/profile')}
          />
        </Card>
      ) : lines.length === 0 ? (
        <Card variant="subtle">
          <AppText variant="caption" tone="secondary">
            No metro lines were found in the active offline snapshot.
          </AppText>
        </Card>
      ) : (
        <>
          {/* Horizontal Line Selector Strip */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.lineStripContent}
            style={{ marginBottom: theme.spacing.md }}
          >
            {lines.map((line) => {
              const selected = line.lineId === activeLine?.lineId;
              const swatchColor = getMetroLineColor(
                resolveMetroLineToken(line.lineCode, line.lineId),
              );
              return (
                <Pressable
                  key={line.lineId}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setSelectedLineId(line.lineId);
                    setFilterQuery('');
                  }}
                  style={[
                    styles.lineChip,
                    {
                      backgroundColor: selected
                        ? theme.colors.surfaceContainerHigh
                        : theme.colors.surfaceContainer,
                      borderColor: selected ? swatchColor : theme.colors.border,
                    },
                  ]}
                >
                  <View
                    style={[styles.chipDot, { backgroundColor: swatchColor }]}
                  />
                  <AppText
                    variant="caption"
                    tone={selected ? 'primary' : 'secondary'}
                    style={{ fontWeight: selected ? '600' : '500' }}
                  >
                    {line.lineCode}
                  </AppText>
                  <AppText variant="caption" tone="tertiary">
                    {`(${line.stationCount})`}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>

          {activeLine ? (
            <>
              <View style={styles.lineMetaRow}>
                <AppText variant="label" tone="tertiary">
                  {`${activeLine.operatorId} • ${activeLine.stationCount} STATIONS • ${activeLine.interchangeCount} INTERCHANGES`}
                </AppText>
              </View>

              <TextInput
                value={filterQuery}
                onChangeText={setFilterQuery}
                placeholder={`Filter stations on ${activeLine.lineCode}...`}
                placeholderTextColor={theme.colors.textTertiary}
                style={[
                  styles.filterInput,
                  {
                    color: theme.colors.textPrimary,
                    backgroundColor: theme.colors.surfaceContainer,
                    borderColor: theme.colors.border,
                    borderRadius: theme.radii.md,
                  },
                ]}
              />

              <Card padding="none">
                {filteredStations.length === 0 ? (
                  <View style={styles.emptyFilter}>
                    <AppText variant="caption" tone="tertiary">
                      No stations on this line match &quot;{filterQuery}&quot;.
                    </AppText>
                  </View>
                ) : (
                  filteredStations.map((stn, idx) => {
                    const isFirst = idx === 0;
                    const isLast = idx === filteredStations.length - 1;
                    return (
                      <Pressable
                        key={stn.stationId}
                        accessibilityRole="button"
                        accessibilityLabel={`Inspect ${stn.stationName} station details`}
                        onPress={() =>
                          router.push({
                            pathname: '/station-details',
                            params: { stationId: stn.stationId },
                          })
                        }
                        style={({ pressed }) => [
                          styles.stationRow,
                          {
                            backgroundColor: pressed
                              ? theme.colors.surfacePressed
                              : 'transparent',
                          },
                        ]}
                      >
                        {/* Vertical Metro-Line Spine */}
                        <View style={styles.spineColumn}>
                          <View
                            style={[
                              styles.spineLine,
                              {
                                backgroundColor: isFirst
                                  ? 'transparent'
                                  : activeLineColor,
                              },
                            ]}
                          />
                          <View
                            style={[
                              styles.spineNode,
                              {
                                borderColor: activeLineColor,
                                backgroundColor: stn.isInterchange
                                  ? theme.colors.textPrimary
                                  : theme.colors.surface,
                              },
                            ]}
                          />
                          <View
                            style={[
                              styles.spineLine,
                              {
                                backgroundColor: isLast
                                  ? 'transparent'
                                  : activeLineColor,
                              },
                            ]}
                          />
                        </View>

                        <View style={styles.stationInfo}>
                          <AppText
                            variant="bodyMedium"
                            tone="primary"
                            numberOfLines={1}
                          >
                            {stn.stationName}
                          </AppText>
                          {stn.isInterchange ? (
                            <View style={styles.interchangeRow}>
                              <Badge label="INTERCHANGE" tone="neutral" />
                              {stn.otherLineIds.map((otherId) => (
                                <View
                                  key={otherId}
                                  style={[
                                    styles.otherLineDot,
                                    {
                                      backgroundColor: getMetroLineColor(
                                        resolveMetroLineToken(null, otherId),
                                      ),
                                    },
                                  ]}
                                />
                              ))}
                            </View>
                          ) : null}
                        </View>

                        <Ionicons
                          name="chevron-forward"
                          size={16}
                          color={theme.colors.textTertiary}
                        />
                      </Pressable>
                    );
                  })
                )}
              </Card>
            </>
          ) : null}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  lineStripContent: {
    gap: 8,
    paddingVertical: 2,
  },
  lineChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  lineMetaRow: {
    marginBottom: 8,
  },
  filterInput: {
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    fontSize: 14,
    marginBottom: 12,
  },
  emptyFilter: {
    padding: 16,
  },
  stationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 14,
    minHeight: 52,
  },
  spineColumn: {
    width: 36,
    alignItems: 'center',
    alignSelf: 'stretch',
  },
  spineLine: {
    width: 3,
    flex: 1,
  },
  spineNode: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2.5,
  },
  stationInfo: {
    flex: 1,
    paddingVertical: 10,
    gap: 4,
  },
  interchangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  otherLineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
