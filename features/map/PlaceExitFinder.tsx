import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import { AppText, Card, Divider } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import { findGatesForPlace } from '@/services/stations/lastMile';
import { offlineTransitRepository } from '@/services/storage/transitRepository';
import type {
  OfflineStationRecord,
  StationGateRecord,
} from '@/services/storage/types';

/**
 * "Where are you going after the metro?" — searches every station's gate
 * landmark text in the offline snapshot and suggests the station + exit gate.
 */
export function PlaceExitFinder() {
  const { theme } = useTheme();
  const [query, setQuery] = useState('');
  const [gates, setGates] = useState<StationGateRecord[]>([]);
  const [stations, setStations] = useState<OfflineStationRecord[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      offlineTransitRepository.listAllStationGates(),
      offlineTransitRepository.listAllStations(),
    ])
      .then(([g, s]) => {
        if (cancelled) return;
        setGates(g);
        setStations(s);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const matches = useMemo(
    () => findGatesForPlace(query, gates, stations, 8),
    [gates, query, stations],
  );
  const trimmed = query.trim();
  const gatesWithLandmarks = useMemo(
    () => gates.filter((g) => (g.landmark ?? '').trim().length > 0).length,
    [gates],
  );

  return (
    <View style={{ gap: theme.spacing.md }}>
      <View
        style={[
          styles.searchBox,
          {
            backgroundColor: theme.colors.surfaceContainer,
            borderColor: theme.colors.border,
            borderRadius: theme.radii.md,
          },
        ]}
      >
        <Ionicons name="search" size={16} color={theme.colors.textTertiary} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Where are you headed? e.g. a market or landmark"
          placeholderTextColor={theme.colors.textTertiary}
          autoCorrect={false}
          style={[styles.input, { color: theme.colors.textPrimary }]}
        />
        {query.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={8}
            onPress={() => setQuery('')}
          >
            <Ionicons name="close-circle" size={16} color={theme.colors.textTertiary} />
          </Pressable>
        ) : null}
      </View>

      {!loaded ? null : gatesWithLandmarks === 0 ? (
        <Card variant="subtle">
          <AppText variant="caption" tone="secondary">
            The active snapshot has no gate landmark data yet, so exits can&apos;t be
            suggested.
          </AppText>
        </Card>
      ) : trimmed.length < 2 ? (
        <AppText variant="caption" tone="tertiary">
          {`Searches landmarks listed at ${gatesWithLandmarks} station exits. Pick a result to see the best gate and walk or cab directions from it.`}
        </AppText>
      ) : matches.length === 0 ? (
        <Card variant="subtle">
          <AppText variant="caption" tone="secondary">
            {`No station exit lists "${trimmed}" as a nearby landmark. Try another spelling or a nearby landmark.`}
          </AppText>
        </Card>
      ) : (
        <Card padding="none">
          {matches.map((match, index) => (
            <View key={`${match.station.stationId}-${match.gate.gateId}`}>
              {index > 0 ? <Divider /> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${match.station.stationName}, ${match.gate.gateName}`}
                onPress={() =>
                  router.push({
                    pathname: '/station-details',
                    params: {
                      stationId: match.station.stationId,
                      exitQuery: trimmed,
                    },
                  })
                }
                style={({ pressed }) => [
                  styles.resultRow,
                  {
                    backgroundColor: pressed ? theme.colors.surfacePressed : 'transparent',
                  },
                ]}
              >
                <View
                  style={[
                    styles.iconBubble,
                    { backgroundColor: theme.colors.accentSoft },
                  ]}
                >
                  <Ionicons name="exit-outline" size={16} color={theme.colors.accent} />
                </View>
                <View style={styles.resultText}>
                  <AppText variant="bodyMedium" tone="primary" numberOfLines={1}>
                    {match.station.stationName}
                  </AppText>
                  <AppText variant="caption" tone="accent" numberOfLines={1}>
                    {match.gate.gateName}
                  </AppText>
                  <AppText variant="caption" tone="secondary" numberOfLines={2}>
                    {match.matchedText}
                  </AppText>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={theme.colors.textTertiary}
                />
              </Pressable>
            </View>
          ))}
        </Card>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    borderWidth: 1,
  },
  input: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 14,
  },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  iconBubble: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  resultText: {
    flex: 1,
    gap: 2,
  },
});
