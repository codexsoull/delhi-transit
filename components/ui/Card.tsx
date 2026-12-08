import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTheme } from '@/hooks/useTheme';

export type CardVariant = 'elevated' | 'subtle' | 'outlined';

export interface CardProps {
  children: React.ReactNode;
  variant?: CardVariant;
  padding?: 'none' | 'sm' | 'md' | 'lg';
  style?: StyleProp<ViewStyle>;
}

export function Card({
  children,
  variant = 'elevated',
  padding = 'lg',
  style,
}: CardProps) {
  const { theme } = useTheme();

  const backgroundColor =
    variant === 'subtle'
      ? theme.colors.surfaceElevated
      : variant === 'outlined'
        ? 'transparent'
        : theme.colors.surface;

  const borderColor =
    variant === 'subtle' ? 'transparent' : theme.colors.hairline;

  const paddingValue =
    padding === 'none'
      ? 0
      : padding === 'sm'
        ? theme.spacing.sm
        : padding === 'md'
          ? theme.spacing.md
          : theme.spacing.lg;

  return (
    <View
      style={[
        styles.base,
        {
          backgroundColor,
          borderColor,
          borderRadius: theme.radii.lg,
          padding: paddingValue,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    borderWidth: StyleSheet.hairlineWidth,
  },
});
