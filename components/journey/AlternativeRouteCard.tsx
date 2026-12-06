import { Pressable, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';

export interface AlternativeRouteCardProps {
  durationLabel: string;
  fareLabel: string;
  descriptor: string;
  showTopDivider?: boolean;
  onPress: () => void;
}

export function AlternativeRouteCard({
  durationLabel,
  fareLabel,
  descriptor,
  showTopDivider = false,
  onPress,
}: AlternativeRouteCardProps) {
  const { theme } = useTheme();
  const summaryText = `${durationLabel} · ${fareLabel} · ${descriptor}`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Select alternative route: ${summaryText}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          borderTopWidth: showTopDivider ? 1 : 0,
          borderTopColor: theme.colors.border,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <AppText
        variant="body"
        tone="secondary"
        style={styles.summary}
        numberOfLines={1}
      >
        {summaryText}
      </AppText>
      <Ionicons
        name="chevron-forward"
        size={16}
        color={theme.colors.textSecondary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    minHeight: 48,
    gap: 12,
  },
  summary: {
    flex: 1,
    fontVariant: ['tabular-nums'],
  },
});
