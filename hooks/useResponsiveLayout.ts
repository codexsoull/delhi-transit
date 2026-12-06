import { useMemo } from 'react';
import { useWindowDimensions } from 'react-native';

import { LAYOUT, SPACING } from '@/constants/theme';

export type ScreenSizeClass = 'compact' | 'regular' | 'expanded';

export interface ResponsiveLayoutMetrics {
  width: number;
  height: number;
  sizeClass: ScreenSizeClass;
  horizontalPadding: number;
  maxContentWidth: number;
  isCompact: boolean;
}

export function useResponsiveLayout(): ResponsiveLayoutMetrics {
  const { width, height } = useWindowDimensions();

  return useMemo(() => {
    const sizeClass: ScreenSizeClass =
      width < 375 ? 'compact' : width >= 768 ? 'expanded' : 'regular';

    const horizontalPadding =
      sizeClass === 'compact'
        ? SPACING.md
        : sizeClass === 'expanded'
          ? SPACING.xxl
          : SPACING.lg;

    return {
      width,
      height,
      sizeClass,
      horizontalPadding,
      maxContentWidth: LAYOUT.maxContentWidth,
      isCompact: sizeClass === 'compact',
    };
  }, [width, height]);
}
