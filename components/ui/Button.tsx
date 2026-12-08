import React from 'react';
import {
  Pressable,
  StyleSheet,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { useTheme } from '@/hooks/useTheme';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost';

export interface ButtonProps extends Omit<PressableProps, 'style'> {
  label: string;
  variant?: ButtonVariant;
  leadingIcon?: React.ReactNode;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  label,
  variant = 'primary',
  leadingIcon,
  fullWidth = false,
  disabled = false,
  style,
  ...rest
}: ButtonProps) {
  const { theme } = useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      style={({ pressed }) => {
        const backgroundColor =
          variant === 'primary'
            ? pressed
              ? theme.colors.primaryActionPressed
              : theme.colors.primaryActionBg
            : variant === 'secondary'
              ? pressed
                ? theme.colors.surfacePressed
                : theme.colors.surfaceElevated
              : pressed
                ? theme.colors.surfaceElevated
                : 'transparent';

        return [
          styles.base,
          {
            minHeight: theme.layout.minTouchTarget,
            borderRadius: theme.radii.md,
            paddingHorizontal: theme.spacing.lg,
            backgroundColor,
            borderColor:
              variant === 'secondary' ? theme.colors.hairline : 'transparent',
            borderWidth: variant === 'secondary' ? StyleSheet.hairlineWidth : 0,
            opacity: disabled ? 0.45 : 1,
            alignSelf: fullWidth ? 'stretch' : 'flex-start',
          },
          style,
        ];
      }}
      {...rest}
    >
      {leadingIcon}
      <AppText
        variant="bodyMedium"
        style={{
          fontWeight: variant === 'primary' ? '600' : '500',
          color:
            variant === 'primary'
              ? theme.colors.primaryActionText
              : theme.colors.textPrimary,
        }}
      >
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
