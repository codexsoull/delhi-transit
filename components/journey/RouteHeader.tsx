import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText, Badge } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';

export interface RouteHeaderProps {
  originLabel: string;
  destinationLabel: string;
  onBack: () => void;
  showDevBadge?: boolean;
  badgeLabel?: string;
}

export function RouteHeader({
  originLabel,
  destinationLabel,
  onBack,
  showDevBadge = false,
  badgeLabel,
}: RouteHeaderProps) {
  const { theme } = useTheme();
  const resolvedBadgeLabel = badgeLabel ?? (showDevBadge ? 'DEV' : null);

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        onPress={onBack}
        hitSlop={6}
        style={({ pressed }) => [
          styles.backButton,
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

      <AppText
        variant="section"
        tone="primary"
        numberOfLines={1}
        ellipsizeMode="tail"
        style={styles.title}
      >
        {`${originLabel} → ${destinationLabel}`}
      </AppText>

      {resolvedBadgeLabel ? (
        <Badge label={resolvedBadgeLabel} tone="neutral" />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  title: {
    flex: 1,
  },
});
