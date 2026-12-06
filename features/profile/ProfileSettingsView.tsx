import { Pressable, StyleSheet, View } from 'react-native';
import Constants from 'expo-constants';

import {
  AppText,
  Badge,
  Card,
  Divider,
  PlaceholderBanner,
  Screen,
} from '@/components/ui';
import type { ThemePreference } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';

const APPEARANCE_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
}[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

export function ProfileSettingsView() {
  const { theme, preference, setPreference } = useTheme();
  const appVersion = Constants.expoConfig?.version ?? '0.1.0';

  return (
    <Screen
      title="Profile"
      subtitle="Preferences and offline transit readiness"
    >
      <View style={{ marginBottom: theme.spacing.lg }}>
        <AppText
          variant="label"
          tone="tertiary"
          style={{ marginBottom: theme.spacing.sm }}
        >
          APPEARANCE
        </AppText>
        <Card>
          <AppText variant="bodyMedium">Theme Mode</AppText>
          <AppText
            variant="caption"
            tone="secondary"
            style={{
              marginTop: theme.spacing.xs,
              marginBottom: theme.spacing.md,
            }}
          >
            Choose light or dark surfaces, or follow your device setting.
          </AppText>
          <View
            style={[
              styles.segmentedControl,
              {
                backgroundColor: theme.colors.surfaceSubtle,
                borderRadius: theme.radii.md,
              },
            ]}
          >
            {APPEARANCE_OPTIONS.map((option) => {
              const selected = preference === option.value;
              return (
                <Pressable
                  key={option.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => setPreference(option.value)}
                  style={[
                    styles.segmentButton,
                    {
                      borderRadius: theme.radii.sm,
                      backgroundColor: selected
                        ? theme.colors.surface
                        : 'transparent',
                      borderColor: selected
                        ? theme.colors.border
                        : 'transparent',
                      borderWidth: selected ? StyleSheet.hairlineWidth : 0,
                    },
                  ]}
                >
                  <AppText
                    variant="caption"
                    tone={selected ? 'primary' : 'secondary'}
                    style={{ fontWeight: selected ? '600' : '500' }}
                  >
                    {option.label}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        </Card>
      </View>

      <View style={{ marginBottom: theme.spacing.lg }}>
        <AppText
          variant="label"
          tone="tertiary"
          style={{ marginBottom: theme.spacing.sm }}
        >
          APPLICATION
        </AppText>
        <Card padding="none">
          <View style={styles.infoRow}>
            <AppText variant="bodyMedium">Version</AppText>
            <AppText variant="caption" tone="secondary">
              {appVersion}
            </AppText>
          </View>
          <Divider />
          <View style={styles.infoRow}>
            <AppText variant="bodyMedium">Transit Dataset</AppText>
            <Badge label="NOT LOADED" tone="neutral" />
          </View>
          <Divider />
          <View style={styles.infoRow}>
            <AppText variant="bodyMedium">Offline Engine</AppText>
            <AppText variant="caption" tone="secondary">
              Expo SQLite
            </AppText>
          </View>
        </Card>
      </View>

      <PlaceholderBanner
        title="Commuter Account & Alerts Pending"
        description="Journey alert preferences, accessibility options, and offline dataset management will be configured in upcoming milestones."
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  segmentedControl: {
    flexDirection: 'row',
    padding: 4,
    gap: 4,
  },
  segmentButton: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
});
