import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Network from 'expo-network';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AppText,
  Badge,
  Button,
  Divider,
  PlaceholderBanner,
  StationLineBadges,
} from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import { parseStructuredFacilities } from '@/services/stations/facilityParser';
import { recommendExitGates } from '@/services/stations/gateRecommender';
import {
  buildDirectionsUrl,
  type ExternalTravelMode,
} from '@/services/stations/lastMile';
import { resolveBoardingPlatform } from '@/services/stations/platformResolver';
import {
  buildLandmarkMapsUrl,
  formatLinkBadgeLabel,
  formatVenueTypeLabel,
  formatZonePillLabel,
  getStationHighlights,
} from '@/services/stations/stationHub';
import {
  formatGateLandmark,
  formatMetroLineName,
} from '@/services/stations/textFormatters';
import {
  estimateAverageHeadwayMinutes,
  formatScheduleTimeHHMM,
} from '@/services/stations/timeFormatter';
import { subscribeToSnapshotChanges } from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  FacilityCategory,
  LandmarkCategory,
  StationDetailsRecord,
  StationFacilityItem,
  StationHubData,
  TimingDayType,
} from '@/services/storage/types';
import {
  expoUserDataRepository,
  subscribeToUserDataChanges,
} from '@/services/storage/userDataRepository';

const VIOLET_ACCENT = '#7052E7';
const VIOLET_SOFT_DARK = 'rgba(112, 82, 231, 0.18)';
const VIOLET_SOFT_LIGHT = 'rgba(112, 82, 231, 0.12)';

interface StationTransferSummary {
  readonly fromLineCode: string;
  readonly toLineCode: string;
  readonly durationSec: number;
  readonly walkDistanceM: number | null;
  readonly requiresNewTicket: boolean;
}

type StationTabId = 'timings' | 'facilities' | 'exits';

const STATION_TABS: readonly { readonly id: StationTabId; readonly label: string }[] = [
  { id: 'timings', label: 'Timings' },
  { id: 'facilities', label: 'Facilities' },
  { id: 'exits', label: 'Exits & Spots' },
];

const FACILITY_ICONS: Record<FacilityCategory, keyof typeof Ionicons.glyphMap> = {
  LIFT: 'arrow-up-circle-outline',
  ESCALATOR: 'trending-up-outline',
  ATM: 'card-outline',
  WASHROOM: 'water-outline',
  PARKING: 'car-outline',
  WATER: 'cafe-outline',
  LOCKER: 'lock-closed-outline',
  FIRST_AID: 'medkit-outline',
  FEEDING_ROOM: 'heart-outline',
  WHEELCHAIR: 'accessibility-outline',
  EV_CHARGING: 'flash-outline',
  SKYWALK_TRAVELATOR: 'walk-outline',
};

const LANDMARK_ICONS: Record<LandmarkCategory, keyof typeof Ionicons.glyphMap> = {
  MALL: 'bag-handle-outline',
  MARKET: 'storefront-outline',
  HOSPITAL: 'medkit-outline',
  COLLEGE: 'school-outline',
  OFFICE_HUB: 'business-outline',
  MONUMENT: 'flag-outline',
  RAILWAY: 'train-outline',
  AIRPORT: 'airplane-outline',
  BUS_TERMINAL: 'bus-outline',
  STADIUM: 'trophy-outline',
  GOVERNMENT: 'library-outline',
  PARK: 'leaf-outline',
  RELIGIOUS: 'sunny-outline',
  HOTEL_HUB: 'bed-outline',
};

function formatLevelLabel(level: StationFacilityItem['level']): string | null {
  if (level === 'STREET') return 'Street level';
  if (level === 'CONCOURSE') return 'Concourse level';
  if (level === 'PLATFORM') return 'Platform level';
  if (level === 'MULTI') return 'All levels';
  return null;
}

