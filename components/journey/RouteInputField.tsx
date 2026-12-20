import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui/AppText';
import { useTheme } from '@/hooks/useTheme';

export interface RouteInputFieldProps {
  label: string;
  placeholder: string;
  value?: string | null;
  inlineTag?: string | null;
  subtitle?: ReactNode;
  markerColor: string;
  onPress?: () => void;
  onClear?: () => void;
}

/**
 * Minimal Golden Ratio station selector row with optional inline tag and 44×44 clear action.
 */
export function RouteInputField({
  label,
  placeholder,
  value,
  inlineTag,
  subtitle,
  markerColor,
  onPress,
  onClear,
}: RouteInputFieldProps) {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.outerRow,
        {
          minHeight: theme.layout.minTouchTarget + 10,
          borderRadius: theme.radii.md,
          backgroundColor: theme.colors.surfaceContainer,
          borderColor: theme.colors.hairline,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ?? placeholder}`}
        onPress={onPress}
        style={({ pressed }) => [
          styles.mainPress,
          {
            paddingLeft: theme.spacing.md,
            paddingRight: onClear && value ? 4 : theme.spacing.md,
            paddingVertical: theme.spacing.sm + 2,
            borderRadius: theme.radii.md,
            backgroundColor: pressed
              ? theme.colors.surfacePressed
              : 'transparent',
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
          <View style={styles.labelRow}>
            <AppText variant="label" tone="secondary">
              {label}
            </AppText>
            {inlineTag && value ? (
              <AppText variant="caption" tone="secondary" tabular style={styles.inlineTag}>
                {`· ${inlineTag}`}
              </AppText>
            ) : null}
          </View>
          <AppText
            variant="bodyMedium"
            tone={value ? 'primary' : 'secondary'}
            numberOfLines={1}
          >
            {value ?? placeholder}
          </AppText>
          {subtitle ? <View style={styles.subtitleRow}>{subtitle}</View> : null}
        </View>
        {!(onClear && value) ? (
          <Ionicons
            name="chevron-forward"
            size={18}
            color={theme.colors.textSecondary}
          />
        ) : null}
      </Pressable>

      {onClear && value ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Clear ${label}`}
          onPress={onClear}
          style={({ pressed }) => [
            styles.clearBtn,
            {
              opacity: pressed ? 0.55 : 1,
            },
          ]}
        >
          <Ionicons
            name="close-circle"
            size={20}
            color={theme.colors.textSecondary}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  outerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  mainPress: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  marker: {
    width: 11,
    height: 11,
    borderRadius: 5.5,
    borderWidth: 2.5,
    flexShrink: 0,
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inlineTag: {
    fontSize: 12,
  },
  subtitleRow: {
    marginTop: 2,
  },
  clearBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
