import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Vibration,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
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
import { getMetroLineToken, resolveMetroLineTokenId } from '@/constants/metroLines';
import { toSmartSortMode } from '@/features/route-results/routeMapper';
import { useTheme } from '@/hooks/useTheme';
import {
  buildLiveJourneyPlan,
  evaluateGpsJourneyProgress,
  evaluateStopAlerts,
  type GpsTrackingState,
  type LiveJourneyAlert,
  type LiveJourneyPlan,
} from '@/services/journey/liveJourneyTracker';
import {
  evaluateSmartRoutes,
  sortEvaluatedRoutes,
} from '@/services/routing/recommendation';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type { RoutePreferenceId } from '@/types/transit';

function parsePreferenceParam(raw?: string): RoutePreferenceId {
  const upper = (raw ?? '').toUpperCase();
  if (upper === 'FASTEST') return 'fastest';
  // Legacy 'CHEAPEST' links fall back to Smart: DMRC charges the same
  // shortest-path fare whichever route is ridden.
  if (upper === 'FEWEST_CHANGES') return 'fewest_changes';
  if (upper === 'LEAST_WALK') return 'least_walk';
  return 'smart';
}

function getTodayDateAndDayType() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return {
    travelDateIso: `${y}-${m}-${d}`,
    dayType: now.getDay() === 0 ? ('SUNDAY_HOLIDAY' as const) : ('WEEKDAY' as const),
  };
}

