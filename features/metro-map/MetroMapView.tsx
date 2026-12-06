import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import {
  AppText,
  Badge,
  Card,
  PlaceholderBanner,
  Screen,
} from '@/components/ui';
import { METRO_LINE_TOKENS } from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';

export function MetroMapView() {
  const { theme } = useTheme();

  return (
    <Screen
      title="Map"
      subtitle="Delhi NCR Metro network view"
      headerRight={<Badge label="CANVAS SHELL" tone="neutral" />}
    >
      <Card
        variant="subtle"
        padding="none"
        style={[
          styles.mapViewport,
          {
            borderColor: theme.colors.border,
            borderWidth: StyleSheet.hairlineWidth,
            marginBottom: theme.spacing.lg,
          },
        ]}
      >
        <View style={styles.mapCenter}>
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Ionicons
              name="map-outline"
              size={28}
              color={theme.colors.accent}
            />
          </View>
          <AppText
            variant="section"
            style={{ marginTop: theme.spacing.md, textAlign: 'center' }}
          >
            Interactive Metro Map Viewport
          </AppText>
          <AppText
            variant="caption"
            tone="secondary"
            style={{
              marginTop: theme.spacing.xs,
              textAlign: 'center',
              maxWidth: 280,
            }}
          >
            Development placeholder. Pan, zoom, station pins, and line overlays
            will render here from verified geographic transit geometry.
          </AppText>
        </View>
      </Card>

      <Card style={{ marginBottom: theme.spacing.lg }}>
        <AppText variant="section">Line Color Legend (Tokens)</AppText>
        <AppText
          variant="caption"
          tone="secondary"
          style={{ marginTop: theme.spacing.xs, marginBottom: theme.spacing.md }}
        >
          Visual palette reserved for Delhi NCR metro lines.
        </AppText>
        <View style={styles.legendGrid}>
          {METRO_LINE_TOKENS.map((line) => (
            <View
              key={line.id}
              style={[
                styles.legendItem,
                {
                  backgroundColor: theme.colors.surfaceSubtle,
                  borderRadius: theme.radii.sm,
                },
              ]}
            >
              <View
                style={[styles.lineSwatch, { backgroundColor: line.color }]}
              />
              <AppText variant="caption" tone="primary">
                {line.label}
              </AppText>
            </View>
          ))}
        </View>
      </Card>

      <PlaceholderBanner
        title="Station Explorer & Gate Info Pending"
        description="Tapping stations on the map will open platform details, interchange transfers, and exit gate information once authoritative data is imported."
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  mapViewport: {
    minHeight: 280,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  mapCenter: {
    alignItems: 'center',
  },
  iconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  legendGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  lineSwatch: {
    width: 14,
    height: 4,
    borderRadius: 2,
  },
});
