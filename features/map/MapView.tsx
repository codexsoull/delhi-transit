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
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  AppText,
  Button,
  Card,
  Divider,
  GlassSurface,
} from '@/components/ui';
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
  getActiveSnapshotState,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import { formatMetroLineShortLabel } from '@/services/stations/textFormatters';
import type {
  OfflineStationRecord,
  OfflineTransitGraph,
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
  { id: 'places', label: 'Exits', icon: 'exit-outline' },
];

const TOP_PILL_HEIGHT = 52;
const FILTER_STRIP_HEIGHT = 50;

function openStation(stationId: string) {
  router.push({ pathname: '/station-details', params: { stationId } });
}

export function MapView() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [lines, setLines] = useState<NetworkLineSummary[]>([]);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState('');
  const [mode, setMode] = useState<MapMode>('map');
  const [mapHighlightLineId, setMapHighlightLineId] = useState<string | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);
  const [graph, setGraph] = useState<OfflineTransitGraph | null>(null);
  const [graphError, setGraphError] = useState<string | null>(null);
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
    setGraph(null);
    setGraphError(null);
    if (state.status !== 'ready') {
      setLines([]);
      setSelectedLineId(null);
      setStationsById(new Map());
      setPrimaryFormerByStation(new Map());
      return;
    }

    offlineTransitRepository
      .loadGraphSnapshot()
      .then((loaded) => setGraph(loaded))
      .catch(() =>
        setGraphError('Unable to read the network graph from the offline snapshot.'),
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

  useEffect(() => {
    loadDirectory();
    return subscribeToSnapshotChanges(() => {
      loadDirectory();
    });
  }, [loadDirectory]);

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

  const floatingTopY = insets.top + 10;
  const topControlsOffset =
    floatingTopY +
    TOP_PILL_HEIGHT +
    10 +
    (filterOpen && mode === 'map' ? FILTER_STRIP_HEIGHT : 0);

  const floatingTopBar = (
    <View
      pointerEvents="box-none"
      style={[styles.floatingTopWrap, { top: floatingTopY }]}
    >
      <GlassSurface
        disableAndroidBlur={mode === 'map' && isSnapshotReady}
        borderRadius={999}
        intensity={44}
        style={styles.topPillShell}
        contentStyle={styles.topPillInner}
      >
        <View accessibilityRole="tablist" style={styles.modeSwitch}>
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
                  if (option.id !== 'map') {
                    setFilterOpen(false);
                  }
                }}
                style={[
                  styles.modeBtn,
                  {
                    borderRadius: theme.radii.pill,
                    backgroundColor: selected
                      ? theme.colors.primaryActionBg
                      : 'transparent',
                  },
                ]}
              >
                <Ionicons
                  name={option.icon}
                  size={14}
                  color={
                    selected
                      ? theme.colors.primaryActionText
                      : theme.colors.textSecondary
                  }
                />
                <AppText
                  variant="caption"
                  style={{
                    color: selected
                      ? theme.colors.primaryActionText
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

        {isSnapshotReady && mode === 'map' ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              filterOpen ? 'Hide line filters' : 'Filter by metro line'
            }
            onPress={() => {
              selectionTick();
              setFilterOpen((prev) => !prev);
            }}
            style={[
              styles.filterToggleBtn,
              {
                backgroundColor:
                  filterOpen || mapHighlightLineId !== null
                    ? theme.colors.surfaceContainerHigh
                    : 'transparent',
              },
            ]}
          >
            <Ionicons
              name="options-outline"
              size={18}
              color={
                mapHighlightLineId !== null
                  ? theme.colors.brandAccent
                  : theme.colors.textPrimary
              }
            />
            {mapHighlightLineId !== null ? (
              <View
                style={[
                  styles.activeFilterDot,
                  { backgroundColor: theme.colors.brandAccent },
                ]}
              />
            ) : null}
          </Pressable>
        ) : null}
      </GlassSurface>

      {isSnapshotReady && mode === 'map' && filterOpen ? (
        <GlassSurface
          disableAndroidBlur
          borderRadius={999}
          intensity={42}
          style={styles.filterStripShell}
          contentStyle={styles.filterStripInner}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.lineStripContent}
          >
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
                      ? theme.colors.primaryActionBg
                      : 'transparent',
                  borderColor:
                    mapHighlightLineId === null
                      ? 'transparent'
                      : theme.colors.hairline,
                },
              ]}
            >
              <AppText
                variant="caption"
                style={{
                  color:
                    mapHighlightLineId === null
                      ? theme.colors.primaryActionText
                      : theme.colors.textSecondary,
                  fontWeight: mapHighlightLineId === null ? '600' : '500',
                }}
              >
                All lines
              </AppText>
            </Pressable>

            {lines.map((line) => {
              const selected = line.lineId === mapHighlightLineId;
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
                    setMapHighlightLineId((prev) =>
                      prev === line.lineId ? null : line.lineId,
                    );
                  }}
                  style={[
                    styles.lineChip,
                    {
                      backgroundColor: selected
                        ? theme.colors.surfaceContainerHigh
                        : 'transparent',
                      borderColor: selected ? swatchColor : theme.colors.hairline,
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
                </Pressable>
              );
            })}
          </ScrollView>
        </GlassSurface>
      ) : null}
    </View>
  );

  // Full-bleed edge-to-edge Network MapLibre mode
  if (isSnapshotReady && mode === 'map') {
    return (
      <View
        style={[
          styles.fullBleedRoot,
          { backgroundColor: theme.colors.background },
        ]}
      >
        {graph ? (
          <NetworkMapCanvas
            graph={graph}
            highlightLineId={mapHighlightLineId}
            userCoords={userCoords}
            primaryFormerByStation={primaryFormerByStation}
            topControlsOffset={topControlsOffset}
            bottomDockOffset={theme.layout.floatingDockOffset}
            onSelectStation={openStation}
            onSetOrigin={handleSetOriginFromMap}
            onSetDestination={handleSetDestinationFromMap}
          />
        ) : (
          <View
            style={[
              styles.loadingMapPlaceholder,
              { backgroundColor: theme.colors.background },
            ]}
          >
            <AppText variant="caption" tone="secondary">
              {graphError ?? 'Loading offline metro network...'}
            </AppText>
          </View>
        )}
        {floatingTopBar}
      </View>
    );
  }

  // Lines, Exits, or No-Snapshot fallback cleanly cleared beneath the floating top pill
  return (
    <View
      style={[
        styles.fullBleedRoot,
        { backgroundColor: theme.colors.background },
      ]}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.subviewScrollContent,
          {
            paddingTop: floatingTopY + TOP_PILL_HEIGHT + 18,
            paddingBottom: theme.layout.floatingDockOffset,
          },
        ]}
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
        ) : mode === 'places' ? (
          <PlaceExitFinder />
        ) : lines.length === 0 ? (
          <Card variant="subtle">
            <AppText variant="caption" tone="secondary">
              No metro lines were found in the active offline snapshot.
            </AppText>
          </Card>
        ) : (
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.lineStripContent}
              style={{ flexGrow: 0, marginBottom: theme.spacing.md }}
            >
              {lines.map((line) => {
                const selected = line.lineId === activeLine?.lineId;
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
                    <AppText variant="caption" tone="secondary">
                      {`(${line.stationCount})`}
                    </AppText>
                  </Pressable>
                );
              })}
            </ScrollView>

            {activeLine ? (
              <>
                <View style={styles.lineMetaRow}>
                  <AppText variant="label" tone="secondary">
                    {`${activeLine.operatorId} · ${activeLine.stationCount} stations · ${activeLine.interchangeCount} interchanges`}
                  </AppText>
                </View>

                <TextInput
                  value={filterQuery}
                  onChangeText={setFilterQuery}
                  placeholder={`Filter stations on ${formatMetroLineShortLabel(activeLine.lineCode, activeLine.lineId)}...`}
                  placeholderTextColor={theme.colors.textSecondary}
                  style={[
                    styles.filterInput,
                    {
                      color: theme.colors.textPrimary,
                      backgroundColor: theme.colors.surfaceContainer,
                      borderColor: theme.colors.borderStrong,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                />

                {filteredStations.length === 0 ? (
                  <View style={styles.emptyFilter}>
                    <AppText variant="caption" tone="secondary">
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
                            onPress={() => openStation(stn.stationId)}
                            style={({ pressed }) => [
                              styles.stationRow,
                              {
                                backgroundColor: pressed
                                  ? theme.colors.surfacePressed
                                  : 'transparent',
                              },
                            ]}
                          >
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
                                            theme.mode,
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
                              color={theme.colors.textSecondary}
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
      </ScrollView>
      {floatingTopBar}
    </View>
  );
}

const styles = StyleSheet.create({
  fullBleedRoot: {
    flex: 1,
  },
  loadingMapPlaceholder: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  floatingTopWrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    zIndex: 20,
    gap: 8,
  },
  topPillShell: {
    width: '100%',
  },
  topPillInner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 5,
    paddingVertical: 4,
    gap: 4,
    minHeight: TOP_PILL_HEIGHT,
  },
  modeSwitch: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    minHeight: 42,
    paddingHorizontal: 8,
  },
  filterToggleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeFilterDot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
  filterStripShell: {
    width: '100%',
  },
  filterStripInner: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  subviewScrollContent: {
    paddingHorizontal: 20,
  },
  lineStripContent: {
    gap: 8,
    paddingVertical: 1,
    alignItems: 'center',
  },
  lineChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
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
    fontSize: 15,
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
