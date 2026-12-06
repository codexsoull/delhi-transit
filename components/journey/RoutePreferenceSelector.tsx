import { Pressable, ScrollView, StyleSheet } from 'react-native';

import { AppText } from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import type {
  RoutePreferenceId,
  RoutePreferenceOption,
} from '@/types/transit';

export interface RoutePreferenceSelectorProps {
  options: readonly RoutePreferenceOption[];
  selectedId: RoutePreferenceId;
  onSelect: (id: RoutePreferenceId) => void;
}

export function RoutePreferenceSelector({
  options,
  selectedId,
  onSelect,
}: RoutePreferenceSelectorProps) {
  const { theme } = useTheme();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.container}
      accessibilityRole="tablist"
    >
      {options.map((option) => {
        const isSelected = option.id === selectedId;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
            onPress={() => onSelect(option.id)}
            style={({ pressed }) => [
              styles.chip,
              {
                borderRadius: theme.radii.pill,
                backgroundColor: isSelected
                  ? theme.colors.primaryAction
                  : pressed
                    ? theme.colors.surfaceContainerHigh
                    : theme.colors.surfaceContainer,
                borderColor: isSelected ? 'transparent' : theme.colors.border,
              },
            ]}
          >
            <AppText
              variant="label"
              style={{
                color: isSelected
                  ? theme.colors.onPrimaryAction
                  : theme.colors.textSecondary,
                fontWeight: isSelected ? '600' : '500',
              }}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 4,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    minHeight: 34,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
