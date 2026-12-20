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

import {
  useBlurTarget,
  type BlurTargetRef,
} from '@/components/ui/BlurTargetContext';
import { useTheme } from '@/hooks/useTheme';

export interface GlassSurfaceProps {
  children: ReactNode;
  borderRadius?: number;
  intensity?: number;
  blurTarget?: BlurTargetRef | null;
  pointerEvents?: ViewProps['pointerEvents'];
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * Selective Floating Glass Drop primitive (SDK 58 `expo-blur`).
 *
 * Strictly for floating overlays (bottom nav pill, map controls, bottom sheet,
 * active trip pill) — NEVER mount inside dense scrolling lists or RN `<Modal>`.
 * On Android uses `BlurTargetView` + `blurMethod="dimezisBlurView"`.
 */
export function GlassSurface({
  children,
  borderRadius = 20,
  intensity = 38,
  blurTarget: explicitTarget,
  pointerEvents,
  style,
  contentStyle,
}: GlassSurfaceProps) {
  const { theme } = useTheme();
  const contextTarget = useBlurTarget();
  const targetRef = explicitTarget ?? contextTarget ?? undefined;
  const isDark = theme.mode === 'dark';

  const canUseNativeBlur = Platform.OS === 'ios' || targetRef !== undefined;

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
            borderColor: theme.colors.glassRim,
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
            { backgroundColor: theme.colors.glassFill },
          ]}
        />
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
});
