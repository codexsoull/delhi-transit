import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AlternativeRouteCard,
  BuyTicketSheet,
  JourneySummary,
  RouteHeader,
  RoutePreferenceSelector,
  RouteTimeline,
  StartJourneyButton,
} from '@/components/journey';
import { AmbientBackdrop, AppText, Button, Divider, PlaceholderBanner } from '@/components/ui';
import { getMetroLineColor } from '@/constants/metroLines';
import {
  DEV_PREFERENCE_DEFAULT_ROUTE_ID,
  DEV_SAMPLE_ROUTES,
  ROUTE_PREFERENCE_OPTIONS,
} from '@/features/route-results/devRouteFixtures';
import {
  mapEvaluatedOptionToViewModel,
  toEnginePreference,
  toSmartSortMode,
} from '@/features/route-results/routeMapper';
import { useFeedback } from '@/hooks/useFeedback';
import { useTheme } from '@/hooks/useTheme';
import { resolveDefaultDayType } from '@/services/fares/engine';
import {
  evaluateSmartRoutes,
  sortEvaluatedRoutes,
} from '@/services/routing/recommendation';
import { shouldShowExitGatesSection } from '@/services/routing/routePresentation';
import { formatGateLandmark } from '@/services/stations/textFormatters';
import { subscribeToSnapshotChanges } from '@/services/storage/database';
import { syncDevLanSnapshot } from '@/services/storage/devLanSnapshot';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  DayType,
  FareRuleRecord,
  OfflineTransitGraph,
  PaymentMethod,
  StationGateRecord,
  StationPlatformRecord,
  StationTimingRecord,
} from '@/services/storage/types';
import { selectionTick } from '@/utils/haptics';
import {
  expoUserDataRepository,
  subscribeToUserDataChanges,
} from '@/services/storage/userDataRepository';
import { buildSavedJourneyId } from '@/services/storage/userDataTypes';
import type {
  RouteOptionViewModel,
  RoutePreferenceId,
} from '@/types/transit';

interface OfflineSnapshotDataState {
  readonly graph: OfflineTransitGraph;
  readonly fareRules: readonly FareRuleRecord[];
  readonly platforms: readonly StationPlatformRecord[];
  readonly timings: readonly StationTimingRecord[];
  readonly travelDateIso: string;
}

const PAYMENT_OPTIONS: readonly { readonly id: PaymentMethod; readonly label: string }[] = [
  { id: 'TOKEN', label: 'Token / QR' },
  { id: 'SMART_CARD', label: 'Smart Card' },
];

const DAY_TYPE_OPTIONS: readonly { readonly id: DayType; readonly label: string }[] = [
  { id: 'WEEKDAY', label: 'Mon–Sat' },
  { id: 'SUNDAY_HOLIDAY', label: 'Sun / Holiday' },
];

function parsePreferenceParam(raw?: string): RoutePreferenceId {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'FASTEST') return 'fastest';
  // Legacy 'CHEAPEST' links fall back to Smart: DMRC charges the same
  // shortest-path fare whichever route is ridden.
  if (upper === 'FEWEST_CHANGES') return 'fewest_changes';
  if (upper === 'LEAST_WALK') return 'least_walk';
  return 'smart';
}

function getTodayIsoAndDayType(): {
  readonly travelDateIso: string;
  readonly dayType: DayType;
} {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  const travelDateIso = `${year}-${month}-${day}`;
  return {
    travelDateIso,
    dayType: resolveDefaultDayType(travelDateIso),
  };
}

