import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText, GlassSurface } from '@/components/ui';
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
  /** Optional corridor hex color(s) for the subtle 1px top specular catch-light. */
  accentColors?: readonly string[];
}

/**
 * Uncluttered editorial hero row for Route Results: duration + fare pill on
 * top row, full-width single-line summary metadata below so nothing orphans.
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
  accentColors,
}: JourneySummaryProps) {
  const { theme } = useTheme();
  const displayFarePill = farePillLabel ?? fareLabel;

  const metaParts: string[] = [stopsLabel, changesLabel];
  if (walkDistanceLabel) {
    metaParts.push(walkDistanceLabel);
  }

  return (
    <GlassSurface
      disableAndroidBlur
      borderRadius={theme.radii.lg}
      accentColors={accentColors}
      contentStyle={styles.heroCardContent}
    >
      <View
        accessibilityLabel={`Primary route summary: ${durationLabel}, ${displayFarePill}, ${stopsLabel}, ${changesLabel}`}
        style={styles.heroWrap}
      >
      <View style={styles.heroTopRow}>
        <Text
          style={[
            styles.heroDuration,
            TABULAR_NUMS_STYLE,
            { color: theme.colors.textPrimary },
          ]}
        >
          {durationLabel}
        </Text>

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
                  : theme.colors.surface,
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
              size={15}
              color={theme.colors.textSecondary}
            />
          </Pressable>
        ) : (
          <View
            style={[
              styles.farePillButton,
              {
                backgroundColor: theme.colors.surface,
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

      {/* Full-width summary metadata row so nothing wraps awkwardly */}
      <View style={styles.metaStack}>
        <AppText variant="caption" tone="secondary" tabular>
          {metaParts.join(' · ')}
        </AppText>
        {fareBreakdownLabel ? (
          <AppText variant="caption" tone="secondary" tabular>
            {fareBreakdownLabel}
          </AppText>
        ) : null}
        {isRecommended && recommendationReason ? (
          <AppText variant="caption" tone="secondary">
            {recommendationReason}
          </AppText>
        ) : null}
      </View>

      {lineRibbonIds && lineRibbonIds.length > 1 ? (
        <View style={styles.ribbonRow}>
          {lineRibbonIds.map((tokenId, idx) => {
            const token = getMetroLineToken(tokenId, theme.mode);
            return (
              <View key={`${tokenId}-${idx}`} style={styles.ribbonItem}>
                {idx > 0 ? (
                  <Ionicons
                    name="arrow-forward"
                    size={12}
                    color={theme.colors.textSecondary}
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
    </GlassSurface>
  );
}

const styles = StyleSheet.create({
  heroCardContent: {
    padding: 16,
  },
  heroWrap: {
    gap: 10,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  heroDuration: {
    fontSize: 32,
    lineHeight: 38,
    fontWeight: '700',
    letterSpacing: -0.7,
  },
  metaStack: {
    gap: 3,
  },
  farePillButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 13,
    minHeight: 38,
    borderWidth: 1,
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
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  ribbonText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '700',
  },
});