export function LiveJourneyView() {
  const { theme } = useTheme();
  const params = useLocalSearchParams<{
    originStationId?: string;
    destinationStationId?: string;
    preference?: string;
    routeId?: string;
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

  const [plan, setPlan] = useState<LiveJourneyPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [gpsEnabled, setGpsEnabled] = useState(true);
  const [gpsState, setGpsState] = useState<GpsTrackingState | 'INITIALIZING'>('INITIALIZING');
  const [gpsPermissionDenied, setGpsPermissionDenied] = useState(false);
  const [nearestGpsHint, setNearestGpsHint] = useState<string | null>(null);

  const [vibrationEnabled, setVibrationEnabled] = useState(true);
  const [alertLeadStops, setAlertLeadStops] = useState<1 | 2>(1);
  const [activeAlert, setActiveAlert] = useState<LiveJourneyAlert | null>(null);

  const currentIndexRef = useRef(0);
  currentIndexRef.current = currentIndex;
  const firedAlertsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!originStationId || !destinationStationId) {
      setPlan(null);
      setError('Origin and destination stations are required for Live Journey Mode.');
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    Promise.all([
      offlineTransitRepository.loadGraphSnapshot(),
      offlineTransitRepository.getFareRules(),
    ])
      .then(([graph, fareRules]) => {
        if (cancelled) return;
        const { travelDateIso, dayType } = getTodayDateAndDayType();
        const evaluated = evaluateSmartRoutes(graph, fareRules, {
          originStationId,
          destinationStationId,
          travelDateIso,
          dayType,
          paymentMethod: 'TOKEN',
          maxAlternatives: 4,
        });
        const sortMode = toSmartSortMode(parsePreferenceParam(params.preference));
        const sorted = sortEvaluatedRoutes(evaluated, sortMode);
        const chosen =
          (params.routeId
            ? sorted.find((opt) => `corridor::${opt.corridorKey}` === params.routeId)
            : undefined) ?? sorted[0];

        if (!chosen) {
          throw new Error('No offline route could be constructed for live tracking.');
        }

        const built = buildLiveJourneyPlan(chosen.route, graph);
        firedAlertsRef.current = new Set();
        setPlan(built);
        setCurrentIndex(0);
        setActiveAlert(null);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setPlan(null);
        setError(
          err instanceof Error ? err.message : 'Unable to start Live Journey Mode.',
        );
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [destinationStationId, originStationId, params.preference, params.routeId]);

  // Foreground GPS-estimated progress watcher (clearly distinguished from live train data)
  useEffect(() => {
    if (!plan || !gpsEnabled) {
      return;
    }

    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;
    setGpsState('INITIALIZING');

    (async () => {
      try {
        const perm = await Location.requestForegroundPermissionsAsync();
        if (cancelled) return;
        if (perm.status !== Location.PermissionStatus.GRANTED) {
          setGpsPermissionDenied(true);
          setGpsEnabled(false);
          return;
        }
        setGpsPermissionDenied(false);

        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 80,
            timeInterval: 5000,
          },
          (loc) => {
            if (cancelled) return;
            const evalRes = evaluateGpsJourneyProgress(plan, currentIndexRef.current, {
              coords: {
                latitude: loc.coords.latitude,
                longitude: loc.coords.longitude,
              },
              accuracyMeters: loc.coords.accuracy ?? null,
            });
            setGpsState(evalRes.trackingState);
            if (evalRes.nearestStationName && evalRes.nearestDistanceMeters !== null) {
              setNearestGpsHint(
                `Nearest stop: ${evalRes.nearestStationName} (${evalRes.nearestDistanceMeters} m)`,
              );
            } else {
              setNearestGpsHint(null);
            }
            if (evalRes.advanced) {
              setCurrentIndex(evalRes.nextIndex);
            }
          },
        );
      } catch {
        if (!cancelled) {
          setGpsState('WEAK_SIGNAL');
        }
      }
    })();

    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [gpsEnabled, plan]);

  // Trigger "Never Miss Your Stop" alerts whenever currentIndex advances
  useEffect(() => {
    if (!plan) return;
    const { newAlerts, updatedFiredKeys } = evaluateStopAlerts(
      plan,
      currentIndex,
      alertLeadStops,
      firedAlertsRef.current,
    );
    firedAlertsRef.current = updatedFiredKeys;
    if (newAlerts.length > 0) {
      setActiveAlert(newAlerts[0]!);
      if (vibrationEnabled) {
        Vibration.vibrate([0, 350, 150, 350]);
      }
    }
  }, [alertLeadStops, currentIndex, plan, vibrationEnabled]);

  const handleEndJourney = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/(tabs)/plan');
    }
  }, []);

  const handleStep = useCallback(
    (delta: -1 | 1) => {
      if (!plan) return;
      setCurrentIndex((prev) =>
        Math.max(0, Math.min(plan.checkpoints.length - 1, prev + delta)),
      );
    },
    [plan],
  );

  const trackingBadge = useMemo(() => {
    if (!gpsEnabled) {
      return {
        label: 'MANUAL STEPPER',
        tone: 'neutral' as const,
        description:
          gpsPermissionDenied
            ? 'GPS permission denied — tap "Passed Next Stop" as you travel underground.'
            : 'Manual mode active — tap "Passed Next Stop" to track stops and trigger alerts.',
      };
    }
    if (gpsState === 'WEAK_SIGNAL') {
      return {
        label: 'WEAK GPS / UNDERGROUND',
        tone: 'neutral' as const,
        description:
          'Weak GPS accuracy (>250 m, typical underground). Tap "Passed Next Stop" manually.',
      };
    }
    if (gpsState === 'OFF_ROUTE') {
      return {
        label: 'OFF CORRIDOR · MANUAL',
        tone: 'neutral' as const,
        description:
          'Your device GPS is >1.5 km from this metro corridor. Use manual step buttons to preview or follow offline.',
      };
    }
    if (gpsState === 'GPS_LOCKED' || gpsState === 'GPS_IN_TRANSIT') {
      return {
        label: 'GPS-ESTIMATED',
        tone: 'accent' as const,
        description:
          'Estimated via on-device GPS proximity — not live DMRC train telemetry.',
      };
    }
    return {
      label: 'LOCATING CORRIDOR...',
      tone: 'neutral' as const,
      description:
        'Acquiring on-device GPS estimate (manual stop stepping works anytime).',
    };
  }, [gpsEnabled, gpsPermissionDenied, gpsState]);

  const currentCp = plan?.checkpoints[currentIndex] ?? null;
  const nextCp =
    plan && currentIndex + 1 < plan.checkpoints.length
      ? plan.checkpoints[currentIndex + 1]!
      : null;
  const upcomingInterchange =
    plan?.checkpoints.find(
      (cp) => cp.index >= currentIndex && cp.role === 'INTERCHANGE' && cp.transfer,
    ) ?? null;

  const totalCheckpoints = plan?.checkpoints.length ?? 0;
  const stopsRemaining = Math.max(0, totalCheckpoints - 1 - currentIndex);
  const progressPct =
    totalCheckpoints > 1
      ? Math.round((currentIndex / (totalCheckpoints - 1)) * 100)
      : 100;
  const remainingMinutes =
    plan && currentCp
      ? Math.max(
          0,
          Math.round((plan.totalDurationSec - currentCp.cumulativeDurationSec) / 60),
        )
      : 0;

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <View style={[styles.frame, { maxWidth: theme.layout.routeResultsMaxWidth }]}>
        {/* Header with __DEV__ gear clearance */}
        <View
          style={[
            styles.headerRow,
            __DEV__ ? styles.devRightClearance : undefined,
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to route results"
            onPress={handleEndJourney}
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
            <Ionicons name="arrow-back" size={18} color={theme.colors.textPrimary} />
          </Pressable>

          <View style={styles.headerText}>
            <AppText variant="label" tone="accent">
              LIVE JOURNEY ASSISTANT
            </AppText>
            <AppText variant="section" tone="primary" numberOfLines={1}>
              {plan
                ? `${plan.originStationName} → ${plan.destinationStationName}`
                : 'Loading journey...'}
            </AppText>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="End live journey"
            onPress={handleEndJourney}
            style={({ pressed }) => [
              styles.endChip,
              {
                backgroundColor: pressed
                  ? theme.colors.surfaceContainerHigh
                  : theme.colors.surfaceContainer,
                borderColor: theme.colors.borderStrong,
                borderRadius: theme.radii.pill,
              },
            ]}
          >
            <AppText variant="caption" tone="primary" style={{ fontWeight: '600' }}>
              End
            </AppText>
          </Pressable>
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
        >
          {loading ? (
            <PlaceholderBanner
              tag="LIVE JOURNEY"
              title="Preparing Station Checkpoints"
              description="Building ordered stops and interchange guidance from your offline snapshot..."
            />
          ) : error || !plan || !currentCp ? (
            <PlaceholderBanner
              tag="LIVE JOURNEY UNAVAILABLE"
              title="Cannot Start Live Guidance"
              description={error ?? 'No active route checkpoints available.'}
            />
          ) : (
            <>
              {/* Active "Never Miss Your Stop" Alert Banner */}
              {activeAlert ? (
                <View
                  style={[
                    styles.alertBanner,
                    {
                      backgroundColor:
                        activeAlert.kind === 'ARRIVED_DESTINATION'
                          ? theme.colors.successSoft
                          : theme.colors.warningSoft,
                      borderColor:
                        activeAlert.kind === 'ARRIVED_DESTINATION'
                          ? theme.colors.statusPositive
                          : theme.colors.statusWarning,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      activeAlert.kind === 'ARRIVED_DESTINATION'
                        ? 'checkmark-circle'
                        : 'notifications'
                    }
                    size={22}
                    color={
                      activeAlert.kind === 'ARRIVED_DESTINATION'
                        ? theme.colors.successText
                        : theme.colors.warningText
                    }
                  />
                  <View style={styles.alertBody}>
                    <AppText
                      variant="labelLg"
                      style={{
                        color:
                          activeAlert.kind === 'ARRIVED_DESTINATION'
                            ? theme.colors.successText
                            : theme.colors.warningText,
                      }}
                    >
                      {activeAlert.title}
                    </AppText>
                    <AppText variant="caption" tone="primary">
                      {activeAlert.message}
                    </AppText>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Dismiss stop alert"
                    onPress={() => setActiveAlert(null)}
                    hitSlop={8}
                  >
                    <Ionicons
                      name="close"
                      size={18}
                      color={theme.colors.textPrimary}
                    />
                  </Pressable>
                </View>
              ) : null}

              {/* Tracking Honesty & Controls Card */}
              <Card variant="subtle" style={styles.trackingCard}>
                <View style={styles.trackingTopRow}>
                  <Badge label={trackingBadge.label} tone={trackingBadge.tone} />
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityState={{ checked: gpsEnabled }}
                    onPress={() => setGpsEnabled((prev) => !prev)}
                    style={[
                      styles.toggleChip,
                      {
                        backgroundColor: gpsEnabled
                          ? theme.colors.accentSoft
                          : theme.colors.surfaceContainer,
                        borderColor: gpsEnabled
                          ? theme.colors.accent
                          : theme.colors.borderStrong,
                        borderRadius: theme.radii.pill,
                      },
                    ]}
                  >
                    <Ionicons
                      name={gpsEnabled ? 'locate' : 'hand-left-outline'}
                      size={13}
                      color={
                        gpsEnabled
                          ? theme.colors.accentText
                          : theme.colors.textSecondary
                      }
                    />
                    <AppText
                      variant="label"
                      style={{
                        color: gpsEnabled
                          ? theme.colors.accentText
                          : theme.colors.textSecondary,
                      }}
                    >
                      {gpsEnabled ? 'GPS: ON' : 'GPS: OFF'}
                    </AppText>
                  </Pressable>
                </View>

                <AppText variant="caption" tone="secondary">
                  {trackingBadge.description}
                </AppText>
                {nearestGpsHint ? (
                  <AppText variant="caption" tone="tertiary">
                    {nearestGpsHint}
                  </AppText>
                ) : null}

                {/* "Never Miss Your Stop" Alert Settings */}
                <View
                  style={[
                    styles.alertSettingsRow,
                    { borderTopColor: theme.colors.border },
                  ]}
                >
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityState={{ checked: vibrationEnabled }}
                    onPress={() => setVibrationEnabled((prev) => !prev)}
                    style={[
                      styles.settingChip,
                      {
                        backgroundColor: vibrationEnabled
                          ? theme.colors.surfaceContainerHigh
                          : theme.colors.surfaceContainer,
                        borderColor: vibrationEnabled
                          ? theme.colors.primaryAction
                          : theme.colors.border,
                        borderRadius: theme.radii.pill,
                      },
                    ]}
                  >
                    <Ionicons
                      name={
                        vibrationEnabled
                          ? 'notifications-outline'
                          : 'notifications-off-outline'
                      }
                      size={13}
                      color={theme.colors.textPrimary}
                    />
                    <AppText variant="label" tone="primary">
                      {vibrationEnabled ? 'Vibrate Alert: ON' : 'Vibrate: OFF'}
                    </AppText>
                  </Pressable>

                  <View style={styles.leadGroup}>
                    {([1, 2] as const).map((stops) => {
                      const active = alertLeadStops === stops;
                      return (
                        <Pressable
                          key={stops}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: active }}
                          onPress={() => setAlertLeadStops(stops)}
                          style={[
                            styles.settingChip,
                            {
                              backgroundColor: active
                                ? theme.colors.surfaceContainerHigh
                                : theme.colors.surfaceContainer,
                              borderColor: active
                                ? theme.colors.primaryAction
                                : theme.colors.border,
                              borderRadius: theme.radii.pill,
                            },
                          ]}
                        >
                          <AppText
                            variant="label"
                            tone={active ? 'primary' : 'secondary'}
                          >
                            {stops === 1 ? '1 stop before' : '2 stops before'}
                          </AppText>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </Card>

              {/* Hero Current Progress Card */}
              <Card
                style={[
                  styles.heroCard,
                  { backgroundColor: theme.colors.surfaceElevated },
                ]}
              >
                <View style={styles.progressHeader}>
                  <AppText variant="label" tone="tertiary" style={styles.tabular}>
                    {`STOP ${currentIndex + 1} OF ${totalCheckpoints} · ${stopsRemaining} REMAINING`}
                  </AppText>
                  <AppText variant="label" tone="accent" style={styles.tabular}>
                    {stopsRemaining === 0 ? 'Arrived' : `~${remainingMinutes} min left`}
                  </AppText>
                </View>

                <View
                  style={[
                    styles.progressTrack,
                    { backgroundColor: theme.colors.surfaceContainerHigh },
                  ]}
                >
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${progressPct}%`,
                        backgroundColor: getMetroLineToken(
                          resolveMetroLineTokenId(currentCp.lineCode, currentCp.lineId),
                        ).color,
                      },
                    ]}
                  />
                </View>

                <View style={styles.currentStationBlock}>
                  <AppText variant="label" tone="tertiary">
                    CURRENT STATION
                  </AppText>
                  <AppText variant="title" tone="primary">
                    {currentCp.stationName}
                  </AppText>
                  <View style={styles.lineRow}>
                    <StationLineBadges
                      lineIds={[currentCp.lineId]}
                      lineCodes={[currentCp.lineCode]}
                      compact
                    />
                    {currentCp.directionLabel ? (
                      <AppText variant="caption" tone="secondary">
                        {currentCp.directionLabel}
                      </AppText>
                    ) : null}
                  </View>
                </View>

                <Divider />

                <View style={styles.nextStationRow}>
                  <AppText variant="caption" tone="tertiary">
                    {nextCp ? 'NEXT UPCOMING STOP' : 'FINAL DESTINATION REACHED'}
                  </AppText>
                  <AppText variant="bodyMedium" tone="primary">
                    {nextCp ? nextCp.stationName : currentCp.stationName}
                  </AppText>
                </View>

                {/* Manual Stop Stepper Buttons (Essential Underground) */}
                <View style={styles.stepperRow}>
                  <Button
                    label="← Prev Stop"
                    variant="secondary"
                    disabled={currentIndex === 0}
                    onPress={() => handleStep(-1)}
                    style={styles.stepperBtn}
                  />
                  <Button
                    label={
                      currentIndex >= totalCheckpoints - 1
                        ? 'At Destination'
                        : 'Passed Next Stop →'
                    }
                    variant="primary"
                    disabled={currentIndex >= totalCheckpoints - 1}
                    onPress={() => handleStep(1)}
                    style={styles.stepperBtn}
                  />
                </View>
              </Card>

              {/* Highlighted Interchange Direction Card */}
              {upcomingInterchange && upcomingInterchange.transfer ? (
                <Card
                  style={[
                    styles.interchangeCard,
                    {
                      borderColor: theme.colors.accent,
                      backgroundColor: theme.colors.accentSoft,
                    },
                  ]}
                >
                  <View style={styles.interchangeHeader}>
                    <Ionicons
                      name="swap-horizontal"
                      size={18}
                      color={theme.colors.accentText}
                    />
                    <AppText
                      variant="labelLg"
                      style={{ color: theme.colors.accentText, flex: 1 }}
                    >
                      {upcomingInterchange.index === currentIndex
                        ? `Change Line Now at ${upcomingInterchange.stationName}`
                        : `Upcoming Interchange · ${upcomingInterchange.stationName} (${
                            upcomingInterchange.index - currentIndex
                          } stop${upcomingInterchange.index - currentIndex === 1 ? '' : 's'})`}
                    </AppText>
                  </View>

                  <View style={styles.lineRow}>
                    <StationLineBadges
                      lineIds={[upcomingInterchange.transfer.toLineId]}
                      lineCodes={[upcomingInterchange.transfer.toLineCode]}
                      compact
                    />
                    <AppText variant="caption" tone="primary" style={{ flex: 1 }}>
                      {`${upcomingInterchange.transfer.toDirectionLabel} · ~${Math.max(
                        1,
                        Math.round(upcomingInterchange.transfer.walkDurationSec / 60),
                      )} min (${Math.round(upcomingInterchange.transfer.walkDistanceM)} m)`}
                    </AppText>
                  </View>

                  {upcomingInterchange.transfer.requiresNewTicket ? (
                    <AppText variant="caption" tone="primary" style={{ fontWeight: '600' }}>
                      Separate ticket / unpaid AFC gate transfer required here.
                    </AppText>
                  ) : null}
                </Card>
              ) : null}

              {/* Exit Gate Handoff CTA when near or at destination */}
              {destinationStationId && stopsRemaining <= 2 ? (
                <Button
                  label={`Which Gate Should I Exit From at ${plan.destinationStationName}?`}
                  variant="secondary"
                  fullWidth
                  onPress={() =>
                    router.push({
                      pathname: '/station-details',
                      params: {
                        stationId: destinationStationId,
                        focusGate: '1',
                      },
                    })
                  }
                />
              ) : null}

              {/* Ordered Journey Spine */}
              <View>
                <AppText
                  variant="label"
                  tone="tertiary"
                  style={{ marginBottom: 8 }}
                >
                  {`JOURNEY CHECKPOINTS (${totalCheckpoints})`}
                </AppText>
                <Card padding="none">
                  {plan.checkpoints.map((cp, idx) => {
                    const isPassed = cp.index < currentIndex;
                    const isCurrent = cp.index === currentIndex;
                    const lineColor = getMetroLineToken(
                      resolveMetroLineTokenId(cp.lineCode, cp.lineId),
                    ).color;

                    return (
                      <Pressable
                        key={`${cp.stationId}-${cp.index}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Jump to checkpoint ${cp.stationName}`}
                        onPress={() => setCurrentIndex(cp.index)}
                        style={({ pressed }) => [
                          styles.cpRow,
                          {
                            borderTopWidth: idx > 0 ? StyleSheet.hairlineWidth : 0,
                            borderTopColor: theme.colors.border,
                            backgroundColor: isCurrent
                              ? theme.colors.accentSoft
                              : pressed
                                ? theme.colors.surfacePressed
                                : 'transparent',
                            opacity: isPassed ? 0.58 : 1,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.cpDot,
                            {
                              borderColor: lineColor,
                              backgroundColor: isCurrent
                                ? lineColor
                                : isPassed
                                  ? lineColor
                                  : theme.colors.surface,
                            },
                          ]}
                        />
                        <View style={styles.cpBody}>
                          <AppText
                            variant="bodyMedium"
                            tone={isCurrent ? 'accent' : 'primary'}
                            numberOfLines={1}
                          >
                            {cp.stationName}
                          </AppText>
                          {cp.role === 'INTERCHANGE' && cp.transfer ? (
                            <AppText variant="caption" tone="accent">
                              {`Transfer to ${cp.transfer.toLineCode} Line`}
                            </AppText>
                          ) : cp.role === 'ORIGIN' ? (
                            <AppText variant="caption" tone="tertiary">
                              Board here
                            </AppText>
                          ) : cp.role === 'DESTINATION' ? (
                            <AppText variant="caption" tone="tertiary">
                              Final destination
                            </AppText>
                          ) : null}
                        </View>
                        <AppText variant="caption" tone="tertiary" style={styles.tabular}>
                          {`+${Math.round(cp.cumulativeDurationSec / 60)}m`}
                        </AppText>
                      </Pressable>
                    );
                  })}
                </Card>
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
    gap: 10,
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
  headerText: {
    flex: 1,
    gap: 2,
  },
  endChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderWidth: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 6,
    paddingBottom: 32,
    gap: 16,
  },
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderWidth: 1.5,
    padding: 14,
  },
  alertBody: {
    flex: 1,
    gap: 3,
  },
  trackingCard: {
    gap: 8,
  },
  trackingTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  toggleChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
  },
  alertSettingsRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    marginTop: 2,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  settingChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderWidth: 1,
  },
  leadGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  heroCard: {
    gap: 14,
  },
  progressHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: 6,
    borderRadius: 3,
  },
  currentStationBlock: {
    gap: 4,
  },
  lineRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  nextStationRow: {
    gap: 3,
  },
  stepperRow: {
    flexDirection: 'row',
    gap: 10,
  },
  stepperBtn: {
    flex: 1,
  },
  interchangeCard: {
    borderWidth: 1.5,
    gap: 8,
  },
  interchangeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    gap: 12,
  },
  cpDot: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
    borderWidth: 2.5,
  },
  cpBody: {
    flex: 1,
    gap: 2,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
