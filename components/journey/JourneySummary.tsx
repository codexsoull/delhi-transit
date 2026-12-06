import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';

export interface JourneySummaryProps {
  durationLabel: string;
  fareLabel: string;
  stopsLabel: string;
  changesLabel: string;
}

export function JourneySummary({
  durationLabel,
  fareLabel,
  stopsLabel,
  changesLabel,
}: JourneySummaryProps) {
  const { theme } = useTheme();

  const separator = (
    <View
      style={[styles.separator, { backgroundColor: theme.colors.border }]}
      accessible={false}
    />
  );

  return (
    <View
      accessibilityLabel={`Primary route summary: ${durationLabel}, ${fareLabel}, ${stopsLabel}, ${changesLabel}`}
      style={[
        styles.container,
        {
          borderBottomColor: theme.colors.border,
          paddingBottom: theme.spacing.xxl,
        },
      ]}
    >
      <View style={styles.metricsRow}>
        <AppText variant="title" tone="primary" style={styles.tabular}>
          {durationLabel}
        </AppText>
        {separator}
        <AppText variant="headlineMd" tone="primary" style={styles.tabular}>
          {fareLabel}
        </AppText>
        {separator}
        <AppText variant="body" tone="secondary" style={styles.tabular}>
          {stopsLabel}
        </AppText>
        {separator}
        <AppText variant="body" tone="secondary" style={styles.tabular}>
          {changesLabel}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderBottomWidth: 1,
  },
  metricsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 12,
    rowGap: 6,
  },
  separator: {
    width: 1,
    height: 16,
    alignSelf: 'center',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