export function RouteResultsView() {
  const { theme } = useTheme();
  const { openFeedback } = useFeedback();
  const params = useLocalSearchParams<{
    originStationId?: string;
    destinationStationId?: string;
    preference?: string;
    preview?: string;
  }>();

  const originStationId =
    typeof params.originStationId === 'string' && params.originStationId.length > 0
      ? params.originStationId
      : null;
  const destinationStationId =
    typeof params.destinationStationId === 'string' &&
    params.destinationStationId.length > 0
      ? params.destinationStationId
      : null;

  const isDevPreviewMode =
    __DEV__ &&
    (params.preview === 'dev' || !originStationId || !destinationStationId);

  const [selectedPreference, setSelectedPreference] =
    useState<RoutePreferenceId>(() => parsePreferenceParam(params.preference));
  const [selectedRouteId, setSelectedRouteId] = useState<string>(
    DEV_PREFERENCE_DEFAULT_ROUTE_ID.smart,
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('TOKEN');
  const [dayType, setDayType] = useState<DayType>(
    () => getTodayIsoAndDayType().dayType,
  );
  const [farePanelOpen, setFarePanelOpen] = useState(false);
  const [ticketSheetOpen, setTicketSheetOpen] = useState(false);
  const [journeyStarted, setJourneyStarted] = useState(false);
  const [isBookmarked, setIsBookmarked] = useState(false);

  const [snapshotData, setSnapshotData] =
    useState<OfflineSnapshotDataState | null>(null);
  const [offlineLoading, setOfflineLoading] = useState<boolean>(false);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const [resolvedOriginName, setResolvedOriginName] = useState<string | null>(null);
  const [resolvedDestinationName, setResolvedDestinationName] = useState<string | null>(null);
  const [destinationGates, setDestinationGates] = useState<StationGateRecord[]>([]);
  const [syncingSnapshot, setSyncingSnapshot] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [snapshotReloadTick, setSnapshotReloadTick] = useState(0);

  useEffect(() => {
    return subscribeToSnapshotChanges(() => {
      setSnapshotReloadTick((prev) => prev + 1);
    });
  }, []);

  useEffect(() => {
    if (isDevPreviewMode || !originStationId || !destinationStationId) {
      setResolvedOriginName(null);
      setResolvedDestinationName(null);
      setDestinationGates([]);
      return;
    }

    let cancelled = false;
    Promise.all([
      offlineTransitRepository.getStationById(originStationId),
      offlineTransitRepository.getStationById(destinationStationId),
      offlineTransitRepository.getStationGates(destinationStationId),
    ])
      .then(([originRec, destRec, gates]) => {
        if (cancelled) return;
        setResolvedOriginName(originRec?.stationName ?? null);
        setResolvedDestinationName(destRec?.stationName ?? null);
        setDestinationGates(gates);
      })
      .catch(() => {
        if (cancelled) return;
        setResolvedOriginName(null);
        setResolvedDestinationName(null);
        setDestinationGates([]);
      });

    return () => {
      cancelled = true;
    };
  }, [destinationStationId, isDevPreviewMode, originStationId, snapshotReloadTick]);

  useEffect(() => {
    if (isDevPreviewMode) {
      setOfflineLoading(false);
      setOfflineError(null);
      return;
    }

    if (!originStationId || !destinationStationId) {
      setSnapshotData(null);
      setOfflineLoading(false);
      setOfflineError(
        'Select origin and destination stations from the Plan tab to compute an offline route.',
      );
      return;
    }

    let cancelled = false;
    setOfflineLoading(true);
    setOfflineError(null);

    Promise.all([
      offlineTransitRepository.loadGraphSnapshot(),
      offlineTransitRepository.getFareRules(),
      offlineTransitRepository.listAllStationPlatforms(),
      offlineTransitRepository.listAllStationTimings().catch(() => [] as StationTimingRecord[]),
    ])
      .then(([graph, fareRules, platforms, timings]) => {
        if (cancelled) return;
        const { travelDateIso } = getTodayIsoAndDayType();
        setSnapshotData({
          graph,
          fareRules,
          platforms,
          timings,
          travelDateIso,
        });
        setOfflineLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message =
          error instanceof Error
            ? error.message
            : 'Unable to compute offline route from the active snapshot.';
        setSnapshotData(null);
        setOfflineError(message);
        setOfflineLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [destinationStationId, isDevPreviewMode, originStationId, snapshotReloadTick]);

  const handleSyncDevSnapshot = async () => {
    setSyncingSnapshot(true);
    setSyncError(null);
    try {
      await syncDevLanSnapshot();
      setSnapshotReloadTick((prev) => prev + 1);
    } catch (error: unknown) {
      setSyncError(
        error instanceof Error
          ? error.message
          : 'Unable to download latest dev snapshot from PC.',
      );
    } finally {
      setSyncingSnapshot(false);
    }
  };

  const offlineComputationResult = useMemo<{
    readonly routes: readonly RouteOptionViewModel[];
    readonly error: string | null;
  }>(() => {
    if (isDevPreviewMode || !snapshotData || !originStationId || !destinationStationId) {
      return { routes: [], error: null };
    }

    try {
      const evaluated = evaluateSmartRoutes(
        snapshotData.graph,
        snapshotData.fareRules,
        {
          originStationId,
          destinationStationId,
          travelDateIso: snapshotData.travelDateIso,
          dayType,
          paymentMethod,
          maxAlternatives: 4,
        },
      );
      const sorted = sortEvaluatedRoutes(
        evaluated,
        toSmartSortMode(selectedPreference),
      );
      const viewModels = sorted.map((opt, idx) =>
        mapEvaluatedOptionToViewModel(
          opt,
          snapshotData.graph,
          idx,
          snapshotData.platforms,
          snapshotData.timings,
        ),
      );
      return { routes: viewModels, error: null };
    } catch (error: unknown) {
      return {
        routes: [],
        error:
          error instanceof Error
            ? error.message
            : 'Unable to compute offline route for the selected stations.',
      };
    }
  }, [
    dayType,
    destinationStationId,
    isDevPreviewMode,
    originStationId,
    paymentMethod,
    selectedPreference,
    snapshotData,
  ]);

  const effectiveError = offlineError ?? offlineComputationResult.error;
  const routeList: readonly RouteOptionViewModel[] = isDevPreviewMode
    ? DEV_SAMPLE_ROUTES
    : offlineComputationResult.routes;

  const activeRoute = useMemo(() => {
    if (routeList.length === 0) return null;
    return (
      routeList.find((route) => route.id === selectedRouteId) ?? routeList[0]!
    );
  }, [routeList, selectedRouteId]);

  const canBookmarkRoute =
    !isDevPreviewMode &&
    originStationId !== null &&
    destinationStationId !== null &&
    activeRoute !== null &&
    !activeRoute.isDevelopmentSample;

  useEffect(() => {
    if (!canBookmarkRoute || !originStationId || !destinationStationId) {
      setIsBookmarked(false);
      return;
    }

    let cancelled = false;
    const enginePref = toEnginePreference(selectedPreference);
    const checkSaved = () => {
      expoUserDataRepository
        .isJourneySaved(originStationId, destinationStationId, enginePref)
        .then((saved) => {
          if (!cancelled) {
            setIsBookmarked(saved);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setIsBookmarked(false);
          }
        });
    };

    checkSaved();
    const unsubscribe = subscribeToUserDataChanges(checkSaved);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [canBookmarkRoute, destinationStationId, originStationId, selectedPreference]);

  const handleToggleBookmark = async () => {
    if (
      !canBookmarkRoute ||
      !originStationId ||
      !destinationStationId ||
      !activeRoute
    ) {
      return;
    }
    const enginePref = toEnginePreference(selectedPreference);
    if (isBookmarked) {
      const id = buildSavedJourneyId(
        originStationId,
        destinationStationId,
        enginePref,
      );
      await expoUserDataRepository.removeSavedJourney(id);
      setIsBookmarked(false);
    } else {
      await expoUserDataRepository.saveJourney({
        originStationId,
        originStationName: activeRoute.originLabel,
        destinationStationId,
        destinationStationName: activeRoute.destinationLabel,
        preference: enginePref,
      });
      setIsBookmarked(true);
    }
  };

  const alternativeRoutes = useMemo(() => {
    if (!activeRoute) return [];
    return routeList.filter((route) => route.id !== activeRoute.id);
  }, [activeRoute, routeList]);

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

  const handleSelectPreference = (preference: RoutePreferenceId) => {
    selectionTick();
    setSelectedPreference(preference);
    if (isDevPreviewMode) {
      setSelectedRouteId(DEV_PREFERENCE_DEFAULT_ROUTE_ID[preference]);
    } else {
      // Snap back to top-ranked route under the newly chosen priority
      setSelectedRouteId('');
    }
    setJourneyStarted(false);
  };

  const handleSelectAlternative = (routeId: string) => {
    selectionTick();
    setSelectedRouteId(routeId);
    setJourneyStarted(false);
  };

  const handleStartJourney = () => {
    if (
      !isDevPreviewMode &&
      originStationId &&
      destinationStationId &&
      activeRoute &&
      !activeRoute.isDevelopmentSample
    ) {
      router.push({
        pathname: '/live-journey',
        params: {
          originStationId,
          destinationStationId,
          preference: selectedPreference.toUpperCase(),
          routeId: activeRoute.id,
        },
      });
      return;
    }
    setJourneyStarted((prev) => !prev);
  };

  const scrollY = useRef(new Animated.Value(0)).current;
  const routeCorridorColors = useMemo(() => {
    const ribbon = activeRoute?.lineRibbonIds ?? [];
    if (ribbon.length === 0) {
      return [getMetroLineColor('violet', theme.mode)];
    }
    const first = getMetroLineColor(ribbon[0]!, theme.mode);
    const last = getMetroLineColor(ribbon[ribbon.length - 1]!, theme.mode);
    return first === last ? [first] : [first, last];
  }, [activeRoute?.lineRibbonIds, theme.mode]);

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <AmbientBackdrop colors={routeCorridorColors} scrollY={scrollY} />
      <View
        style={[
          styles.frame,
          { maxWidth: theme.layout.routeResultsMaxWidth },
        ]}
      >
        <Animated.ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={Animated.event(
            [{ nativeEvent: { contentOffset: { y: scrollY } } }],
            { useNativeDriver: true },
          )}
        >
          <View style={styles.headerBlock}>
            <RouteHeader
              originLabel={
                activeRoute?.originLabel ??
                resolvedOriginName ??
                originStationId ??
                'Origin'
              }
              destinationLabel={
                activeRoute?.destinationLabel ??
                resolvedDestinationName ??
                destinationStationId ??
                'Destination'
              }
              onBack={handleBack}
              showDevBadge={activeRoute?.isDevelopmentSample ?? isDevPreviewMode}
              badgeLabel={undefined}
              showBookmark={canBookmarkRoute}
              isBookmarked={isBookmarked}
              onToggleBookmark={handleToggleBookmark}
            />

            <RoutePreferenceSelector
              options={ROUTE_PREFERENCE_OPTIONS}
              selectedId={selectedPreference}
              onSelect={handleSelectPreference}
            />
          </View>

          {offlineLoading ? (
            <PlaceholderBanner
              tag="OFFLINE ROUTING"
              title="Calculating Route"
              description="Finding routes and fares from offline metro data..."
            />
          ) : effectiveError || !activeRoute ? (
            <View style={{ gap: 12 }}>
              <PlaceholderBanner
                tag="ROUTE UNAVAILABLE"
                title="No Route Available"
                description={
                  effectiveError ??
                  'No offline route could be found for these stations.'
                }
              />
              {__DEV__ &&
              effectiveError &&
              effectiveError.toLowerCase().includes('unpopulated interchange') ? (
                <View
                  style={[
                    styles.devSyncBox,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <AppText variant="caption" tone="secondary">
                    Your device holds older data without cross-line transfers.
                    Sync the latest dev bundle from your PC:
                  </AppText>
                  <Button
                    label={
                      syncingSnapshot
                        ? 'Syncing Snapshot...'
                        : 'Sync Latest Dev Snapshot from PC'
                    }
                    variant="primary"
                    fullWidth
                    disabled={syncingSnapshot}
                    onPress={handleSyncDevSnapshot}
                  />
                  {syncError ? (
                    <AppText variant="caption" tone="secondary">
                      {`Error: ${syncError}`}
                    </AppText>
                  ) : null}
                </View>
              ) : null}
            </View>
          ) : (
            <View style={styles.mainContent}>
              <View>
                <JourneySummary
                  durationLabel={activeRoute.durationLabel}
                  fareLabel={activeRoute.fareLabel}
                  farePillLabel={
                    activeRoute.fareLabel.startsWith('₹')
                      ? `${activeRoute.fareLabel} · ${paymentMethod === 'SMART_CARD' ? 'Card' : 'Token'}`
                      : activeRoute.fareLabel
                  }
                  fareBreakdownLabel={activeRoute.fareBreakdownLabel}
                  stopsLabel={activeRoute.stopsLabel}
                  changesLabel={activeRoute.changesLabel}
                  walkDistanceLabel={activeRoute.walkDistanceLabel}
                  lineRibbonIds={activeRoute.lineRibbonIds}
                  isRecommended={activeRoute.isRecommended}
                  recommendationReason={activeRoute.recommendationReason}
                  highlightTags={activeRoute.highlightTags}
                  farePanelOpen={farePanelOpen}
                  accentColors={routeCorridorColors}
                  onPressFare={
                    !isDevPreviewMode && snapshotData !== null
                      ? () => setFarePanelOpen((prev) => !prev)
                      : undefined
                  }
                />

                {farePanelOpen && !isDevPreviewMode && snapshotData !== null ? (
                  <View
                    style={[
                      styles.fareDrawer,
                      {
                        backgroundColor: theme.colors.surfaceElevated,
                        borderColor: theme.colors.hairline,
                        borderRadius: theme.radii.md,
                      },
                    ]}
                  >
                    <View style={styles.fareDrawerRow}>
                      <AppText variant="label" tone="tertiary">
                        TICKET
                      </AppText>
                      <View style={styles.farePillGroup} accessibilityRole="radiogroup">
                        {PAYMENT_OPTIONS.map((option) => {
                          const isSelected = paymentMethod === option.id;
                          return (
                            <Pressable
                              key={option.id}
                              accessibilityRole="radio"
                              accessibilityState={{ selected: isSelected }}
                              onPress={() => setPaymentMethod(option.id)}
                              style={[
                                styles.farePill,
                                {
                                  borderRadius: theme.radii.pill,
                                  backgroundColor: isSelected
                                    ? theme.colors.primaryActionBg
                                    : theme.colors.surface,
                                  borderColor: isSelected
                                    ? 'transparent'
                                    : theme.colors.hairline,
                                },
                              ]}
                            >
                              <AppText
                                variant="caption"
                                style={{
                                  color: isSelected
                                    ? theme.colors.primaryActionText
                                    : theme.colors.textSecondary,
                                  fontWeight: isSelected ? '600' : '500',
                                }}
                              >
                                {option.label}
                              </AppText>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>

                    <View style={styles.fareDrawerRow}>
                      <AppText variant="label" tone="tertiary">
                        DAY
                      </AppText>
                      <View style={styles.farePillGroup} accessibilityRole="radiogroup">
                        {DAY_TYPE_OPTIONS.map((option) => {
                          const isSelected = dayType === option.id;
                          return (
                            <Pressable
                              key={option.id}
                              accessibilityRole="radio"
                              accessibilityState={{ selected: isSelected }}
                              onPress={() => setDayType(option.id)}
                              style={[
                                styles.farePill,
                                {
                                  borderRadius: theme.radii.pill,
                                  backgroundColor: isSelected
                                    ? theme.colors.primaryActionBg
                                    : theme.colors.surface,
                                  borderColor: isSelected
                                    ? 'transparent'
                                    : theme.colors.hairline,
                                },
                              ]}
                            >
                              <AppText
                                variant="caption"
                                style={{
                                  color: isSelected
                                    ? theme.colors.primaryActionText
                                    : theme.colors.textSecondary,
                                  fontWeight: isSelected ? '600' : '500',
                                }}
                              >
                                {option.label}
                              </AppText>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>

                    <AppText variant="caption" tone="tertiary">
                      Calculated on shortest route between these stations.
                    </AppText>
                    {activeRoute.fareBreakdownLabel ? (
                      <AppText variant="caption" tone="secondary" tabular>
                        {activeRoute.fareBreakdownLabel}
                      </AppText>
                    ) : null}
                    {activeRoute.fareOperatorNote ? (
                      <AppText variant="caption" tone="secondary">
                        {activeRoute.fareOperatorNote}
                      </AppText>
                    ) : null}
                  </View>
                ) : null}
              </View>

              <RouteTimeline steps={activeRoute.steps} />

              {/* Destination Exit Gates — Hairline Section */}
              {!isDevPreviewMode &&
              destinationStationId &&
              shouldShowExitGatesSection(destinationGates) ? (
                <View style={styles.sectionBlock}>
                  <AppText
                    variant="label"
                    tone="tertiary"
                    style={styles.sectionEyebrow}
                  >
                    {`EXIT GATES · ${activeRoute.destinationLabel.toUpperCase()}`}
                  </AppText>
                  <Divider />
                  {destinationGates.slice(0, 2).map((gate) => (
                    <View key={gate.gateId}>
                      <View style={styles.gateLineRow}>
                        <AppText variant="bodyMedium" tone="primary">
                          {gate.gateName}
                        </AppText>
                        <AppText variant="caption" tone="secondary" numberOfLines={1}>
                          {gate.landmark
                            ? formatGateLandmark(gate.landmark)
                            : 'Landmark unavailable'}
                        </AppText>
                      </View>
                      <Divider />
                    </View>
                  ))}

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Find best exit gate at ${activeRoute.destinationLabel}`}
                    onPress={() =>
                      router.push({
                        pathname: '/station-details',
                        params: {
                          stationId: destinationStationId,
                          focusGate: '1',
                        },
                      })
                    }
                    style={({ pressed }) => [
                      styles.gateFinderRow,
                      { opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    <AppText variant="bodyMedium" tone="primary" style={{ flex: 1 }}>
                      Which gate should I exit from?
                    </AppText>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={theme.colors.textTertiary}
                    />
                  </Pressable>
                  <Divider />
                </View>
              ) : null}

              {alternativeRoutes.length > 0 ? (
                <View style={styles.sectionBlock}>
                  <AppText
                    variant="label"
                    tone="tertiary"
                    style={styles.sectionEyebrow}
                  >
                    OTHER ROUTES
                  </AppText>
                  <Divider />
                  {alternativeRoutes.map((route, index) => (
                    <AlternativeRouteCard
                      key={route.id}
                      durationLabel={route.durationLabel}
                      fareLabel={route.fareLabel}
                      descriptor={route.alternativeSummaryDescriptor}
                      lineRibbonIds={route.lineRibbonIds}
                      highlightTags={route.highlightTags}
                      showTopDivider={index > 0}
                      onPress={() => handleSelectAlternative(route.id)}
                    />
                  ))}
                  <Divider />
                </View>
              ) : null}

              {journeyStarted ? (
                <View
                  style={[
                    styles.journeyFeedback,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderColor: theme.colors.hairline,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <AppText variant="caption" tone="secondary">
                    {activeRoute.isDevelopmentSample
                      ? 'Development preview: offline static journey guidance follows installed metro data.'
                      : 'Offline step-by-step guidance active (static schedule & transfer estimates).'}
                  </AppText>
                </View>
              ) : null}

              {snapshotData &&
              snapshotData.graph.metadata.verificationStatus !== 'verified' ? (
                <AppText
                  variant="caption"
                  tone="tertiary"
                  style={styles.provenanceFootnote}
                >
                  Preview transfer estimates — subject to station verification.
                </AppText>
              ) : null}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Report a route or fare issue"
                onPress={() => {
                  const prefLabel =
                    ROUTE_PREFERENCE_OPTIONS.find(
                      (o) => o.id === selectedPreference,
                    )?.label ?? selectedPreference;
                  openFeedback({
                    defaultCategory: 'Fare / Route',
                    contextLabel: `Route: ${activeRoute.originLabel} → ${activeRoute.destinationLabel} | ${activeRoute.fareLabel} | ${prefLabel}`,
                  });
                }}
                style={({ pressed }) => [
                  styles.reportFooterLink,
                  { opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <AppText variant="caption" tone="secondary">
                  Spot a route or fare issue? Report it
                </AppText>
              </Pressable>
            </View>
          )}
        </Animated.ScrollView>

        {activeRoute ? (
          <StartJourneyButton
            label={
              activeRoute.isDevelopmentSample
                ? journeyStarted
                  ? 'End Preview'
                  : 'Start Preview'
                : 'Start Live Guidance'
            }
            onPress={handleStartJourney}
            secondaryLabel="Buy QR Ticket"
            onSecondaryPress={() => setTicketSheetOpen(true)}
          />
        ) : null}

        {activeRoute ? (
          <BuyTicketSheet
            visible={ticketSheetOpen}
            onClose={() => setTicketSheetOpen(false)}
            originLabel={activeRoute.originLabel}
            destinationLabel={activeRoute.destinationLabel}
            lineNames={activeRoute.steps
              .filter(
                (step): step is Extract<typeof step, { type: 'line' }> =>
                  step.type === 'line',
              )
              .map((step) => step.lineName)}
            fareLabel={activeRoute.fareLabel}
            fareBreakdownLabel={activeRoute.fareBreakdownLabel}
            includesNmrc={activeRoute.includesNmrc}
          />
        ) : null}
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
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 12,
    paddingBottom: 16,
    gap: 18,
  },
  headerBlock: {
    gap: 8,
  },
  devSyncBox: {
    padding: 14,
    gap: 10,
  },
  fareDrawer: {
    marginTop: 12,
    padding: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  fareDrawerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  farePillGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  farePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    minHeight: 28,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mainContent: {
    gap: 22,
  },
  sectionBlock: {
    paddingTop: 4,
  },
  sectionEyebrow: {
    marginBottom: 8,
  },
  gateLineRow: {
    paddingVertical: 11,
    gap: 2,
  },
  gateFinderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    gap: 12,
  },
  journeyFeedback: {
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  provenanceFootnote: {
    paddingTop: 4,
  },
  reportFooterLink: {
    paddingVertical: 10,
    alignItems: 'center',
  },
});