export function StationDetailsView() {
  const { theme } = useTheme();
  const isDark = theme.mode === 'dark';
  const params = useLocalSearchParams<{
    stationId?: string;
    focusGate?: string;
    exitQuery?: string;
  }>();
  const stationId =
    typeof params.stationId === 'string' && params.stationId.trim().length > 0
      ? params.stationId.trim()
      : null;

  const [details, setDetails] = useState<StationDetailsRecord | null>(null);
  const [hubData, setHubData] = useState<StationHubData | null>(null);
  const [transfers, setTransfers] = useState<StationTransferSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFavorite, setIsFavorite] = useState(false);
  const [primaryFormerName, setPrimaryFormerName] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(false);

  const [activeTab, setActiveTab] = useState<StationTabId>(() =>
    params.focusGate === '1' ||
    (typeof params.exitQuery === 'string' && params.exitQuery.trim().length > 0)
      ? 'exits'
      : 'timings',
  );
  const [expandedFacilityId, setExpandedFacilityId] = useState<string | null>(null);
  const [gateQuery, setGateQuery] = useState(() =>
    typeof params.exitQuery === 'string' ? params.exitQuery : '',
  );
  const [onlyAccessible, setOnlyAccessible] = useState(false);
  const [selectedTimingDay, setSelectedTimingDay] = useState<
    'WEEKDAY' | 'SATURDAY' | 'SUNDAY'
  >(() => {
    const dow = new Date().getDay();
    if (dow === 0) return 'SUNDAY';
    if (dow === 6) return 'SATURDAY';
    return 'WEEKDAY';
  });

  useEffect(() => {
    let active = true;
    Network.getNetworkStateAsync()
      .then((state) => {
        if (!active) return;
        const connected = Boolean(state.isConnected) && state.isInternetReachable !== false;
        setIsOnline(connected);
      })
      .catch(() => {
        if (active) setIsOnline(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab]);

  const loadDetails = useCallback(async () => {
    if (!stationId) {
      setDetails(null);
      setHubData(null);
      setTransfers([]);
      setError('No station ID was provided.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [stationDetails, hub, fav, allAliases] = await Promise.all([
        offlineTransitRepository.getStationDetails(stationId),
        offlineTransitRepository.getStationHubData(stationId).catch(() => null),
        expoUserDataRepository.isStationFavorite(stationId),
        offlineTransitRepository.listAllStationAliases().catch(() => []),
      ]);
      setDetails(stationDetails);
      setHubData(hub);
      setIsFavorite(fav);
      setExpandedFacilityId(null);
      const former = allAliases.find(
        (a) => a.stationId === stationId && a.isPrimaryFormerName,
      );
      setPrimaryFormerName(former ? former.aliasName : null);

      if (!stationDetails) {
        setTransfers([]);
        setError(
          'This station is not present in your installed offline metro data.',
        );
      } else if (stationDetails.boardingNodes.length > 1) {
        offlineTransitRepository
          .loadGraphSnapshot()
          .then((graph) => {
            const nodeIds = graph.stationNodes.get(stationId) ?? [];
            const seen = new Set<string>();
            const list: StationTransferSummary[] = [];
            for (const nid of nodeIds) {
              const fromNode = graph.nodes.get(nid);
              if (!fromNode) continue;
              const edges = graph.adjacency.get(nid) ?? [];
              for (const edge of edges) {
                if (edge.edgeType !== 'INTERCHANGE' || edge.durationSec === null) {
                  continue;
                }
                const toNode = graph.nodes.get(edge.toNodeId);
                if (!toNode || toNode.stationId !== stationId) continue;
                const pairKey = [fromNode.lineCode, toNode.lineCode]
                  .sort()
                  .join('::');
                if (seen.has(pairKey)) continue;
                seen.add(pairKey);
                list.push({
                  fromLineCode: fromNode.lineCode,
                  toLineCode: toNode.lineCode,
                  durationSec: edge.durationSec,
                  walkDistanceM: edge.walkDistanceM,
                  requiresNewTicket:
                    edge.requiresNewTicket === true ||
                    edge.isPaidArea === false,
                });
              }
            }
            setTransfers(list);
          })
          .catch(() => setTransfers([]));
      } else {
        setTransfers([]);
      }
    } catch (err) {
      setDetails(null);
      setHubData(null);
      setTransfers([]);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load station details.',
      );
    } finally {
      setLoading(false);
    }
  }, [stationId]);

  useEffect(() => {
    loadDetails();
    const unsubSnap = subscribeToSnapshotChanges(loadDetails);
    const unsubUser = subscribeToUserDataChanges(() => {
      if (!stationId) return;
      expoUserDataRepository
        .isStationFavorite(stationId)
        .then(setIsFavorite)
        .catch(() => undefined);
    });
    return () => {
      unsubSnap();
      unsubUser();
    };
  }, [loadDetails, stationId]);

  const structuredFacilities = useMemo(
    () => parseStructuredFacilities(details?.facility ?? null),
    [details?.facility],
  );

  const availableFacilities = useMemo(() => {
    if (!hubData) return [];
    return hubData.facilities.filter((f) => f.availabilityStatus !== 'UNAVAILABLE');
  }, [hubData]);

  const expandedFacility = useMemo(() => {
    if (!expandedFacilityId) return null;
    return availableFacilities.find((f) => f.facilityId === expandedFacilityId) ?? null;
  }, [availableFacilities, expandedFacilityId]);

  const highlights = useMemo(() => {
    if (!hubData) return [];
    return getStationHighlights(hubData);
  }, [hubData]);

  const recommendedGates = useMemo(() => {
    if (!details) return [];
    return recommendExitGates(details.gates, {
      destinationQuery: gateQuery,
      onlyAccessible,
    });
  }, [details, gateQuery, onlyAccessible]);

  const filteredTimings = useMemo(() => {
    const all = details?.timings ?? [];
    return all.filter(
      (t) => t.dayType === selectedTimingDay || t.dayType === ('ALL' as TimingDayType),
    );
  }, [details?.timings, selectedTimingDay]);

  const verifiedMetaSummary = useMemo(() => {
    if (!details) return null;
    const parts: string[] = [];
    if (details.boardingNodes.length > 1) parts.push('Interchange');
    if (structuredFacilities.structureType) {
      parts.push(structuredFacilities.structureType);
    }
    const platformCount = details.platforms?.length ?? 0;
    if (platformCount > 0) {
      const uniqueCodes = new Set(details.platforms!.map((p) => p.platformCode));
      parts.push(`${uniqueCodes.size} platform${uniqueCodes.size === 1 ? '' : 's'}`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }, [details, structuredFacilities]);

  const hasGateQuery = gateQuery.trim().length > 0;
  const hasDirectGateMatch = recommendedGates.some((r) => r.isRecommended);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  const handleToggleFavorite = async () => {
    if (!details) return;
    const res = await expoUserDataRepository.toggleFavoriteStation({
      stationId: details.station.stationId,
      stationName: details.station.stationName,
      operatorId: details.station.operatorId,
    });
    setIsFavorite(res.isFavorite);
  };

  const handlePlanFromStation = () => {
    if (!details) {
      router.push('/');
      return;
    }
    router.push({
      pathname: '/',
      params: { originStationId: details.station.stationId },
    });
  };

  const handlePlanToStation = () => {
    if (!details) {
      router.push('/');
      return;
    }
    router.push({
      pathname: '/',
      params: { destinationStationId: details.station.stationId },
    });
  };

  const handleOpenGateDirections = (
    lat: number,
    lon: number,
    mode: ExternalTravelMode,
  ) => {
    const gateCoords = { latitude: lat, longitude: lon };
    const place = gateQuery.trim();
    const url = place
      ? buildDirectionsUrl(place, mode, gateCoords)
      : buildDirectionsUrl(gateCoords, mode);
    Linking.openURL(url).catch(() => undefined);
  };

  const handleOpenExternalMaps = (url: string) => {
    if (!isOnline) return;
    Linking.openURL(url).catch(() => undefined);
  };

  const cardSurface = isDark ? '#1C1C1F' : theme.colors.surface;
  const pageBackground = isDark ? '#121213' : theme.colors.background;
  const violetSoft = isDark ? VIOLET_SOFT_DARK : VIOLET_SOFT_LIGHT;

  // Pair facility items into rows of 2 so the inline drawer expands directly beneath the tapped row
  const facilityRows = useMemo(() => {
    const rows: StationFacilityItem[][] = [];
    for (let i = 0; i < availableFacilities.length; i += 2) {
      rows.push(availableFacilities.slice(i, i + 2));
    }
    return rows;
  }, [availableFacilities]);

  const parkingEntry = useMemo(
    () =>
      availableFacilities.find((f) => f.category === 'PARKING') ?? null,
    [availableFacilities],
  );

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: pageBackground }]}
    >
      <View
        style={[
          styles.frame,
          { maxWidth: theme.layout.routeResultsMaxWidth },
        ]}
      >
        {/* Minimal Top Navigation Bar */}
        <View style={[styles.topBar, __DEV__ ? styles.devRightClearance : undefined]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={handleBack}
            hitSlop={8}
            style={({ pressed }) => [
              styles.iconButton,
              {
                backgroundColor: pressed ? theme.colors.surfacePressed : cardSurface,
                borderColor: theme.colors.hairline,
              },
            ]}
          >
            <Ionicons
              name="arrow-back"
              size={18}
              color={theme.colors.textPrimary}
            />
          </Pressable>

          <View style={{ flex: 1 }} />

          {details ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isFavorite ? 'Remove favorite station' : 'Favorite station'
              }
              onPress={handleToggleFavorite}
              hitSlop={8}
              style={({ pressed }) => [
                styles.iconButton,
                {
                  backgroundColor: pressed ? theme.colors.surfacePressed : cardSurface,
                  borderColor: isFavorite
                    ? theme.colors.textPrimary
                    : theme.colors.hairline,
                },
              ]}
            >
              <Ionicons
                name={isFavorite ? 'star' : 'star-outline'}
                size={18}
                color={
                  isFavorite
                    ? theme.colors.textPrimary
                    : theme.colors.textSecondary
                }
              />
            </Pressable>
          ) : null}
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {loading ? (
            <PlaceholderBanner
              tag="STATION"
              title="Loading Station Info"
              description="Reading lines, facilities, exits, and schedules..."
            />
          ) : error || !details ? (
            <PlaceholderBanner
              tag="STATION UNAVAILABLE"
              title="Station Not Available"
              description={error ?? 'No offline station data found.'}
            />
          ) : (
            <>
              {/* Fixed Editorial Station Header */}
              <View style={styles.stationHero}>
                <Text
                  style={[
                    styles.stationTitle,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {details.station.stationName}
                </Text>

                {primaryFormerName ? (
                  <AppText variant="caption" tone="secondary">
                    {`Formerly ${primaryFormerName}`}
                  </AppText>
                ) : null}

                {details.boardingNodes.length > 0 ? (
                  <StationLineBadges
                    lineIds={details.boardingNodes.map((n) => n.lineId)}
                    lineCodes={details.boardingNodes.map((n) => n.lineCode)}
                    maxVisible={6}
                  />
                ) : null}

                {verifiedMetaSummary ? (
                  <AppText variant="caption" tone="secondary">
                    {verifiedMetaSummary}
                  </AppText>
                ) : null}

                <View style={styles.quickActionRow}>
                  <Button
                    label="From here"
                    variant="primary"
                    onPress={handlePlanFromStation}
                    style={styles.quickActionBtn}
                  />
                  <Button
                    label="To here"
                    variant="secondary"
                    onPress={handlePlanToStation}
                    style={styles.quickActionBtn}
                  />
                </View>
              </View>

              {/* 3-Tab Segmented Control: Timings | Facilities | Exits & Spots */}
              <View
                accessibilityRole="tablist"
                style={[
                  styles.segmentBar,
                  {
                    backgroundColor: cardSurface,
                    borderColor: theme.colors.hairline,
                  },
                ]}
              >
                {STATION_TABS.map((tab) => {
                  const selected = activeTab === tab.id;
                  return (
                    <Pressable
                      key={tab.id}
                      accessibilityRole="tab"
                      accessibilityState={{ selected }}
                      onPress={() => setActiveTab(tab.id)}
                      style={[
                        styles.segmentBtn,
                        selected
                          ? {
                              backgroundColor: isDark
                                ? '#2A2A2F'
                                : theme.colors.background,
                              borderColor: theme.colors.hairline,
                              borderWidth: StyleSheet.hairlineWidth,
                            }
                          : undefined,
                      ]}
                    >
                      <AppText
                        variant="caption"
                        style={{
                          color: selected
                            ? theme.colors.textPrimary
                            : theme.colors.textSecondary,
                          fontWeight: selected ? '600' : '500',
                        }}
                        numberOfLines={1}
                      >
                        {tab.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>

              {/* TAB 1: Timings (default) */}
              {activeTab === 'timings' ? (
                <View style={styles.tabBody}>
                  {highlights.length > 0 ? (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.highlightsRow}
                    >
                      {highlights.map((chip) => (
                        <Pressable
                          key={chip.id}
                          accessibilityRole="button"
                          onPress={() => setActiveTab(chip.targetTab)}
                          style={({ pressed }) => [
                            styles.highlightChip,
                            {
                              backgroundColor: chip.accent
                                ? violetSoft
                                : cardSurface,
                              borderColor: chip.accent
                                ? 'rgba(112, 82, 231, 0.4)'
                                : theme.colors.hairline,
                              opacity: pressed ? 0.78 : 1,
                            },
                          ]}
                        >
                          <AppText
                            variant="caption"
                            style={{
                              color: chip.accent
                                ? isDark
                                  ? '#C4B5FD'
                                  : VIOLET_ACCENT
                                : theme.colors.textPrimary,
                              fontWeight: '600',
                            }}
                            numberOfLines={1}
                          >
                            {chip.label}
                          </AppText>
                        </Pressable>
                      ))}
                    </ScrollView>
                  ) : null}

                  <View
                    style={[
                      styles.daySegmentTrack,
                      {
                        backgroundColor: cardSurface,
                        borderRadius: theme.radii.md,
                      },
                    ]}
                  >
                    {(
                      [
                        { id: 'WEEKDAY', label: 'Weekday' },
                        { id: 'SATURDAY', label: 'Sat' },
                        { id: 'SUNDAY', label: 'Sun' },
                      ] as const
                    ).map((dayOpt) => {
                      const active = selectedTimingDay === dayOpt.id;
                      return (
                        <Pressable
                          key={dayOpt.id}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: active }}
                          onPress={() => setSelectedTimingDay(dayOpt.id)}
                          style={[
                            styles.daySegmentBtn,
                            {
                              backgroundColor: active
                                ? isDark
                                  ? '#2A2A2F'
                                  : theme.colors.surface
                                : 'transparent',
                              borderColor: active
                                ? theme.colors.hairline
                                : 'transparent',
                              borderWidth: active ? StyleSheet.hairlineWidth : 0,
                              borderRadius: theme.radii.sm,
                            },
                          ]}
                        >
                          <AppText
                            variant="caption"
                            style={{
                              color: active
                                ? theme.colors.textPrimary
                                : theme.colors.textSecondary,
                              fontWeight: active ? '600' : '500',
                            }}
                          >
                            {dayOpt.label}
                          </AppText>
                        </Pressable>
                      );
                    })}
                  </View>

                  {filteredTimings.length === 0 ? (
                    <AppText variant="caption" tone="secondary">
                      Scheduled first and last train times are unavailable in the
                      active data.
                    </AppText>
                  ) : (
                    <View>
                      <Divider />
                      {filteredTimings.map((tm) => {
                        const platform = resolveBoardingPlatform(
                          details.platforms ?? [],
                          details.station.stationId,
                          tm.lineId,
                          tm.directionHeadsign,
                        );
                        const headwayMin = estimateAverageHeadwayMinutes(
                          tm.firstTrainTime,
                          tm.lastTrainTime,
                          tm.tripCount,
                        );
                        return (
                          <View key={tm.timingId}>
                            <View style={styles.timingRow}>
                              <View style={styles.timingLeft}>
                                <View style={styles.timingMetaRow}>
                                  <StationLineBadges
                                    lineIds={[tm.lineId]}
                                    lineCodes={[tm.lineCode]}
                                    compact
                                  />
                                  {platform ? (
                                    <AppText
                                      variant="caption"
                                      tone="secondary"
                                      tabular
                                      style={{ fontWeight: '600' }}
                                    >
                                      {platform.platformLabel}
                                    </AppText>
                                  ) : null}
                                </View>
                                <AppText
                                  variant="bodyMedium"
                                  tone="primary"
                                  numberOfLines={1}
                                >
                                  {`Towards ${tm.directionHeadsign}`}
                                </AppText>
                              </View>
                              <View style={styles.timingRight}>
                                <AppText variant="caption" tone="primary" tabular>
                                  {`First ${formatScheduleTimeHHMM(tm.firstTrainTime)}`}
                                </AppText>
                                <AppText variant="caption" tone="secondary" tabular>
                                  {`Last ${formatScheduleTimeHHMM(tm.lastTrainTime)}`}
                                </AppText>
                                {headwayMin !== null ? (
                                  <AppText variant="caption" tone="tertiary" tabular>
                                    {`~${headwayMin} min freq`}
                                  </AppText>
                                ) : null}
                              </View>
                            </View>
                            <Divider />
                          </View>
                        );
                      })}
                      <AppText
                        variant="caption"
                        tone="tertiary"
                        style={{ marginTop: 10 }}
                      >
                        {selectedTimingDay === 'SUNDAY'
                          ? 'Scheduled times · Sunday service starts later on most lines'
                          : 'Scheduled times'}
                      </AppText>
                    </View>
                  )}
                </View>
              ) : null}

              {/* TAB 2: Facilities */}
              {activeTab === 'facilities' ? (
                <View style={styles.tabBody}>
                  {availableFacilities.length === 0 &&
                  (hubData?.foodRetail.length ?? 0) === 0 &&
                  transfers.length === 0 ? (
                    <View
                      style={[
                        styles.emptyCard,
                        {
                          backgroundColor: cardSurface,
                          borderColor: theme.colors.hairline,
                        },
                      ]}
                    >
                      <Ionicons
                        name="information-circle-outline"
                        size={20}
                        color={theme.colors.textTertiary}
                      />
                      <AppText variant="caption" tone="secondary">
                        Limited facility records are available for this station yet.
                      </AppText>
                    </View>
                  ) : null}

                  {/* Inside the Station — 2×2 Quick Grid with Inline Expandable Drawer */}
                  {facilityRows.length > 0 ? (
                    <View style={styles.sectionBlock}>
                      <AppText variant="label" tone="tertiary">
                        INSIDE THE STATION
                      </AppText>
                      <View style={styles.gridStack}>
                        {facilityRows.map((row, rowIdx) => {
                          const rowHasExpanded =
                            expandedFacility !== null &&
                            row.some((f) => f.facilityId === expandedFacility.facilityId);
                          return (
                            <View key={`row-${rowIdx}`} style={styles.gridRowWrap}>
                              <View style={styles.gridRow}>
                                {row.map((item) => {
                                  const isSelected =
                                    expandedFacilityId === item.facilityId;
                                  const zoneLabel = formatZonePillLabel(item.zone);
                                  const iconName =
                                    FACILITY_ICONS[item.category] ?? 'ellipse-outline';
                                  return (
                                    <Pressable
                                      key={item.facilityId}
                                      accessibilityRole="button"
                                      accessibilityState={{ expanded: isSelected }}
                                      onPress={() =>
                                        setExpandedFacilityId((prev) =>
                                          prev === item.facilityId
                                            ? null
                                            : item.facilityId,
                                        )
                                      }
                                      style={({ pressed }) => [
                                        styles.facilityTile,
                                        {
                                          backgroundColor: cardSurface,
                                          borderColor: isSelected
                                            ? VIOLET_ACCENT
                                            : theme.colors.hairline,
                                          opacity: pressed ? 0.85 : 1,
                                        },
                                      ]}
                                    >
                                      <View style={styles.tileTopRow}>
                                        <Ionicons
                                          name={iconName}
                                          size={18}
                                          color={
                                            isSelected
                                              ? VIOLET_ACCENT
                                              : theme.colors.textPrimary
                                          }
                                        />
                                        <Ionicons
                                          name={
                                            isSelected
                                              ? 'chevron-up'
                                              : 'chevron-down'
                                          }
                                          size={14}
                                          color={theme.colors.textTertiary}
                                        />
                                      </View>
                                      <AppText
                                        variant="bodyMedium"
                                        tone="primary"
                                        numberOfLines={1}
                                      >
                                        {item.title}
                                      </AppText>
                                      <View style={styles.tileMetaRow}>
                                        {zoneLabel ? (
                                          <View
                                            style={[
                                              styles.zonePill,
                                              {
                                                backgroundColor: isDark
                                                  ? 'rgba(255,255,255,0.08)'
                                                  : 'rgba(17,17,19,0.06)',
                                              },
                                            ]}
                                          >
                                            <Text
                                              style={[
                                                styles.zonePillText,
                                                { color: theme.colors.textSecondary },
                                              ]}
                                            >
                                              {zoneLabel}
                                            </Text>
                                          </View>
                                        ) : item.level ? (
                                          <AppText variant="caption" tone="tertiary">
                                            {formatLevelLabel(item.level) ?? ''}
                                          </AppText>
                                        ) : (
                                          <AppText variant="caption" tone="tertiary">
                                            Available
                                          </AppText>
                                        )}
                                      </View>
                                    </Pressable>
                                  );
                                })}
                                {row.length === 1 ? (
                                  <View style={styles.tileSpacer} />
                                ) : null}
                              </View>

                              {rowHasExpanded && expandedFacility ? (
                                <View
                                  style={[
                                    styles.drawerCard,
                                    {
                                      backgroundColor: isDark
                                        ? '#18181C'
                                        : theme.colors.surfaceElevated,
                                      borderColor: 'rgba(112, 82, 231, 0.35)',
                                    },
                                  ]}
                                >
                                  <View style={styles.drawerHeader}>
                                    <AppText variant="labelLg" tone="primary">
                                      {expandedFacility.title}
                                    </AppText>
                                    {expandedFacility.isAccessible === true ? (
                                      <Badge label="Step-free" tone="neutral" />
                                    ) : null}
                                  </View>

                                  {formatLevelLabel(expandedFacility.level) ? (
                                    <AppText variant="caption" tone="secondary">
                                      {`Level: ${formatLevelLabel(expandedFacility.level)}`}
                                    </AppText>
                                  ) : null}

                                  {expandedFacility.nearestGateCode ? (
                                    <AppText variant="caption" tone="secondary">
                                      {`Nearest gate: ${formatGateLandmark(
                                        expandedFacility.nearestGateCode,
                                      )}`}
                                    </AppText>
                                  ) : null}

                                  {formatZonePillLabel(expandedFacility.zone) ? (
                                    <AppText variant="caption" tone="secondary">
                                      {`Access zone: ${formatZonePillLabel(
                                        expandedFacility.zone,
                                      )}`}
                                    </AppText>
                                  ) : null}

                                  {expandedFacility.category === 'PARKING' &&
                                  parkingEntry ? (
                                    <AppText variant="caption" tone="secondary">
                                      {`Parking: ${
                                        details?.facility?.hasParking === true
                                          ? 'Available'
                                          : 'Not available'
                                      }${
                                        structuredFacilities.parkingGateLocation
                                          ? ` · ${formatGateLandmark(
                                              structuredFacilities.parkingGateLocation,
                                            )}`
                                          : ''
                                      }`}
                                    </AppText>
                                  ) : expandedFacility.details ? (
                                    <AppText variant="caption" tone="secondary">
                                      {expandedFacility.details}
                                    </AppText>
                                  ) : null}
                                </View>
                              ) : null}
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}

                  {/* Food Courts & Inside Retail */}
                  {hubData && hubData.foodRetail.length > 0 ? (
                    <View style={styles.sectionBlock}>
                      <AppText variant="label" tone="tertiary">
                        FOOD COURTS & RETAIL
                      </AppText>
                      <View
                        style={[
                          styles.listCard,
                          {
                            backgroundColor: cardSurface,
                            borderColor: theme.colors.hairline,
                          },
                        ]}
                      >
                        {hubData.foodRetail.map((venue, idx) => {
                          const zoneLabel = formatZonePillLabel(venue.zone);
                          const metaParts = [
                            venue.level,
                            venue.nearestGateCode,
                            venue.openingHours,
                          ].filter(Boolean);
                          return (
                            <View key={venue.venueId}>
                              {idx > 0 ? <Divider /> : null}
                              <View style={styles.venueRow}>
                                <View style={styles.venueTop}>
                                  <AppText
                                    variant="bodyMedium"
                                    tone="primary"
                                    style={{ flex: 1 }}
                                  >
                                    {venue.name}
                                  </AppText>
                                  <View
                                    style={[
                                      styles.venueBadge,
                                      {
                                        backgroundColor:
                                          venue.venueType === 'FOOD_COURT'
                                            ? violetSoft
                                            : isDark
                                              ? 'rgba(255,255,255,0.08)'
                                              : 'rgba(17,17,19,0.06)',
                                      },
                                    ]}
                                  >
                                    <Text
                                      style={[
                                        styles.zonePillText,
                                        {
                                          color:
                                            venue.venueType === 'FOOD_COURT'
                                              ? isDark
                                                ? '#C4B5FD'
                                                : VIOLET_ACCENT
                                              : theme.colors.textSecondary,
                                        },
                                      ]}
                                    >
                                      {formatVenueTypeLabel(venue.venueType)}
                                    </Text>
                                  </View>
                                </View>

                                {zoneLabel || metaParts.length > 0 ? (
                                  <View style={styles.venueMetaRow}>
                                    {zoneLabel ? (
                                      <View
                                        style={[
                                          styles.zonePill,
                                          {
                                            backgroundColor: isDark
                                              ? 'rgba(255,255,255,0.08)'
                                              : 'rgba(17,17,19,0.06)',
                                          },
                                        ]}
                                      >
                                        <Text
                                          style={[
                                            styles.zonePillText,
                                            { color: theme.colors.textSecondary },
                                          ]}
                                        >
                                          {zoneLabel}
                                        </Text>
                                      </View>
                                    ) : null}
                                    {metaParts.length > 0 ? (
                                      <AppText variant="caption" tone="tertiary">
                                        {metaParts.join(' · ')}
                                      </AppText>
                                    ) : null}
                                  </View>
                                ) : null}

                                {venue.summary ? (
                                  <AppText variant="caption" tone="secondary">
                                    {venue.summary}
                                  </AppText>
                                ) : null}
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}

                  {/* Interchange Transfers */}
                  {transfers.length > 0 ? (
                    <View style={styles.sectionBlock}>
                      <AppText variant="label" tone="tertiary">
                        INTERCHANGE TRANSFERS
                      </AppText>
                      <Divider />
                      {transfers.map((xfer, idx) => (
                        <View key={`${xfer.fromLineCode}-${xfer.toLineCode}-${idx}`}>
                          <View style={styles.kvRow}>
                            <AppText variant="bodyMedium" tone="primary">
                              {`${formatMetroLineName(xfer.fromLineCode)} ↔ ${formatMetroLineName(xfer.toLineCode)}`}
                            </AppText>
                            <AppText variant="caption" tone="secondary" tabular>
                              {`~${Math.max(1, Math.round(xfer.durationSec / 60))} min${
                                xfer.walkDistanceM !== null
                                  ? ` · ${Math.round(xfer.walkDistanceM)} m`
                                  : ''
                              }${xfer.requiresNewTicket ? ' · New ticket' : ''}`}
                            </AppText>
                          </View>
                          <Divider />
                        </View>
                      ))}
                    </View>
                  ) : null}
                </View>
              ) : null}

              {/* TAB 3: Exits & Spots */}
              {activeTab === 'exits' ? (
                <View style={styles.tabBody}>
                  {/* Directly Linked & Nearby Spots (pinned top) */}
                  {hubData && hubData.linkedSpots.length > 0 ? (
                    <View style={styles.sectionBlock}>
                      <AppText variant="label" tone="tertiary">
                        LINKED MALLS & SPOTS
                      </AppText>
                      <View style={styles.spotsList}>
                        {hubData.linkedSpots.map((spot) => {
                          const badge = formatLinkBadgeLabel(
                            spot.linkType,
                            spot.walkDistanceM,
                          );
                          const iconName =
                            LANDMARK_ICONS[spot.category] ?? 'location-outline';
                          const mapsUrl = buildLandmarkMapsUrl(spot);
                          return (
                            <View
                              key={`${spot.stationId}-${spot.landmarkId}`}
                              style={[
                                styles.spotCard,
                                {
                                  backgroundColor: cardSurface,
                                  borderColor: badge.isHighlighted
                                    ? 'rgba(112, 82, 231, 0.42)'
                                    : theme.colors.hairline,
                                },
                              ]}
                            >
                              <View style={styles.spotTopRow}>
                                <View style={styles.spotTitleWrap}>
                                  <Ionicons
                                    name={iconName}
                                    size={17}
                                    color={
                                      badge.isHighlighted
                                        ? VIOLET_ACCENT
                                        : theme.colors.textSecondary
                                    }
                                  />
                                  <AppText
                                    variant="bodyMedium"
                                    tone="primary"
                                    style={{ flex: 1 }}
                                  >
                                    {spot.name}
                                  </AppText>
                                </View>
                                <View
                                  style={[
                                    styles.linkPill,
                                    {
                                      backgroundColor: badge.isHighlighted
                                        ? VIOLET_ACCENT
                                        : isDark
                                          ? 'rgba(255,255,255,0.08)'
                                          : 'rgba(17,17,19,0.06)',
                                    },
                                  ]}
                                >
                                  <Text
                                    style={[
                                      styles.linkPillText,
                                      {
                                        color: badge.isHighlighted
                                          ? '#FFFFFF'
                                          : theme.colors.textSecondary,
                                      },
                                    ]}
                                  >
                                    {badge.label}
                                  </Text>
                                </View>
                              </View>

                              {spot.recommendedGateCode ? (
                                <AppText variant="caption" tone="primary">
                                  {`Exit via ${spot.recommendedGateCode}`}
                                </AppText>
                              ) : null}

                              {spot.wayfindingNote ? (
                                <AppText variant="caption" tone="secondary">
                                  {spot.wayfindingNote}
                                </AppText>
                              ) : null}

                              <View style={styles.spotFooter}>
                                <Pressable
                                  accessibilityRole="button"
                                  accessibilityState={{ disabled: !isOnline }}
                                  disabled={!isOnline}
                                  onPress={() => handleOpenExternalMaps(mapsUrl)}
                                  style={({ pressed }) => [
                                    styles.mapsBtn,
                                    {
                                      borderColor: theme.colors.hairline,
                                      backgroundColor: pressed
                                        ? theme.colors.surfacePressed
                                        : 'transparent',
                                      opacity: isOnline ? 1 : 0.45,
                                    },
                                  ]}
                                >
                                  <Ionicons
                                    name="navigate-outline"
                                    size={13}
                                    color={theme.colors.textPrimary}
                                  />
                                  <AppText variant="caption" tone="primary">
                                    {isOnline ? 'Open in Maps' : 'Offline'}
                                  </AppText>
                                </Pressable>
                                {!isOnline ? (
                                  <AppText variant="caption" tone="tertiary">
                                    Maps requires internet
                                  </AppText>
                                ) : null}
                              </View>
                            </View>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}

                  {/* Gate-by-Gate Exit Directory */}
                  <View style={styles.sectionBlock}>
                    <AppText variant="label" tone="tertiary">
                      EXIT GATES
                    </AppText>
                    {details.gates.length === 0 ? (
                      <AppText variant="caption" tone="secondary">
                        No exit gate records for this station.
                      </AppText>
                    ) : (
                      <>
                        <View
                          style={[
                            styles.gateSearchBox,
                            {
                              backgroundColor: cardSurface,
                              borderColor: theme.colors.hairline,
                              borderRadius: theme.radii.md,
                            },
                          ]}
                        >
                          <Ionicons
                            name="search"
                            size={16}
                            color={theme.colors.textTertiary}
                          />
                          <TextInput
                            value={gateQuery}
                            onChangeText={setGateQuery}
                            autoFocus={params.focusGate === '1'}
                            placeholder="Going to… e.g. Palika Bazaar"
                            placeholderTextColor={theme.colors.textTertiary}
                            style={[
                              styles.gateSearchInput,
                              { color: theme.colors.textPrimary },
                            ]}
                          />
                          {gateQuery.length > 0 ? (
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel="Clear gate filter"
                              onPress={() => setGateQuery('')}
                              hitSlop={6}
                            >
                              <Ionicons
                                name="close-circle"
                                size={16}
                                color={theme.colors.textTertiary}
                              />
                            </Pressable>
                          ) : null}
                        </View>

                        <Pressable
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked: onlyAccessible }}
                          onPress={() => setOnlyAccessible((prev) => !prev)}
                          style={[
                            styles.accessChip,
                            {
                              backgroundColor: onlyAccessible
                                ? theme.colors.primaryActionBg
                                : cardSurface,
                              borderColor: onlyAccessible
                                ? 'transparent'
                                : theme.colors.hairline,
                              borderRadius: theme.radii.pill,
                            },
                          ]}
                        >
                          <Ionicons
                            name="accessibility-outline"
                            size={13}
                            color={
                              onlyAccessible
                                ? theme.colors.primaryActionText
                                : theme.colors.textSecondary
                            }
                          />
                          <AppText
                            variant="caption"
                            style={{
                              color: onlyAccessible
                                ? theme.colors.primaryActionText
                                : theme.colors.textSecondary,
                              fontWeight: onlyAccessible ? '600' : '500',
                            }}
                          >
                            Step-free only
                          </AppText>
                        </Pressable>

                        {hasGateQuery && !hasDirectGateMatch ? (
                          <AppText variant="caption" tone="secondary">
                            {`No exit mentions "${gateQuery.trim()}" — showing all gates.`}
                          </AppText>
                        ) : null}

                        {recommendedGates.length === 0 ? (
                          <AppText variant="caption" tone="secondary">
                            No gates match the step-free filter.
                          </AppText>
                        ) : (
                          <View>
                            <Divider />
                            {recommendedGates.map((rec) => {
                              const { gate } = rec;
                              const hasCoords =
                                gate.latitude !== null && gate.longitude !== null;
                              return (
                                <View key={gate.gateId}>
                                  <View
                                    style={[
                                      styles.gateRow,
                                      rec.isRecommended
                                        ? { backgroundColor: violetSoft }
                                        : undefined,
                                    ]}
                                  >
                                    <View style={styles.gateHeader}>
                                      <View style={styles.gateNameRow}>
                                        <AppText variant="bodyMedium" tone="primary">
                                          {gate.gateName}
                                        </AppText>
                                        {rec.isRecommended ? (
                                          <Badge label="Recommended" tone="accent" />
                                        ) : null}
                                        {gate.isAccessible === true ? (
                                          <Badge label="Step-free" tone="neutral" />
                                        ) : null}
                                      </View>

                                      {hasCoords ? (
                                        <View style={styles.inlineDirRow}>
                                          <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={`Walk via ${gate.gateName}`}
                                            onPress={() =>
                                              handleOpenGateDirections(
                                                gate.latitude!,
                                                gate.longitude!,
                                                'walking',
                                              )
                                            }
                                            style={({ pressed }) => [
                                              styles.dirChip,
                                              {
                                                backgroundColor: pressed
                                                  ? theme.colors.surfacePressed
                                                  : cardSurface,
                                                borderColor: theme.colors.hairline,
                                              },
                                            ]}
                                          >
                                            <Ionicons
                                              name="walk-outline"
                                              size={13}
                                              color={theme.colors.textPrimary}
                                            />
                                            <AppText variant="caption" tone="primary">
                                              Walk
                                            </AppText>
                                          </Pressable>
                                          <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={`Cab to or from ${gate.gateName}`}
                                            onPress={() =>
                                              handleOpenGateDirections(
                                                gate.latitude!,
                                                gate.longitude!,
                                                'driving',
                                              )
                                            }
                                            style={({ pressed }) => [
                                              styles.dirChip,
                                              {
                                                backgroundColor: pressed
                                                  ? theme.colors.surfacePressed
                                                  : cardSurface,
                                                borderColor: theme.colors.hairline,
                                              },
                                            ]}
                                          >
                                            <Ionicons
                                              name="car-outline"
                                              size={13}
                                              color={theme.colors.textPrimary}
                                            />
                                            <AppText variant="caption" tone="primary">
                                              Cab
                                            </AppText>
                                          </Pressable>
                                        </View>
                                      ) : null}
                                    </View>

                                    <AppText variant="caption" tone="secondary">
                                      {gate.landmark
                                        ? formatGateLandmark(gate.landmark)
                                        : 'No landmark recorded'}
                                    </AppText>
                                  </View>
                                  <Divider />
                                </View>
                              );
                            })}
                          </View>
                        )}
                      </>
                    )}
                  </View>
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    alignItems: 'center',
  },
  frame: {
    flex: 1,
    width: '100%',
    paddingHorizontal: 20,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingTop: 12,
    paddingBottom: 8,
  },
  devRightClearance: {
    paddingRight: 48,
  },
  iconButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 4,
    paddingBottom: 32,
    gap: 16,
  },
  stationHero: {
    gap: 8,
  },
  stationTitle: {
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '700',
    letterSpacing: -0.4,
  },
  quickActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  quickActionBtn: {
    flex: 1,
  },
  segmentBar: {
    flexDirection: 'row',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  tabBody: {
    gap: 14,
  },
  sectionBlock: {
    gap: 8,
  },
  highlightsRow: {
    gap: 8,
    paddingVertical: 2,
  },
  highlightChip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  daySegmentTrack: {
    flexDirection: 'row',
    padding: 4,
    gap: 4,
  },
  daySegmentBtn: {
    flex: 1,
    minHeight: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  timingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    gap: 12,
  },
  timingLeft: {
    flex: 1,
    gap: 4,
  },
  timingMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  timingRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  emptyCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  gridStack: {
    gap: 10,
  },
  gridRowWrap: {
    gap: 8,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 10,
  },
  facilityTile: {
    flex: 1,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 6,
    minHeight: 88,
    justifyContent: 'space-between',
  },
  tileSpacer: {
    flex: 1,
  },
  tileTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tileMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  zonePill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  zonePillText: {
    fontSize: 11,
    fontWeight: '600',
  },
  drawerCard: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
    gap: 5,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  listCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
  },
  venueRow: {
    paddingVertical: 12,
    gap: 5,
  },
  venueTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  venueBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  venueMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  spotsList: {
    gap: 10,
  },
  spotCard: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
    gap: 6,
  },
  spotTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  spotTitleWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  linkPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  linkPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
  spotFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  mapsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  gateSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  gateSearchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 8,
  },
  accessChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  gateRow: {
    paddingVertical: 13,
    paddingHorizontal: 4,
    gap: 4,
  },
  gateHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  gateNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    flex: 1,
  },
  inlineDirRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dirChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    gap: 12,
  },
});
