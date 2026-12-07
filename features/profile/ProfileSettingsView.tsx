import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import Constants from 'expo-constants';

import {
  AppText,
  Badge,
  Button,
  Card,
  Divider,
  Screen,
} from '@/components/ui';
import type { ThemePreference } from '@/constants/theme';
import { useTheme } from '@/hooks/useTheme';
import {
  getActiveSnapshotState,
  removeActiveSnapshot,
  subscribeToSnapshotChanges,
} from '@/services/storage/database';
import {
  getDefaultDevLanManifestUrl,
  syncDevLanSnapshot,
} from '@/services/storage/devLanSnapshot';
import {
  downloadAndInstallSnapshotOnDevice,
  getOfficialSnapshotManifestUrl,
} from '@/services/storage/expoSnapshotAdapter';
import type { SnapshotDownloadState } from '@/services/storage/snapshotDownloader';
import type { SnapshotState } from '@/services/storage/types';

const APPEARANCE_OPTIONS: readonly {
  value: ThemePreference;
  label: string;
}[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const DOWNLOAD_STATE_LABELS: Record<SnapshotDownloadState, string> = {
  fetching_manifest: 'Fetching manifest...',
  validating_manifest: 'Validating manifest schema...',
  downloading: 'Downloading SQLite bundle...',
  verifying_checksum: 'Verifying byte size & SHA-256...',
  installing: 'Validating & installing atomically...',
  completed: 'Snapshot installed and verified.',
  up_to_date: 'Active snapshot is already up to date.',
  failed: 'Snapshot sync failed.',
};

function truncateHash(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 12)}…${hash.slice(-6)}`;
}

export function ProfileSettingsView() {
  const { theme, preference, setPreference } = useTheme();
  const appVersion = Constants.expoConfig?.version ?? '0.1.0';

  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [devManifestUrl, setDevManifestUrl] = useState(() =>
    __DEV__ ? getDefaultDevLanManifestUrl() : '',
  );

  const refreshSnapshotState = useCallback(async () => {
    const next = await getActiveSnapshotState();
    setSnapshotState(next);
  }, []);

  useEffect(() => {
    refreshSnapshotState();
    return subscribeToSnapshotChanges(() => {
      refreshSnapshotState();
    });
  }, [refreshSnapshotState]);

  const handleCheckOfficialUpdates = async () => {
    setErrorMessage(null);
    let officialManifestUrl: string | null;
    try {
      officialManifestUrl = getOfficialSnapshotManifestUrl();
    } catch (error) {
      setStatusMessage(null);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Configured official snapshot feed URL is invalid.',
      );
      return;
    }

    if (!officialManifestUrl) {
      setStatusMessage(
        'No official release feed configured yet. Verified public snapshots will appear here once published.',
      );
      return;
    }

    setBusy(true);
    setStatusMessage(DOWNLOAD_STATE_LABELS.fetching_manifest);
    try {
      const result = await downloadAndInstallSnapshotOnDevice(
        officialManifestUrl,
        {
          allowInsecureLocalDev: false,
          onStateChange: (state) => setStatusMessage(DOWNLOAD_STATE_LABELS[state]),
        },
      );
      setStatusMessage(
        result.status === 'up_to_date'
          ? 'Offline transit snapshot is already up to date.'
          : `Installed dataset ${result.metadata.datasetVersionId}.`,
      );
      await refreshSnapshotState();
    } catch (error) {
      setStatusMessage(null);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to download and verify the offline snapshot.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDevDownload = async () => {
    setErrorMessage(null);
    const trimmed = devManifestUrl.trim();
    if (trimmed.length === 0) {
      setErrorMessage(
        'Enter a local LAN manifest URL (e.g. http://192.168.1.x:8080/preview.manifest.json).',
      );
      return;
    }

    setBusy(true);
    setStatusMessage(DOWNLOAD_STATE_LABELS.fetching_manifest);
    try {
      const result = await downloadAndInstallSnapshotOnDevice(trimmed, {
        allowInsecureLocalDev: true,
        allowUnverifiedDowngrade: true,
        onStateChange: (state) => setStatusMessage(DOWNLOAD_STATE_LABELS[state]),
      });
      setStatusMessage(
        result.status === 'up_to_date'
          ? `Snapshot ${result.metadata.datasetVersionId} is already active.`
          : `Installed dev preview ${result.metadata.datasetVersionId} (${result.metadata.verificationStatus}).`,
      );
      await refreshSnapshotState();
    } catch (error) {
      setStatusMessage(null);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Failed to download or verify the local dev snapshot.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleQuickLanSync = async () => {
    setErrorMessage(null);
    setBusy(true);
    setStatusMessage(DOWNLOAD_STATE_LABELS.fetching_manifest);
    try {
      const result = await syncDevLanSnapshot({
        onStateChange: (state) => setStatusMessage(DOWNLOAD_STATE_LABELS[state]),
      });
      setStatusMessage(
        result.status === 'up_to_date'
          ? `Snapshot ${result.metadata.datasetVersionId} is already up to date.`
          : `Synced ${result.metadata.datasetVersionId} (${result.metadata.schemaVersion}).`,
      );
      await refreshSnapshotState();
    } catch (error) {
      setStatusMessage(null);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Failed to sync LAN dev snapshot from PC.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveSnapshot = async () => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      await removeActiveSnapshot();
      setStatusMessage('Removed offline snapshot. Returned to empty state.');
      await refreshSnapshotState();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to remove active offline snapshot.',
      );
    } finally {
      setBusy(false);
    }
  };

  const activeMetadata =
    snapshotState?.status === 'ready' ? snapshotState.metadata : null;
  const isVerified = activeMetadata?.verificationStatus === 'verified';

  return (
    <Screen
      title="Profile"
      subtitle="Preferences and offline transit readiness"
    >
      {/* Offline Transit Data Section */}
      <View style={{ marginBottom: theme.spacing.lg }}>
        <View style={styles.sectionHeaderRow}>
          <AppText variant="label" tone="tertiary">
            OFFLINE TRANSIT DATA
          </AppText>
          {activeMetadata ? (
            <Badge
              label={isVerified ? 'VERIFIED' : 'UNVERIFIED'}
              tone={isVerified ? 'accent' : 'neutral'}
            />
          ) : (
            <Badge label="NOT INSTALLED" tone="neutral" />
          )}
        </View>

        <Card>
          {activeMetadata ? (
            <View style={styles.metaStack}>
              <View style={styles.metaRow}>
                <AppText variant="caption" tone="tertiary">
                  Dataset Version
                </AppText>
                <AppText variant="caption" tone="primary">
                  {activeMetadata.datasetVersionId}
                </AppText>
              </View>
              <Divider />
              <View style={styles.metaRow}>
                <AppText variant="caption" tone="tertiary">
                  Operators
                </AppText>
                <AppText variant="caption" tone="secondary">
                  {activeMetadata.operatorIds.join(', ') || 'None'}
                </AppText>
              </View>
              <Divider />
              <View style={styles.metaRow}>
                <AppText variant="caption" tone="tertiary">
                  Compiled (UTC)
                </AppText>
                <AppText variant="caption" tone="secondary">
                  {activeMetadata.compiledAtUtc}
                </AppText>
              </View>
              <Divider />
              <View style={styles.metaRow}>
                <AppText variant="caption" tone="tertiary">
                  Graph SHA-256
                </AppText>
                <AppText variant="caption" tone="secondary">
                  {truncateHash(activeMetadata.graphChecksumSha256)}
                </AppText>
              </View>
            </View>
          ) : (
            <View>
              <AppText variant="bodyMedium">No offline snapshot installed</AppText>
              <AppText
                variant="caption"
                tone="secondary"
                style={{ marginTop: theme.spacing.xs }}
              >
                {snapshotState?.status === 'error'
                  ? snapshotState.errorMessage
                  : 'Station search, route planning, and offline fare calculation require an installed SQLite transit snapshot.'}
              </AppText>
            </View>
          )}

          <Button
            label={busy ? 'Working...' : 'Check for Official Updates'}
            variant="secondary"
            fullWidth
            disabled={busy}
            onPress={handleCheckOfficialUpdates}
            style={{ marginTop: theme.spacing.md }}
          />

          {statusMessage ? (
            <AppText
              variant="caption"
              tone="accent"
              style={{ marginTop: theme.spacing.sm }}
            >
              {statusMessage}
            </AppText>
          ) : null}

          {errorMessage ? (
            <AppText
              variant="caption"
              tone="secondary"
              style={{ marginTop: theme.spacing.sm }}
            >
              {`Error: ${errorMessage}`}
            </AppText>
          ) : null}
        </Card>
      </View>

      {/* Strictly __DEV__-only Local Snapshot Loader */}
      {__DEV__ ? (
        <View style={{ marginBottom: theme.spacing.lg }}>
          <View style={styles.sectionHeaderRow}>
            <AppText variant="label" tone="tertiary">
              LOCAL SNAPSHOT LOADER
            </AppText>
            <Badge label="DEVELOPER PREVIEW ONLY" tone="neutral" />
          </View>
          <Card variant="subtle">
            <AppText variant="caption" tone="secondary">
              One-tap sync downloads and SHA-256 verifies the latest local preview
              snapshot (`v1.1.0` gates, facilities, aliases, 2025 fares & interchanges)
              directly from your PC.
            </AppText>

            <Button
              label={busy ? 'Syncing...' : 'Sync Latest Dev Snapshot from PC'}
              variant="primary"
              fullWidth
              disabled={busy}
              onPress={handleQuickLanSync}
              style={{ marginTop: theme.spacing.md }}
            />

            <TextInput
              value={devManifestUrl}
              onChangeText={setDevManifestUrl}
              placeholder="http://192.168.1.x:8787/dev_lan.manifest.json"
              placeholderTextColor={theme.colors.textTertiary}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={!busy}
              style={[
                styles.urlInput,
                {
                  color: theme.colors.textPrimary,
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                  borderRadius: theme.radii.md,
                },
              ]}
            />

            <View style={styles.devActionRow}>
              <Button
                label={busy ? 'Verifying...' : 'Download Custom URL'}
                variant="secondary"
                disabled={busy}
                onPress={handleDevDownload}
                style={styles.devActionButton}
              />
              {activeMetadata ? (
                <Button
                  label="Remove Snapshot"
                  variant="secondary"
                  disabled={busy}
                  onPress={handleRemoveSnapshot}
                  style={styles.devActionButton}
                />
              ) : null}
            </View>
          </Card>
        </View>
      ) : null}

      {/* Appearance Section */}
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

      {/* Application Info */}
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
            <Badge
              label={
                activeMetadata
                  ? activeMetadata.datasetVersionId
                  : 'NOT LOADED'
              }
              tone={isVerified ? 'accent' : 'neutral'}
            />
          </View>
          <Divider />
          <View style={styles.infoRow}>
            <AppText variant="bodyMedium">Offline Engine</AppText>
            <AppText variant="caption" tone="secondary">
              Expo SQLite (Schema 1.1.0)
            </AppText>
          </View>
        </Card>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    gap: 8,
  },
  metaStack: {
    gap: 10,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  urlInput: {
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    fontSize: 13,
  },
  devActionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  devActionButton: {
    flex: 1,
  },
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
