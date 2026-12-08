import { useCallback, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText } from '@/components/ui';
import { getMetroLineColor, resolveMetroLineTokenId } from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';
import type { SchematicLayout } from '@/services/network/schematicLayout';

const ZOOM_LEVELS = [1, 1.6, 2.5, 4] as const;
const TRACK_THICKNESS = 3;

export interface NetworkMapCanvasProps {
  readonly layout: SchematicLayout;
  /** When set, only this line is drawn at full strength. */
  readonly highlightLineId: string | null;
  readonly onSelectStation: (stationId: string) => void;
}

/**
 * Pan & zoom offline network map drawn with plain Views (no native map or
 * SVG dependency). Tracks come from real TRACK edges; stations sit at their
 * snapshot coordinates.
 */
export function NetworkMapCanvas({
  layout,
  highlightLineId,
  onSelectStation,
}: NetworkMapCanvasProps) {
  const { theme } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const viewportWidth = Math.max(280, Math.min(windowWidth - 32, 640));
  const viewportHeight = Math.round(Math.min(560, viewportWidth * 1.2));

  const [zoomIndex, setZoomIndex] = useState(0);
  const zoom = ZOOM_LEVELS[zoomIndex]!;

  // Fit the whole network inside the viewport at zoom 1.
  const fitWidth = Math.min(viewportWidth, viewportHeight * layout.aspectRatio);
  const canvasWidth = Math.round(fitWidth * zoom);
  const canvasHeight = Math.round((fitWidth / layout.aspectRatio) * zoom);

  const hScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const vScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const offsetRef = useRef({ x: 0, y: 0 });

  const changeZoom = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, nextIndex));
      if (clamped === zoomIndex) return;
      const ratio = ZOOM_LEVELS[clamped]! / ZOOM_LEVELS[zoomIndex]!;
      // Keep the current viewport centre in place across zoom steps.
      const centreX = offsetRef.current.x + viewportWidth / 2;
      const centreY = offsetRef.current.y + viewportHeight / 2;
      const nextX = Math.max(0, centreX * ratio - viewportWidth / 2);
      const nextY = Math.max(0, centreY * ratio - viewportHeight / 2);
      setZoomIndex(clamped);
      requestAnimationFrame(() => {
        hScrollRef.current?.scrollTo({ x: nextX, animated: false });
        vScrollRef.current?.scrollTo({ y: nextY, animated: false });
        offsetRef.current = { x: nextX, y: nextY };
      });
    },
    [viewportHeight, viewportWidth, zoomIndex],
  );

  const onHScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offsetRef.current.x = e.nativeEvent.contentOffset.x;
  };
  const onVScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    offsetRef.current.y = e.nativeEvent.contentOffset.y;
  };

  const lineColorById = useMemo(() => {
    const map = new Map<string, string>();
    for (const line of layout.lines) {
      map.set(
        line.lineId,
        getMetroLineColor(resolveMetroLineTokenId(line.lineCode, line.lineId)),
      );
    }
    return map;
  }, [layout.lines]);

  const segmentViews = useMemo(
    () =>
      layout.segments.map((seg) => {
        const x1 = seg.x1 * canvasWidth;
        const y1 = seg.y1 * canvasHeight;
        const x2 = seg.x2 * canvasWidth;
        const y2 = seg.y2 * canvasHeight;
        const length = Math.hypot(x2 - x1, y2 - y1);
        const angle = Math.atan2(y2 - y1, x2 - x1);
        const dimmed = highlightLineId !== null && seg.lineId !== highlightLineId;
        return (
          <View
            key={seg.segmentId}
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: (x1 + x2) / 2 - length / 2,
              top: (y1 + y2) / 2 - TRACK_THICKNESS / 2,
              width: length,
              height: TRACK_THICKNESS,
              borderRadius: TRACK_THICKNESS / 2,
              backgroundColor: lineColorById.get(seg.lineId) ?? theme.colors.textTertiary,
              opacity: dimmed ? 0.15 : 1,
              transform: [{ rotate: `${angle}rad` }],
            }}
          />
        );
      }),
    [canvasHeight, canvasWidth, highlightLineId, layout.segments, lineColorById, theme.colors.textTertiary],
  );

  const stationViews = useMemo(
    () =>
      layout.stations.map((stn) => {
        const onHighlighted =
          highlightLineId === null || stn.lineIds.includes(highlightLineId);
        const size = stn.isInterchange ? 11 : 7;
        const showLabel =
          zoom >= 2.5 ||
          (zoom >= 1.6 && (stn.isInterchange || highlightLineId !== null) && onHighlighted);
        const ringColor =
          stn.isInterchange
            ? theme.colors.textPrimary
            : lineColorById.get(highlightLineId ?? stn.lineIds[0] ?? '') ??
              theme.colors.textSecondary;
        const cx = stn.x * canvasWidth;
        const cy = stn.y * canvasHeight;
        return (
          <Pressable
            key={stn.stationId}
            accessibilityRole="button"
            accessibilityLabel={`${stn.stationName} station`}
            hitSlop={10}
            onPress={() => onSelectStation(stn.stationId)}
            style={[
              styles.stationHit,
              {
                left: cx - size / 2,
                top: cy - size / 2,
                opacity: onHighlighted ? 1 : 0.25,
              },
            ]}
          >
            <View
              style={{
                width: size,
                height: size,
                borderRadius: size / 2,
                borderWidth: stn.isInterchange ? 2 : 1.5,
                borderColor: ringColor,
                backgroundColor: stn.isInterchange
                  ? theme.colors.surface
                  : theme.colors.background,
              }}
            />
            {showLabel ? (
              <View pointerEvents="none" style={[styles.stationLabelWrap, { left: size + 3, top: -4 }]}>
                <AppText
                  variant="caption"
                  numberOfLines={1}
                  style={[
                    styles.stationLabel,
                    {
                      color: theme.colors.textSecondary,
                      fontWeight: stn.isInterchange ? '600' : '400',
                    },
                  ]}
                >
                  {stn.stationName}
                </AppText>
              </View>
            ) : null}
          </Pressable>
        );
      }),
    [canvasHeight, canvasWidth, highlightLineId, layout.stations, lineColorById, onSelectStation, theme.colors, zoom],
  );

  return (
    <View
      style={[
        styles.viewport,
        {
          height: viewportHeight,
          borderColor: theme.colors.border,
          borderRadius: theme.radii.md,
          backgroundColor: theme.colors.surfaceContainer,
        },
      ]}
    >
      <ScrollView
        ref={vScrollRef}
        nestedScrollEnabled
        onScroll={onVScroll}
        scrollEventThrottle={32}
        showsVerticalScrollIndicator={false}
      >
        <ScrollView
          ref={hScrollRef}
          horizontal
          nestedScrollEnabled
          onScroll={onHScroll}
          scrollEventThrottle={32}
          showsHorizontalScrollIndicator={false}
        >
          <View
            style={{
              width: Math.max(canvasWidth, viewportWidth),
              height: Math.max(canvasHeight, viewportHeight),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <View style={{ width: canvasWidth, height: canvasHeight }}>
              {segmentViews}
              {stationViews}
            </View>
          </View>
        </ScrollView>
      </ScrollView>

      <View style={styles.zoomControls}>
        {zoomIndex > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Reset zoom from ${zoom}x to 1x`}
            onPress={() => changeZoom(0)}
            style={({ pressed }) => [
              styles.zoomBtn,
              {
                backgroundColor: pressed
                  ? theme.colors.surfaceContainerHigh
                  : theme.colors.surfaceElevated,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <AppText variant="caption" style={{ fontSize: 10, fontWeight: '600' }}>
              {`${zoom}×`}
            </AppText>
          </Pressable>
        ) : null}
        {(
          [
            { icon: 'add', delta: 1, label: 'Zoom in' },
            { icon: 'remove', delta: -1, label: 'Zoom out' },
          ] as const
        ).map((ctrl) => {
          const disabled =
            ctrl.delta > 0 ? zoomIndex === ZOOM_LEVELS.length - 1 : zoomIndex === 0;
          return (
            <Pressable
              key={ctrl.icon}
              accessibilityRole="button"
              accessibilityLabel={ctrl.label}
              disabled={disabled}
              onPress={() => changeZoom(zoomIndex + ctrl.delta)}
              style={({ pressed }) => [
                styles.zoomBtn,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfaceContainerHigh
                    : theme.colors.surfaceElevated,
                  borderColor: theme.colors.border,
                  opacity: disabled ? 0.4 : 1,
                },
              ]}
            >
              <Ionicons name={ctrl.icon} size={18} color={theme.colors.textPrimary} />
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: {
    width: '100%',
    overflow: 'hidden',
    borderWidth: 1,
  },
  stationHit: {
    position: 'absolute',
  },
  stationLabelWrap: {
    position: 'absolute',
    width: 140,
  },
  stationLabel: {
    width: 140,
    fontSize: 10,
    lineHeight: 13,
  },
  zoomControls: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    gap: 8,
  },
  zoomBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
