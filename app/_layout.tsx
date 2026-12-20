import { useEffect, useRef, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { BlurTargetView } from 'expo-blur';
import { Stack, type ErrorBoundaryProps } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppText, Button } from '@/components/ui';
import { FeedbackProvider } from '@/hooks/useFeedback';
import { ThemeProvider, useTheme } from '@/hooks/useTheme';
import { ensureBundledSnapshotInstalled } from '@/services/storage/bundledSnapshotBootstrap';

function RootNavigator() {
  const { theme } = useTheme();
  const rootBlurRef = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    ensureBundledSnapshotInstalled().catch((err) => {
      console.warn(
        '[DelhiTransit] Initial snapshot bootstrap skipped/failed:',
        err instanceof Error ? err.message : String(err),
      );
    });
  }, []);

  return (
    <FeedbackProvider blurTarget={rootBlurRef}>
      <StatusBar style={theme.mode === 'dark' ? 'light' : 'dark'} />
      <BlurTargetView ref={rootBlurRef} style={styles.blurRoot}>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.colors.background },
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="route-results" />
          <Stack.Screen name="station-details" />
          <Stack.Screen name="live-journey" />
          <Stack.Screen name="settings" />
        </Stack>
      </BlurTargetView>
    </FeedbackProvider>
  );
}

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <ErrorFallbackView message={error.message} onRetry={retry} />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

function ErrorFallbackView({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const { theme } = useTheme();

  return (
    <View
      style={[
        styles.errorContainer,
        { backgroundColor: theme.colors.background, padding: theme.spacing.xxl },
      ]}
    >
      <AppText variant="title">Something went wrong</AppText>
      <AppText
        variant="body"
        tone="secondary"
        style={{
          marginTop: theme.spacing.sm,
          marginBottom: theme.spacing.xl,
          textAlign: 'center',
        }}
      >
        {message || 'An unexpected error occurred while rendering this screen.'}
      </AppText>
      <Button label="Try Again" variant="primary" onPress={onRetry} />
    </View>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <RootNavigator />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  blurRoot: {
    flex: 1,
  },
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
