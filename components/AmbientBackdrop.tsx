import { useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/hooks/useTheme';
import {
  AMBIENT_BREATHING_HALF_CYCLE_MS,
  AMBIENT_CROSSFADE_DURATION_MS,
  AMBIENT_SCROLL_FADE_END_PX,
  AMBIENT_STOP_LOCATIONS,
  buildAmbientGradientStops,
  normalizeAmbientColors,
  type AmbientThemeMode,
} from '@/theme/ambientLighting';

export interface AmbientBackdropProps {
  /** One (single corridor) or two (dual-corridor interchange/route) hex colors. */
  colors: readonly string[];
  /** Optional native-driver scroll offset for gentle upward fade-out (0 -> 140px). */
  scrollY?: Animated.Value;
  /** Slow 4-second subtle opacity breath (use strictly on active Live Guidance). */
  breathing?: boolean;
  /** Vertical wash height below the status bar inset (default 220). */
  height?: number;
}

interface BloomLayerProps {
  colors: readonly string[];
  mode: AmbientThemeMode;
  totalHeight: number;
}

function AmbientBloomLayer({ colors, mode, totalHeight }: BloomLayerProps) {
  const isDual = colors.length >= 2;
  const primaryStops = buildAmbientGradientStops(colors[0]!, mode);
  const secondaryStops = isDual
    ? buildAmbientGradientStops(colors[1]!, mode)
    : null;
  const bgTarget = mode === 'dark' ? '#0E0E11' : '#F5F6F8';

  return (
    <View
      pointerEvents="none"
      style={[styles.layerWrap, { height: totalHeight }]}
    >
      {isDual && secondaryStops ? (
        <>
          <LinearGradient
            pointerEvents="none"
            colors={primaryStops}
            locations={AMBIENT_STOP_LOCATIONS}
            start={{ x: 0.12, y: 0 }}
            end={{ x: 0.65, y: 1 }}
            style={[styles.dualBloomLeft, { height: totalHeight }]}
          />
          <LinearGradient
            pointerEvents="none"
            colors={secondaryStops}
            locations={AMBIENT_STOP_LOCATIONS}
            start={{ x: 0.88, y: 0 }}
            end={{ x: 0.35, y: 1 }}
            style={[styles.dualBloomRight, { height: totalHeight }]}
          />
        </>
      ) : (
        <>
          <LinearGradient
            pointerEvents="none"
            colors={primaryStops}
            locations={AMBIENT_STOP_LOCATIONS}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={[styles.singleBloomCenter, { height: totalHeight }]}
          />
          <LinearGradient
            pointerEvents="none"
            colors={primaryStops}
            locations={AMBIENT_STOP_LOCATIONS}
            start={{ x: 0.2, y: 0 }}
            end={{ x: 0.8, y: 1 }}
            style={[styles.singleBloomSoftSide, { height: totalHeight * 0.92 }]}
          />
        </>
      )}

      {/* Subtle horizontal edge vignette so blooms sit organically over OLED graphite/paper */}
      <LinearGradient
        pointerEvents="none"
        colors={[
          'transparent',
          mode === 'dark' ? 'rgba(14, 14, 17, 0.35)' : 'rgba(245, 246, 248, 0.35)',
          bgTarget,
        ]}
        locations={[0.35, 0.78, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={[styles.bottomSettle, { height: totalHeight }]}
      />
    </View>
  );
}

/**
 * Direction A: Subtle Atmospheric Ambient Lighting backdrop.
 *
 * Uses 5-stop eased exponential gradients via `expo-linear-gradient` and
 * native-driver `Animated` transforms/opacity for banding-free 60 fps OLED
 * rendering with zero extra dependencies.
 */
export function AmbientBackdrop({
  colors,
  scrollY,
  breathing = false,
  height = 220,
}: AmbientBackdropProps) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const totalHeight = height + insets.top;

  const normalized = useMemo(
    () => normalizeAmbientColors(colors, theme.colors.brandAccent),
    [colors, theme.colors.brandAccent],
  );
  const colorKey = normalized.join('|');

  const [previousColors, setPreviousColors] = useState<readonly string[] | null>(null);
  const [activeColors, setActiveColors] = useState<readonly string[]>(normalized);
  const activeKeyRef = useRef(colorKey);
  const crossfade = useRef(new Animated.Value(1)).current;
  const breathOpacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (colorKey === activeKeyRef.current) {
      return;
    }
    const prevSnapshot = activeColors;
    activeKeyRef.current = colorKey;
    setPreviousColors(prevSnapshot);
    setActiveColors(normalized);
    crossfade.setValue(0);

    const anim = Animated.timing(crossfade, {
      toValue: 1,
      duration: AMBIENT_CROSSFADE_DURATION_MS,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    });
    anim.start(({ finished }) => {
      if (finished) {
        setPreviousColors(null);
      }
    });
    return () => {
      anim.stop();
    };
    // Intentionally keyed on serialized `colorKey` for smooth crossfades.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorKey]);

  useEffect(() => {
    if (!breathing) {
      breathOpacity.setValue(1);
      return;
    }

    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breathOpacity, {
          toValue: 0.82,
          duration: AMBIENT_BREATHING_HALF_CYCLE_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(breathOpacity, {
          toValue: 1,
          duration: AMBIENT_BREATHING_HALF_CYCLE_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
      breathOpacity.setValue(1);
    };
  }, [breathOpacity, breathing]);

  const scrollOpacity = scrollY
    ? scrollY.interpolate({
        inputRange: [0, AMBIENT_SCROLL_FADE_END_PX],
        outputRange: [1, 0],
        extrapolate: 'clamp',
      })
    : 1;

  const scrollTranslateY = scrollY
    ? scrollY.interpolate({
        inputRange: [0, AMBIENT_SCROLL_FADE_END_PX],
        outputRange: [0, -32],
        extrapolate: 'clamp',
      })
    : 0;

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.container,
        {
          height: totalHeight,
          opacity: scrollOpacity,
          transform: [{ translateY: scrollTranslateY }],
        },
      ]}
    >
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { opacity: breathOpacity }]}
      >
        {previousColors ? (
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                opacity: crossfade.interpolate({
                  inputRange: [0, 1],
                  outputRange: [1, 0],
                }),
              },
            ]}
          >
            <AmbientBloomLayer
              colors={previousColors}
              mode={theme.mode}
              totalHeight={totalHeight}
            />
          </Animated.View>
        ) : null}
        <Animated.View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { opacity: crossfade }]}
        >
          <AmbientBloomLayer
            colors={activeColors}
            mode={theme.mode}
            totalHeight={totalHeight}
          />
        </Animated.View>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
  },
  layerWrap: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  dualBloomLeft: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '74%',
  },
  dualBloomRight: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: '74%',
  },
  singleBloomCenter: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  singleBloomSoftSide: {
    position: 'absolute',
    top: 0,
    left: '8%',
    right: '8%',
    opacity: 0.48,
  },
  bottomSettle: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
});
