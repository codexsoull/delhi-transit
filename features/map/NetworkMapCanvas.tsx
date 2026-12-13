import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  PanResponder,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { AppText, Badge, Button } from '@/components/ui';
import {
  getMetroLineColor,
  getMetroLineToken,
  resolveMetroLineTokenId,
} from '@/constants/metroLines';
import { useTheme } from '@/hooks/useTheme';
import {
  selectVisibleStationLabels,
  type SchematicLayout,
  type SchematicStationPoint,
} from '@/services/network/schematicLayout';
import { formatMetroLineShortLabel } from '@/services/stations/textFormatters';

const MIN_SCALE = 1;
const MAX_SCALE = 6;
const ZOOM_STEP = 1.45;
const CULL_MARGIN_PX = 48;

interface ViewportTransform {
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
}

function clampScale(value: number): number {
  return Math.max(MIN_SCALE, Math.min(MAX_SCALE, value));
}

function clampTranslation(
  tx: number,
  ty: number,
  scale: number,
  worldWidth: number,
  worldHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { readonly tx: number; readonly ty: number } {
  const scaledW = worldWidth * scale;
  const scaledH = worldHeight * scale;
  const centeredX = (viewportWidth - scaledW) / 2;
  const centeredY = (viewportHeight - scaledH) / 2;

  const minX =
    scaledW <= viewportWidth ? centeredX : viewportWidth - scaledW - 16;
  const maxX = scaledW <= viewportWidth ? centeredX : 16;
  const minY =
    scaledH <= viewportHeight ? centeredY : viewportHeight - scaledH - 16;
  const maxY = scaledH <= viewportHeight ? centeredY : 16;

  return {
    tx: Math.max(minX, Math.min(maxX, tx)),
    ty: Math.max(minY, Math.min(maxY, ty)),
  };
}

function touchPairGeometry(
  touches: readonly { readonly pageX: number; readonly pageY: number }[],
): { readonly dist: number; readonly midX: number; readonly midY: number } {
  const t0 = touches[0]!;
  const t1 = touches[1]!;
  const dist = Math.hypot(t1.pageX - t0.pageX, t1.pageY - t0.pageY);
  return {
    dist: Math.max(dist, 1),
    midX: (t0.pageX + t1.pageX) / 2,
    midY: (t0.pageY + t1.pageY) / 2,
  };
}

export interface NetworkMapCanvasProps {
  readonly layout: SchematicLayout;
  readonly highlightLineId: string | null;
  readonly onSelectStation: (stationId: string) => void;
}

/**
 * Interactive 2-finger pinch-to-zoom and 2D pan offline network map canvas.
 */
export function NetworkMapCanvas({
  layout,
  highlightLineId,
  onSelectStation,
}: NetworkMapCanvasProps) {
  const { theme } = useTheme();
  const containerRef = useRef<ComponentRef<typeof View>>(null);
  const [viewport, setViewport] = useState({ width: 320, height: 420 });
  const viewportPageOriginRef = useRef({ x: 0, y: 0 });

  const fitWidth = useMemo(
    () => Math.min(viewport.width, viewport.height * layout.aspectRatio),
    [layout.aspectRatio, viewport.height, viewport.width],
  );
  const worldWidth = Math.max(120, fitWidth);
  const worldHeight = Math.max(120, fitWidth / layout.aspectRatio);

  const [transform, setTransform] = useState<ViewportTransform>(() => ({
    scale: 1,
    tx: 0,
    ty: 0,
  }));
  const transformRef = useRef(transform);
  transformRef.current = transform;

  const [selectedStation, setSelectedStation] =
    useState<SchematicStationPoint | null>(null);

  const dimsRef = useRef({ worldWidth, worldHeight, viewport });
  dimsRef.current = { worldWidth, worldHeight, viewport };

  // Re-center map when viewport or layout changes while unzoomed (or clamp existing zoom)
  useEffect(() => {
    setTransform((prev) => {
      const clamped = clampTranslation(
        prev.scale === 1 ? (viewport.width - worldWidth) / 2 : prev.tx,
        prev.scale === 1 ? (viewport.height - worldHeight) / 2 : prev.ty,
        prev.scale,
        worldWidth,
        worldHeight,
        viewport.width,
        viewport.height,
      );
      return { scale: prev.scale, tx: clamped.tx, ty: clamped.ty };
    });
  }, [viewport.height, viewport.width, worldHeight, worldWidth]);

  const zoomAtPoint = useCallback(
    (nextScaleRaw: number, focalX: number, focalY: number) => {
      const cur = transformRef.current;
      const nextScale = clampScale(nextScaleRaw);
      const { worldWidth: ww, worldHeight: wh, viewport: vp } = dimsRef.current;
      const worldX = (focalX - cur.tx) / cur.scale;
      const worldY = (focalY - cur.ty) / cur.scale;
      const clamped = clampTranslation(
        focalX - worldX * nextScale,
        focalY - worldY * nextScale,
        nextScale,
        ww,
        wh,
        vp.width,
        vp.height,
      );
      setTransform({ scale: nextScale, tx: clamped.tx, ty: clamped.ty });
    },
    [],
  );

  const handleZoomButton = useCallback(
    (nextScaleRaw: number) => {
      const { viewport: vp } = dimsRef.current;
      zoomAtPoint(nextScaleRaw, vp.width / 2, vp.height / 2);
    },
    [zoomAtPoint],
  );

  const handleResetView = useCallback(() => {
    const { worldWidth: ww, worldHeight: wh, viewport: vp } = dimsRef.current;
    const clamped = clampTranslation(
      (vp.width - ww) / 2,
      (vp.height - wh) / 2,
      1,
      ww,
      wh,
      vp.width,
      vp.height,
    );
    setTransform({ scale: 1, tx: clamped.tx, ty: clamped.ty });
  }, []);

  // Gesture state refs
  const gestureRef = useRef({
    mode: 'none' as 'none' | 'pan' | 'pinch',
    didMove: false,
    hadMultiTouch: false,
    startTx: 0,
    startTy: 0,
    startScale: 1,
    panStartX: 0,
    panStartY: 0,
    pinchStartDist: 1,
    pinchWorldX: 0,
    pinchWorldY: 0,
  });

  const lastTapRef = useRef({ time: 0, x: 0, y: 0 });
  const latestDepsRef = useRef({ layout, highlightLineId });
  latestDepsRef.current = { layout, highlightLineId };

  const measureViewportOrigin = useCallback(() => {
    containerRef.current?.measureInWindow((x, y) => {
      viewportPageOriginRef.current = { x, y };
    });
  }, []);

  const handleContainerLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const { width, height } = e.nativeEvent.layout;
      if (width > 0 && height > 0) {
        setViewport((prev) =>
          Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
            ? prev
            : { width, height },
        );
        measureViewportOrigin();
      }
    },
    [measureViewportOrigin],
  );

  const handleTapAt = useCallback(
    (tapX: number, tapY: number) => {
      const now = Date.now();
      const prevTap = lastTapRef.current;
      const cur = transformRef.current;
      const { worldWidth: ww, worldHeight: wh } = dimsRef.current;
      const { layout: lyt, highlightLineId: hl } = latestDepsRef.current;

      // Hit test nearest station first within 26px screen radius
      let bestStation: SchematicStationPoint | null = null;
      let bestDistSq = 26 * 26;
      for (const stn of lyt.stations) {
        const sx = stn.x * ww * cur.scale + cur.tx;
        const sy = stn.y * wh * cur.scale + cur.ty;
        const dx = sx - tapX;
        const dy = sy - tapY;
        const dSq = dx * dx + dy * dy;
        const onHighlighted = hl === null || stn.lineIds.includes(hl);
        const effectiveDistSq = onHighlighted ? dSq : dSq * 2.2;
        if (effectiveDistSq < bestDistSq) {
          bestDistSq = effectiveDistSq;
          bestStation = stn;
        }
      }

      if (bestStation) {
        lastTapRef.current = { time: 0, x: tapX, y: tapY };
        setSelectedStation(bestStation);
        return;
      }

      // Check double-tap on empty space to zoom in / reset
      if (
        now - prevTap.time < 280 &&
        Math.hypot(tapX - prevTap.x, tapY - prevTap.y) < 32
      ) {
        lastTapRef.current = { time: 0, x: 0, y: 0 };
        if (cur.scale >= MAX_SCALE - 0.8) {
          handleResetView();
        } else {
          zoomAtPoint(cur.scale * 1.85, tapX, tapY);
        }
        return;
      }

      lastTapRef.current = { time: now, x: tapX, y: tapY };
      setSelectedStation(null);
    },
    [handleResetView, zoomAtPoint],
  );

  const initGestureFromTouches = useCallback((evt: GestureResponderEvent) => {
    const touches = evt.nativeEvent.touches;
    const cur = transformRef.current;
    const g = gestureRef.current;
    const origin = viewportPageOriginRef.current;

    if (touches.length >= 2) {
      const geom = touchPairGeometry(touches);
      const localMidX = geom.midX - origin.x;
      const localMidY = geom.midY - origin.y;
      g.mode = 'pinch';
      g.hadMultiTouch = true;
      g.didMove = true;
      g.startScale = cur.scale;
      g.pinchStartDist = geom.dist;
      g.pinchWorldX = (localMidX - cur.tx) / cur.scale;
      g.pinchWorldY = (localMidY - cur.ty) / cur.scale;
    } else if (touches.length === 1) {
      const t = touches[0]!;
      g.mode = 'pan';
      g.startTx = cur.tx;
      g.startTy = cur.ty;
      g.panStartX = t.pageX;
      g.panStartY = t.pageY;
    }
  }, []);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (evt) => {
          measureViewportOrigin();
          const g = gestureRef.current;
          g.didMove = false;
          g.hadMultiTouch = evt.nativeEvent.touches.length >= 2;
          initGestureFromTouches(evt);
        },
        onPanResponderMove: (evt) => {
          const touches = evt.nativeEvent.touches;
          const g = gestureRef.current;
          const { worldWidth: ww, worldHeight: wh, viewport: vp } =
            dimsRef.current;
          const origin = viewportPageOriginRef.current;

          if (touches.length >= 2) {
            if (g.mode !== 'pinch') {
              initGestureFromTouches(evt);
              return;
            }
            const geom = touchPairGeometry(touches);
            const localMidX = geom.midX - origin.x;
            const localMidY = geom.midY - origin.y;
            const nextScale = clampScale(
              g.startScale * (geom.dist / g.pinchStartDist),
            );
            const clamped = clampTranslation(
              localMidX - g.pinchWorldX * nextScale,
              localMidY - g.pinchWorldY * nextScale,
              nextScale,
              ww,
              wh,
              vp.width,
              vp.height,
            );
            setTransform({ scale: nextScale, tx: clamped.tx, ty: clamped.ty });
            return;
          }

          if (touches.length === 1) {
            if (g.mode !== 'pan') {
              initGestureFromTouches(evt);
              return;
            }
            const t = touches[0]!;
            const dx = t.pageX - g.panStartX;
            const dy = t.pageY - g.panStartY;
            if (!g.didMove && Math.hypot(dx, dy) > 6) {
              g.didMove = true;
            }
            if (!g.didMove) return;

            const cur = transformRef.current;
            const clamped = clampTranslation(
              g.startTx + dx,
              g.startTy + dy,
              cur.scale,
              ww,
              wh,
              vp.width,
              vp.height,
            );
            setTransform({ scale: cur.scale, tx: clamped.tx, ty: clamped.ty });
          }
        },
        onPanResponderRelease: (evt) => {
          const g = gestureRef.current;
          if (!g.didMove && !g.hadMultiTouch) {
            const ct = evt.nativeEvent.changedTouches[0];
            if (ct) {
              const origin = viewportPageOriginRef.current;
              handleTapAt(ct.pageX - origin.x, ct.pageY - origin.y);
            }
          }
          g.mode = 'none';
        },
        onPanResponderTerminate: () => {
          gestureRef.current.mode = 'none';
        },
      }),
    [handleTapAt, initGestureFromTouches, measureViewportOrigin],
  );

  const lineInfoById = useMemo(() => {
    const map = new Map<string, { color: string; code: string }>();
    for (const line of layout.lines) {
      map.set(line.lineId, {
        color: getMetroLineColor(
          resolveMetroLineTokenId(line.lineCode, line.lineId),
        ),
        code: line.lineCode,
      });
    }
    return map;
  }, [layout.lines]);

  const { scale, tx, ty } = transform;
  const trackThickness = scale >= 2.2 ? 3.2 : 2.3;
  const stationDiameterBase = scale >= 3.5 ? 7 : scale >= 1.8 ? 5.5 : 4;
  const interchangeDiameter = scale >= 3.5 ? 12 : scale >= 1.8 ? 10 : 8.5;

  const visibleSegments = useMemo(() => {
    const out = [];
    for (const seg of layout.segments) {
      const x1 = seg.x1 * worldWidth * scale + tx;
      const y1 = seg.y1 * worldHeight * scale + ty;
      const x2 = seg.x2 * worldWidth * scale + tx;
      const y2 = seg.y2 * worldHeight * scale + ty;

      if (
        (x1 < -CULL_MARGIN_PX && x2 < -CULL_MARGIN_PX) ||
        (x1 > viewport.width + CULL_MARGIN_PX &&
          x2 > viewport.width + CULL_MARGIN_PX) ||
        (y1 < -CULL_MARGIN_PX && y2 < -CULL_MARGIN_PX) ||
        (y1 > viewport.height + CULL_MARGIN_PX &&
          y2 > viewport.height + CULL_MARGIN_PX)
      ) {
        continue;
      }

      const length = Math.hypot(x2 - x1, y2 - y1);
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const dimmed =
        highlightLineId !== null && seg.lineId !== highlightLineId;
      out.push(
        <View
          key={seg.segmentId}
          style={{
            position: 'absolute',
            left: (x1 + x2) / 2 - length / 2,
            top: (y1 + y2) / 2 - trackThickness / 2,
            width: length,
            height: trackThickness,
            borderRadius: trackThickness / 2,
            backgroundColor:
              lineInfoById.get(seg.lineId)?.color ?? theme.colors.textTertiary,
            opacity: dimmed ? 0.14 : 1,
            transform: [{ rotate: `${angle}rad` }],
          }}
        />,
      );
    }
    return out;
  }, [
    highlightLineId,
    layout.segments,
    lineInfoById,
    scale,
    theme.colors.textTertiary,
    trackThickness,
    tx,
    ty,
    viewport.height,
    viewport.width,
    worldHeight,
    worldWidth,
  ]);

  const visibleStations = useMemo(() => {
    const out = [];
    for (const stn of layout.stations) {
      const cx = stn.x * worldWidth * scale + tx;
      const cy = stn.y * worldHeight * scale + ty;

      if (
        cx < -CULL_MARGIN_PX ||
        cx > viewport.width + CULL_MARGIN_PX ||
        cy < -CULL_MARGIN_PX ||
        cy > viewport.height + CULL_MARGIN_PX
      ) {
        continue;
      }

      const isSelected = selectedStation?.stationId === stn.stationId;
      const onHighlighted =
        highlightLineId === null || stn.lineIds.includes(highlightLineId);
      const size = isSelected
        ? Math.max(interchangeDiameter + 4, 13)
        : stn.isInterchange
          ? interchangeDiameter
          : stationDiameterBase;
      const ringColor = isSelected
        ? theme.colors.accent
        : stn.isInterchange
          ? theme.colors.textPrimary
          : lineInfoById.get(highlightLineId ?? stn.lineIds[0] ?? '')?.color ??
            theme.colors.textSecondary;

      out.push(
        <View
          key={stn.stationId}
          style={{
            position: 'absolute',
            left: cx - size / 2,
            top: cy - size / 2,
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: isSelected ? 2.5 : stn.isInterchange ? 2 : 1,
            borderColor: stn.isInterchange || isSelected ? ringColor : theme.colors.surfaceContainer,
            backgroundColor: isSelected
              ? theme.colors.accentSoft
              : stn.isInterchange
                ? theme.colors.surface
                : ringColor,
            opacity: onHighlighted || isSelected ? 1 : 0.2,
          }}
        />,
      );
    }
    return out;
  }, [
    highlightLineId,
    interchangeDiameter,
    layout.stations,
    lineInfoById,
    scale,
    selectedStation?.stationId,
    stationDiameterBase,
    theme.colors,
    tx,
    ty,
    viewport.height,
    viewport.width,
    worldHeight,
    worldWidth,
  ]);

  const visibleLabels = useMemo(
    () =>
      selectVisibleStationLabels(layout.stations, {
        worldWidth,
        worldHeight,
        scale,
        translateX: tx,
        translateY: ty,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        highlightLineId,
      }),
    [
      highlightLineId,
      layout.stations,
      scale,
      tx,
      ty,
      viewport.height,
      viewport.width,
      worldHeight,
      worldWidth,
    ],
  );

  return (
    <View
      ref={containerRef}
      onLayout={handleContainerLayout}
      style={[
        styles.viewport,
        {
          borderColor: theme.colors.border,
          borderRadius: theme.radii.md,
          backgroundColor: theme.colors.surfaceContainer,
        },
      ]}
    >
      {/* Interactive Gesture Surface covering the whole viewport */}
      <View style={StyleSheet.absoluteFill} {...panResponder.panHandlers}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {visibleSegments}
          {visibleStations}
          {visibleLabels.map((lbl) => (
            <View
              key={lbl.stationId}
              style={[
                styles.labelChip,
                {
                  left: lbl.screenX,
                  top: lbl.screenY,
                  backgroundColor: `${theme.colors.surfaceContainer}D9`,
                },
              ]}
            >
              <AppText
                variant="caption"
                numberOfLines={1}
                style={{
                  fontSize: 10,
                  lineHeight: 13,
                  color: lbl.isInterchange
                    ? theme.colors.textPrimary
                    : theme.colors.textSecondary,
                  fontWeight: lbl.isInterchange ? '600' : '400',
                }}
              >
                {lbl.stationName}
              </AppText>
            </View>
          ))}
        </View>
      </View>

      {/* Top-left subtle zoom readout */}
      <View
        pointerEvents="none"
        style={[
          styles.zoomPill,
          {
            backgroundColor: theme.colors.surfaceElevated,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <AppText variant="caption" style={{ fontSize: 11, fontWeight: '600' }}>
          {`${scale.toFixed(1)}×`}
        </AppText>
      </View>

      {/* Bottom-right Zoom In / Zoom Out / Fit toolbar */}
      <View style={styles.zoomControls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Zoom in"
          disabled={scale >= MAX_SCALE - 0.05}
          onPress={() => handleZoomButton(scale * ZOOM_STEP)}
          style={({ pressed }) => [
            styles.zoomBtn,
            {
              backgroundColor: pressed
                ? theme.colors.surfaceContainerHigh
                : theme.colors.surfaceElevated,
              borderColor: theme.colors.borderStrong,
              opacity: scale >= MAX_SCALE - 0.05 ? 0.45 : 1,
            },
          ]}
        >
          <Ionicons name="add" size={20} color={theme.colors.textPrimary} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Zoom out"
          disabled={scale <= MIN_SCALE + 0.05}
          onPress={() => handleZoomButton(scale / ZOOM_STEP)}
          style={({ pressed }) => [
            styles.zoomBtn,
            {
              backgroundColor: pressed
                ? theme.colors.surfaceContainerHigh
                : theme.colors.surfaceElevated,
              borderColor: theme.colors.borderStrong,
              opacity: scale <= MIN_SCALE + 0.05 ? 0.45 : 1,
            },
          ]}
        >
          <Ionicons name="remove" size={20} color={theme.colors.textPrimary} />
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Fit entire network"
          onPress={handleResetView}
          style={({ pressed }) => [
            styles.zoomBtn,
            {
              backgroundColor: pressed
                ? theme.colors.surfaceContainerHigh
                : theme.colors.surfaceElevated,
              borderColor: theme.colors.borderStrong,
            },
          ]}
        >
          <AppText variant="caption" style={{ fontSize: 11, fontWeight: '700' }}>
            Fit
          </AppText>
        </Pressable>
      </View>

      {/* Selected Station Quick-Card */}
      {selectedStation ? (
        <View
          style={[
            styles.stationCard,
            {
              backgroundColor: theme.colors.surfaceElevated,
              borderColor: theme.colors.borderStrong,
              borderRadius: theme.radii.md,
            },
          ]}
        >
          <View style={styles.stationCardHeader}>
            <View style={{ flex: 1, gap: 4 }}>
              <AppText variant="bodyMedium" numberOfLines={1}>
                {selectedStation.stationName}
              </AppText>
              <View style={styles.stationLineBadges}>
                {selectedStation.lineIds.map((lid) => {
                  const info = lineInfoById.get(lid);
                  const token = getMetroLineToken(
                    resolveMetroLineTokenId(info?.code, lid),
                  );
                  return (
                    <View
                      key={lid}
                      style={[
                        styles.miniLineChip,
                        { backgroundColor: token.color },
                      ]}
                    >
                      <AppText
                        variant="caption"
                        style={{
                          fontSize: 10,
                          fontWeight: '700',
                          color: token.textOnColor,
                        }}
                      >
                        {formatMetroLineShortLabel(info?.code, lid)}
                      </AppText>
                    </View>
                  );
                })}
                {selectedStation.isInterchange ? (
                  <Badge label="INTERCHANGE" tone="neutral" />
                ) : null}
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss station preview"
              hitSlop={10}
              onPress={() => setSelectedStation(null)}
            >
              <Ionicons
                name="close"
                size={18}
                color={theme.colors.textTertiary}
              />
            </Pressable>
          </View>
          <Button
            label="View Station Details"
            fullWidth
            onPress={() => onSelectStation(selectedStation.stationId)}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: {
    flex: 1,
    minHeight: 340,
    width: '100%',
    overflow: 'hidden',
    borderWidth: 1,
  },
  labelChip: {
    position: 'absolute',
    maxWidth: 118,
    paddingHorizontal: 3,
    paddingVertical: 1,
    borderRadius: 3,
  },
  zoomPill: {
    position: 'absolute',
    left: 10,
    top: 10,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  zoomControls: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    gap: 8,
  },
  zoomBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stationCard: {
    position: 'absolute',
    left: 10,
    right: 60,
    bottom: 10,
    borderWidth: 1,
    padding: 12,
    gap: 10,
  },
  stationCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  stationLineBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 5,
  },
  miniLineChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
});
