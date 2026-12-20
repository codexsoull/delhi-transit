import React from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { BlurTargetView } from 'expo-blur';
import { AppText } from '@/components/ui/AppText';
import { useBlurTarget } from '@/components/ui/BlurTargetContext';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';
import { useTheme } from '@/hooks/useTheme';

export interface ScreenProps {
  title: string;
  subtitle?: string;
  compactHeader?: boolean;
  headerRight?: React.ReactNode;
  scrollable?: boolean;
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}

export function Screen({
  title,
  subtitle,
  compactHeader = false,
  headerRight,
  scrollable = true,
  children,
  contentStyle,
}: ScreenProps) {
  const { theme } = useTheme();
  const layout = useResponsiveLayout();
  const blurTargetRef = useBlurTarget();

  const innerContent = (
    <View
      style={[
        styles.inner,
        {
          paddingHorizontal: layout.horizontalPadding,
          paddingTop: compactHeader ? theme.spacing.md : theme.spacing.lg,
          paddingBottom: scrollable ? theme.layout.floatingDockOffset : theme.spacing.md,
          maxWidth: layout.maxContentWidth,
        },
        contentStyle,
      ]}
    >
      <View
        style={[
          compactHeader ? styles.compactHeaderRow : styles.header,
          { marginBottom: compactHeader ? theme.spacing.md : theme.spacing.lg },
        ]}
      >
        <View style={styles.headerText}>
          <AppText variant={compactHeader ? 'title' : 'display'}>{title}</AppText>
          {subtitle && !compactHeader ? (
            <AppText
              variant="body"
              tone="secondary"
              style={{ marginTop: theme.spacing.xs }}
            >
              {subtitle}
            </AppText>
          ) : null}
        </View>
        {headerRight ? (
          <View style={__DEV__ ? styles.devHeaderRightClearance : undefined}>
            {headerRight}
          </View>
        ) : null}
      </View>
      {children}
    </View>
  );

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <BlurTargetView ref={blurTargetRef ?? undefined} style={styles.blurTarget}>
        {scrollable ? (
          <ScrollView
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {innerContent}
          </ScrollView>
        ) : (
          <View style={[styles.nonScrollContainer]}>{innerContent}</View>
        )}
      </BlurTargetView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  blurTarget: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    alignItems: 'center',
  },
  nonScrollContainer: {
    flex: 1,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    flexGrow: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  compactHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 40,
  },
  headerText: {
    flex: 1,
  },
  devHeaderRightClearance: {
    paddingRight: 44,
  },
});
