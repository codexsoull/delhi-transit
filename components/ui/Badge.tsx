import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { useTheme } from '@/hooks/useTheme';

export type BadgeTone = 'neutral' | 'accent' | 'custom';

export interface BadgeProps {
  label: string;
  tone?: BadgeTone;
  backgroundColor?: string;
  textColor?: string;
  dotColor?: string;
  style?: StyleProp<ViewStyle>;
}

export function Badge({
  label,
  tone = 'neutral',
  backgroundColor,
  textColor,
  dotColor,
  style,
}: BadgeProps) {
  const { theme } = useTheme();

  const resolvedBg =
    tone === 'custom' && backgroundColor
      ? backgroundColor
      : tone === 'accent'
        ? theme.colors.accentSoft
        : theme.colors.surfaceSubtle;

  const resolvedText =
    tone === 'custom' && textColor
      ? textColor
      : tone === 'accent'
        ? theme.colors.accentText
        : theme.colors.textSecondary;

  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: resolvedBg,
          borderRadius: theme.radii.pill,
          paddingHorizontal: theme.spacing.sm + 2,
          paddingVertical: theme.spacing.xs,
        },
        style,
      ]}
    >
      {dotColor ? (
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
      ) : null}
      <AppText variant="label" style={{ color: resolvedText }}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
