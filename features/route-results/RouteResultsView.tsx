import { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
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
import { AppText, PlaceholderBanner } from '@/components/ui';
import {
  DEV_PREFERENCE_DEFAULT_ROUTE_ID,
  DEV_SAMPLE_ROUTES,
  ROUTE_PREFERENCE_OPTIONS,
} from '@/features/route-results/devRouteFixtures';
import {
  mapRouteResultToViewModel,
  toEnginePreference,
} from '@/features/route-results/routeMapper';
import { useTheme } from '@/hooks/useTheme';
import { calculateRouteFare } from '@/services/fares/engine';
import { findRoutesWithAlternatives } from '@/services/routing/alternatives';
import type { RouteResult } from '@/services/routing/types';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  DayType,
  FareRuleRecord,
  OfflineTransitGraph,
  PaymentMethod,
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

interface OfflineRouteComputationState {
  readonly graph: OfflineTransitGraph;
  readonly fareRules: readonly FareRuleRecord[];
  readonly routes: readonly RouteResult[];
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
  if (upper === 'FEWEST_CHANGES') return 'fewest_changes';
  if (upper === 'LEAST_WALK') return 'least_walk';
  return 'fastest';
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
    DEV_PREFERENCE_DEFAULT_ROUTE_ID.fastest,
  );
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('TOKEN');
  const [dayType, setDayType] = useState<DayType>(
    () => getTodayIsoAndDayType().dayType,
  );
  const [journeyStarted, setJourneyStarted] = useState(false);
  const [isBookmarked, setIsBookmarked] = useState(false);

  const [offlineComputation, setOfflineComputation] =
    useState<OfflineRouteComputationState | null>(null);
  const [offlineLoading, setOfflineLoading] = useState<boolean>(false);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const [resolvedOriginName, setResolvedOriginName] = useState<string | null>(null);
  const [resolvedDestinationName, setResolvedDestinationName] = useState<string | null>(null);

  useEffect(() => {
    if (isDevPreviewMode || !originStationId || !destinationStationId) {
      setResolvedOriginName(null);
      setResolvedDestinationName(null);
      return;
    }

    let cancelled = false;
    Promise.all([
      offlineTransitRepository.getStationById(originStationId),
      offlineTransitRepository.getStationById(destinationStationId),
    ])
      .then(([originRec, destRec]) => {
        if (cancelled) return;
        setResolvedOriginName(originRec?.stationName ?? null);
        setResolvedDestinationName(destRec?.stationName ?? null);
      })
      .catch(() => {
        if (cancelled) return;
        setResolvedOriginName(null);
        setResolvedDestinationName(null);
      });

    return () => {
      cancelled = true;
    };
  }, [destinationStationId, isDevPreviewMode, originStationId]);

  useEffect(() => {
    if (isDevPreviewMode) {
      setOfflineLoading(false);
      setOfflineError(null);
      return;
    }

    if (!originStationId || !destinationStationId) {
      setOfflineComputation(null);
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
        const searchResponse = findRoutesWithAlternatives(graph, {
          originStationId,
          destinationStationId,
          preference: toEnginePreference(selectedPreference),
          maxAlternatives: 3,
        });

        const { travelDateIso } = getTodayIsoAndDayType();
        const allResults = [
          searchResponse.primaryRoute,
          ...searchResponse.alternatives,
        ];

        setOfflineComputation({
          graph,
          fareRules,
          routes: allResults,
          travelDateIso,
        });
        if (allResults[0]) {
          setSelectedRouteId(
            `offline-route-0-${allResults[0].preference}`,
          );
        }
        setOfflineLoading(false);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const message =
          error instanceof Error
            ? error.message
            : 'Unable to compute offline route from the active snapshot.';
        setOfflineComputation(null);
        setOfflineError(message);
        setOfflineLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [destinationStationId, isDevPreviewMode, originStationId, selectedPreference]);

  const offlineRoutes = useMemo<RouteOptionViewModel[]>(() => {
    if (!offlineComputation) return [];
    const { graph, fareRules, routes, travelDateIso } = offlineComputation;
    return routes.map((route, idx) => {
      const fare = calculateRouteFare(fareRules, {
        route,
        travelDateIso,
        dayType,
        paymentMethod,
      });
      return mapRouteResultToViewModel(route, fare, graph, idx);
    });
  }, [dayType, offlineComputation, paymentMethod]);

  const routeList: readonly RouteOptionViewModel[] = isDevPreviewMode
    ? DEV_SAMPLE_ROUTES
    : offlineRoutes;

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
    }
    setJourneyStarted(false);
  };

  const handleSelectAlternative = (routeId: string) => {
    setSelectedRouteId(routeId);
    setJourneyStarted(false);
  };

  const handleStartJourney = () => {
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

            {!isDevPreviewMode && offlineComputation !== null ? (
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
              </View>
            ) : null}
          </View>

          {offlineLoading ? (
            <PlaceholderBanner
              tag="OFFLINE ROUTING"
              title="Calculating Offline Route"
              description="Evaluating routes and fares from the local SQLite snapshot..."
            />
          ) : offlineError || !activeRoute ? (
            <PlaceholderBanner
              tag="ROUTE UNAVAILABLE"
              title="No Route Available"
              description={
                offlineError ??
                'No offline route could be calculated for the selected stations.'
              }
            />
          ) : (
            <View style={styles.mainContent}>
              <JourneySummary
                durationLabel={activeRoute.durationLabel}
                fareLabel={activeRoute.fareLabel}
                stopsLabel={activeRoute.stopsLabel}
                changesLabel={activeRoute.changesLabel}
              />

              <RouteTimeline steps={activeRoute.steps} />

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
                    Other routes
                  </AppText>

                  <View>
                    {alternativeRoutes.map((route, index) => (
                      <AlternativeRouteCard
                        key={route.id}
                        durationLabel={route.durationLabel}
                        fareLabel={route.fareLabel}
                        descriptor={route.alternativeSummaryDescriptor}
                        showTopDivider={index > 0}
                        onPress={() => handleSelectAlternative(route.id)}
                      />
                    ))}
                  </View>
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
              journeyStarted
                ? activeRoute.isDevelopmentSample
                  ? 'End Preview'
                  : 'End Guidance'
                : 'Start Journey'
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
    gap: 32,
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
    gap: 32,
  },
  alternativesSection: {
    borderTopWidth: 1,
    paddingTop: 16,
  },
  alternativesTitle: {
    marginBottom: 8,
  },
  journeyFeedback: {
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
});
