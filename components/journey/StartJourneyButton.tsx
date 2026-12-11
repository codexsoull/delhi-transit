import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';

export interface StartJourneyButtonProps {
  label?: string;
  onPress: () => void;
  disabled?: boolean;
  secondaryLabel?: string;
  onSecondaryPress?: () => void;
}

export function StartJourneyButton({
  label = 'Start Journey',
  onPress,
  disabled = false,
  secondaryLabel,
  onSecondaryPress,
}: StartJourneyButtonProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, theme.spacing.lg);

  return (
    <View
      style={[
        styles.footer,
        {
          paddingTop: theme.spacing.md,
          paddingBottom: bottomPadding,
          backgroundColor: theme.colors.background,
          borderTopColor: theme.colors.hairline,
        },
      ]}
    >
      <View style={styles.buttonRow}>
        {secondaryLabel && onSecondaryPress ? (
          <Pressable
            accessibilityRole="button"
            onPress={onSecondaryPress}
            style={({ pressed }) => [
              styles.secondaryButton,
              {
                borderRadius: theme.radii.lg,
                backgroundColor: pressed
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceElevated,
                borderColor: theme.colors.hairline,
              },
            ]}
          >
            <Ionicons
              name="qr-code-outline"
              size={16}
              color={theme.colors.textPrimary}
            />
            <AppText
              variant="label"
              tone="primary"
              numberOfLines={1}
              style={{ fontWeight: '600' }}
            >
              {secondaryLabel}
            </AppText>
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled }}
          disabled={disabled}
          onPress={onPress}
          style={({ pressed }) => [
            styles.button,
            {
              flex: secondaryLabel && onSecondaryPress ? 1 : undefined,
              width: secondaryLabel && onSecondaryPress ? undefined : '100%',
              borderRadius: theme.radii.lg,
              backgroundColor: pressed
                ? theme.colors.primaryActionPressed
                : theme.colors.primaryAction,
              opacity: disabled ? 0.5 : 1,
            },
          ]}
        >
          <AppText
            variant="labelLg"
            style={{ color: theme.colors.onPrimaryAction }}
          >
            {label}
          </AppText>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  footer: {
    width: '100%',
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 54,
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  button: {
    minHeight: 54,
    paddingHorizontal: 20,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
