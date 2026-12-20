import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import type { RouteInterchangeItem } from '@/types/transit';

export interface InterchangeIndicatorProps {
  interchange: RouteInterchangeItem;
}

const DASH_INDICES = [0, 1, 2, 3, 4] as const;

/**
 * Action-first transfer card (zero `"Interchange"` jargon).
 */
export function InterchangeIndicator({
  interchange,
}: InterchangeIndicatorProps) {
  const { theme } = useTheme();
  const primaryAction =
    interchange.primaryAction ??
    interchange.transferDetail ??
    `Switch at ${interchange.stationName}`;
  const secondaryDetail =
    interchange.secondaryDetail ?? interchange.walkNote;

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
        <View
          style={[
            styles.actionCard,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.hairline,
            },
          ]}
        >
          <Ionicons
            name="walk-outline"
            size={18}
            color={theme.colors.textPrimary}
            style={{ marginTop: 1 }}
          />
          <View style={styles.textCol}>
            <AppText
              variant="bodyMedium"
              tone="primary"
              style={{ fontWeight: '700' }}
            >
              {primaryAction}
            </AppText>
            <AppText variant="caption" tone="secondary" tabular>
              {secondaryDetail}
            </AppText>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 14,
  },
  rail: {
    width: 20,
    alignItems: 'center',
  },
  ring: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2.5,
    marginTop: 12,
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
    width: 2,
    height: 4,
    borderRadius: 1,
  },
  content: {
    flex: 1,
  },
  actionCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  textCol: {
    flex: 1,
    gap: 2,
  },
});
