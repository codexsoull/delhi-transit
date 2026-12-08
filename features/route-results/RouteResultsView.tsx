import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AlternativeRouteCard,
  JourneySummary,
  RouteHeader,
  RoutePreferenceSelector,
  RouteTimeline,
  StartJourneyButton,
} from '@/components/journey';
import { AppText, Badge, Button, Card, Divider, PlaceholderBanner } from '@/components/ui';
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
import { useTheme } from '@/hooks/useTheme';
import {
  evaluateSmartRoutes,
  sortEvaluatedRoutes,
} from '@/services/routing/recommendation';
import { subscribeToSnapshotChanges } from '@/services/storage/database';
import { syncDevLanSnapshot } from '@/services/storage/devLanSnapshot';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  DayType,
  FareRuleRecord,
  OfflineTransitGraph,
  PaymentMethod,
  StationGateRecord,
} from '@/services/storage/types';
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
  const dayType: DayType = now.getDay() === 0 ? 'SUNDAY_HOLIDAY' : 'WEEKDAY';
  return {
    travelDateIso: `${year}-${month}-${day}`,
    dayType,
  };
}

export function RouteResultsView() {
  const { theme } = useTheme();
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
    ])
      .then(([graph, fareRules]) => {
        if (cancelled) return;
        const { travelDateIso } = getTodayIsoAndDayType();
        setSnapshotData({
          graph,
          fareRules,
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
        mapEvaluatedOptionToViewModel(opt, snapshotData.graph, idx),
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
      router.replace('/(tabs)/plan');
    }
  };

  const handleSelectPreference = (preference: RoutePreferenceId) => {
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
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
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
              badgeLabel={activeRoute?.verificationBadgeLabel}
              showBookmark={canBookmarkRoute}
              isBookmarked={isBookmarked}
              onToggleBookmark={handleToggleBookmark}
            />

            <RoutePreferenceSelector
              options={ROUTE_PREFERENCE_OPTIONS}
              selectedId={selectedPreference}
              onSelect={handleSelectPreference}
            />

            {!isDevPreviewMode && snapshotData !== null ? (
              <View style={styles.fareControlsRow}>
                <View style={styles.farePillGroup} accessibilityRole="radiogroup">
                  {PAYMENT_OPTIONS.map((option) => {
                    const isSelected = paymentMethod === option.id;
                    return (
                      <Pressable
                        key={option.id}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => setPaymentMethod(option.id)}
                        style={({ pressed }) => [
                          styles.farePill,
                          {
                            borderRadius: theme.radii.pill,
                            backgroundColor: isSelected
                              ? theme.colors.surfaceContainerHigh
                              : pressed
                                ? theme.colors.surfaceContainerHigh
                                : theme.colors.surfaceContainer,
                            borderColor: isSelected
                              ? theme.colors.primaryAction
                              : theme.colors.border,
                          },
                        ]}
                      >
                        <AppText
                          variant="caption"
                          style={{
                            color: isSelected
                              ? theme.colors.textPrimary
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

                <View style={styles.farePillGroup} accessibilityRole="radiogroup">
                  {DAY_TYPE_OPTIONS.map((option) => {
                    const isSelected = dayType === option.id;
                    return (
                      <Pressable
                        key={option.id}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: isSelected }}
                        onPress={() => setDayType(option.id)}
                        style={({ pressed }) => [
                          styles.farePill,
                          {
                            borderRadius: theme.radii.pill,
                            backgroundColor: isSelected
                              ? theme.colors.surfaceContainerHigh
                              : pressed
                                ? theme.colors.surfaceContainerHigh
                                : theme.colors.surfaceContainer,
                            borderColor: isSelected
                              ? theme.colors.primaryAction
                              : theme.colors.border,
                          },
                        ]}
                      >
                        <AppText
                          variant="caption"
                          style={{
                            color: isSelected
                              ? theme.colors.textPrimary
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
                <AppText variant="caption" tone="tertiary" style={{ width: '100%' }}>
                  Fare is charged on the shortest route between your stations, so it
                  stays the same whichever route you ride.
                </AppText>
              </View>
            ) : null}
          </View>

          {offlineLoading ? (
            <PlaceholderBanner
              tag="OFFLINE ROUTING"
              title="Calculating Offline Route"
              description="Evaluating routes and fares from the local SQLite snapshot..."
            />
          ) : effectiveError || !activeRoute ? (
            <View style={{ gap: 12 }}>
              <PlaceholderBanner
                tag="ROUTE UNAVAILABLE"
                title="No Route Available"
                description={
                  effectiveError ??
                  'No offline route could be calculated for the selected stations.'
                }
              />
              {__DEV__ &&
              effectiveError &&
              effectiveError.toLowerCase().includes('unpopulated interchange') ? (
                <Card variant="subtle" style={{ gap: 10 }}>
                  <AppText variant="caption" tone="secondary">
                    Your device holds an older snapshot without populated cross-line
                    interchanges. Sync the latest v1.1.0 dev snapshot from your PC:
                  </AppText>
                  <Button
                    label={
                      syncingSnapshot
                        ? 'Syncing Latest Snapshot...'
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
                </Card>
              ) : null}
            </View>
          ) : (
            <View style={styles.mainContent}>
              <JourneySummary
                durationLabel={activeRoute.durationLabel}
                fareLabel={activeRoute.fareLabel}
                stopsLabel={activeRoute.stopsLabel}
                changesLabel={activeRoute.changesLabel}
                walkDistanceLabel={activeRoute.walkDistanceLabel}
                lineRibbonIds={activeRoute.lineRibbonIds}
                isRecommended={activeRoute.isRecommended}
                recommendationReason={activeRoute.recommendationReason}
                highlightTags={activeRoute.highlightTags}
              />

              <RouteTimeline steps={activeRoute.steps} />

              {/* Destination Exit Gates Quick Card */}
              {!isDevPreviewMode && destinationStationId && destinationGates.length > 0 ? (
                <Card variant="subtle">
                  <View style={styles.gatesHeader}>
                    <View style={styles.gatesTitleRow}>
                      <Ionicons
                        name="exit-outline"
                        size={16}
                        color={theme.colors.accent}
                      />
                      <AppText variant="labelLg" tone="primary">
                        {`Exit Gates · ${activeRoute.destinationLabel}`}
                      </AppText>
                    </View>
                    <Badge label={`${destinationGates.length} GATES`} tone="neutral" />
                  </View>

                  <View style={styles.gatesPreviewList}>
                    {destinationGates.slice(0, 2).map((gate, idx) => (
                      <View key={gate.gateId}>
                        {idx > 0 ? <Divider style={{ marginVertical: 8 }} /> : null}
                        <AppText variant="bodyMedium" tone="primary">
                          {gate.gateName}
                        </AppText>
                        <AppText variant="caption" tone="secondary" numberOfLines={1}>
                          {gate.landmark ?? 'No landmark recorded'}
                        </AppText>
                      </View>
                    ))}
                  </View>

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
                      styles.gateRecommenderCta,
                      {
                        backgroundColor: pressed
                          ? theme.colors.surfaceContainerHigh
                          : theme.colors.accentSoft,
                        borderRadius: theme.radii.md,
                      },
                    ]}
                  >
                    <Ionicons
                      name="compass-outline"
                      size={16}
                      color={theme.colors.accentText}
                    />
                    <AppText
                      variant="caption"
                      style={{
                        color: theme.colors.accentText,
                        fontWeight: '600',
                        flex: 1,
                      }}
                    >
                      Which Gate Should I Exit From?
                    </AppText>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={theme.colors.accentText}
                    />
                  </Pressable>
                </Card>
              ) : null}

              {alternativeRoutes.length > 0 ? (
                <View
                  style={[
                    styles.alternativesSection,
                    { borderTopColor: theme.colors.border },
                  ]}
                >
                  <AppText
                    variant="label"
                    tone="secondary"
                    style={styles.alternativesTitle}
                  >
                    OTHER ROUTES ({alternativeRoutes.length})
                  </AppText>

                  <Card padding="none">
                    <View style={styles.alternativesCardInner}>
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
                    </View>
                  </Card>
                </View>
              ) : null}

              {journeyStarted ? (
                <View
                  style={[
                    styles.journeyFeedback,
                    {
                      backgroundColor: theme.colors.surfaceContainer,
                      borderColor: theme.colors.border,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <AppText variant="caption" tone="secondary">
                    {activeRoute.isDevelopmentSample
                      ? 'Development preview: offline static journey guidance will follow the active SQLite snapshot once installed.'
                      : 'Offline step-by-step guidance active (static schedule & interchange estimates; live train tracking is not claimed).'}
                  </AppText>
                </View>
              ) : null}
            </View>
          )}
        </ScrollView>

        {activeRoute ? (
          <StartJourneyButton
            label={
              activeRoute.isDevelopmentSample
                ? journeyStarted
                  ? 'End Preview'
                  : 'Start Preview'
                : 'Start Live Journey'
            }
            onPress={handleStartJourney}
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
    paddingTop: 16,
    paddingBottom: 16,
    gap: 24,
  },
  headerBlock: {
    gap: 12,
  },
  fareControlsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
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
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mainContent: {
    gap: 24,
  },
  gatesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 10,
  },
  gatesTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  gatesPreviewList: {
    marginBottom: 12,
  },
  gateRecommenderCta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  alternativesSection: {
    borderTopWidth: 1,
    paddingTop: 16,
  },
  alternativesTitle: {
    marginBottom: 10,
  },
  alternativesCardInner: {
    paddingHorizontal: 14,
  },
  journeyFeedback: {
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
});
