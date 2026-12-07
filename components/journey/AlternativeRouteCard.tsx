import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui';
import {
  getMetroLineColor,
  type MetroLineTokenId,
} from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';

export interface AlternativeRouteCardProps {
  durationLabel: string;
  fareLabel: string;
  descriptor: string;
  lineRibbonIds?: readonly MetroLineTokenId[];
  highlightTags?: readonly string[];
  showTopDivider?: boolean;
  onPress: () => void;
}

export function AlternativeRouteCard({
  durationLabel,
  fareLabel,
  descriptor,
  lineRibbonIds,
  highlightTags,
  showTopDivider = false,
  onPress,
}: AlternativeRouteCardProps) {
  const { theme } = useTheme();
  const summaryText = `${durationLabel} · ${fareLabel}`;
  const visibleTag = (highlightTags ?? []).find((t) => t !== 'Recommended');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Select alternative route: ${summaryText}, ${descriptor}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        {
          borderTopWidth: showTopDivider ? 1 : 0,
          borderTopColor: theme.colors.border,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <View style={styles.mainCol}>
        <View style={styles.topRow}>
          {lineRibbonIds && lineRibbonIds.length > 0 ? (
            <View style={styles.dotsRow}>
              {lineRibbonIds.map((tokenId, idx) => (
                <View
                  key={`${tokenId}-${idx}`}
                  style={[
                    styles.lineDot,
                    { backgroundColor: getMetroLineColor(tokenId) },
                  ]}
                />
              ))}
            </View>
          ) : null}
          <AppText variant="bodyMedium" tone="primary" style={styles.summary}>
            {summaryText}
          </AppText>
          {visibleTag ? (
            <View
              style={[
                styles.tagPill,
                {
                  backgroundColor: theme.colors.surfaceContainerHigh,
                  borderRadius: theme.radii.pill,
                },
              ]}
            >
              <AppText variant="label" tone="secondary">
                {visibleTag}
              </AppText>
            </View>
          ) : null}
        </View>

        <AppText variant="caption" tone="secondary" numberOfLines={1}>
          {descriptor}
        </AppText>
      </View>

      <Ionicons
        name="chevron-forward"
        size={16}
        color={theme.colors.textSecondary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    minHeight: 54,
    gap: 12,
  },
  mainCol: {
    flex: 1,
    gap: 4,
  },
  topRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  lineDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
  },
  summary: {
    fontVariant: ['tabular-nums'],
  },
  tagPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
});
