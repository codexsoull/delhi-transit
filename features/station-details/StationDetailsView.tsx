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
  StationDetailsRecord,
  TimingDayType,
} from '@/services/storage/types';
import {
  expoUserDataRepository,
  subscribeToUserDataChanges,
} from '@/services/storage/userDataRepository';

interface StationTransferSummary {
  readonly fromLineCode: string;
  readonly toLineCode: string;
  readonly durationSec: number;
  readonly walkDistanceM: number | null;
  readonly requiresNewTicket: boolean;
}

type StationTabId = 'exits' | 'timings' | 'info';

const STATION_TABS: readonly { readonly id: StationTabId; readonly label: string }[] = [
  { id: 'exits', label: 'Exits' },
  { id: 'timings', label: 'Timings' },
  { id: 'info', label: 'Info' },
];

export function StationDetailsView() {
  const { theme } = useTheme();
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
  const [transfers, setTransfers] = useState<StationTransferSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFavorite, setIsFavorite] = useState(false);
  const [primaryFormerName, setPrimaryFormerName] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<StationTabId>('exits');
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

  const loadDetails = useCallback(async () => {
    if (!stationId) {
      setDetails(null);
      setTransfers([]);
      setError('No station ID was provided.');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [stationDetails, fav, allAliases] = await Promise.all([
        offlineTransitRepository.getStationDetails(stationId),
        expoUserDataRepository.isStationFavorite(stationId),
        offlineTransitRepository.listAllStationAliases().catch(() => []),
      ]);
      setDetails(stationDetails);
      setIsFavorite(fav);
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
    if (
      structuredFacilities.hasWashroom === true ||
      details.amenities?.hasWashroom === true
    ) {
      parts.push('Washroom');
    }
    if (details.facility?.hasParking === true) parts.push('Parking');
    if (details.amenities?.hasFoodCourt === true) parts.push('Food court');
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

  const parkingStatusLabel =
    details?.facility?.hasParking === true
      ? 'Available'
      : 'Not available';

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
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
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceElevated,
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
                  backgroundColor: pressed
                    ? theme.colors.surfacePressed
                    : theme.colors.surfaceElevated,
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
              description="Reading lines, exit gates, and schedules..."
            />
          ) : error || !details ? (
            <PlaceholderBanner
              tag="STATION UNAVAILABLE"
              title="Station Not Available"
              description={error ?? 'No offline station data found.'}
            />
          ) : (
            <>
              {/* Clean Editorial Station Header */}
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

              {/* 3-Tab Underline Switcher */}
              <View
                accessibilityRole="tablist"
                style={[styles.tabBar, { borderBottomColor: theme.colors.hairline }]}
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
                        styles.tabItem,
                        {
                          borderBottomColor: selected
                            ? theme.colors.textPrimary
                            : 'transparent',
                        },
                      ]}
                    >
                      <AppText
                        variant="labelLg"
                        style={{
                          color: selected
                            ? theme.colors.textPrimary
                            : theme.colors.textSecondary,
                          fontWeight: selected ? '600' : '500',
                        }}
                      >
                        {tab.label}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>

              {/* Tab 1: Exits */}
              {activeTab === 'exits' ? (
                <View style={styles.tabBody}>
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
                            backgroundColor: theme.colors.surfaceElevated,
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
                              : theme.colors.surfaceElevated,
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
                                      ? { backgroundColor: theme.colors.accentSoft }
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
                                                : theme.colors.surfaceElevated,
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
                                                : theme.colors.surfaceElevated,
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
              ) : null}

              {/* Tab 2: Timings */}
              {activeTab === 'timings' ? (
                <View style={styles.tabBody}>
                  <View
                    style={[
                      styles.daySegmentTrack,
                      {
                        backgroundColor: theme.colors.surfaceElevated,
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
                                ? theme.colors.surface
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

              {/* Tab 3: Info */}
              {activeTab === 'info' ? (
                <View style={styles.tabBody}>
                  {transfers.length > 0 ? (
                    <View style={{ marginBottom: 8 }}>
                      <AppText
                        variant="label"
                        tone="tertiary"
                        style={styles.infoEyebrow}
                      >
                        INTERCHANGE TRANSFERS
                      </AppText>
                      <Divider />
                      {transfers.map((xfer, idx) => (
                        <View
                          key={`${xfer.fromLineCode}-${xfer.toLineCode}-${idx}`}
                        >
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

                  {details?.amenities &&
                  (details.amenities.retailHubName ||
                    details.amenities.hasFoodCourt === true ||
                    details.amenities.hasSnackShops === true) ? (
                    <View style={{ marginBottom: 8 }}>
                      <AppText
                        variant="label"
                        tone="tertiary"
                        style={styles.infoEyebrow}
                      >
                        FOOD & SHOPS
                      </AppText>
                      <Divider />
                      {details.amenities.retailHubName ? (
                        <>
                          <View style={styles.kvRow}>
                            <AppText variant="bodyMedium" tone="primary">
                              Retail hub
                            </AppText>
                            <AppText variant="caption" tone="secondary">
                              {details.amenities.retailHubName}
                            </AppText>
                          </View>
                          <Divider />
                        </>
                      ) : null}
                      {details.amenities.hasFoodCourt === true ? (
                        <>
                          <View style={styles.kvRow}>
                            <AppText variant="bodyMedium" tone="primary">
                              Food court
                            </AppText>
                            <AppText variant="caption" tone="secondary">
                              {details.amenities.areaAccess === 'paid'
                                ? 'Available · Paid area'
                                : details.amenities.areaAccess === 'unpaid'
                                  ? 'Available · Unpaid area'
                                  : details.amenities.areaAccess === 'both'
                                    ? 'Available · Paid & unpaid'
                                    : 'Available'}
                            </AppText>
                          </View>
                          <Divider />
                        </>
                      ) : null}
                      {details.amenities.hasSnackShops === true ? (
                        <>
                          <View style={styles.kvRow}>
                            <AppText variant="bodyMedium" tone="primary">
                              Snack shops
                            </AppText>
                            <AppText variant="caption" tone="secondary">
                              Available
                            </AppText>
                          </View>
                          <Divider />
                        </>
                      ) : null}
                    </View>
                  ) : null}

                  <View>
                    <AppText
                      variant="label"
                      tone="tertiary"
                      style={styles.infoEyebrow}
                    >
                      FACILITIES & PARKING
                    </AppText>
                    <Divider />
                    {structuredFacilities.structureType ? (
                      <>
                        <View style={styles.kvRow}>
                          <AppText variant="bodyMedium" tone="primary">
                            Station type
                          </AppText>
                          <AppText variant="caption" tone="secondary">
                            {structuredFacilities.structureType}
                          </AppText>
                        </View>
                        <Divider />
                      </>
                    ) : null}

                    {structuredFacilities.hasWashroom === true ||
                    details?.amenities?.hasWashroom === true ? (
                      <>
                        <View style={styles.kvRow}>
                          <AppText variant="bodyMedium" tone="primary">
                            Washrooms
                          </AppText>
                          <AppText variant="caption" tone="secondary">
                            {structuredFacilities.washroomLabel ?? 'Available'}
                          </AppText>
                        </View>
                        <Divider />
                      </>
                    ) : null}

                    {details?.amenities?.hasAtm === true ? (
                      <>
                        <View style={styles.kvRow}>
                          <AppText variant="bodyMedium" tone="primary">
                            ATM
                          </AppText>
                          <AppText variant="caption" tone="secondary">
                            Available
                          </AppText>
                        </View>
                        <Divider />
                      </>
                    ) : null}

                    {details?.amenities?.hasLift === true ? (
                      <>
                        <View style={styles.kvRow}>
                          <AppText variant="bodyMedium" tone="primary">
                            Lift / Elevator
                          </AppText>
                          <AppText variant="caption" tone="secondary">
                            Available
                          </AppText>
                        </View>
                        <Divider />
                      </>
                    ) : null}

                    <View style={styles.kvRow}>
                      <AppText variant="bodyMedium" tone="primary">
                        Parking
                      </AppText>
                      <AppText variant="caption" tone="secondary">
                        {parkingStatusLabel}
                      </AppText>
                    </View>
                    <Divider />

                    {structuredFacilities.parkingGateLocation ? (
                      <>
                        <View style={styles.kvRow}>
                          <AppText variant="bodyMedium" tone="primary">
                            Parking entrance
                          </AppText>
                          <AppText variant="caption" tone="secondary">
                            {formatGateLandmark(structuredFacilities.parkingGateLocation)}
                          </AppText>
                        </View>
                        <Divider />
                      </>
                    ) : null}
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
    gap: 18,
  },
  stationHero: {
    gap: 10,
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
  tabBar: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 24,
  },
  tabItem: {
    paddingVertical: 10,
    borderBottomWidth: 2,
  },
  tabBody: {
    gap: 12,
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
  infoEyebrow: {
    marginBottom: 8,
  },
  kvRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    gap: 12,
  },
});
