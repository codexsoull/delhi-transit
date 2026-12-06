import React from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppText } from '@/components/ui/AppText';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';
import { useTheme } from '@/hooks/useTheme';

export interface ScreenProps {
  title: string;
  subtitle?: string;
  headerRight?: React.ReactNode;
  scrollable?: boolean;
  children: React.ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}

export function Screen({
  title,
  subtitle,
  headerRight,
  scrollable = true,
  children,
  contentStyle,
}: ScreenProps) {
  const { theme } = useTheme();
  const layout = useResponsiveLayout();

  const innerContent = (
    <View
      style={[
        styles.inner,
        {
          paddingHorizontal: layout.horizontalPadding,
          paddingTop: theme.spacing.lg,
          paddingBottom: theme.spacing.xxxl,
          maxWidth: layout.maxContentWidth,
        },
        contentStyle,
      ]}
    >
      <View style={[styles.header, { marginBottom: theme.spacing.xl }]}>
        <View style={styles.headerText}>
          <AppText variant="display">{title}</AppText>
          {subtitle ? (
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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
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
  headerText: {
    flex: 1,
  },
  devHeaderRightClearance: {
    paddingRight: 44,
  },
});
