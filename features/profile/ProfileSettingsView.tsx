import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  AppText,
  Badge,
  Button,
  Card,
  Divider,
} from '@/components/ui';
import type { ThemePreference } from '@/constants/theme';
import { useFeedback } from '@/hooks/useFeedback';
import { useResponsiveLayout } from '@/hooks/useResponsiveLayout';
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
import { getLastBundledBootstrapDiagnostics } from '@/services/storage/bundledSnapshotBootstrap';
import {
  formatCompiledAtUtc,
  formatSnapshotProvenanceLabel,
  formatSnapshotSyncErrorMessage,
  isPreviewSnapshotDataset,
} from '@/services/storage/snapshotManifest';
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
  fetching_manifest: 'Checking for updates...',
  validating_manifest: 'Validating metro package...',
  downloading: 'Downloading metro data...',
  verifying_checksum: 'Verifying data integrity...',
  installing: 'Installing offline data...',
  completed: 'Offline metro data is up to date.',
  up_to_date: 'Already on the latest offline data.',
  failed: 'Update failed.',
};

function truncateHash(hash: string): string {
  if (hash.length <= 16) return hash;
  return `${hash.slice(0, 10)}…${hash.slice(-6)}`;
}

export function ProfileSettingsView() {
  const { theme, preference, setPreference } = useTheme();
  const { openFeedback, pendingCount, retryPendingFeedback } = useFeedback();
  const layout = useResponsiveLayout();
  const appVersion = Constants.expoConfig?.version ?? '1.3.0';
  const [feedbackFlushMsg, setFeedbackFlushMsg] = useState<string | null>(null);
  const [retryingFeedback, setRetryingFeedback] = useState(false);

  const handleRetryFeedback = async () => {
    if (retryingFeedback) return;
    setRetryingFeedback(true);
    setFeedbackFlushMsg(null);
    const res = await retryPendingFeedback();
    setRetryingFeedback(false);
    if (res.sentCount > 0 && res.remainingCount === 0) {
      setFeedbackFlushMsg(
        `Sent ${res.sentCount} queued feedback item${res.sentCount === 1 ? '' : 's'}.`,
      );
    } else if (res.sentCount > 0) {
      setFeedbackFlushMsg(
        `Sent ${res.sentCount}, ${res.remainingCount} still pending.`,
      );
    } else if (res.remainingCount > 0) {
      setFeedbackFlushMsg('Still offline — will retry automatically.');
    }
  };

  const [snapshotState, setSnapshotState] = useState<SnapshotState | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showDataDetails, setShowDataDetails] = useState(false);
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

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/');
    }
  };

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
          : 'Configured release feed URL is invalid.',
      );
      return;
    }

    if (!officialManifestUrl) {
      setStatusMessage(
        'No public release feed configured on this build yet.',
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
          ? 'Offline metro data is already up to date.'
          : `Installed metro dataset ${result.metadata.datasetVersionId}.`,
      );
      await refreshSnapshotState();
    } catch (error) {
      setStatusMessage(null);
      setErrorMessage(formatSnapshotSyncErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const handleDevDownload = async () => {
    setErrorMessage(null);
    const trimmed = devManifestUrl.trim();
    if (trimmed.length === 0) {
      setErrorMessage(
        'Enter a local LAN manifest URL (e.g. http://192.168.1.x:8787/dev_lan.manifest.json).',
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
          ? `Dataset ${result.metadata.datasetVersionId} is already active.`
          : `Installed preview ${result.metadata.datasetVersionId} (${result.metadata.verificationStatus}).`,
      );
      await refreshSnapshotState();
    } catch (error) {
      setStatusMessage(null);
      setErrorMessage(formatSnapshotSyncErrorMessage(error));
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
          ? `Dataset ${result.metadata.datasetVersionId} is already up to date.`
          : `Synced ${result.metadata.datasetVersionId} (${result.metadata.schemaVersion}).`,
      );
      await refreshSnapshotState();
    } catch (error) {
      setStatusMessage(null);
      setErrorMessage(formatSnapshotSyncErrorMessage(error));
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
      setStatusMessage('Removed offline metro data.');
      await refreshSnapshotState();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'Unable to remove active offline data.',
      );
    } finally {
      setBusy(false);
    }
  };

  const activeMetadata =
    snapshotState?.status === 'ready' ? snapshotState.metadata : null;

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View
          style={[
            styles.inner,
            {
              maxWidth: layout.maxContentWidth,
              paddingHorizontal: layout.horizontalPadding,
              paddingTop: theme.spacing.md,
              paddingBottom: theme.spacing.xxxl,
            },
          ]}
        >
          {/* Stack Top Bar */}
          <View style={styles.topBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back"
              onPress={handleBack}
              hitSlop={8}
              style={({ pressed }) => [
                styles.backBtn,
                {
                  backgroundColor: pressed
                    ? theme.colors.surfacePressed
                    : theme.colors.surfaceElevated,
                  borderColor: theme.colors.hairline,
                },
              ]}
            >
              <Ionicons
                name="arrow-back"
                size={18}
                color={theme.colors.textPrimary}
              />
            </Pressable>
            <AppText variant="title">Settings</AppText>
          </View>

          {/* 1. Appearance (Commuter-first) */}
          <View style={{ marginBottom: theme.spacing.xl }}>
            <AppText
              variant="label"
              tone="tertiary"
              style={{ marginBottom: theme.spacing.sm }}
            >
              APPEARANCE
            </AppText>
            <Card>
              <AppText variant="bodyMedium">Theme</AppText>
              <AppText
                variant="caption"
                tone="secondary"
                style={{
                  marginTop: theme.spacing.xs,
                  marginBottom: theme.spacing.md,
                }}
              >
                Use light paper, dark graphite, or follow your device theme.
              </AppText>
              <View
                style={[
                  styles.segmentedControl,
                  {
                    backgroundColor: theme.colors.surfaceElevated,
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
                            ? theme.colors.hairline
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

          {/* 2. Offline Metro Data */}
          <View style={{ marginBottom: theme.spacing.xl }}>
            <AppText
              variant="label"
              tone="tertiary"
              style={{ marginBottom: theme.spacing.sm }}
            >
              OFFLINE METRO DATA
            </AppText>
            <Card>
              <View style={styles.dataSummaryHeader}>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="bodyMedium">
                    {activeMetadata ? 'Ready offline' : 'Not downloaded yet'}
                  </AppText>
                  <AppText variant="caption" tone="secondary">
                    {activeMetadata
                      ? 'Routes, fares, exit gates, and schedules work without internet.'
                      : snapshotState?.status === 'error'
                        ? snapshotState.errorMessage
                        : 'Download metro data to plan journeys and inspect stations offline.'}
                  </AppText>
                </View>
                {isPreviewSnapshotDataset(activeMetadata) ? (
                  <Badge label="Preview" tone="neutral" />
                ) : null}
              </View>

              <Button
                label={busy ? 'Checking...' : 'Check for Updates'}
                variant="secondary"
                fullWidth
                disabled={busy}
                onPress={handleCheckOfficialUpdates}
                style={{ marginTop: theme.spacing.md }}
              />

              {statusMessage ? (
                <AppText
                  variant="caption"
                  tone="secondary"
                  style={{ marginTop: theme.spacing.sm }}
                >
                  {statusMessage}
                </AppText>
              ) : null}

              {errorMessage ? (
                <AppText
                  variant="caption"
                  tone="warning"
                  style={{ marginTop: theme.spacing.sm }}
                >
                  {errorMessage}
                </AppText>
              ) : null}

              {/* Collapsible Technical Provenance ("Data details") */}
              {activeMetadata ? (
                <View style={{ marginTop: theme.spacing.md }}>
                  <Divider />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: showDataDetails }}
                    onPress={() => setShowDataDetails((prev) => !prev)}
                    style={styles.disclosureRow}
                  >
                    <AppText variant="caption" tone="secondary">
                      Data details
                    </AppText>
                    <Ionicons
                      name={showDataDetails ? 'chevron-up' : 'chevron-down'}
                      size={16}
                      color={theme.colors.textTertiary}
                    />
                  </Pressable>

                  {showDataDetails ? (
                    <View style={styles.metaStack}>
                      <View style={styles.metaRow}>
                        <AppText variant="caption" tone="tertiary">
                          Dataset Version
                        </AppText>
                        <AppText variant="caption" tone="primary" tabular>
                          {activeMetadata.datasetVersionId}
                        </AppText>
                      </View>
                      <View style={styles.metaRow}>
                        <AppText variant="caption" tone="tertiary">
                          Verification
                        </AppText>
                        <AppText
                          variant="caption"
                          tone="secondary"
                          style={styles.metaValueRight}
                        >
                          {formatSnapshotProvenanceLabel(activeMetadata)}
                        </AppText>
                      </View>
                      <View style={styles.metaRow}>
                        <AppText variant="caption" tone="tertiary">
                          Operators
                        </AppText>
                        <AppText variant="caption" tone="secondary">
                          {activeMetadata.operatorIds.join(', ') || 'None'}
                        </AppText>
                      </View>
                      <View style={styles.metaRow}>
                        <AppText variant="caption" tone="tertiary">
                          Schema
                        </AppText>
                        <AppText variant="caption" tone="secondary" tabular>
                          {activeMetadata.schemaVersion}
                        </AppText>
                      </View>
                      <View style={styles.metaRow}>
                        <AppText variant="caption" tone="tertiary">
                          Compiled (UTC)
                        </AppText>
                        <AppText
                          variant="caption"
                          tone="secondary"
                          tabular
                          numberOfLines={1}
                          style={styles.metaValueRight}
                        >
                          {formatCompiledAtUtc(activeMetadata.compiledAtUtc)}
                        </AppText>
                      </View>
                      <View style={styles.metaRow}>
                        <AppText variant="caption" tone="tertiary">
                          Graph SHA-256
                        </AppText>
                        <AppText variant="caption" tone="secondary" tabular>
                          {truncateHash(activeMetadata.graphChecksumSha256)}
                        </AppText>
                      </View>
                      <View style={styles.metaRow}>
                        <AppText variant="caption" tone="tertiary">
                          Amenities
                        </AppText>
                        <AppText
                          variant="caption"
                          tone="secondary"
                          style={styles.metaValueRight}
                        >
                          © OpenStreetMap contributors (ODbL)
                        </AppText>
                      </View>
                      <View style={styles.metaRow}>
                        <AppText variant="caption" tone="tertiary">
                          Basemap
                        </AppText>
                        <AppText
                          variant="caption"
                          tone="secondary"
                          style={styles.metaValueRight}
                        >
                          OpenFreeMap · OpenMapTiles · © OpenStreetMap
                        </AppText>
                      </View>
                      {getLastBundledBootstrapDiagnostics().lastError ? (
                        <View style={styles.metaRow}>
                          <AppText variant="caption" tone="tertiary">
                            Bootstrap
                          </AppText>
                          <AppText
                            variant="caption"
                            tone="secondary"
                            style={styles.metaValueRight}
                          >
                            {getLastBundledBootstrapDiagnostics().lastError}
                          </AppText>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              ) : null}
            </Card>
          </View>

          {/* 3. Strictly __DEV__-only Local Snapshot Loader */}
          {__DEV__ ? (
            <View style={{ marginBottom: theme.spacing.xl }}>
              <View style={styles.sectionHeaderRow}>
                <AppText variant="label" tone="tertiary">
                  DEVELOPER SYNC
                </AppText>
                <Badge label="DEV ONLY" tone="neutral" />
              </View>
              <Card variant="subtle">
                <AppText variant="caption" tone="secondary">
                  Syncs and SHA-256 verifies the local preview bundle directly
                  from your development machine.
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
                      borderColor: theme.colors.hairline,
                      borderRadius: theme.radii.md,
                    },
                  ]}
                />

                <View style={styles.devActionRow}>
                  <Button
                    label={busy ? 'Verifying...' : 'Download URL'}
                    variant="secondary"
                    disabled={busy}
                    onPress={handleDevDownload}
                    style={styles.devActionButton}
                  />
                  {activeMetadata ? (
                    <Button
                      label="Remove"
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

          {/* 4. About */}
          <View>
            <AppText
              variant="label"
              tone="tertiary"
              style={{ marginBottom: theme.spacing.sm }}
            >
              ABOUT
            </AppText>
            <Card padding="none">
              <View style={styles.infoRow}>
                <AppText variant="bodyMedium">Version</AppText>
                <AppText variant="caption" tone="secondary" tabular>
                  {appVersion}
                </AppText>
              </View>
              <Divider />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Send feedback or report an issue"
                onPress={() =>
                  openFeedback({
                    defaultCategory: 'App Bug',
                    contextLabel: 'Screen: Settings',
                  })
                }
                style={({ pressed }) => [
                  styles.infoRow,
                  { opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <AppText variant="bodyMedium">Send Feedback / Report Issue</AppText>
                <Ionicons
                  name="chatbox-ellipses-outline"
                  size={16}
                  color={theme.colors.textSecondary}
                />
              </Pressable>
              {pendingCount > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Retry sending ${pendingCount} pending feedback item${pendingCount === 1 ? '' : 's'}`}
                  disabled={retryingFeedback}
                  onPress={handleRetryFeedback}
                  style={({ pressed }) => [
                    styles.pendingFeedbackRow,
                    { opacity: pressed || retryingFeedback ? 0.65 : 1 },
                  ]}
                >
                  <View
                    style={[
                      styles.pendingPill,
                      {
                        backgroundColor: theme.colors.warningSoft,
                        borderRadius: theme.radii.pill,
                      },
                    ]}
                  >
                    <AppText
                      variant="label"
                      style={{ color: theme.colors.warningText }}
                    >
                      {retryingFeedback
                        ? 'Sending...'
                        : `${pendingCount} pending · Tap to retry`}
                    </AppText>
                  </View>
                </Pressable>
              ) : null}
              {feedbackFlushMsg ? (
                <View style={styles.pendingFeedbackRow}>
                  <AppText variant="caption" tone="secondary">
                    {feedbackFlushMsg}
                  </AppText>
                </View>
              ) : null}
              <Divider />
              <Pressable
                accessibilityRole="link"
                accessibilityLabel="Open Privacy Policy"
                onPress={() => {
                  Linking.openURL(
                    'https://codexsoull.github.io/delhi-transit/privacy-policy.html',
                  ).catch(() => {
                    Alert.alert(
                      'Privacy Policy',
                      'Visit https://codexsoull.github.io/delhi-transit/privacy-policy.html in your browser.',
                    );
                  });
                }}
                style={({ pressed }) => [
                  styles.infoRow,
                  { opacity: pressed ? 0.65 : 1 },
                ]}
              >
                <AppText variant="bodyMedium">Privacy Policy</AppText>
                <Ionicons
                  name="open-outline"
                  size={16}
                  color={theme.colors.textTertiary}
                />
              </Pressable>
            </Card>
          </View>
        </View>
      </ScrollView>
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
  inner: {
    width: '100%',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 20,
  },
  backBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    gap: 8,
  },
  dataSummaryHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  disclosureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 12,
  },
  metaStack: {
    gap: 8,
    paddingTop: 10,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  metaValueRight: {
    flex: 1,
    textAlign: 'right',
  },
  urlInput: {
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: StyleSheet.hairlineWidth,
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
    minHeight: 38,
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
  pendingFeedbackRow: {
    paddingHorizontal: 16,
    paddingBottom: 12,
    alignItems: 'flex-start',
  },
  pendingPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
});
