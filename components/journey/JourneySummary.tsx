import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui';
import {
  getMetroLineToken,
  type MetroLineTokenId,
} from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';

export interface JourneySummaryProps {
  durationLabel: string;
  fareLabel: string;
  stopsLabel: string;
  changesLabel: string;
  walkDistanceLabel?: string | null;
  lineRibbonIds?: readonly MetroLineTokenId[];
  isRecommended?: boolean;
  recommendationReason?: string | null;
  highlightTags?: readonly string[];
}

export function JourneySummary({
  durationLabel,
  fareLabel,
  stopsLabel,
  changesLabel,
  walkDistanceLabel,
  lineRibbonIds,
  isRecommended = false,
  recommendationReason,
  highlightTags,
}: JourneySummaryProps) {
  const { theme } = useTheme();

  const nonRecommendedTags = (highlightTags ?? []).filter(
    (tag) => tag !== 'Recommended',
  );

  return (
    <View
      accessibilityLabel={`Primary route summary: ${durationLabel}, ${fareLabel}, ${stopsLabel}, ${changesLabel}`}
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.surfaceElevated,
          borderColor: isRecommended
            ? theme.colors.accent
            : theme.colors.border,
          borderRadius: theme.radii.lg,
        },
      ]}
    >
      {isRecommended ? (
        <View
          style={[
            styles.recommendBanner,
            {
              backgroundColor: theme.colors.accentSoft,
              borderRadius: theme.radii.sm,
            },
          ]}
        >
          <Ionicons name="checkmark-circle-outline" size={14} color={theme.colors.accentText} />
          <AppText
            variant="label"
            style={[styles.recommendText, { color: theme.colors.accentText }]}
          >
            {recommendationReason
              ? `SMART RECOMMENDED · ${recommendationReason}`
              : 'SMART RECOMMENDED'}
          </AppText>
        </View>
      ) : null}

      {lineRibbonIds && lineRibbonIds.length > 0 ? (
        <View style={styles.ribbonRow}>
          {lineRibbonIds.map((tokenId, idx) => {
            const token = getMetroLineToken(tokenId);
            return (
              <View key={`${tokenId}-${idx}`} style={styles.ribbonItem}>
                {idx > 0 ? (
                  <Ionicons
                    name="arrow-forward"
                    size={13}
                    color={theme.colors.textTertiary}
                    style={styles.ribbonArrow}
                  />
                ) : null}
                <View
                  style={[
                    styles.ribbonPill,
                    {
                      backgroundColor: token.color,
                      borderRadius: theme.radii.pill,
                    },
                  ]}
                >
                  <Text style={[styles.ribbonText, { color: token.textOnColor }]}>
                    {`${token.label} Line`}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {/* Primary Hero Metrics */}
      <View style={styles.metricsGrid}>
        <View style={styles.metricCell}>
          <AppText variant="label" tone="tertiary">
            DURATION
          </AppText>
          <AppText variant="display" tone="primary" style={styles.tabular}>
            {durationLabel}
          </AppText>
        </View>

        <View
          style={[styles.divider, { backgroundColor: theme.colors.border }]}
        />

        <View style={styles.metricCell}>
          <AppText variant="label" tone="tertiary">
            FARE
          </AppText>
          <AppText variant="title" tone="primary" style={styles.tabular}>
            {fareLabel}
          </AppText>
        </View>

        <View
          style={[styles.divider, { backgroundColor: theme.colors.border }]}
        />

        <View style={styles.metricCell}>
          <AppText variant="label" tone="tertiary">
            STOPS / XFER
          </AppText>
          <AppText variant="labelLg" tone="secondary" style={styles.tabular}>
            {`${stopsLabel} · ${changesLabel}`}
          </AppText>
        </View>
      </View>

      {walkDistanceLabel || nonRecommendedTags.length > 0 ? (
        <View
          style={[styles.footerRow, { borderTopColor: theme.colors.border }]}
        >
          {walkDistanceLabel ? (
            <View style={styles.walkInfo}>
              <Ionicons
                name="walk-outline"
                size={14}
                color={theme.colors.textSecondary}
              />
              <AppText variant="caption" tone="secondary" style={styles.tabular}>
                {walkDistanceLabel}
              </AppText>
            </View>
          ) : (
            <View style={styles.walkInfo}>
              <Ionicons
                name="checkmark-circle-outline"
                size={14}
                color={theme.colors.statusPositive}
              />
              <AppText variant="caption" tone="secondary">
                No interchange walk
              </AppText>
            </View>
          )}

          {nonRecommendedTags.length > 0 ? (
            <View style={styles.tagRow}>
              {nonRecommendedTags.slice(0, 2).map((tag) => (
                <View
                  key={tag}
                  style={[
                    styles.tagChip,
                    {
                      backgroundColor: theme.colors.surfaceContainer,
                      borderRadius: theme.radii.pill,
                    },
                  ]}
                >
                  <AppText variant="label" tone="secondary">
                    {tag}
                  </AppText>
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    padding: 16,
    gap: 14,
  },
  recommendBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  recommendText: {
    flex: 1,
    fontWeight: '600',
  },
  ribbonRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  ribbonItem: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  ribbonArrow: {
    marginRight: 6,
  },
  ribbonPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  ribbonText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '700',
  },
  metricsGrid: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  metricCell: {
    gap: 2,
    flexShrink: 1,
  },
  divider: {
    width: 1,
    height: 32,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  footerRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 10,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  walkInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagChip: {
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
});
