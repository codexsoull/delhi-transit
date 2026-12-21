import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Linking,
  Pressable,
  StyleSheet,
  Vibration,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AmbientBackdrop,
  AppText,
  Button,
  Divider,
  GlassSurface,
  PlaceholderBanner,
  StationLineBadges,
} from '@/components/ui';
import {
  getMetroLineColor,
  getMetroLineToken,
  resolveMetroLineTokenId,
} from '@/constants/metroLines';
import { toSmartSortMode } from '@/features/route-results/routeMapper';
import { useTheme } from '@/hooks/useTheme';
import { resolveDefaultDayType } from '@/services/fares/engine';
import {
  clearActiveTrip,
  setActiveTrip,
} from '@/services/journey/activeTripStore';
import { selectionTick } from '@/utils/haptics';
import {
  buildLiveJourneyPlan,
  deriveLiveGpsStatusPill,
  evaluateGpsJourneyProgress,
  evaluateStopAlerts,
  evaluateTunnelFallbackProgress,
  MAX_ACCEPTABLE_GPS_ACCURACY_M,
  type GpsTrackingState,
  type LiveJourneyAlert,
  type LiveJourneyPlan,
  type StopProgressionPhase,
} from '@/services/journey/liveJourneyTracker';
import {
  evaluateSmartRoutes,
  sortEvaluatedRoutes,
} from '@/services/routing/recommendation';
import { formatDistance } from '@/services/location/nearbyStations';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import { resolveLiveAmbientCorridors } from '@/theme/ambientLighting';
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
  const travelDateIso = `${y}-${m}-${d}`;
  return {
    travelDateIso,
    dayType: resolveDefaultDayType(travelDateIso),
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
  const [locationServicesOff, setLocationServicesOff] = useState(false);
  const [approximateLocation, setApproximateLocation] = useState(false);
  const [gpsAccuracyMeters, setGpsAccuracyMeters] = useState<number | null>(null);
  const [progressionPhase, setProgressionPhase] =
    useState<StopProgressionPhase>('EN_ROUTE');
  const [approachingStationName, setApproachingStationName] = useState<string | null>(
    null,
  );
  const [isTunnelFallbackActive, setIsTunnelFallbackActive] = useState(false);
  const [nearestGpsHint, setNearestGpsHint] = useState<string | null>(null);

  const [vibrationEnabled, setVibrationEnabled] = useState(true);
  const [alertLeadStops, setAlertLeadStops] = useState<1 | 2>(1);
  const [activeAlert, setActiveAlert] = useState<LiveJourneyAlert | null>(null);

  const currentIndexRef = useRef(0);
  currentIndexRef.current = currentIndex;
  const firedAlertsRef = useRef<Set<string>>(new Set());
  const lastValidFixAtRef = useRef<number>(Date.now());
  const tunnelAnchorIndexRef = useRef<number>(0);
  const coarseReadingsCountRef = useRef<number>(0);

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
      offlineTransitRepository.listAllStationPlatforms(),
    ])
      .then(([graph, fareRules, platforms]) => {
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

        const built = buildLiveJourneyPlan(chosen.route, graph, platforms);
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

  // Foreground high-accuracy GPS watcher with 20s tunnel fallback & coarse detection
  useEffect(() => {
    if (!plan || !gpsEnabled) {
      setIsTunnelFallbackActive(false);
      return;
    }

    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;
    let tunnelTimer: ReturnType<typeof setInterval> | null = null;
    setGpsState('INITIALIZING');
    setLocationServicesOff(false);
    setApproximateLocation(false);
    setGpsAccuracyMeters(null);
    setProgressionPhase('EN_ROUTE');
    setApproachingStationName(null);
    setIsTunnelFallbackActive(false);
    lastValidFixAtRef.current = Date.now();
    tunnelAnchorIndexRef.current = currentIndexRef.current;
    coarseReadingsCountRef.current = 0;

    (async () => {
      try {
        const servicesEnabled = await Location.hasServicesEnabledAsync();
        if (cancelled) return;
        if (!servicesEnabled) {
          setLocationServicesOff(true);
          setGpsState('WEAK_SIGNAL');
          return;
        }

        const perm = await Location.requestForegroundPermissionsAsync();
        if (cancelled) return;
        if (perm.status !== Location.PermissionStatus.GRANTED) {
          setGpsPermissionDenied(true);
          setGpsEnabled(false);
          return;
        }
        setGpsPermissionDenied(false);

        const androidAccuracy = (
          perm as { readonly android?: { readonly accuracy?: string } }
        ).android?.accuracy;
        if (androidAccuracy === 'coarse') {
          setApproximateLocation(true);
        }

        tunnelTimer = setInterval(() => {
          if (cancelled) return;
          const elapsed = Date.now() - lastValidFixAtRef.current;
          const fb = evaluateTunnelFallbackProgress(
            plan,
            tunnelAnchorIndexRef.current,
            elapsed,
          );
          setIsTunnelFallbackActive(fb.isTunnelFallbackActive);
          if (
            fb.isTunnelFallbackActive &&
            fb.estimatedIndex > currentIndexRef.current
          ) {
            setCurrentIndex(fb.estimatedIndex);
          }
        }, 2000);

        subscription = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.High,
            distanceInterval: 25,
            timeInterval: 3000,
          },
          (loc) => {
            if (cancelled) return;
            const rawAcc = loc.coords.accuracy ?? null;
            const evalRes = evaluateGpsJourneyProgress(plan, currentIndexRef.current, {
              coords: {
                latitude: loc.coords.latitude,
                longitude: loc.coords.longitude,
              },
              accuracyMeters: rawAcc,
            });

            setGpsAccuracyMeters(evalRes.accuracyMeters);
            setGpsState(evalRes.trackingState);
            setProgressionPhase(evalRes.progressionPhase);
            setApproachingStationName(evalRes.approachingStationName);

            if (evalRes.isApproximateLocation) {
              coarseReadingsCountRef.current += 1;
              if (coarseReadingsCountRef.current >= 2) {
                setApproximateLocation(true);
              }
            }

            if (
              evalRes.accuracyMeters !== null &&
              evalRes.accuracyMeters <= MAX_ACCEPTABLE_GPS_ACCURACY_M
            ) {
              coarseReadingsCountRef.current = 0;
              setApproximateLocation(false);
              lastValidFixAtRef.current = Date.now();
              setIsTunnelFallbackActive(false);
              const targetIdx = evalRes.advanced
                ? evalRes.nextIndex
                : currentIndexRef.current;
              tunnelAnchorIndexRef.current = targetIdx;
            }

            if (evalRes.nearestStationName && evalRes.nearestDistanceMeters !== null) {
              setNearestGpsHint(
                `Nearest stop: ${evalRes.nearestStationName} (${formatDistance(evalRes.nearestDistanceMeters)})`,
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
      if (tunnelTimer) clearInterval(tunnelTimer);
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

  // Publish active trip state for the floating glass pill when minimized
  useEffect(() => {
    if (!plan || !originStationId || !destinationStationId) {
      return;
    }
    const remaining = Math.max(0, plan.checkpoints.length - 1 - currentIndex);
    if (remaining === 0) {
      clearActiveTrip();
      return;
    }
    const cp = plan.checkpoints[currentIndex];
    const next = plan.checkpoints[currentIndex + 1];
    if (!cp || !next) return;
    setActiveTrip({
      originStationId,
      destinationStationId,
      preference: params.preference ?? 'SMART',
      routeId: params.routeId,
      nextStopName: next.stationName,
      remainingStops: remaining,
      lineColor: getMetroLineColor(
        resolveMetroLineTokenId(cp.lineCode, cp.lineId),
        theme.mode,
      ),
    });
  }, [
    currentIndex,
    destinationStationId,
    originStationId,
    params.preference,
    params.routeId,
    plan,
    theme.mode,
  ]);

  const handleMinimizeJourney = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, []);

  const handleEndJourney = useCallback(() => {
    clearActiveTrip();
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  }, []);

  const handleStep = useCallback(
    (delta: -1 | 1) => {
      if (!plan) return;
      selectionTick();
      setCurrentIndex((prev) => {
        const nextIdx = Math.max(
          0,
          Math.min(plan.checkpoints.length - 1, prev + delta),
        );
        lastValidFixAtRef.current = Date.now();
        tunnelAnchorIndexRef.current = nextIdx;
        setProgressionPhase('EN_ROUTE');
        setApproachingStationName(null);
        return nextIdx;
      });
    },
    [plan],
  );

  const gpsStatusPill = useMemo(
    () =>
      deriveLiveGpsStatusPill({
        locationServicesOff,
        permissionDenied: gpsPermissionDenied,
        isApproximateLocation: approximateLocation,
        gpsEnabled,
        trackingState: gpsState,
        accuracyMeters: gpsAccuracyMeters,
        isTunnelFallbackActive,
      }),
    [
      approximateLocation,
      gpsAccuracyMeters,
      gpsEnabled,
      gpsPermissionDenied,
      gpsState,
      isTunnelFallbackActive,
      locationServicesOff,
    ],
  );

  const provenanceSubtitle = useMemo(() => {
    if (locationServicesOff || gpsPermissionDenied) {
      return 'Estimated progress · Schedule (location off)';
    }
    if (!gpsEnabled) {
      return 'Estimated progress · Schedule';
    }
    if (isTunnelFallbackActive || gpsState === 'WEAK_SIGNAL') {
      return 'Estimated progress · Tunnel / Weak GPS fallback';
    }
    if (gpsState === 'OFF_ROUTE') {
      return 'Estimated progress · Schedule (away from corridor)';
    }
    if (gpsState === 'GPS_LOCKED' || gpsState === 'GPS_IN_TRANSIT') {
      return 'Estimated progress · High-accuracy GPS';
    }
    return 'Estimated progress · Locating';
  }, [
    gpsEnabled,
    gpsPermissionDenied,
    gpsState,
    isTunnelFallbackActive,
    locationServicesOff,
  ]);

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

  const scrollY = useRef(new Animated.Value(0)).current;
  const liveAmbientColors = useMemo(() => {
    if (!plan) {
      return [theme.colors.brandAccent];
    }
    const corridors = resolveLiveAmbientCorridors(plan.checkpoints, currentIndex);
    const colors = corridors.map((c) =>
      getMetroLineColor(resolveMetroLineTokenId(c.lineCode, c.lineId), theme.mode),
    );
    return colors.length > 0 ? colors : [theme.colors.brandAccent];
  }, [currentIndex, plan, theme.colors.brandAccent, theme.mode]);

  return (
    <SafeAreaView
      edges={['top', 'left', 'right', 'bottom']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <AmbientBackdrop colors={liveAmbientColors} breathing scrollY={scrollY} />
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
            accessibilityLabel="Minimize live guidance"
            onPress={handleMinimizeJourney}
            hitSlop={6}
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
            <Ionicons name="arrow-back" size={18} color={theme.colors.textPrimary} />
          </Pressable>

          <View style={styles.headerText}>
            <AppText variant="section" tone="primary" numberOfLines={1}>
              {plan
                ? `${plan.originStationName} → ${plan.destinationStationName}`
                : 'Loading journey...'}
            </AppText>
            <AppText variant="caption" tone="secondary" numberOfLines={1}>
              {provenanceSubtitle}
            </AppText>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="End live guidance"
            onPress={handleEndJourney}
            style={({ pressed }) => [
              styles.endChip,
              {
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceElevated,
                borderColor: theme.colors.hairline,
                borderRadius: theme.radii.pill,
              },
            ]}
          >
            <AppText variant="caption" tone="primary" style={{ fontWeight: '600' }}>
              End
            </AppText>
          </Pressable>
        </View>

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
          {loading ? (
            <PlaceholderBanner
              tag="LIVE GUIDANCE"
              title="Preparing Stops"
              description="Building ordered stations and transfer guidance..."
            />
          ) : error || !plan || !currentCp ? (
            <PlaceholderBanner
              tag="UNAVAILABLE"
              title="Cannot Start Live Guidance"
              description={error ?? 'No route checkpoints available.'}
            />
          ) : (
            <>
              {/* Active Stop Alert Banner (semantic colors reserved strictly for alerts) */}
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
                    size={20}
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

              {/* Calm Tracking & Alert Controls Surface */}
              <View
                style={[
                  styles.controlsSurface,
                  {
                    backgroundColor: theme.colors.surfaceElevated,
                    borderRadius: theme.radii.md,
                  },
                ]}
              >
                <View style={styles.controlsChipsRow}>
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityState={{ checked: gpsEnabled }}
                    onPress={() => setGpsEnabled((prev) => !prev)}
                    style={[
                      styles.settingChip,
                      {
                        backgroundColor: gpsEnabled
                          ? theme.colors.primaryActionBg
                          : theme.colors.surface,
                        borderColor: gpsEnabled
                          ? 'transparent'
                          : theme.colors.hairline,
                        borderRadius: theme.radii.pill,
                      },
                    ]}
                  >
                    <Ionicons
                      name={gpsEnabled ? 'locate' : 'hand-left-outline'}
                      size={13}
                      color={
                        gpsEnabled
                          ? theme.colors.primaryActionText
                          : theme.colors.textSecondary
                      }
                    />
                    <AppText
                      variant="caption"
                      style={{
                        color: gpsEnabled
                          ? theme.colors.primaryActionText
                          : theme.colors.textSecondary,
                        fontWeight: '600',
                      }}
                    >
                      {gpsEnabled ? 'GPS on' : 'GPS off'}
                    </AppText>
                  </Pressable>

                  <Pressable
                    accessibilityRole="switch"
                    accessibilityState={{ checked: vibrationEnabled }}
                    onPress={() => setVibrationEnabled((prev) => !prev)}
                    style={[
                      styles.settingChip,
                      {
                        backgroundColor: vibrationEnabled
                          ? theme.colors.primaryActionBg
                          : theme.colors.surface,
                        borderColor: vibrationEnabled
                          ? 'transparent'
                          : theme.colors.hairline,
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
                      color={
                        vibrationEnabled
                          ? theme.colors.primaryActionText
                          : theme.colors.textSecondary
                      }
                    />
                    <AppText
                      variant="caption"
                      style={{
                        color: vibrationEnabled
                          ? theme.colors.primaryActionText
                          : theme.colors.textSecondary,
                        fontWeight: '600',
                      }}
                    >
                      {vibrationEnabled ? 'Vibrate on' : 'Vibrate off'}
                    </AppText>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Toggle stop alert lead time. Currently ${alertLeadStops} stop${alertLeadStops === 1 ? '' : 's'}`}
                    onPress={() =>
                      setAlertLeadStops((prev) => (prev === 1 ? 2 : 1))
                    }
                    style={[
                      styles.settingChip,
                      {
                        backgroundColor: theme.colors.surface,
                        borderColor: theme.colors.borderStrong,
                        borderRadius: theme.radii.pill,
                      },
                    ]}
                  >
                    <AppText variant="caption" tone="primary" tabular>
                      {`Alert: ${alertLeadStops} stop${alertLeadStops === 1 ? '' : 's'}`}
                    </AppText>
                  </Pressable>
                </View>

                {nearestGpsHint ? (
                  <AppText variant="caption" tone="tertiary" tabular>
                    {nearestGpsHint}
                  </AppText>
                ) : null}

                {/* Live GPS Diagnostic Status Pill */}
                <View style={styles.gpsStatusRow}>
                  <View
                    style={[
                      styles.gpsStatusPill,
                      {
                        backgroundColor:
                          gpsStatusPill.tone === 'green'
                            ? theme.colors.successSoft
                            : gpsStatusPill.tone === 'red'
                              ? theme.colors.dangerSoft
                              : theme.colors.warningSoft,
                        borderRadius: theme.radii.pill,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.gpsDot,
                        {
                          backgroundColor:
                            gpsStatusPill.tone === 'green'
                              ? theme.colors.statusPositive
                              : gpsStatusPill.tone === 'red'
                                ? theme.colors.danger
                                : theme.colors.statusWarning,
                        },
                      ]}
                    />
                    <AppText
                      variant="caption"
                      tabular
                      style={{
                        color:
                          gpsStatusPill.tone === 'green'
                            ? theme.colors.successText
                            : gpsStatusPill.tone === 'red'
                              ? theme.colors.danger
                              : theme.colors.warningText,
                        fontWeight: '600',
                      }}
                    >
                      {gpsStatusPill.label}
                    </AppText>
                  </View>

                  {gpsStatusPill.showSettingsAction ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Open device location settings"
                      onPress={() => Linking.openSettings().catch(() => undefined)}
                      hitSlop={6}
                      style={[
                        styles.settingsActionChip,
                        {
                          backgroundColor: theme.colors.surface,
                          borderColor: theme.colors.borderStrong,
                          borderRadius: theme.radii.pill,
                        },
                      ]}
                    >
                      <AppText variant="caption" tone="primary" style={{ fontWeight: '600' }}>
                        Open Settings
                      </AppText>
                    </Pressable>
                  ) : null}
                </View>
              </View>

              {/* Hero Current Progress Card */}
              <GlassSurface
                disableAndroidBlur
                borderRadius={theme.radii.lg}
                accentColors={liveAmbientColors}
                contentStyle={styles.heroCard}
              >
                <View style={styles.progressHeader}>
                  <AppText variant="caption" tone="secondary" tabular>
                    {`Stop ${currentIndex + 1} of ${totalCheckpoints} · ${stopsRemaining} remaining`}
                  </AppText>
                  <AppText variant="labelLg" tone="primary" tabular>
                    {stopsRemaining === 0 ? 'Arrived' : `~${remainingMinutes} min`}
                  </AppText>
                </View>

                <View
                  style={[
                    styles.progressTrack,
                    { backgroundColor: theme.colors.surfaceElevated },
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
                    {currentCp.platformLabel || currentCp.directionLabel ? (
                      <AppText variant="caption" tone="secondary" tabular>
                        {[currentCp.platformLabel, currentCp.directionLabel]
                          .filter(Boolean)
                          .join(' · ')}
                      </AppText>
                    ) : null}
                  </View>
                </View>

                <Divider />

                <View style={styles.nextStationRow}>
                  <AppText variant="label" tone="tertiary">
                    {progressionPhase === 'APPROACHING' && approachingStationName
                      ? 'APPROACHING'
                      : nextCp
                        ? 'NEXT STOP'
                        : 'DESTINATION REACHED'}
                  </AppText>
                  <AppText variant="bodyMedium" tone="primary">
                    {progressionPhase === 'APPROACHING' && approachingStationName
                      ? `Approaching ${approachingStationName}`
                      : nextCp
                        ? nextCp.stationName
                        : currentCp.stationName}
                  </AppText>
                </View>

                {/* Manual Underground Resync Stepper */}
                <View style={styles.stepperRow}>
                  <Button
                    label="Prev"
                    variant="secondary"
                    disabled={currentIndex === 0}
                    onPress={() => handleStep(-1)}
                    style={styles.prevBtn}
                  />
                  <Button
                    label={nextCp ? `I'm at ${nextCp.stationName}` : 'At destination'}
                    variant="primary"
                    disabled={currentIndex >= totalCheckpoints - 1}
                    onPress={() => handleStep(1)}
                    style={styles.nextBtn}
                  />
                </View>
              </GlassSurface>

              {/* Single-Surface Upcoming Interchange Notice */}
              {upcomingInterchange && upcomingInterchange.transfer ? (
                <View
                  style={[
                    styles.interchangeNotice,
                    {
                      backgroundColor: theme.colors.surfaceElevated,
                      borderColor: theme.colors.hairline,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                >
                  <View style={styles.interchangeHeader}>
                    <Ionicons
                      name="swap-horizontal"
                      size={17}
                      color={theme.colors.textPrimary}
                    />
                    <AppText variant="labelLg" tone="primary" style={{ flex: 1 }}>
                      {upcomingInterchange.index === currentIndex
                        ? `Change at ${upcomingInterchange.stationName}${
                            upcomingInterchange.transfer.toPlatformLabel
                              ? ` → ${upcomingInterchange.transfer.toPlatformLabel}`
                              : ''
                          }`
                        : `Interchange at ${upcomingInterchange.stationName} · ${
                            upcomingInterchange.index - currentIndex
                          } stop${upcomingInterchange.index - currentIndex === 1 ? '' : 's'}${
                            upcomingInterchange.transfer.toPlatformLabel
                              ? ` → ${upcomingInterchange.transfer.toPlatformLabel}`
                              : ''
                          }`}
                    </AppText>
                  </View>

                  <View style={styles.lineRow}>
                    <StationLineBadges
                      lineIds={[upcomingInterchange.transfer.toLineId]}
                      lineCodes={[upcomingInterchange.transfer.toLineCode]}
                      compact
                    />
                    <AppText variant="caption" tone="secondary" tabular style={{ flex: 1 }}>
                      {`${
                        upcomingInterchange.transfer.toPlatformLabel
                          ? `${upcomingInterchange.transfer.toPlatformLabel} · `
                          : ''
                      }${upcomingInterchange.transfer.toDirectionLabel} · ~${Math.max(
                        1,
                        Math.round(upcomingInterchange.transfer.walkDurationSec / 60),
                      )} min (${Math.round(upcomingInterchange.transfer.walkDistanceM)} m)`}
                    </AppText>
                  </View>

                  {upcomingInterchange.transfer.requiresNewTicket ? (
                    <AppText variant="caption" tone="warning">
                      Separate ticket required at transfer gate.
                    </AppText>
                  ) : null}
                </View>
              ) : null}

              {/* Exit Gate CTA near destination */}
              {destinationStationId && stopsRemaining <= 2 ? (
                <Button
                  label={`Exit gates at ${plan.destinationStationName}`}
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

              {/* Flat Hairline Ordered Journey Stops */}
              <View>
                <AppText
                  variant="label"
                  tone="tertiary"
                  style={{ marginBottom: 8 }}
                >
                  ROUTE STOPS
                </AppText>
                <Divider />
                {plan.checkpoints.map((cp) => {
                  const isPassed = cp.index < currentIndex;
                  const isCurrent = cp.index === currentIndex;
                  const lineColor = getMetroLineToken(
                    resolveMetroLineTokenId(cp.lineCode, cp.lineId),
                  ).color;

                  return (
                    <View key={`${cp.stationId}-${cp.index}`}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Jump to ${cp.stationName}`}
                        onPress={() => setCurrentIndex(cp.index)}
                        style={({ pressed }) => [
                          styles.cpRow,
                          {
                            backgroundColor: isCurrent
                              ? theme.colors.surfaceElevated
                              : pressed
                                ? theme.colors.surfacePressed
                                : 'transparent',
                            opacity: isPassed ? 0.52 : 1,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.cpDot,
                            {
                              borderColor: lineColor,
                              backgroundColor: isCurrent || isPassed
                                ? lineColor
                                : theme.colors.background,
                            },
                          ]}
                        />
                        <View style={styles.cpBody}>
                          <AppText
                            variant="bodyMedium"
                            tone="primary"
                            style={{ fontWeight: isCurrent ? '600' : '500' }}
                            numberOfLines={1}
                          >
                            {cp.stationName}
                          </AppText>
                          {cp.role === 'INTERCHANGE' && cp.transfer ? (
                            <AppText variant="caption" tone="secondary">
                              {`Transfer to ${cp.transfer.toLineCode}`}
                            </AppText>
                          ) : cp.role === 'ORIGIN' ? (
                            <AppText variant="caption" tone="tertiary">
                              Origin
                            </AppText>
                          ) : cp.role === 'DESTINATION' ? (
                            <AppText variant="caption" tone="tertiary">
                              Destination
                            </AppText>
                          ) : null}
                        </View>
                        <AppText variant="caption" tone="tertiary" tabular>
                          {`+${Math.round(cp.cumulativeDurationSec / 60)}m`}
                        </AppText>
                      </Pressable>
                      <Divider />
                    </View>
                  );
                })}
              </View>
            </>
          )}
        </Animated.ScrollView>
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
    paddingTop: 12,
    paddingBottom: 10,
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
    flexShrink: 0,
  },
  headerText: {
    flex: 1,
    gap: 1,
  },
  endChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingTop: 4,
    paddingBottom: 32,
    gap: 16,
  },
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    borderWidth: 1,
    padding: 14,
  },
  alertBody: {
    flex: 1,
    gap: 3,
  },
  controlsSurface: {
    padding: 10,
    gap: 8,
  },
  gpsStatusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  gpsStatusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  gpsDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  settingsActionChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  controlsChipsRow: {
    flexDirection: 'row',
    flexWrap: 'nowrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  settingChip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  heroCard: {
    padding: 16,
    gap: 12,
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
    gap: 2,
  },
  stepperRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  prevBtn: {
    minWidth: 88,
  },
  nextBtn: {
    flex: 1,
  },
  interchangeNotice: {
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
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
    paddingHorizontal: 6,
    paddingVertical: 11,
    gap: 12,
  },
  cpDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2.5,
  },
  cpBody: {
    flex: 1,
    gap: 2,
  },
});
