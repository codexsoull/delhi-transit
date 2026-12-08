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
        : theme.colors.surfaceElevated;

  const resolvedText =
    tone === 'custom' && textColor
      ? textColor
      : tone === 'accent'
        ? theme.colors.textPrimary
        : theme.colors.textSecondary;

  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: resolvedBg,
          borderColor: tone === 'custom' ? 'transparent' : theme.colors.hairline,
          borderRadius: theme.radii.pill,
          paddingHorizontal: theme.spacing.sm + 1,
          paddingVertical: 3,
        },
        style,
      ]}
    >
      {dotColor ? (
        <View style={[styles.dot, { backgroundColor: dotColor }]} />
      ) : null}
      <AppText
        variant="label"
        style={{ color: resolvedText, letterSpacing: 0.25 }}
      >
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
    borderWidth: StyleSheet.hairlineWidth,
    gap: 5,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
  },
});
