import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui';
import {
  getMetroLineToken,
  type MetroLineTokenId,
} from '@/constants/metroLines';
import { TABULAR_NUMS_STYLE } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

export interface JourneySummaryProps {
  durationLabel: string;
  fareLabel: string;
  farePillLabel?: string | null;
  fareBreakdownLabel?: string | null;
  stopsLabel: string;
  changesLabel: string;
  walkDistanceLabel?: string | null;
  lineRibbonIds?: readonly MetroLineTokenId[];
  isRecommended?: boolean;
  recommendationReason?: string | null;
  highlightTags?: readonly string[];
  onPressFare?: () => void;
  farePanelOpen?: boolean;
}

/**
 * Borderless editorial hero row for Route Results.
 */
export function JourneySummary({
  durationLabel,
  fareLabel,
  farePillLabel,
  fareBreakdownLabel,
  stopsLabel,
  changesLabel,
  walkDistanceLabel,
  lineRibbonIds,
  isRecommended = false,
  recommendationReason,
  onPressFare,
  farePanelOpen = false,
}: JourneySummaryProps) {
  const { theme } = useTheme();
  const displayFarePill = farePillLabel ?? fareLabel;

  const metaParts: string[] = [stopsLabel, changesLabel];
  if (walkDistanceLabel) {
    metaParts.push(walkDistanceLabel);
  }

  return (
    <View
      accessibilityLabel={`Primary route summary: ${durationLabel}, ${displayFarePill}, ${stopsLabel}, ${changesLabel}`}
      style={[
        styles.heroWrap,
        { borderBottomColor: theme.colors.hairline },
      ]}
    >
      <View style={styles.heroTopRow}>
        {/* Left: big tabular duration + quiet subtext */}
        <View style={styles.durationCol}>
          <Text
            style={[
              styles.heroDuration,
              TABULAR_NUMS_STYLE,
              { color: theme.colors.textPrimary },
            ]}
          >
            {durationLabel}
          </Text>
          <AppText variant="caption" tone="secondary" tabular>
            {metaParts.join(' · ')}
          </AppText>
          {fareBreakdownLabel ? (
            <AppText variant="caption" tone="tertiary" tabular style={{ marginTop: 2 }}>
              {fareBreakdownLabel}
            </AppText>
          ) : null}
          {isRecommended && recommendationReason ? (
            <AppText variant="caption" tone="tertiary" style={{ marginTop: 2 }}>
              {recommendationReason}
            </AppText>
          ) : null}
        </View>

        {/* Right: visibly tappable inline fare pill */}
        {onPressFare ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Change fare payment or day type. Currently ${displayFarePill}`}
            accessibilityState={{ expanded: farePanelOpen }}
            onPress={onPressFare}
            style={({ pressed }) => [
              styles.farePillButton,
              {
                backgroundColor: pressed || farePanelOpen
                  ? theme.colors.surfacePressed
                  : theme.colors.surfaceElevated,
                borderColor: farePanelOpen
                  ? theme.colors.borderStrong
                  : theme.colors.hairline,
                borderRadius: theme.radii.pill,
              },
            ]}
          >
            <AppText
              variant="labelLg"
              tone="primary"
              tabular
              numberOfLines={1}
            >
              {displayFarePill}
            </AppText>
            <Ionicons
              name={farePanelOpen ? 'chevron-up' : 'chevron-down'}
              size={14}
              color={theme.colors.textSecondary}
            />
          </Pressable>
        ) : (
          <View
            style={[
              styles.farePillButton,
              {
                backgroundColor: theme.colors.surfaceElevated,
                borderColor: theme.colors.hairline,
                borderRadius: theme.radii.pill,
              },
            ]}
          >
            <AppText variant="labelLg" tone="primary" tabular>
              {displayFarePill}
            </AppText>
          </View>
        )}
      </View>

      {lineRibbonIds && lineRibbonIds.length > 1 ? (
        <View style={styles.ribbonRow}>
          {lineRibbonIds.map((tokenId, idx) => {
            const token = getMetroLineToken(tokenId);
            return (
              <View key={`${tokenId}-${idx}`} style={styles.ribbonItem}>
                {idx > 0 ? (
                  <Ionicons
                    name="arrow-forward"
                    size={12}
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
                    {token.label}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  heroWrap: {
    paddingBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 12,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  durationCol: {
    flex: 1,
    gap: 2,
  },
  heroDuration: {
    fontSize: 32,
    lineHeight: 36,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  farePillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 2,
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
    marginRight: 5,
  },
  ribbonPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  ribbonText: {
    fontSize: 11.5,
    lineHeight: 14,
    fontWeight: '700',
  },
});
