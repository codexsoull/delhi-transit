import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import {
  AppText,
  Badge,
  Button,
  Card,
  PlaceholderBanner,
  Screen,
} from '@/components/ui';
import { useTheme } from '@/hooks/useTheme';
import {
  checkDatabaseHealth,
  type DatabaseStatus,
} from '@/services/storage/database';

export function SavedJourneysView() {
  const { theme } = useTheme();
  const [dbStatus, setDbStatus] = useState<DatabaseStatus | null>(null);

  useEffect(() => {
    let active = true;
    checkDatabaseHealth().then((status) => {
      if (active) {
        setDbStatus(status);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const storageLabel =
    dbStatus === null
      ? 'Checking SQLite...'
      : dbStatus.initialized
        ? 'SQLite Ready'
        : dbStatus.engine === 'web-unsupported'
          ? 'Native SQLite Only'
          : 'Storage Unavailable';

  return (
    <Screen
      title="Saved"
      subtitle="Pinned commutes and favorite stations"
      headerRight={
        <Badge
          label={storageLabel}
          tone={dbStatus?.initialized ? 'accent' : 'neutral'}
        />
      }
    >
      <Card style={{ marginBottom: theme.spacing.lg }}>
        <View style={styles.emptyState}>
          <View
            style={[
              styles.iconWrap,
              { backgroundColor: theme.colors.surfaceSubtle },
            ]}
          >
            <Ionicons
              name="bookmark-outline"
              size={24}
              color={theme.colors.textSecondary}
            />
          </View>
          <AppText
            variant="section"
            style={{ marginTop: theme.spacing.md, textAlign: 'center' }}
          >
            No Saved Journeys Yet
          </AppText>
          <AppText
            variant="caption"
            tone="secondary"
            style={{
              marginTop: theme.spacing.xs,
              marginBottom: theme.spacing.lg,
              textAlign: 'center',
              maxWidth: 290,
            }}
          >
            Frequent routes and bookmarked metro stations will be stored locally
            with Expo SQLite for fast offline access.
          </AppText>
          <Button
            label="Go to Planner"
            variant="secondary"
            onPress={() => router.push('/(tabs)/plan')}
          />
        </View>
      </Card>

      {dbStatus?.errorMessage ? (
        <Card
          variant="outlined"
          style={{ marginBottom: theme.spacing.lg }}
        >
          <AppText variant="caption" tone="warning">
            Local storage warning: {dbStatus.errorMessage}
          </AppText>
        </Card>
      ) : null}

      <PlaceholderBanner
        title="Offline Sync & Bookmarks Pending"
        description="Saving real station pairs will be unlocked as soon as authoritative station IDs and offline transit tables are populated."
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  emptyState: {
    alignItems: 'center',
    paddingVertical: 12,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
