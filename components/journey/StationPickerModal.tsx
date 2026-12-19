import { useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText, StationLineBadges } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import { getLocationIfAlreadyGranted } from '@/services/location/deviceLocation';
import { findNearbyStations } from '@/services/location/nearbyStations';
import {
  rankFuzzyStationSearch,
  type FuzzyStationCorpus,
} from '@/services/stations/fuzzyMatcher';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  BoardingNodeRecord,
  OfflineStationRecord,
} from '@/services/storage/types';
import { expoUserDataRepository } from '@/services/storage/userDataRepository';

export interface StationPickerModalProps {
  readonly visible: boolean;
  readonly title: string;
  readonly excludeStationId?: string | null;
  readonly onSelectStation: (station: OfflineStationRecord) => void;
  readonly onClose: () => void;
}

type PickerRowItem =
  | {
      readonly kind: 'header';
      readonly key: string;
      readonly title: string;
    }
  | {
      readonly kind: 'station';
      readonly key: string;
      readonly station: OfflineStationRecord;
      readonly subtitle?: string;
    };

export function StationPickerModal({
  visible,
  title,
  excludeStationId,
  onSelectStation,
  onClose,
}: StationPickerModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState('');
  const [lineMap, setLineMap] = useState<
    Map<string, { readonly lineIds: string[]; readonly lineCodes: string[] }>
  >(() => new Map());
  const [corpus, setCorpus] = useState<FuzzyStationCorpus>({
    stations: [],
    aliases: [],
    gates: [],
    facilities: [],
  });
  const [allNodesState, setAllNodesState] = useState<readonly BoardingNodeRecord[]>([]);
  const [favoriteIdsState, setFavoriteIdsState] = useState<readonly string[]>([]);
  const [nearbyItems, setNearbyItems] = useState<
    readonly { readonly station: OfflineStationRecord; readonly subtitle: string }[]
  >([]);
  const [loading, setLoading] = useState(false);

  // Load station corpus immediately (cached in memory) without blocking on GPS
  useEffect(() => {
    if (!visible) {
      return;
    }

    let cancelled = false;
    setQuery('');
    setNearbyItems([]);
    setLoading(corpus.stations.length === 0);

    (async () => {
      try {
        const [
          allStations,
          allNodes,
          allAliases,
          allGates,
          allFacilities,
          favorites,
        ] = await Promise.all([
          offlineTransitRepository.listAllStations(),
          offlineTransitRepository.listAllBoardingNodes(),
          offlineTransitRepository.listAllStationAliases().catch(() => []),
          offlineTransitRepository.listAllStationGates().catch(() => []),
          offlineTransitRepository.listAllStationFacilities().catch(() => []),
          expoUserDataRepository.listFavoriteStations().catch(() => []),
        ]);

        if (cancelled) return;

        setCorpus({
          stations: allStations,
          aliases: allAliases,
          gates: allGates,
          facilities: allFacilities,
        });
        setAllNodesState(allNodes);
        setFavoriteIdsState(favorites.map((fav) => fav.stationId));

        const nextLineMap = new Map<
          string,
          { lineIds: string[]; lineCodes: string[] }
        >();
        for (const node of allNodes as BoardingNodeRecord[]) {
          let entry = nextLineMap.get(node.stationId);
          if (!entry) {
            entry = { lineIds: [], lineCodes: [] };
            nextLineMap.set(node.stationId, entry);
          }
          entry.lineIds.push(node.lineId);
          entry.lineCodes.push(node.lineCode);
        }
        setLineMap(nextLineMap);
        setLoading(false);

        // Fetch location asynchronously in the background so initial render never stalls.
        getLocationIfAlreadyGranted()
          .then((grantedLocation) => {
            if (cancelled || !grantedLocation || grantedLocation.status !== 'granted') {
              return;
            }
            const nearby = findNearbyStations(
              grantedLocation.coords,
              allStations,
              allNodes,
              { limit: 3 },
            ).filter((n) => n.station.stationId !== excludeStationId);
            setNearbyItems(
              nearby.map((item) => ({
                station: item.station,
                subtitle: `${item.formattedDistance} away`,
              })),
            );
          })
          .catch(() => undefined);
      } catch {
        if (!cancelled) {
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [excludeStationId, visible]);

  const primaryFormerByStation = useMemo(() => {
    const map = new Map<string, string>();
    for (const alias of corpus.aliases) {
      if (alias.isPrimaryFormerName) {
        map.set(alias.stationId, alias.aliasName);
      }
    }
    return map;
  }, [corpus.aliases]);

  const emptyStateRows = useMemo<PickerRowItem[]>(() => {
    const allStations = corpus.stations;
    if (allStations.length === 0 && allNodesState.length === 0) {
      return [];
    }

    const stationById = new Map<string, OfflineStationRecord>();
    for (const stn of allStations) {
      stationById.set(stn.stationId, stn);
    }

    const rows: PickerRowItem[] = [];

    const filteredNearby = nearbyItems.filter(
      (item) => item.station.stationId !== excludeStationId,
    );
    if (filteredNearby.length > 0) {
      rows.push({
        kind: 'header',
        key: 'hdr-nearby',
        title: 'NEARBY STATIONS',
      });
      for (const item of filteredNearby) {
        rows.push({
          kind: 'station',
          key: `nearby-${item.station.stationId}`,
          station: item.station,
          subtitle: item.subtitle,
        });
      }
    }

    const validFavorites = favoriteIdsState
      .map((favId) => stationById.get(favId))
      .filter(
        (stn): stn is OfflineStationRecord =>
          stn !== undefined && stn.stationId !== excludeStationId,
      );

    if (validFavorites.length > 0) {
      rows.push({
        kind: 'header',
        key: 'hdr-favorites',
        title: 'FAVORITE STATIONS',
      });
      for (const stn of validFavorites) {
        rows.push({
          kind: 'station',
          key: `fav-${stn.stationId}`,
          station: stn,
        });
      }
    }

    const remaining = allStations.filter(
      (stn) => stn.stationId !== excludeStationId,
    );
    if (remaining.length > 0) {
      rows.push({
        kind: 'header',
        key: 'hdr-all',
        title: 'ALL STATIONS',
      });
      for (const stn of remaining) {
        rows.push({
          kind: 'station',
          key: `all-${stn.stationId}`,
          station: stn,
        });
      }
    }

    return rows;
  }, [
    allNodesState.length,
    corpus.stations,
    excludeStationId,
    favoriteIdsState,
    nearbyItems,
  ]);

  // Synchronous typo-tolerant fuzzy search over stations, aliases, gates & facilities
  const searchRows = useMemo<PickerRowItem[]>(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      return [];
    }
    const matches = rankFuzzyStationSearch(trimmed, corpus, {
      excludeStationId,
      limit: 30,
    });
    return matches.map((m) => ({
      kind: 'station',
      key: `fuzzy-${m.station.stationId}`,
      station: m.station,
      subtitle: m.matchSubtitle,
    }));
  }, [corpus, excludeStationId, query]);

  const activeData = useMemo(() => {
    return query.trim().length > 0 ? searchRows : emptyStateRows;
  }, [emptyStateRows, query, searchRows]);

  const handleInspectStation = (stationId: string) => {
    onClose();
    router.push({
      pathname: '/station-details',
      params: { stationId },
    });
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <SafeAreaView
        edges={['top', 'left', 'right', 'bottom']}
        style={[
          styles.safeArea,
          { backgroundColor: theme.colors.background },
        ]}
      >
        {/* Modal Header */}
        <View
          style={[
            styles.header,
            { borderBottomColor: theme.colors.border },
          ]}
        >
          <View style={styles.headerTopRow}>
            <AppText variant="headlineMd" tone="primary" style={styles.title}>
              {title}
            </AppText>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close station search"
              onPress={onClose}
              hitSlop={8}
              style={({ pressed }) => [
                styles.closeButton,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfaceContainerHigh
                    : theme.colors.surfaceContainer,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Ionicons
                name="close"
                size={20}
                color={theme.colors.textPrimary}
              />
            </Pressable>
          </View>

          <View
            style={[
              styles.searchBox,
              {
                backgroundColor: theme.colors.surfaceContainer,
                borderColor: theme.colors.borderStrong,
                borderRadius: theme.radii.md,
              },
            ]}
          >
            <Ionicons
              name="search"
              size={18}
              color={theme.colors.textTertiary}
            />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Station, alias, or landmark (e.g. Connaught Place)..."
              placeholderTextColor={theme.colors.textTertiary}
              autoFocus
              returnKeyType="search"
              style={[
                styles.searchInput,
                { color: theme.colors.textPrimary },
              ]}
            />
            {query.length > 0 ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear search query"
                onPress={() => setQuery('')}
                hitSlop={8}
              >
                <Ionicons
                  name="close-circle"
                  size={18}
                  color={theme.colors.textTertiary}
                />
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Station Results FlatList */}
        <FlatList
          data={activeData}
          keyExtractor={(item) => item.key}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.emptyBox}>
              <AppText variant="body" tone="secondary" style={styles.emptyText}>
                {loading
                  ? 'Loading stations from offline snapshot...'
                  : query.trim().length > 0
                    ? `No stations or gate landmarks match "${query.trim()}".`
                    : 'No stations found in the active offline snapshot.'}
              </AppText>
            </View>
          }
          renderItem={({ item }) => {
            if (item.kind === 'header') {
              return (
                <View
                  style={[
                    styles.sectionHeader,
                    { backgroundColor: theme.colors.background },
                  ]}
                >
                  <AppText variant="label" tone="tertiary">
                    {item.title}
                  </AppText>
                </View>
              );
            }

            const lines = lineMap.get(item.station.stationId);
            const formerName = primaryFormerByStation.get(item.station.stationId);
            const displaySubtitle =
              item.subtitle ?? (formerName ? `Formerly ${formerName}` : undefined);
            return (
              <View
                style={[
                  styles.stationRow,
                  { borderBottomColor: theme.colors.border },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Select ${item.station.stationName}`}
                  onPress={() => onSelectStation(item.station)}
                  style={({ pressed }) => [
                    styles.stationMain,
                    {
                      backgroundColor: pressed
                        ? theme.colors.surfacePressed
                        : 'transparent',
                    },
                  ]}
                >
                  <View style={styles.stationTextCol}>
                    <AppText
                      variant="bodyMedium"
                      tone="primary"
                      numberOfLines={1}
                    >
                      {item.station.stationName}
                    </AppText>
                    {displaySubtitle ? (
                      <AppText
                        variant="caption"
                        tone="secondary"
                        numberOfLines={1}
                      >
                        {displaySubtitle}
                      </AppText>
                    ) : null}
                    {lines && lines.lineIds.length > 0 ? (
                      <StationLineBadges
                        lineIds={lines.lineIds}
                        lineCodes={lines.lineCodes}
                        compact
                        maxVisible={4}
                      />
                    ) : (
                      <AppText variant="caption" tone="tertiary">
                        {item.station.operatorId}
                      </AppText>
                    )}
                  </View>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Inspect ${item.station.stationName}`}
                  onPress={() => handleInspectStation(item.station.stationId)}
                  hitSlop={8}
                  style={styles.infoButton}
                >
                  <Ionicons
                    name="information-circle-outline"
                    size={20}
                    color={theme.colors.textTertiary}
                  />
                </Pressable>
              </View>
            );
          }}
        />
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 14,
    gap: 12,
    borderBottomWidth: 1,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  title: {
    flex: 1,
  },
  closeButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    minHeight: 46,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 8,
  },
  listContent: {
    paddingBottom: 32,
  },
  sectionHeader: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 6,
  },
  stationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  stationMain: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  stationTextCol: {
    gap: 5,
  },
  infoButton: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyBox: {
    padding: 32,
    alignItems: 'center',
  },
  emptyText: {
    textAlign: 'center',
  },
});
