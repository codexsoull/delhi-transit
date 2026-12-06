import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import { RouteInputField } from '@/components/journey/RouteInputField';
import {
  AppText,
  Badge,
  Button,
  Card,
  Divider,
  PlaceholderBanner,
  Screen,
} from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';

export function JourneyPlannerView() {
  const { theme } = useTheme();
  const [notice, setNotice] = useState<string | null>(null);

  const handlePlaceholderSelect = (field: 'origin' | 'destination') => {
    setNotice(
      field === 'origin'
        ? 'Origin station selector will be enabled once validated Delhi NCR station records are integrated.'
        : 'Destination station selector will be enabled once validated Delhi NCR station records are integrated.',
    );
  };

  return (
    <Screen
      title="Plan"
      subtitle="Compare routes, interchanges, and fares"
    >
      <Card style={{ marginBottom: theme.spacing.lg }}>
        <View style={styles.inputsStack}>
          <RouteInputField
            label="From"
            placeholder="Select origin station (data pending)"
            markerColor={theme.colors.accent}
            onPress={() => handlePlaceholderSelect('origin')}
          />
          <View style={styles.swapRow}>
            <Divider style={styles.swapDivider} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Swap origin and destination"
              onPress={() =>
                setNotice('Swap will switch selected stations once station search is active.')
              }
              style={({ pressed }) => [
                styles.swapButton,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfacePressed
                    : theme.colors.surfaceSubtle,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <Ionicons
                name="swap-vertical"
                size={18}
                color={theme.colors.textSecondary}
              />
            </Pressable>
            <Divider style={styles.swapDivider} />
          </View>
          <RouteInputField
            label="To"
            placeholder="Select destination station (data pending)"
            markerColor={theme.colors.statusPositive}
            onPress={() => handlePlaceholderSelect('destination')}
          />
        </View>

        <Button
          label="Preview Route Results (Dev)"
          variant="primary"
          fullWidth
          onPress={() => router.push('/route-results')}
          style={{ marginTop: theme.spacing.lg }}
        />

        {notice ? (
          <AppText
            variant="caption"
            tone="accent"
            style={{ marginTop: theme.spacing.md }}
          >
            {notice}
          </AppText>
        ) : null}
      </Card>

      <View style={{ marginBottom: theme.spacing.lg }}>
        <View style={styles.sectionHeader}>
          <AppText variant="label" tone="tertiary">
            ROUTE PREFERENCES
          </AppText>
          <Badge label="UPCOMING" tone="neutral" />
        </View>
        <Card variant="subtle">
          <View style={styles.pillRow}>
            <Badge label="Fastest" tone="accent" />
            <Badge label="Fewest Interchanges" tone="neutral" />
            <Badge label="Fare Estimate" tone="neutral" />
          </View>
        </Card>
      </View>

      <PlaceholderBanner
        title="Route Comparison Engine Pending"
        description="Multi-route pathfinding, interchange guidance, travel time estimates, and official fare calculation will render here once the validated metro network graph is integrated."
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  inputsStack: {
    gap: 8,
  },
  swapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  swapDivider: {
    flex: 1,
  },
  swapButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  pillRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});
