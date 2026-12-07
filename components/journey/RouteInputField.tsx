import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui/AppText';
import { useTheme } from '@/hooks/useTheme';

export interface RouteInputFieldProps {
  label: string;
  placeholder: string;
  value?: string | null;
  subtitle?: ReactNode;
  markerColor: string;
  onPress?: () => void;
}

/**
 * Reusable commuter station input slot used in the journey planner.
 */
export function RouteInputField({
  label,
  placeholder,
  value,
  subtitle,
  markerColor,
  onPress,
}: RouteInputFieldProps) {
  const { theme } = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value ?? placeholder}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: theme.layout.minTouchTarget + 6,
          paddingHorizontal: theme.spacing.md,
          paddingVertical: theme.spacing.sm,
          borderRadius: theme.radii.md,
          backgroundColor: pressed
            ? theme.colors.surfacePressed
            : theme.colors.surfaceSubtle,
        },
      ]}
    >
      <View
        style={[
          styles.marker,
          {
            borderColor: markerColor,
            backgroundColor: theme.colors.surface,
          },
        ]}
      />
      <View style={styles.textBlock}>
        <AppText variant="label" tone="tertiary">
          {label.toUpperCase()}
        </AppText>
        <AppText
          variant="bodyMedium"
          tone={value ? 'primary' : 'secondary'}
          numberOfLines={1}
        >
          {value ?? placeholder}
        </AppText>
        {subtitle ? <View style={styles.subtitleRow}>{subtitle}</View> : null}
      </View>
      <Ionicons
        name="chevron-forward"
        size={18}
        color={theme.colors.textTertiary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  marker: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 3,
  },
  textBlock: {
    flex: 1,
    gap: 3,
  },
  subtitleRow: {
    marginTop: 2,
  },
});
