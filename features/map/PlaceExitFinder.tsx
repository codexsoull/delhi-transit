import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import { AppText, Divider } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import { findGatesForPlace } from '@/services/stations/lastMile';
import { formatGateLandmark } from '@/services/stations/textFormatters';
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
          placeholder="Where are you going? e.g. Palika Bazaar"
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
        <AppText variant="caption" tone="secondary">
          No exit landmarks recorded in the active data yet.
        </AppText>
      ) : trimmed.length < 2 ? (
        <AppText variant="caption" tone="tertiary" tabular>
          {`Searches ${gatesWithLandmarks} station exits across the network.`}
        </AppText>
      ) : matches.length === 0 ? (
        <AppText variant="caption" tone="secondary">
          {`No exit mentions "${trimmed}". Try a nearby market, gate, or road.`}
        </AppText>
      ) : (
        <View>
          <Divider />
          {matches.map((match) => (
            <View key={`${match.station.stationId}-${match.gate.gateId}`}>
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
                <View style={styles.resultText}>
                  <View style={styles.resultTopLine}>
                    <AppText variant="bodyMedium" tone="primary" numberOfLines={1}>
                      {match.station.stationName}
                    </AppText>
                    <AppText variant="caption" tone="primary" style={{ fontWeight: '600' }}>
                      {match.gate.gateName}
                    </AppText>
                  </View>
                  <AppText variant="caption" tone="secondary" numberOfLines={2}>
                    {formatGateLandmark(match.matchedText)}
                  </AppText>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={theme.colors.textTertiary}
                />
              </Pressable>
              <Divider />
            </View>
          ))}
        </View>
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
    borderWidth: StyleSheet.hairlineWidth,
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
    paddingHorizontal: 2,
    paddingVertical: 12,
  },
  resultText: {
    flex: 1,
    gap: 2,
  },
  resultTopLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
});
