import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  Animated as RNAnimated,
  Easing,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurTargetView } from 'expo-blur';

import { AppText, Button, Divider, GlassSurface } from '@/components/ui';
import {
  getMetroLineColor,
  getMetroLineToken,
  resolveMetroLineTokenId,
} from '@/constants/metroLines';
import { useFeedback } from '@/hooks/useFeedback';
import { useTheme } from '@/hooks/useTheme';
import type { GeoCoordinates } from '@/services/location/nearbyStations';
import {
  computeMapVisualMetrics,
  MAP_MAX_SCALE,
  MAP_MIN_SCALE,
  projectGpsToSchematicPoint,
  selectVisibleStationLabels,
  type SchematicLayout,
  type SchematicStationPoint,
} from '@/services/network/schematicLayout';
import { formatMetroLineShortLabel } from '@/services/stations/textFormatters';
import { impactLight, selectionTick } from '@/utils/haptics';

const ZOOM_STEP = 1.5;
const DOUBLE_TAP_ZOOM_FACTOR = 2.2;
const CULL_MARGIN_PX = 56;
const YOU_ARE_HERE_BLUE = '#3B82F6';

interface ViewportTransform {
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
}

function clampScale(value: number): number {
  return Math.max(MAP_MIN_SCALE, Math.min(MAP_MAX_SCALE, value));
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
    scaledW <= viewportWidth ? centeredX : viewportWidth - scaledW - 20;
  const maxX = scaledW <= viewportWidth ? centeredX : 20;
  const minY =
    scaledH <= viewportHeight ? centeredY : viewportHeight - scaledH - 20;
  const maxY = scaledH <= viewportHeight ? centeredY : 20;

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
  readonly userCoords?: GeoCoordinates | null;
  readonly primaryFormerByStation?: ReadonlyMap<string, string>;
  readonly onSelectStation: (stationId: string) => void;
  readonly onSetOrigin?: (stationId: string) => void;
  readonly onSetDestination?: (stationId: string) => void;
}

const ORDERED_LEGEND_IDS = [
  'red',
  'yellow',
  'blue',
  'green',
  'violet',
  'pink',
  'magenta',
  'grey',
  'orange',
  'aqua',
  'rapid',
] as const;

/**
 * Interactive 2-finger pinch-to-zoom and 2D pan offline network map canvas
 * with Floating Glass overlays (Android BlurTargetView-backed), concentric
 * interchanges, dashed walk transfers, double-stroke Rapid Metro, and GPS dot.
 */
