import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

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

/**
 * Slim horizontal underline sort strip without heavy bordered pills.
 */
export function RoutePreferenceSelector({
  options,
  selectedId,
  onSelect,
}: RoutePreferenceSelectorProps) {
  const { theme } = useTheme();

  return (
    <View
      style={[styles.stripWrap, { borderBottomColor: theme.colors.hairline }]}
    >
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
              accessibilityRole="tab"
              accessibilityState={{ selected: isSelected }}
              onPress={() => onSelect(option.id)}
              style={({ pressed }) => [
                styles.tab,
                {
                  borderBottomColor: isSelected
                    ? theme.colors.textPrimary
                    : 'transparent',
                  opacity: pressed && !isSelected ? 0.7 : 1,
                },
              ]}
            >
              <AppText
                variant="caption"
                style={{
                  color: isSelected
                    ? theme.colors.textPrimary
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
    </View>
  );
}

const styles = StyleSheet.create({
  stripWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  tab: {
    paddingVertical: 10,
    borderBottomWidth: 2,
  },
});
