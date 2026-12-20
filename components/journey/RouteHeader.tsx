import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText, Badge } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';

export interface RouteHeaderProps {
  originLabel: string;
  destinationLabel: string;
  onBack: () => void;
  showDevBadge?: boolean;
  badgeLabel?: string;
  showBookmark?: boolean;
  isBookmarked?: boolean;
  onToggleBookmark?: () => void;
}

/**
 * Stacked two-line non-truncated Route Results header.
 */
export function RouteHeader({
  originLabel,
  destinationLabel,
  onBack,
  showDevBadge = false,
  badgeLabel,
  showBookmark = false,
  isBookmarked = false,
  onToggleBookmark,
}: RouteHeaderProps) {
  const { theme } = useTheme();
  const resolvedBadgeLabel = badgeLabel ?? (showDevBadge ? 'DEV' : null);

  return (
    <View style={[styles.row, __DEV__ ? styles.devRightClearance : undefined]}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Back"
        onPress={onBack}
        style={({ pressed }) => [
          styles.iconButton,
          {
            backgroundColor: pressed
              ? theme.colors.surfacePressed
              : theme.colors.surface,
            borderColor: theme.colors.hairline,
          },
        ]}
      >
        <Ionicons
          name="arrow-back"
          size={20}
          color={theme.colors.textPrimary}
        />
      </Pressable>

      <View style={styles.titleBlock}>
        <AppText variant="caption" tone="secondary" numberOfLines={1}>
          {`From ${originLabel}`}
        </AppText>
        <Text
          numberOfLines={2}
          style={[
            styles.destinationTitle,
            { color: theme.colors.textPrimary },
          ]}
        >
          {`→ ${destinationLabel}`}
        </Text>
      </View>

      {resolvedBadgeLabel ? (
        <Badge label={resolvedBadgeLabel} tone="neutral" />
      ) : null}

      {showBookmark && onToggleBookmark ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={isBookmarked ? 'Remove saved journey' : 'Save journey'}
          onPress={onToggleBookmark}
          style={({ pressed }) => [
            styles.iconButton,
            {
              backgroundColor: pressed
                ? theme.colors.surfacePressed
                : theme.colors.surface,
              borderColor: isBookmarked
                ? theme.colors.brandAccent
                : theme.colors.hairline,
            },
          ]}
        >
          <Ionicons
            name={isBookmarked ? 'bookmark' : 'bookmark-outline'}
            size={20}
            color={
              isBookmarked ? theme.colors.brandAccent : theme.colors.textSecondary
            }
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  devRightClearance: {
    paddingRight: 48,
  },
  iconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: 2,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  destinationTitle: {
    fontSize: 20,
    lineHeight: 25,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
});
