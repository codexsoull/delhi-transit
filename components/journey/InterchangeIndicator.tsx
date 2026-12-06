import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import type { RouteInterchangeItem } from '@/types/transit';

export interface InterchangeIndicatorProps {
  interchange: RouteInterchangeItem;
}

const DASH_INDICES = [0, 1, 2, 3, 4] as const;

export function InterchangeIndicator({
  interchange,
}: InterchangeIndicatorProps) {
  const { theme } = useTheme();

  return (
    <View style={styles.row}>
      <View style={styles.rail}>
        <View
          style={[
            styles.ring,
            {
              borderColor: theme.colors.textPrimary,
              backgroundColor: theme.colors.background,
            },
          ]}
        />
        <View style={styles.dashedTrack} accessible={false}>
          {DASH_INDICES.map((index) => (
            <View
              key={index}
              style={[
                styles.dash,
                { backgroundColor: theme.colors.outline },
              ]}
            />
          ))}
        </View>
      </View>

      <View
        style={[
          styles.content,
          { paddingBottom: theme.spacing.xxl },
        ]}
      >
        <Ionicons
          name="walk-outline"
          size={16}
          color={theme.colors.textSecondary}
        />
        <AppText variant="caption" tone="secondary" style={styles.text}>
          {`Change at ${interchange.stationName} · ${interchange.walkNote}`}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 16,
  },
  rail: {
    width: 20,
    alignItems: 'center',
  },
  ring: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    marginTop: 4,
    flexShrink: 0,
  },
  dashedTrack: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    marginVertical: 4,
  },
  dash: {
    width: 1.5,
    height: 3.5,
    borderRadius: 1,
  },
  content: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  text: {
    flex: 1,
    fontVariant: ['tabular-nums'],
  },
});
