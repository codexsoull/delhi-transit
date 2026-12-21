import type { ReactNode } from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';

import {
  useBlurTarget,
  type BlurTargetRef,
} from '@/components/ui/BlurTargetContext';
import { useTheme } from '@/hooks/useTheme';
import { resolveCatchLightColors } from '@/theme/ambientLighting';

export interface GlassSurfaceProps {
  children: ReactNode;
  borderRadius?: number;
  intensity?: number;
  blurTarget?: BlurTargetRef | null;
  /** Disable Android BlurView when floating above GL SurfaceViews (e.g. MapLibre) or inside ScrollViews. */
  disableAndroidBlur?: boolean;
  /** Optional corridor hex color(s) for a crisp 1px specular top catch-light on hero cards. */
  accentColors?: readonly string[];
  /** Convenience single-corridor alias for `accentColors`. */
  catchLightColor?: string;
  pointerEvents?: ViewProps['pointerEvents'];
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * Selective Floating Glass Drop primitive (SDK 58 `expo-blur`).
 *
 * Strictly for floating overlays (bottom nav pill, map controls, bottom sheet,
 * active trip pill) — NEVER enable native Android blur inside dense scrolling
 * lists or RN `<Modal>`. Pass `disableAndroidBlur` for in-scroll hero cards
 * that opt into the specular top catch-light.
 */
export function GlassSurface({
  children,
  borderRadius = 20,
  intensity = 38,
  blurTarget: explicitTarget,
  disableAndroidBlur = false,
  accentColors,
  catchLightColor,
  pointerEvents,
  style,
  contentStyle,
}: GlassSurfaceProps) {
  const { theme } = useTheme();
  const contextTarget = useBlurTarget();
  const targetRef = explicitTarget ?? contextTarget ?? undefined;
  const isDark = theme.mode === 'dark';

  const catchLightStops = resolveCatchLightColors(
    accentColors ?? (catchLightColor ? [catchLightColor] : []),
    theme.mode,
  );
  const hasCatchLight = catchLightStops.length > 0;
  const borderColor = hasCatchLight
    ? isDark
      ? 'rgba(255, 255, 255, 0.08)'
      : 'rgba(0, 0, 0, 0.06)'
    : theme.colors.glassRim;

  const canUseNativeBlur =
    Platform.OS === 'ios' || (!disableAndroidBlur && targetRef !== undefined);
  const effectiveFill =
    disableAndroidBlur && Platform.OS === 'android'
      ? isDark
        ? 'rgba(20, 20, 26, 0.86)'
        : 'rgba(255, 255, 255, 0.90)'
      : theme.colors.glassFill;

  return (
    <View
      pointerEvents={pointerEvents}
      style={[
        styles.shadowShell,
        {
          borderRadius,
          shadowColor: '#000000',
          shadowOpacity: isDark ? 0.42 : 0.14,
          shadowRadius: isDark ? 20 : 16,
          shadowOffset: { width: 0, height: 8 },
          elevation: isDark ? 10 : 6,
        },
        style,
      ]}
    >
      <View
        style={[
          styles.clipFrame,
          {
            borderRadius,
            borderColor,
          },
        ]}
      >
        {canUseNativeBlur ? (
          <BlurView
            blurTarget={Platform.OS === 'android' ? targetRef : undefined}
            blurMethod={Platform.OS === 'android' ? 'dimezisBlurView' : undefined}
            tint={isDark ? 'dark' : 'light'}
            intensity={intensity}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: effectiveFill },
          ]}
        />
        {hasCatchLight ? (
          <LinearGradient
            pointerEvents="none"
            colors={
              catchLightStops.length >= 2
                ? ['transparent', catchLightStops[0]!, catchLightStops[1]!, 'transparent']
                : ['transparent', catchLightStops[0]!, catchLightStops[0]!, 'transparent']
            }
            locations={
              catchLightStops.length >= 2
                ? [0, 0.15, 0.85, 1]
                : [0, 0.18, 0.82, 1]
            }
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={styles.catchLight}
          />
        ) : null}
        <View style={contentStyle}>{children}</View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  shadowShell: {
    backgroundColor: 'transparent',
  },
  clipFrame: {
    overflow: 'hidden',
    borderWidth: 1,
  },
  catchLight: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 1,
    zIndex: 2,
  },
});
