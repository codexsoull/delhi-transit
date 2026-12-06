import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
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
} from '@/components/ui';
import { getMetroLineColor } from '@/constants/metroLines';
import { resolveMetroLineToken } from '@/features/route-results/routeMapper';
import { useTheme } from '@/hooks/useTheme';
import { subscribeToSnapshotChanges } from '@/services/storage/database';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type { StationDetailsRecord } from '@/services/storage/types';
import {
  expoUserDataRepository,
  subscribeToUserDataChanges,
} from '@/services/storage/userDataRepository';

export function StationDetailsView() {
  const { theme } = useTheme();
  const params = useLocalSearchParams<{ stationId?: string }>();
  const stationId =
    typeof params.stationId === 'string' && params.stationId.trim().length > 0
      ? params.stationId.trim()
      : null;

  const [details, setDetails] = useState<StationDetailsRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFavorite, setIsFavorite] = useState(false);

  const loadDetails = useCallback(async () => {
    if (!stationId) {
      setDetails(null);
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
        setError(
          'This station is not present in the currently active offline transit snapshot.',
        );
      }
    } catch (err) {
      setDetails(null);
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

  const servingLines = useMemo(() => {
    if (!details) return [];
    const seen = new Map<string, { readonly lineId: string; readonly lineCode: string }>();
    for (const node of details.boardingNodes) {
      if (!seen.has(node.lineId)) {
        seen.set(node.lineId, {
          lineId: node.lineId,
          lineCode: node.lineCode,
        });
      }
    }
    return [...seen.values()];
  }, [details]);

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
        <View style={styles.headerRow}>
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
                {details.station.operatorId}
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
              {/* Serving Lines Section */}
              <View>
                <View style={styles.sectionHeader}>
                  <AppText variant="label" tone="tertiary">
                    SERVING LINES
                  </AppText>
                  <Badge label={String(servingLines.length)} tone="neutral" />
                </View>
                <Card>
                  {servingLines.length === 0 ? (
                    <AppText variant="caption" tone="secondary">
                      No line memberships recorded for this station.
                    </AppText>
                  ) : (
                    <View style={styles.linesWrap}>
                      {servingLines.map((line) => {
                        const tokenId = resolveMetroLineToken(
                          line.lineCode,
                          line.lineId,
                        );
                        const lineColor = getMetroLineColor(tokenId);
                        return (
                          <View
                            key={line.lineId}
                            style={[
                              styles.linePill,
                              {
                                backgroundColor: theme.colors.surfaceSubtle,
                                borderColor: theme.colors.border,
                              },
                            ]}
                          >
                            <View
                              style={[
                                styles.lineDot,
                                { backgroundColor: lineColor },
                              ]}
                            />
                            <AppText variant="caption" tone="primary">
                              {line.lineCode}
                            </AppText>
                          </View>
                        );
                      })}
                    </View>
                  )}
                </Card>
              </View>

              {/* Exit Gates & Landmarks Section */}
              <View>
                <View style={styles.sectionHeader}>
                  <AppText variant="label" tone="tertiary">
                    EXIT GATES & LANDMARKS
                  </AppText>
                  <Badge label={String(details.gates.length)} tone="neutral" />
                </View>
                {details.gates.length === 0 ? (
                  <Card variant="subtle">
                    <AppText variant="caption" tone="secondary">
                      No exit gate information available for this station yet.
                    </AppText>
                  </Card>
                ) : (
                  <Card padding="none">
                    {details.gates.map((gate, index) => (
                      <View key={gate.gateId}>
                        {index > 0 ? <Divider /> : null}
                        <View style={styles.gateRow}>
                          <View style={styles.gateHeader}>
                            <AppText variant="bodyMedium" tone="primary">
                              {gate.gateName}
                            </AppText>
                            {gate.isAccessible === true ? (
                              <Badge label="ACCESSIBLE" tone="accent" />
                            ) : null}
                          </View>
                          <AppText variant="caption" tone="secondary">
                            {gate.landmark ?? 'No landmark recorded'}
                          </AppText>
                        </View>
                      </View>
                    ))}
                  </Card>
                )}
              </View>

              {/* Parking & Facilities Section */}
              <View>
                <View style={styles.sectionHeader}>
                  <AppText variant="label" tone="tertiary">
                    PARKING & FACILITIES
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
                      No parking details available for this station yet.
                    </AppText>
                  </Card>
                ) : (
                  <Card>
                    <View style={styles.facilityRow}>
                      <AppText variant="bodyMedium" tone="primary">
                        Parking
                      </AppText>
                      <AppText variant="caption" tone="secondary">
                        {parkingStatusLabel}
                      </AppText>
                    </View>
                    {details.facility.parkingDetails ? (
                      <AppText
                        variant="caption"
                        tone="secondary"
                        style={{ marginTop: theme.spacing.xs }}
                      >
                        {details.facility.parkingDetails}
                      </AppText>
                    ) : null}
                  </Card>
                )}
              </View>

              {/* Quick Action */}
              <Button
                label="Plan from this station"
                variant="primary"
                fullWidth
                onPress={handlePlanFromStation}
              />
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
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  linesWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  linePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  lineDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  gateRow: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 4,
  },
  gateHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  facilityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
