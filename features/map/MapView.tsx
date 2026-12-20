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

import { AppText, Button, Card, Divider, Screen } from '@/components/ui';
import { getMetroLineColor } from '@/constants/metroLines';
import { NetworkMapCanvas } from '@/features/map/NetworkMapCanvas';
import { PlaceExitFinder } from '@/features/map/PlaceExitFinder';
import { resolveMetroLineToken } from '@/features/route-results/routeMapper';
import { useTheme } from '@/hooks/useTheme';
import {
  setRideDestination,
  setRideOrigin,
} from '@/services/journey/rideSelectionStore';
import { getPassiveLocationState } from '@/services/location/deviceLocation';
import type { GeoCoordinates } from '@/services/location/nearbyStations';
import {
  buildNetworkLineDirectory,
  type NetworkLineSummary,
} from '@/services/network/lineExplorer';
import {
  buildSchematicLayout,
  type SchematicLayout,
} from '@/services/network/schematicLayout';
import {
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import { formatMetroLineShortLabel } from '@/services/stations/textFormatters';
import type {
  OfflineStationRecord,
  SnapshotState,
} from '@/services/storage/types';
import { selectionTick } from '@/utils/haptics';

type MapMode = 'map' | 'lines' | 'places';

const MODE_OPTIONS: readonly {
  readonly id: MapMode;
  readonly label: string;
  readonly icon: 'map-outline' | 'git-commit-outline' | 'exit-outline';
}[] = [
  { id: 'map', label: 'Network', icon: 'map-outline' },
  { id: 'lines', label: 'Lines', icon: 'git-commit-outline' },
  { id: 'places', label: 'Exit Finder', icon: 'exit-outline' },
];

function openStation(stationId: string) {
  router.push({ pathname: '/station-details', params: { stationId } });
}

export function MapView() {
  const { theme } = useTheme();
  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [lines, setLines] = useState<NetworkLineSummary[]>([]);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [mode, setMode] = useState<MapMode>('map');
  const [mapHighlightLineId, setMapHighlightLineId] = useState<string | null>(null);
  const [schematic, setSchematic] = useState<SchematicLayout | null>(null);
  const [schematicError, setSchematicError] = useState<string | null>(null);
  const [stationsById, setStationsById] = useState<
    Map<string, OfflineStationRecord>
  >(() => new Map());
  const [primaryFormerByStation, setPrimaryFormerByStation] = useState<
    Map<string, string>
  >(() => new Map());
  const [userCoords, setUserCoords] = useState<GeoCoordinates | null>(null);

  const loadDirectory = useCallback(async () => {
    const state = await getActiveSnapshotState();
    setSnapshotState(state);
    setSchematic(null);
    setSchematicError(null);
    if (state.status !== 'ready') {
      setLines([]);
      setSelectedLineId(null);
      setStationsById(new Map());
      setPrimaryFormerByStation(new Map());
      return;
    }

    offlineTransitRepository
      .loadGraphSnapshot()
      .then((graph) => setSchematic(buildSchematicLayout(graph)))
      .catch(() =>
        setSchematicError('Unable to read the network graph from the offline snapshot.'),
      );

    getPassiveLocationState()
      .then((res) => {
        setUserCoords(res.status === 'granted' ? res.coords : null);
      })
      .catch(() => setUserCoords(null));

    try {
      const [stations, boardingNodes, aliases] = await Promise.all([
        offlineTransitRepository.listAllStations(),
        offlineTransitRepository.listAllBoardingNodes(),
        offlineTransitRepository.listAllStationAliases().catch(() => []),
      ]);
      const stationMap = new Map<string, OfflineStationRecord>();
      for (const stn of stations) {
        stationMap.set(stn.stationId, stn);
      }
      setStationsById(stationMap);

      const formerMap = new Map<string, string>();
      for (const alias of aliases) {
        if (alias.isPrimaryFormerName && !formerMap.has(alias.stationId)) {
          formerMap.set(alias.stationId, alias.aliasName);
        }
      }
      setPrimaryFormerByStation(formerMap);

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
      setStationsById(new Map());
      setPrimaryFormerByStation(new Map());
    }
  }, []);

  const handleSetOriginFromMap = useCallback(
    (stationId: string) => {
      const record = stationsById.get(stationId);
      if (!record) return;
      setRideOrigin(record, { touchedByUser: true, autoRoute: true });
      router.push('/');
    },
    [stationsById],
  );

  const handleSetDestinationFromMap = useCallback(
    (stationId: string) => {
      const record = stationsById.get(stationId);
      if (!record) return;
      setRideDestination(record, { autoRoute: true });
      router.push('/');
    },
    [stationsById],
  );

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
        theme.mode,
      )
    : theme.colors.accent;

  const isMapCanvasMode = isSnapshotReady && mode === 'map';

  return (
    <Screen
      title="Map"
      compactHeader
      scrollable={!isMapCanvasMode}
      contentStyle={
        isMapCanvasMode
          ? { flex: 1, paddingBottom: theme.layout.floatingDockOffset }
          : undefined
      }
    >
      {!isSnapshotReady ? (
        <Card variant="subtle">
          <AppText variant="section">Metro data required</AppText>
          <AppText
            variant="caption"
            tone="secondary"
            style={{
              marginTop: theme.spacing.xs,
              marginBottom: theme.spacing.md,
            }}
          >
            Download offline metro data in Settings to explore the network map,
            lines, and exit gates.
          </AppText>
          <Button
            label="Open Settings"
            variant="secondary"
            onPress={() => router.push('/settings')}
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
          {/* View mode switch */}
          <View
            accessibilityRole="tablist"
            style={[
              styles.modeSwitch,
              {
                backgroundColor: theme.colors.surfaceContainer,
                borderColor: theme.colors.border,
                borderRadius: theme.radii.pill,
                marginBottom: theme.spacing.md,
              },
            ]}
          >
            {MODE_OPTIONS.map((option) => {
              const selected = mode === option.id;
              return (
                <Pressable
                  key={option.id}
                  accessibilityRole="tab"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    selectionTick();
                    setMode(option.id);
                  }}
                  style={[
                    styles.modeBtn,
                    {
                      borderRadius: theme.radii.pill,
                      backgroundColor: selected
                        ? theme.colors.surfaceContainerHigh
                        : 'transparent',
                    },
                  ]}
                >
                  <Ionicons
                    name={option.icon}
                    size={14}
                    color={selected ? theme.colors.textPrimary : theme.colors.textTertiary}
                  />
                  <AppText
                    variant="caption"
                    tone={selected ? 'primary' : 'secondary'}
                    style={{ fontWeight: selected ? '600' : '500' }}
                  >
                    {option.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>

          {mode === 'places' ? (
            <PlaceExitFinder />
          ) : (
          <>
          {/* Horizontal Line Selector Strip */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.lineStripContent}
            style={{ flexGrow: 0, flexShrink: 0, marginBottom: theme.spacing.sm }}
          >
            {mode === 'map' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: mapHighlightLineId === null }}
                onPress={() => {
                  selectionTick();
                  setMapHighlightLineId(null);
                }}
                style={[
                  styles.lineChip,
                  {
                    backgroundColor:
                      mapHighlightLineId === null
                        ? theme.colors.surfaceContainerHigh
                        : theme.colors.surfaceContainer,
                    borderColor:
                      mapHighlightLineId === null
                        ? theme.colors.textPrimary
                        : theme.colors.border,
                  },
                ]}
              >
                <AppText
                  variant="caption"
                  tone={mapHighlightLineId === null ? 'primary' : 'secondary'}
                  style={{ fontWeight: mapHighlightLineId === null ? '600' : '500' }}
                >
                  All lines
                </AppText>
              </Pressable>
            ) : null}
            {lines.map((line) => {
              const selected =
                mode === 'map'
                  ? line.lineId === mapHighlightLineId
                  : line.lineId === activeLine?.lineId;
              const swatchColor = getMetroLineColor(
                resolveMetroLineToken(line.lineCode, line.lineId),
                theme.mode,
              );
              return (
                <Pressable
                  key={line.lineId}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    selectionTick();
                    if (mode === 'map') {
                      setMapHighlightLineId((prev) =>
                        prev === line.lineId ? null : line.lineId,
                      );
                      return;
                    }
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
                    {formatMetroLineShortLabel(line.lineCode, line.lineId)}
                  </AppText>
                  <AppText variant="caption" tone="tertiary">
                    {`(${line.stationCount})`}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>

          {mode === 'map' ? (
            schematic === null ? (
              <Card variant="subtle">
                <AppText variant="caption" tone="secondary">
                  {schematicError ?? 'Drawing the offline network map...'}
                </AppText>
              </Card>
            ) : schematic.stations.length === 0 ? (
              <Card variant="subtle">
                <AppText variant="caption" tone="secondary">
                  No station in the active snapshot has coordinates, so the map
                  can&apos;t be drawn. Use the Lines view instead.
                </AppText>
              </Card>
            ) : (
              <View style={{ flex: 1 }}>
                <NetworkMapCanvas
                  layout={schematic}
                  highlightLineId={mapHighlightLineId}
                  userCoords={userCoords}
                  primaryFormerByStation={primaryFormerByStation}
                  onSelectStation={openStation}
                  onSetOrigin={handleSetOriginFromMap}
                  onSetDestination={handleSetDestinationFromMap}
                />
                {schematic.unplacedStationCount > 0 ? (
                  <AppText
                    variant="caption"
                    tone="tertiary"
                    style={{ marginTop: 6 }}
                  >
                    {`${schematic.unplacedStationCount} station(s) lack coordinates.`}
                  </AppText>
                ) : null}
              </View>
            )
          ) : activeLine ? (
            <>
              <View style={styles.lineMetaRow}>
                <AppText variant="label" tone="tertiary">
                  {`${activeLine.operatorId} • ${activeLine.stationCount} STATIONS • ${activeLine.interchangeCount} INTERCHANGES`}
                </AppText>
              </View>

              <TextInput
                value={filterQuery}
                onChangeText={setFilterQuery}
                placeholder={`Filter stations on ${formatMetroLineShortLabel(activeLine.lineCode, activeLine.lineId)}...`}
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

              {filteredStations.length === 0 ? (
                <View style={styles.emptyFilter}>
                  <AppText variant="caption" tone="tertiary">
                    No stations on this line match &quot;{filterQuery}&quot;.
                  </AppText>
                </View>
              ) : (
                <View>
                  <Divider />
                  {filteredStations.map((stn, idx) => {
                    const isFirst = idx === 0;
                    const isLast = idx === filteredStations.length - 1;
                    return (
                      <View key={stn.stationId}>
                        <Pressable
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
                                    : theme.colors.background,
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
                                <AppText variant="caption" tone="secondary">
                                  Interchange
                                </AppText>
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
                        <Divider />
                      </View>
                    );
                  })}
                </View>
              )}
            </>
          ) : null}
          </>
          )}
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  modeSwitch: {
    flexDirection: 'row',
    padding: 4,
    borderWidth: 1,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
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
