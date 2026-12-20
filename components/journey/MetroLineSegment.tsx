import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui';
import { getMetroLineToken } from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';
import type { RouteLineSegmentItem } from '@/types/transit';
import { selectionTick } from '@/utils/haptics';

export interface MetroLineSegmentProps {
  segment: RouteLineSegmentItem;
  isFinalSegment?: boolean;
}

export function MetroLineSegment({
  segment,
  isFinalSegment = false,
}: MetroLineSegmentProps) {
  const { theme } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const lineToken = getMetroLineToken(segment.lineId, theme.mode);
  const lineColor = lineToken.color;
  const intermediateStations = segment.intermediateStations ?? [];
  const hasIntermediate = intermediateStations.length > 0;

  const stopsAndDuration = segment.durationLabel
    ? `${segment.stopsLabel} · ${segment.durationLabel}`
    : segment.stopsLabel;

  return (
    <View style={styles.row}>
      <View style={styles.rail}>
        <View style={[styles.dot, { backgroundColor: lineColor }]} />
        <View style={[styles.line, { backgroundColor: lineColor }]} />
        {isFinalSegment ? (
          <View
            style={[
              styles.endRing,
              {
                borderColor: lineColor,
                backgroundColor: theme.colors.background,
              },
            ]}
          />
        ) : null}
      </View>

      <View
        style={[
          styles.content,
          {
            paddingBottom: isFinalSegment
              ? theme.spacing.sm
              : theme.spacing.xxl,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <View
            style={[
              styles.lineBadge,
              {
                backgroundColor: lineColor,
                borderRadius: theme.radii.pill,
              },
            ]}
          >
            <Text style={[styles.lineBadgeText, { color: lineToken.textOnColor }]}>
              {segment.lineName}
            </Text>
          </View>
          <AppText variant="caption" tone="secondary" style={styles.direction} tabular>
            {segment.platformLabel
              ? `${segment.platformLabel} · ${segment.directionLabel}`
              : segment.directionLabel}
          </AppText>
        </View>

        <View style={styles.stationEndpointBlock}>
          <AppText variant="bodyMedium" tone="primary">
            {segment.fromStation}
          </AppText>

          <View style={styles.stopsMetaRow}>
            {hasIntermediate ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  expanded
                    ? 'Hide intermediate stops'
                    : `Show ${intermediateStations.length} intermediate stops`
                }
                onPress={() => {
                  selectionTick();
                  setExpanded((prev) => !prev);
                }}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.stopsToggle,
                  {
                    backgroundColor: pressed
                      ? theme.colors.surfaceContainerHigh
                      : theme.colors.surface,
                    borderColor: theme.colors.hairline,
                    borderRadius: theme.radii.sm,
                  },
                ]}
              >
                <AppText variant="caption" tone="primary" style={styles.tabular}>
                  {expanded
                    ? `Hide ${intermediateStations.length} stops`
                    : stopsAndDuration}
                </AppText>
                <Ionicons
                  name={expanded ? 'chevron-up' : 'chevron-down'}
                  size={14}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
            ) : (
              <AppText variant="caption" tone="secondary" style={styles.tabular}>
                {stopsAndDuration}
              </AppText>
            )}

            {segment.frequencyLabel ? (
              <AppText variant="caption" tone="secondary" tabular>
                {segment.frequencyLabel}
              </AppText>
            ) : null}
          </View>

          {expanded && hasIntermediate ? (
            <View
              style={[
                styles.intermediateList,
                { borderLeftColor: lineColor },
              ]}
            >
              {intermediateStations.map((stationName, index) => (
                <AppText
                  key={`${segment.id}-stop-${index}`}
                  variant="caption"
                  tone="secondary"
                >
                  {stationName}
                </AppText>
              ))}
            </View>
          ) : null}

          <AppText variant="bodyMedium" tone="primary">
            {segment.toStation}
          </AppText>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 14,
  },
  rail: {
    width: 20,
    alignItems: 'center',
  },
  dot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    marginTop: 5,
    flexShrink: 0,
  },
  line: {
    width: 3.5,
    flex: 1,
    minHeight: 32,
    marginVertical: 4,
    borderRadius: 1.75,
  },
  endRing: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2.5,
    marginBottom: 4,
    flexShrink: 0,
  },
  content: {
    flex: 1,
    gap: 8,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  lineBadge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  lineBadgeText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '700',
  },
  direction: {
    flexShrink: 1,
  },
  stationEndpointBlock: {
    gap: 6,
  },
  stopsMetaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
  },
  stopsToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: StyleSheet.hairlineWidth,
  },
  intermediateList: {
    borderLeftWidth: 2,
    paddingLeft: 10,
    paddingVertical: 4,
    gap: 4,
    marginLeft: 2,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
