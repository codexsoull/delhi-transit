import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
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
  Card,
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
      const [stationDetails, fav] = await Promise.all([
        offlineTransitRepository.getStationDetails(stationId),
        expoUserDataRepository.isStationFavorite(stationId),
      ]);
      setDetails(stationDetails);
      setIsFavorite(fav);

      if (!stationDetails) {
        setTransfers([]);
        setError(
          'This station is not present in the currently active offline transit snapshot.',
        );
      } else if (stationDetails.boardingNodes.length > 1) {
        // Load intra-station interchange walk metrics if populated in active graph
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
          : 'Unable to load station details from the active offline snapshot.',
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

  const hasGateQuery = gateQuery.trim().length > 0;
  const hasDirectGateMatch = recommendedGates.some((r) => r.isRecommended);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/plan');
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
      router.push('/(tabs)/plan');
      return;
    }
    router.push({
      pathname: '/(tabs)/plan',
      params: { originStationId: details.station.stationId },
    });
  };

  const handlePlanToStation = () => {
    if (!details) {
      router.push('/(tabs)/plan');
      return;
    }
    router.push({
      pathname: '/(tabs)/plan',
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
    // With a destination typed: directions from this gate to the place
    // (Maps resolves the place). Without one: directions to the gate itself.
    const url = place
      ? buildDirectionsUrl(place, mode, gateCoords)
      : buildDirectionsUrl(gateCoords, mode);
    Linking.openURL(url).catch(() => undefined);
  };

  const parkingStatusLabel =
    details?.facility?.hasParking === true
      ? 'Available'
      : details?.facility?.hasParking === false
        ? 'Not Available'
        : 'Unknown';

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
        {/* Header */}
        <View style={[styles.headerRow, __DEV__ ? styles.devRightClearance : undefined]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={handleBack}
            hitSlop={6}
            style={({ pressed }) => [
              styles.iconButton,
              {
                backgroundColor: pressed
                  ? theme.colors.surfaceContainerHigh
                  : theme.colors.surfaceContainer,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Ionicons
              name="arrow-back"
              size={18}
              color={theme.colors.textPrimary}
            />
          </Pressable>

          <View style={styles.headerTitleBlock}>
            <AppText
              variant="section"
              tone="primary"
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {details?.station.stationName ?? stationId ?? 'Station Details'}
            </AppText>
            {details ? (
              <AppText variant="caption" tone="tertiary">
                {structuredFacilities.structureType
                  ? `${details.station.operatorId} · ${structuredFacilities.structureType}`
                  : details.station.operatorId}
              </AppText>
            ) : null}
          </View>

          {details ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isFavorite ? 'Remove favorite station' : 'Favorite station'
              }
              onPress={handleToggleFavorite}
              hitSlop={6}
              style={({ pressed }) => [
                styles.iconButton,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfaceContainerHigh
                    : theme.colors.surfaceContainer,
                  borderColor: isFavorite
                    ? theme.colors.accent
                    : theme.colors.border,
                },
              ]}
            >
              <Ionicons
                name={isFavorite ? 'star' : 'star-outline'}
                size={18}
                color={
                  isFavorite ? theme.colors.accent : theme.colors.textSecondary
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
              tag="STATION DETAILS"
              title="Loading Station Info"
              description="Reading lines, exit gates, and facilities from the active offline SQLite snapshot..."
            />
          ) : error || !details ? (
            <PlaceholderBanner
              tag="STATION UNAVAILABLE"
              title="Station Not Available"
              description={error ?? 'No offline station data found.'}
            />
          ) : (
            <>
              {/* Dual Commuter Quick Actions */}
              <View style={styles.quickActionRow}>
                <Button
                  label="Depart from here"
                  variant="primary"
                  onPress={handlePlanFromStation}
                  style={styles.quickActionBtn}
                />
                <Button
                  label="Go here"
                  variant="secondary"
                  onPress={handlePlanToStation}
                  style={styles.quickActionBtn}
                />
              </View>

              {/* Serving Lines & Interchange Summary */}
              <View>
                <View style={styles.sectionHeader}>
                  <AppText variant="label" tone="tertiary">
                    SERVING LINES & INTERCHANGES
                  </AppText>
                  <Badge
                    label={`${details.boardingNodes.length} LINES`}
                    tone="neutral"
                  />
                </View>
                <Card style={{ backgroundColor: theme.colors.surfaceElevated }}>
                  {details.boardingNodes.length === 0 ? (
                    <AppText variant="caption" tone="secondary">
                      No line memberships recorded for this station.
                    </AppText>
                  ) : (
                    <StationLineBadges
                      lineIds={details.boardingNodes.map((n) => n.lineId)}
                      lineCodes={details.boardingNodes.map((n) => n.lineCode)}
                      maxVisible={6}
                    />
                  )}

                  {transfers.length > 0 ? (
                    <View
                      style={[
                        styles.transferBox,
                        { borderTopColor: theme.colors.border },
                      ]}
                    >
                      <AppText
                        variant="label"
                        tone="tertiary"
                        style={{ marginBottom: 6 }}
                      >
                        INTERCHANGE WALK ESTIMATES
                      </AppText>
                      {transfers.map((xfer, idx) => (
                        <View
                          key={`${xfer.fromLineCode}-${xfer.toLineCode}-${idx}`}
                          style={styles.transferItemRow}
                        >
                          <Ionicons
                            name="walk-outline"
                            size={14}
                            color={theme.colors.textSecondary}
                          />
                          <AppText variant="caption" tone="secondary" style={{ flex: 1 }}>
                            {`${xfer.fromLineCode} ↔ ${xfer.toLineCode} · ~${Math.max(1, Math.round(xfer.durationSec / 60))} min${
                              xfer.walkDistanceM !== null
                                ? ` (${Math.round(xfer.walkDistanceM)} m)`
                                : ''
                            }${xfer.requiresNewTicket ? ' • Separate ticket' : ''}`}
                          </AppText>
                        </View>
                      ))}
                    </View>
                  ) : null}
                </Card>
              </View>

              {/* First & Last Metro Timings */}
              <View>
                <View style={styles.sectionHeader}>
                  <AppText variant="label" tone="tertiary">
                    FIRST & LAST METRO TIMINGS
                  </AppText>
                  <Badge
                    label={`${filteredTimings.length} DIRECTIONS`}
                    tone="neutral"
                  />
                </View>

                <View style={styles.timingDayRow}>
                  {(
                    [
                      { id: 'WEEKDAY', label: 'Mon–Fri' },
                      { id: 'SATURDAY', label: 'Saturday' },
                      { id: 'SUNDAY', label: 'Sunday' },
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
                          styles.timingDayChip,
                          {
                            backgroundColor: active
                              ? theme.colors.primaryAction
                              : theme.colors.surfaceContainer,
                            borderColor: active
                              ? 'transparent'
                              : theme.colors.borderStrong,
                            borderRadius: theme.radii.pill,
                          },
                        ]}
                      >
                        <AppText
                          variant="caption"
                          style={{
                            color: active
                              ? theme.colors.onPrimaryAction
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
                  <Card variant="subtle">
                    <AppText variant="caption" tone="secondary">
                      Scheduled first/last train timings unavailable in active snapshot.
                    </AppText>
                  </Card>
                ) : (
                  <Card padding="none">
                    {filteredTimings.map((tm, idx) => (
                      <View
                        key={tm.timingId}
                        style={[
                          styles.timingRow,
                          {
                            borderTopWidth: idx > 0 ? StyleSheet.hairlineWidth : 0,
                            borderTopColor: theme.colors.border,
                          },
                        ]}
                      >
                        <View style={styles.timingLeft}>
                          <StationLineBadges
                            lineIds={[tm.lineId]}
                            lineCodes={[tm.lineCode]}
                            compact
                          />
                          <AppText variant="bodyMedium" tone="primary" numberOfLines={1}>
                            {`Towards ${tm.directionHeadsign}`}
                          </AppText>
                        </View>
                        <View style={styles.timingRight}>
                          <AppText variant="caption" tone="primary" style={styles.tabular}>
                            {`First ${tm.firstTrainTime}`}
                          </AppText>
                          <AppText variant="caption" tone="secondary" style={styles.tabular}>
                            {`Last ${tm.lastTrainTime}`}
                          </AppText>
                        </View>
                      </View>
                    ))}
                    <View
                      style={[
                        styles.timingFooter,
                        { borderTopColor: theme.colors.border },
                      ]}
                    >
                      <AppText variant="caption" tone="tertiary">
                        Static GTFS schedule (subject to operational changes).
                      </AppText>
                    </View>
                  </Card>
                )}
              </View>

              {/* Which Gate Should I Exit From? */}
              <View>
                <View style={styles.sectionHeader}>
                  <AppText variant="label" tone="tertiary">
                    WHICH GATE SHOULD I EXIT FROM?
                  </AppText>
                  <Badge label={`${details.gates.length} GATES`} tone="neutral" />
                </View>

                {details.gates.length === 0 ? (
                  <Card variant="subtle">
                    <AppText variant="caption" tone="secondary">
                      No exit gate information available for this station yet.
                    </AppText>
                  </Card>
                ) : (
                  <View style={styles.gateExplorerWrap}>
                    <Card
                      variant="subtle"
                      style={styles.gateFilterCard}
                    >
                      <View
                        style={[
                          styles.gateSearchBox,
                          {
                            backgroundColor: theme.colors.surface,
                            borderColor: theme.colors.borderStrong,
                            borderRadius: theme.radii.md,
                          },
                        ]}
                      >
                        <Ionicons
                          name="compass-outline"
                          size={17}
                          color={theme.colors.accent}
                        />
                        <TextInput
                          value={gateQuery}
                          onChangeText={setGateQuery}
                          autoFocus={params.focusGate === '1'}
                          placeholder="Where are you visiting? (e.g. Connaught Place, Market)"
                          placeholderTextColor={theme.colors.textTertiary}
                          style={[
                            styles.gateSearchInput,
                            { color: theme.colors.textPrimary },
                          ]}
                        />
                        {gateQuery.length > 0 ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Clear destination landmark filter"
                            onPress={() => setGateQuery('')}
                            hitSlop={6}
                          >
                            <Ionicons
                              name="close-circle"
                              size={17}
                              color={theme.colors.textTertiary}
                            />
                          </Pressable>
                        ) : null}
                      </View>

                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: onlyAccessible }}
                        onPress={() => setOnlyAccessible((prev) => !prev)}
                        style={({ pressed }) => [
                          styles.accessChip,
                          {
                            backgroundColor: onlyAccessible
                              ? theme.colors.accentSoft
                              : pressed
                                ? theme.colors.surfaceContainerHigh
                                : theme.colors.surface,
                            borderColor: onlyAccessible
                              ? theme.colors.accent
                              : theme.colors.borderStrong,
                            borderRadius: theme.radii.pill,
                          },
                        ]}
                      >
                        <Ionicons
                          name="accessibility-outline"
                          size={14}
                          color={
                            onlyAccessible
                              ? theme.colors.accentText
                              : theme.colors.textSecondary
                          }
                        />
                        <AppText
                          variant="caption"
                          style={{
                            color: onlyAccessible
                              ? theme.colors.accentText
                              : theme.colors.textSecondary,
                            fontWeight: onlyAccessible ? '600' : '500',
                          }}
                        >
                          Accessible / Step-Free Only
                        </AppText>
                      </Pressable>

                      {hasGateQuery && !hasDirectGateMatch ? (
                        <AppText variant="caption" tone="secondary">
                          {`No gate landmark directly mentions "${gateQuery.trim()}" — showing all recorded gates below.`}
                        </AppText>
                      ) : null}
                    </Card>

                    {recommendedGates.length === 0 ? (
                      <Card variant="subtle">
                        <AppText variant="caption" tone="secondary">
                          No gates match the selected accessibility filter.
                        </AppText>
                      </Card>
                    ) : (
                      <Card padding="none">
                        {recommendedGates.map((rec, index) => {
                          const { gate } = rec;
                          const hasCoords =
                            gate.latitude !== null && gate.longitude !== null;
                          return (
                            <View key={gate.gateId}>
                              {index > 0 ? <Divider /> : null}
                              <View
                                style={[
                                  styles.gateRow,
                                  rec.isRecommended
                                    ? {
                                        backgroundColor: theme.colors.accentSoft,
                                      }
                                    : undefined,
                                ]}
                              >
                                <View style={styles.gateHeader}>
                                  <View style={styles.gateNameRow}>
                                    <AppText variant="bodyMedium" tone="primary">
                                      {gate.gateName}
                                    </AppText>
                                    {rec.isRecommended ? (
                                      <Badge
                                        label="RECOMMENDED EXIT"
                                        tone="accent"
                                      />
                                    ) : null}
                                  </View>

                                  {gate.isAccessible === true ? (
                                    <Badge label="ACCESSIBLE" tone="accent" />
                                  ) : null}
                                </View>

                                <AppText variant="caption" tone="secondary">
                                  {gate.landmark ?? 'No landmark recorded'}
                                </AppText>

                                {rec.matchReasons.length > 0 ? (
                                  <AppText variant="caption" tone="accent">
                                    {rec.matchReasons.join(' · ')}
                                  </AppText>
                                ) : null}

                                {hasCoords ? (
                                  <View style={styles.lastMileRow}>
                                    {(
                                      [
                                        {
                                          mode: 'walking',
                                          icon: 'walk-outline',
                                          label: hasGateQuery
                                            ? `Walk to ${gateQuery.trim()}`
                                            : 'Walk to gate',
                                        },
                                        {
                                          mode: 'driving',
                                          icon: 'car-outline',
                                          label: hasGateQuery ? 'Cab / Auto' : 'Drive to gate',
                                        },
                                      ] as const
                                    ).map((action) => (
                                      <Pressable
                                        key={action.mode}
                                        accessibilityRole="button"
                                        accessibilityLabel={`${action.label} from ${gate.gateName} in Maps`}
                                        onPress={() =>
                                          handleOpenGateDirections(
                                            gate.latitude!,
                                            gate.longitude!,
                                            action.mode,
                                          )
                                        }
                                        style={({ pressed }) => [
                                          styles.mapsLinkBtn,
                                          {
                                            backgroundColor: pressed
                                              ? theme.colors.surfaceContainerHigh
                                              : theme.colors.surfaceContainer,
                                            borderColor: theme.colors.borderStrong,
                                            borderRadius: theme.radii.sm,
                                          },
                                        ]}
                                      >
                                        <Ionicons
                                          name={action.icon}
                                          size={14}
                                          color={theme.colors.accent}
                                        />
                                        <AppText
                                          variant="caption"
                                          tone="accent"
                                          numberOfLines={1}
                                          style={{ fontWeight: '600', maxWidth: 170 }}
                                        >
                                          {action.label}
                                        </AppText>
                                      </Pressable>
                                    ))}
                                  </View>
                                ) : null}
                              </View>
                            </View>
                          );
                        })}
                      </Card>
                    )}
                  </View>
                )}
              </View>

              {/* Structured Facilities & Parking Section */}
              <View>
                <View style={styles.sectionHeader}>
                  <AppText variant="label" tone="tertiary">
                    FACILITIES & PARKING
                  </AppText>
                  {details.facility ? (
                    <Badge
                      label={parkingStatusLabel.toUpperCase()}
                      tone={
                        details.facility.hasParking === true
                          ? 'accent'
                          : 'neutral'
                      }
                    />
                  ) : null}
                </View>
                {!details.facility ? (
                  <Card variant="subtle">
                    <AppText variant="caption" tone="secondary">
                      No facility or parking details available for this station yet.
                    </AppText>
                  </Card>
                ) : (
                  <Card style={styles.facilityCard}>
                    {structuredFacilities.structureType ? (
                      <View style={styles.facilityRow}>
                        <AppText variant="bodyMedium" tone="primary">
                          Station Type
                        </AppText>
                        <AppText variant="caption" tone="secondary">
                          {structuredFacilities.structureType}
                        </AppText>
                      </View>
                    ) : null}

                    {structuredFacilities.washroomLabel ? (
                      <View style={styles.facilityRow}>
                        <AppText variant="bodyMedium" tone="primary">
                          Washrooms
                        </AppText>
                        <AppText
                          variant="caption"
                          tone={
                            structuredFacilities.hasWashroom ? 'accent' : 'secondary'
                          }
                        >
                          {structuredFacilities.washroomLabel}
                        </AppText>
                      </View>
                    ) : null}

                    <View style={styles.facilityRow}>
                      <AppText variant="bodyMedium" tone="primary">
                        Parking
                      </AppText>
                      <AppText variant="caption" tone="secondary">
                        {parkingStatusLabel}
                      </AppText>
                    </View>

                    {structuredFacilities.parkingCapacities.car !== null ||
                    structuredFacilities.parkingCapacities.motorcycle !== null ||
                    structuredFacilities.parkingCapacities.cycle !== null ? (
                      <View style={styles.capacityPillsRow}>
                        {structuredFacilities.parkingCapacities.car !== null ? (
                          <Badge
                            label={`CAR: ${structuredFacilities.parkingCapacities.car}`}
                            tone="neutral"
                          />
                        ) : null}
                        {structuredFacilities.parkingCapacities.motorcycle !== null ? (
                          <Badge
                            label={`TWO-WHEELER: ${structuredFacilities.parkingCapacities.motorcycle}`}
                            tone="neutral"
                          />
                        ) : null}
                        {structuredFacilities.parkingCapacities.cycle !== null ? (
                          <Badge
                            label={`CYCLE: ${structuredFacilities.parkingCapacities.cycle}`}
                            tone="neutral"
                          />
                        ) : null}
                      </View>
                    ) : null}

                    {structuredFacilities.parkingGateLocation ? (
                      <AppText variant="caption" tone="secondary">
                        {`Parking Entrance: ${structuredFacilities.parkingGateLocation}`}
                      </AppText>
                    ) : details.facility.parkingDetails ? (
                      <AppText variant="caption" tone="secondary">
                        {details.facility.parkingDetails}
                      </AppText>
                    ) : null}
                  </Card>
                )}
              </View>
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
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 16,
    paddingBottom: 12,
  },
  devRightClearance: {
    paddingRight: 48,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  headerTitleBlock: {
    flex: 1,
    gap: 2,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 8,
    paddingBottom: 32,
    gap: 24,
  },
  quickActionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  quickActionBtn: {
    flex: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  transferBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  transferItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  gateExplorerWrap: {
    gap: 10,
  },
  gateFilterCard: {
    gap: 10,
  },
  gateSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    minHeight: 42,
    borderWidth: 1,
  },
  gateSearchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 6,
  },
  accessChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
  },
  gateRow: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 6,
  },
  gateHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  gateNameRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  mapsLinkBtn: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    marginTop: 2,
  },
  lastMileRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  facilityCard: {
    gap: 10,
  },
  facilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  capacityPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  timingDayRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  timingDayChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
  },
  timingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  timingLeft: {
    flex: 1,
    gap: 4,
  },
  timingRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  timingFooter: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