export function NetworkMapCanvas({
  layout,
  highlightLineId,
  userCoords = null,
  primaryFormerByStation,
  onSelectStation,
  onSetOrigin,
  onSetDestination,
}: NetworkMapCanvasProps) {
  const { theme } = useTheme();
  const { openFeedback } = useFeedback();
  const containerRef = useRef<ComponentRef<typeof View>>(null);
  const mapBlurRef = useRef<ComponentRef<typeof View>>(null);
  const [viewport, setViewport] = useState({ width: 320, height: 420 });
  const viewportPageOriginRef = useRef({ x: 0, y: 0 });
  const [legendOpen, setLegendOpen] = useState(false);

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

  // Pulse animation for "You are here" dot
  const pulseAnim = useRef(new RNAnimated.Value(0)).current;
  useEffect(() => {
    if (!userCoords) return;
    const loop = RNAnimated.loop(
      RNAnimated.sequence([
        RNAnimated.timing(pulseAnim, {
          toValue: 1,
          duration: 1400,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        RNAnimated.timing(pulseAnim, {
          toValue: 0,
          duration: 0,
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [pulseAnim, userCoords]);

  const userPoint = useMemo(() => {
    if (!userCoords) return null;
    return projectGpsToSchematicPoint(layout.stations, userCoords);
  }, [layout.stations, userCoords]);

  // Re-center map when viewport or layout changes while unzoomed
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
      selectionTick();
      const { viewport: vp } = dimsRef.current;
      zoomAtPoint(nextScaleRaw, vp.width / 2, vp.height / 2);
    },
    [zoomAtPoint],
  );

  const handleResetView = useCallback(() => {
    selectionTick();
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

  const handleRecenterOnUser = useCallback(() => {
    if (!userPoint) {
      handleResetView();
      return;
    }
    selectionTick();
    const { worldWidth: ww, worldHeight: wh, viewport: vp } = dimsRef.current;
    const targetScale = 2.4;
    const clamped = clampTranslation(
      vp.width / 2 - userPoint.x * ww * targetScale,
      vp.height / 2 - userPoint.y * wh * targetScale,
      targetScale,
      ww,
      wh,
      vp.width,
      vp.height,
    );
    setTransform({ scale: targetScale, tx: clamped.tx, ty: clamped.ty });
  }, [handleResetView, userPoint]);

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

      let bestStation: SchematicStationPoint | null = null;
      let bestDistSq = 28 * 28;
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
        impactLight();
        setLegendOpen(false);
        setSelectedStation(bestStation);
        return;
      }

      if (
        now - prevTap.time < 280 &&
        Math.hypot(tapX - prevTap.x, tapY - prevTap.y) < 32
      ) {
        lastTapRef.current = { time: 0, x: 0, y: 0 };
        if (cur.scale >= MAP_MAX_SCALE - 0.5) {
          handleResetView();
        } else {
          zoomAtPoint(cur.scale * DOUBLE_TAP_ZOOM_FACTOR, tapX, tapY);
        }
        return;
      }

      lastTapRef.current = { time: now, x: tapX, y: tapY };
      setSelectedStation(null);
      setLegendOpen(false);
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
    const map = new Map<
      string,
      { color: string; code: string; tokenId: string }
    >();
    for (const line of layout.lines) {
      const tokenId = resolveMetroLineTokenId(line.lineCode, line.lineId);
      map.set(line.lineId, {
        color: getMetroLineColor(tokenId, theme.mode),
        code: line.lineCode,
        tokenId,
      });
    }
    return map;
  }, [layout.lines, theme.mode]);

  const { scale, tx, ty } = transform;
  const visualMetrics = useMemo(() => computeMapVisualMetrics(scale), [scale]);
  const trackThickness = visualMetrics.trackThickness;
  const stationDiameterBase = visualMetrics.stationDiameter;
  const interchangeOuterDiameter = visualMetrics.interchangeOuterDiameter;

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

      if (seg.isWalkConnector) {
        const dashCount = Math.max(2, Math.floor(length / 5));
        const dashStep = length / dashCount;
        const dx = (x2 - x1) / dashCount;
        const dy = (y2 - y1) / dashCount;
        const dimmed = highlightLineId !== null;
        for (let i = 0; i < dashCount; i += 1) {
          if (i % 2 === 1) continue;
          const sx = x1 + dx * i;
          const sy = y1 + dy * i;
          out.push(
            <View
              key={`${seg.segmentId}-d${i}`}
              style={{
                position: 'absolute',
                left: sx + dx * 0.5 - dashStep * 0.42,
                top: sy + dy * 0.5 - 1,
                width: Math.max(2, dashStep * 0.84),
                height: 2,
                borderRadius: 1,
                backgroundColor: theme.colors.textTertiary,
                opacity: dimmed ? 0.25 : 0.85,
                transform: [{ rotate: `${angle}rad` }],
              }}
            />,
          );
        }
        continue;
      }

      const info = lineInfoById.get(seg.lineId);
      const color = info?.color ?? theme.colors.textTertiary;
      const isRapid = info?.tokenId === 'rapid';
      const dimmed =
        highlightLineId !== null && seg.lineId !== highlightLineId;

      if (isRapid) {
        // Double-stroke casing for Rapid Metro Gurugram loop
        const outerH = trackThickness + 2.6;
        out.push(
          <View
            key={`${seg.segmentId}-outer`}
            style={{
              position: 'absolute',
              left: (x1 + x2) / 2 - length / 2,
              top: (y1 + y2) / 2 - outerH / 2,
              width: length,
              height: outerH,
              borderRadius: outerH / 2,
              backgroundColor: color,
              opacity: dimmed ? 0.14 : 1,
              transform: [{ rotate: `${angle}rad` }],
            }}
          />,
        );
        const innerH = Math.max(1.2, trackThickness - 1);
        out.push(
          <View
            key={`${seg.segmentId}-inner`}
            style={{
              position: 'absolute',
              left: (x1 + x2) / 2 - length / 2,
              top: (y1 + y2) / 2 - innerH / 2,
              width: length,
              height: innerH,
              borderRadius: innerH / 2,
              backgroundColor: theme.colors.surface,
              opacity: dimmed ? 0.14 : 0.9,
              transform: [{ rotate: `${angle}rad` }],
            }}
          />,
        );
      } else {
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
              backgroundColor: color,
              opacity: dimmed ? 0.14 : 1,
              transform: [{ rotate: `${angle}rad` }],
            }}
          />,
        );
      }
    }
    return out;
  }, [
    highlightLineId,
    layout.segments,
    lineInfoById,
    scale,
    theme.colors.surface,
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

      if (stn.isInterchange || isSelected) {
        const outer = isSelected
          ? Math.max(interchangeOuterDiameter + 5, 16)
          : interchangeOuterDiameter;
        const inner = Math.max(4, outer - 5.5);
        const outerRingColor = isSelected
          ? theme.colors.brandAccent
          : theme.colors.textPrimary;
        out.push(
          <View
            key={stn.stationId}
            style={{
              position: 'absolute',
              left: cx - outer / 2,
              top: cy - outer / 2,
              width: outer,
              height: outer,
              borderRadius: outer / 2,
              borderWidth: isSelected ? 2.5 : 1.75,
              borderColor: outerRingColor,
              backgroundColor: theme.colors.surface,
              alignItems: 'center',
              justifyContent: 'center',
              opacity: onHighlighted || isSelected ? 1 : 0.22,
            }}
          >
            <View
              style={{
                width: inner,
                height: inner,
                borderRadius: inner / 2,
                backgroundColor: isSelected
                  ? theme.colors.brandAccent
                  : theme.colors.textPrimary,
              }}
            />
          </View>,
        );
      } else {
        const size = stn.isTerminus
          ? Math.max(stationDiameterBase + 2, 6.5)
          : stationDiameterBase;
        const fillColor =
          lineInfoById.get(highlightLineId ?? stn.lineIds[0] ?? '')?.color ??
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
              borderWidth: stn.isTerminus ? 1.5 : 1,
              borderColor: theme.colors.surface,
              backgroundColor: fillColor,
              opacity: onHighlighted ? 1 : 0.2,
            }}
          />,
        );
      }
    }
    return out;
  }, [
    highlightLineId,
    interchangeOuterDiameter,
    layout.stations,
    lineInfoById,
    scale,
    selectedStation?.stationId,
    stationDiameterBase,
    theme.colors.brandAccent,
    theme.colors.surface,
    theme.colors.textPrimary,
    theme.colors.textSecondary,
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

  const userScreenPos = userPoint
    ? {
        x: userPoint.x * worldWidth * scale + tx,
        y: userPoint.y * worldHeight * scale + ty,
      }
    : null;

  const haloBg =
    theme.mode === 'dark' ? 'rgba(14, 14, 17, 0.84)' : 'rgba(245, 246, 248, 0.88)';
  const selectedFormerName = selectedStation
    ? primaryFormerByStation?.get(selectedStation.stationId) ?? null
    : null;

  return (
    <View
      ref={containerRef}
      onLayout={handleContainerLayout}
      style={[
        styles.viewport,
        {
          borderColor: theme.colors.hairline,
          borderRadius: theme.radii.lg,
          backgroundColor: theme.colors.surface,
        },
      ]}
    >
      {/* BlurTargetView wraps the live map canvas so floating GlassSurface overlays blur it on Android */}
      <BlurTargetView ref={mapBlurRef} style={StyleSheet.absoluteFill}>
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: theme.colors.surface },
          ]}
          {...panResponder.panHandlers}
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {visibleSegments}
            {visibleStations}
            {userScreenPos ? (
              <View
                style={[
                  styles.userMarkerAnchor,
                  {
                    left: userScreenPos.x - 16,
                    top: userScreenPos.y - 16,
                  },
                ]}
              >
                <RNAnimated.View
                  style={[
                    styles.userPulseRing,
                    {
                      backgroundColor: YOU_ARE_HERE_BLUE,
                      opacity: pulseAnim.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.42, 0],
                      }),
                      transform: [
                        {
                          scale: pulseAnim.interpolate({
                            inputRange: [0, 1],
                            outputRange: [0.7, 2.1],
                          }),
                        },
                      ],
                    },
                  ]}
                />
                <View
                  style={[
                    styles.userDot,
                    {
                      backgroundColor: YOU_ARE_HERE_BLUE,
                      borderColor: '#FFFFFF',
                    },
                  ]}
                />
              </View>
            ) : null}
            {visibleLabels.map((lbl) => {
              if (
                lbl.leaderFromX === undefined ||
                lbl.leaderFromY === undefined
              ) {
                return null;
              }
              const targetX = Math.max(
                lbl.screenX,
                Math.min(lbl.leaderFromX, lbl.screenX + lbl.width),
              );
              const targetY = Math.max(
                lbl.screenY,
                Math.min(
                  lbl.leaderFromY,
                  lbl.screenY + visualMetrics.labelBoxHeight,
                ),
              );
              const lx = targetX - lbl.leaderFromX;
              const ly = targetY - lbl.leaderFromY;
              const len = Math.hypot(lx, ly);
              if (len < 3) return null;
              const angle = Math.atan2(ly, lx);
              return (
                <View
                  key={`ldr-${lbl.stationId}`}
                  style={{
                    position: 'absolute',
                    left: (lbl.leaderFromX + targetX) / 2 - len / 2,
                    top: (lbl.leaderFromY + targetY) / 2 - 0.5,
                    width: len,
                    height: 1,
                    backgroundColor: theme.colors.textTertiary,
                    opacity: 0.55,
                    transform: [{ rotate: `${angle}rad` }],
                  }}
                />
              );
            })}
            {visibleLabels.map((lbl) => (
              <View
                key={lbl.stationId}
                style={[
                  styles.labelChip,
                  {
                    left: lbl.screenX,
                    top: lbl.screenY,
                    width: lbl.width,
                    paddingHorizontal: visualMetrics.haloPaddingH,
                    backgroundColor: haloBg,
                  },
                ]}
              >
                <AppText
                  variant="caption"
                  numberOfLines={1}
                  ellipsizeMode="clip"
                  style={{
                    fontSize: lbl.fontSize,
                    lineHeight: Math.round(lbl.fontSize + 3.5),
                    color:
                      lbl.isInterchange || lbl.isTerminus
                        ? theme.colors.textPrimary
                        : theme.colors.textSecondary,
                    fontWeight:
                      lbl.isInterchange
                        ? '700'
                        : lbl.isTerminus
                          ? '600'
                          : '500',
                  }}
                >
                  {lbl.stationName}
                </AppText>
              </View>
            ))}
          </View>
        </View>
      </BlurTargetView>

      {/* Top-left floating Legend toggle + Zoom readout */}
      <View style={styles.topLeftRow} pointerEvents="box-none">
        <GlassSurface
          blurTarget={mapBlurRef}
          borderRadius={999}
          intensity={38}
          contentStyle={styles.legendToggleContent}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={legendOpen ? 'Hide map legend' : 'Show map legend'}
            onPress={() => {
              selectionTick();
              setLegendOpen((prev) => !prev);
            }}
            style={styles.legendToggleBtn}
          >
            <Ionicons
              name={legendOpen ? 'close' : 'layers-outline'}
              size={16}
              color={theme.colors.textPrimary}
            />
            <AppText variant="label" tone="primary" style={{ fontWeight: '600' }}>
              Legend
            </AppText>
          </Pressable>
        </GlassSurface>

        <GlassSurface
          blurTarget={mapBlurRef}
          borderRadius={999}
          intensity={34}
          pointerEvents="none"
          contentStyle={styles.zoomPillContent}
        >
          <AppText variant="label" tone="secondary" tabular style={{ fontWeight: '600' }}>
            {`${scale.toFixed(1)}×`}
          </AppText>
        </GlassSurface>
      </View>

      {/* Expandable Glass Legend Panel */}
      {legendOpen ? (
        <GlassSurface
          blurTarget={mapBlurRef}
          borderRadius={16}
          intensity={46}
          style={styles.legendPanel}
          contentStyle={styles.legendPanelContent}
        >
          <ScrollView
            style={{ maxHeight: 230 }}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.legendList}
          >
            {ORDERED_LEGEND_IDS.map((id) => {
              const token = getMetroLineToken(id, theme.mode);
              const color = token.color;
              return (
                <View key={id} style={styles.legendItem}>
                  {id === 'rapid' ? (
                    <View
                      style={[
                        styles.legendRapidSwatch,
                        {
                          borderColor: color,
                          backgroundColor: theme.colors.surface,
                        },
                      ]}
                    />
                  ) : (
                    <View
                      style={[styles.legendSwatch, { backgroundColor: color }]}
                    />
                  )}
                  <AppText variant="caption" tone="primary" numberOfLines={1}>
                    {token.label}
                  </AppText>
                </View>
              );
            })}
            <View style={styles.legendItem}>
              <View style={styles.legendWalkRow}>
                <View
                  style={[
                    styles.legendDash,
                    { backgroundColor: theme.colors.textTertiary },
                  ]}
                />
                <View
                  style={[
                    styles.legendDash,
                    { backgroundColor: theme.colors.textTertiary },
                  ]}
                />
              </View>
              <AppText variant="caption" tone="secondary">
                Walking transfer
              </AppText>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[
                  styles.legendInterchangeRing,
                  {
                    borderColor: theme.colors.textPrimary,
                    backgroundColor: theme.colors.surface,
                  },
                ]}
              >
                <View
                  style={[
                    styles.legendInterchangeDot,
                    { backgroundColor: theme.colors.textPrimary },
                  ]}
                />
              </View>
              <AppText variant="caption" tone="secondary">
                Interchange station
              </AppText>
            </View>
          </ScrollView>
          <Divider style={{ marginTop: 8, marginBottom: 4 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Report a map issue"
            onPress={() => {
              selectionTick();
              setLegendOpen(false);
              openFeedback({
                defaultCategory: 'Map Issue',
                contextLabel: 'Screen: Map',
              });
            }}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              minHeight: 36,
              opacity: pressed ? 0.65 : 1,
            })}
          >
            <Ionicons
              name="flag-outline"
              size={14}
              color={theme.colors.textSecondary}
            />
            <AppText
              variant="label"
              tone="secondary"
              style={{ fontWeight: '600' }}
            >
              Report a map issue
            </AppText>
          </Pressable>
        </GlassSurface>
      ) : null}

      {/* Right-side Floating 44x44 Zoom & Recenter Controls */}
      <View
        style={[
          styles.zoomControls,
          selectedStation ? { bottom: 162 } : { bottom: 12 },
        ]}
      >
        <GlassSurface blurTarget={mapBlurRef} borderRadius={22} intensity={40}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zoom in"
            disabled={scale >= MAP_MAX_SCALE - 0.05}
            onPress={() => handleZoomButton(scale * ZOOM_STEP)}
            style={({ pressed }) => [
              styles.zoomBtn,
              { opacity: scale >= MAP_MAX_SCALE - 0.05 ? 0.4 : pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons name="add" size={20} color={theme.colors.textPrimary} />
          </Pressable>
        </GlassSurface>

        <GlassSurface blurTarget={mapBlurRef} borderRadius={22} intensity={40}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Zoom out"
            disabled={scale <= MAP_MIN_SCALE + 0.05}
            onPress={() => handleZoomButton(scale / ZOOM_STEP)}
            style={({ pressed }) => [
              styles.zoomBtn,
              { opacity: scale <= MAP_MIN_SCALE + 0.05 ? 0.4 : pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons name="remove" size={20} color={theme.colors.textPrimary} />
          </Pressable>
        </GlassSurface>

        <GlassSurface blurTarget={mapBlurRef} borderRadius={22} intensity={40}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              userPoint ? 'Recenter map on your location' : 'Fit entire network'
            }
            onPress={handleRecenterOnUser}
            style={({ pressed }) => [
              styles.zoomBtn,
              { opacity: pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons
              name={userPoint ? 'locate' : 'scan-outline'}
              size={19}
              color={userPoint ? YOU_ARE_HERE_BLUE : theme.colors.textPrimary}
            />
          </Pressable>
        </GlassSurface>
      </View>

      {/* Bottom-left Floating Gesture Hint Pill */}
      {!selectedStation ? (
        <GlassSurface
          blurTarget={mapBlurRef}
          borderRadius={999}
          intensity={32}
          pointerEvents="none"
          style={styles.hintPill}
          contentStyle={styles.hintPillContent}
        >
          <AppText variant="label" tone="secondary" numberOfLines={1}>
            Pinch to zoom, drag to move, tap a station
          </AppText>
        </GlassSurface>
      ) : null}

      {/* In-Tree Floating Glass Station Bottom Sheet (never RN Modal) */}
      {selectedStation ? (
        <GlassSurface
          blurTarget={mapBlurRef}
          borderRadius={20}
          intensity={50}
          style={styles.stationSheet}
          contentStyle={styles.stationSheetContent}
        >
          <View style={styles.stationCardHeader}>
            <View style={{ flex: 1, gap: 4 }}>
              <AppText variant="section" tone="primary" numberOfLines={1}>
                {selectedStation.stationName}
              </AppText>
              {selectedFormerName ? (
                <AppText variant="caption" tone="secondary" numberOfLines={1}>
                  {`Formerly ${selectedFormerName}`}
                </AppText>
              ) : null}
              <View style={styles.stationLineBadges}>
                {selectedStation.lineIds.map((lid) => {
                  const info = lineInfoById.get(lid);
                  const token = getMetroLineToken(
                    resolveMetroLineTokenId(info?.code, lid),
                    theme.mode,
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
                        variant="label"
                        style={{
                          fontWeight: '700',
                          color: token.textOnColor,
                        }}
                      >
                        {formatMetroLineShortLabel(info?.code, lid)}
                      </AppText>
                    </View>
                  );
                })}
              </View>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Dismiss station preview"
              onPress={() => setSelectedStation(null)}
              style={styles.sheetCloseBtn}
            >
              <Ionicons
                name="close"
                size={18}
                color={theme.colors.textSecondary}
              />
            </Pressable>
          </View>

          <View style={styles.sheetActionsRow}>
            {onSetOrigin ? (
              <Button
                label="Set as From"
                variant="secondary"
                style={styles.sheetActionBtn}
                onPress={() => {
                  selectionTick();
                  onSetOrigin(selectedStation.stationId);
                }}
              />
            ) : null}
            {onSetDestination ? (
              <Button
                label="Set as To"
                variant="primary"
                style={styles.sheetActionBtn}
                onPress={() => {
                  selectionTick();
                  onSetDestination(selectedStation.stationId);
                }}
              />
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open Station Details for ${selectedStation.stationName}`}
            onPress={() => onSelectStation(selectedStation.stationId)}
            style={({ pressed }) => [
              styles.detailsLinkRow,
              { opacity: pressed ? 0.65 : 1 },
            ]}
          >
            <AppText variant="caption" tone="primary" style={{ fontWeight: '600' }}>
              Station Details
            </AppText>
            <Ionicons
              name="chevron-forward"
              size={15}
              color={theme.colors.textSecondary}
            />
          </Pressable>
        </GlassSurface>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: {
    flex: 1,
    minHeight: 360,
    width: '100%',
    overflow: 'hidden',
    borderWidth: 1,
  },
  labelChip: {
    position: 'absolute',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 4,
  },
  userMarkerAnchor: {
    position: 'absolute',
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userPulseRing: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderRadius: 12,
  },
  userDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  topLeftRow: {
    position: 'absolute',
    left: 10,
    top: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendToggleContent: {
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  legendToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 14,
  },
  zoomPillContent: {
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  legendPanel: {
    position: 'absolute',
    left: 10,
    top: 62,
    width: 204,
  },
  legendPanelContent: {
    padding: 12,
  },
  legendList: {
    gap: 7,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendSwatch: {
    width: 14,
    height: 4,
    borderRadius: 2,
  },
  legendRapidSwatch: {
    width: 14,
    height: 6,
    borderRadius: 3,
    borderWidth: 1.5,
  },
  legendWalkRow: {
    width: 14,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  legendDash: {
    width: 5,
    height: 2,
    borderRadius: 1,
  },
  legendInterchangeRing: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginHorizontal: 1,
  },
  legendInterchangeDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
  },
  zoomControls: {
    position: 'absolute',
    right: 10,
    gap: 8,
  },
  zoomBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintPill: {
    position: 'absolute',
    left: 10,
    right: 64,
    bottom: 12,
    alignSelf: 'flex-start',
  },
  hintPillContent: {
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  stationSheet: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
  },
  stationSheetContent: {
    padding: 14,
    gap: 10,
  },
  stationCardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  sheetCloseBtn: {
    width: 44,
    height: 44,
    marginTop: -8,
    marginRight: -8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stationLineBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 2,
  },
  miniLineChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  sheetActionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  sheetActionBtn: {
    flex: 1,
    minHeight: 44,
  },
  detailsLinkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minHeight: 32,
  },
});
