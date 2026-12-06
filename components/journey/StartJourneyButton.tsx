import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';

export interface StartJourneyButtonProps {
  label?: string;
  onPress: () => void;
  disabled?: boolean;
}

export function StartJourneyButton({
  label = 'Start Journey',
  onPress,
  disabled = false,
}: StartJourneyButtonProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, theme.spacing.lg);

  return (
    <View
      style={[
        styles.footer,
        {
          paddingTop: theme.spacing.lg,
          paddingBottom: bottomPadding,
          backgroundColor: theme.colors.background,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [
          styles.button,
          {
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
  );
}

const styles = StyleSheet.create({
  footer: {
    width: '100%',
  },
  button: {
    width: '100%',
    minHeight: 54,
    paddingHorizontal: 24,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
