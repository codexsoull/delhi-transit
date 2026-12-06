import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import {
  AppText,
  Badge,
  Button,
  Card,
  PlaceholderBanner,
  Screen,
} from '@/components/ui';
import { METRO_LINE_TOKENS } from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';

export function HomeOverview() {
  const { theme } = useTheme();

  return (
    <Screen
      title="Delhi Transit"
      subtitle="Delhi NCR Metro companion"
      headerRight={<Badge label="FOUNDATION" tone="accent" />}
    >
      <Card style={{ marginBottom: theme.spacing.lg }}>
        <AppText variant="section">Where are you headed?</AppText>
        <AppText
          variant="caption"
          tone="secondary"
          style={{ marginTop: theme.spacing.xs, marginBottom: theme.spacing.md }}
        >
          Plan a metro route or inspect the network map once transit data is
          connected.
        </AppText>
        <View style={styles.actionRow}>
          <Button
            label="Plan Journey"
            variant="primary"
            leadingIcon={
              <Ionicons
                name="navigate-outline"
                size={18}
                color={theme.colors.textOnAccent}
              />
            }
            onPress={() => router.push('/(tabs)/plan')}
            style={styles.actionButton}
          />
          <Button
            label="Open Map"
            variant="secondary"
            leadingIcon={
              <Ionicons
                name="map-outline"
                size={18}
                color={theme.colors.textPrimary}
              />
            }
            onPress={() => router.push('/(tabs)/map')}
            style={styles.actionButton}
          />
        </View>
      </Card>

      <View style={{ marginBottom: theme.spacing.lg }}>
        <AppText
          variant="label"
          tone="tertiary"
          style={{ marginBottom: theme.spacing.sm }}
        >
          NEARBY STATIONS
        </AppText>
        <PlaceholderBanner
          title="Nearby Station Lookup Pending"
          description="Location-based nearest metro stations, gate guidance, and walking distances will appear here after authoritative station coordinates are integrated."
        />
      </View>

      <View style={{ marginBottom: theme.spacing.lg }}>
        <AppText
          variant="label"
          tone="tertiary"
          style={{ marginBottom: theme.spacing.sm }}
        >
          NETWORK COLOR SYSTEM
        </AppText>
        <Card>
          <AppText variant="bodyMedium">Metro Line Visual Tokens</AppText>
          <AppText
            variant="caption"
            tone="secondary"
            style={{
              marginTop: theme.spacing.xs,
              marginBottom: theme.spacing.md,
            }}
          >
            Design tokens configured for distinct line identification. No
            station or operational data is bundled yet.
          </AppText>
          <View style={styles.tokenGrid}>
            {METRO_LINE_TOKENS.map((line) => (
              <Badge
                key={line.id}
                label={line.label}
                dotColor={line.color}
                tone="neutral"
              />
            ))}
          </View>
        </Card>
      </View>

      <View>
        <AppText
          variant="label"
          tone="tertiary"
          style={{ marginBottom: theme.spacing.sm }}
        >
          SERVICE UPDATES
        </AppText>
        <PlaceholderBanner
          title="Operational Status Not Connected"
          description="Live service advisories and journey notifications will be surfaced here when connected to a verified transit feed."
        />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actionRow: {
    flexDirection: 'row',
    gap: 10,
  },
  actionButton: {
    flex: 1,
  },
  tokenGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
