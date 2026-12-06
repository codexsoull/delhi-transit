import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/ui';
import { getMetroLineColor } from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';
import type { RouteLineSegmentItem } from '@/types/transit';

export interface MetroLineSegmentProps {
  segment: RouteLineSegmentItem;
  isFinalSegment?: boolean;
}

export function MetroLineSegment({
  segment,
  isFinalSegment = false,
}: MetroLineSegmentProps) {
  const { theme } = useTheme();
  const lineColor = getMetroLineColor(segment.lineId);

  return (
    <View style={styles.row}>
      <View style={styles.rail}>
        <View
          style={[
            styles.dot,
            { backgroundColor: lineColor },
          ]}
        />
        <View
          style={[
            styles.line,
            { backgroundColor: lineColor },
          ]}
        />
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
          <AppText
            variant="label"
            tone="primary"
            style={styles.lineName}
          >
            {segment.lineName}
          </AppText>
          <AppText variant="caption" tone="secondary">
            {`· ${segment.directionLabel}`}
          </AppText>
        </View>

        <AppText variant="body" tone="secondary" style={styles.stationSpan}>
          {`${segment.fromStation} → ${segment.toStation} · ${segment.stopsLabel}`}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: 16,
  },
  rail: {
    width: 20,
    alignItems: 'center',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginTop: 6,
    flexShrink: 0,
  },
  line: {
    width: 2,
    flex: 1,
    minHeight: 24,
    marginVertical: 4,
  },
  endRing: {
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    marginBottom: 4,
    flexShrink: 0,
  },
  content: {
    flex: 1,
    gap: 4,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  lineName: {
    fontWeight: '600',
  },
  stationSpan: {
    fontVariant: ['tabular-nums'],
  },
});
