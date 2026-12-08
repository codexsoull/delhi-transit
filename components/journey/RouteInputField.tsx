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
 * Minimal architectural station selector row used on the unified Ride screen.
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
          paddingVertical: theme.spacing.sm + 2,
          borderRadius: theme.radii.md,
          backgroundColor: pressed
            ? theme.colors.surfacePressed
            : theme.colors.surfaceElevated,
        },
      ]}
    >
      <View
        style={[
          styles.marker,
          {
            borderColor: markerColor,
            backgroundColor: value ? markerColor : theme.colors.surface,
          },
        ]}
      />
      <View style={styles.textBlock}>
        <AppText variant="label" tone="tertiary">
          {label}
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
        size={16}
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
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2.5,
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  subtitleRow: {
    marginTop: 2,
  },
});
