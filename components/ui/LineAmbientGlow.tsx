import { StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `rgba(124, 92, 255, ${alpha})`;
  }
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export interface LineAmbientGlowProps {
  /** Primary metro corridor hex color. */
  color: string;
  /** Peak tint opacity near the top edge (default 0.13). */
  opacity?: number;
  /** Vertical fade height in px (default 220). */
  height?: number;
}

/**
 * Subtle top header ambient glow tinted by the active metro corridor color.
 * Fixed behind header content so scrolling stays 60 fps with zero GPU churn.
 */
export function LineAmbientGlow({
  color,
  opacity = 0.13,
  height = 220,
}: LineAmbientGlowProps) {
  return (
    <LinearGradient
      pointerEvents="none"
      colors={[hexToRgba(color, opacity), hexToRgba(color, opacity * 0.35), 'transparent']}
      locations={[0, 0.45, 1]}
      start={{ x: 0.5, y: 0 }}
      end={{ x: 0.5, y: 1 }}
      style={[styles.glow, { height }]}
    />
  );
}

const styles = StyleSheet.create({
  glow: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
});
