import * as SQLite from 'expo-sqlite';

import {
  getActiveSnapshotState,
  installSnapshotAtomically,
} from '@/services/storage/database';
import {
  downloadAndInstallSnapshot,
  sha256Hex,
  SnapshotDownloadError,
  type DownloadAndInstallResult,
  type SnapshotDownloadState,
  type SnapshotFileSystem,
  type SnapshotInstaller,
  type SnapshotTransport,
  type StagedFileVerification,
} from '@/services/storage/snapshotDownloader';
import {
  appendCacheBustParam,
  DEFAULT_OFFICIAL_SNAPSHOT_MANIFEST_URL,
  resolveOfficialManifestUrl,
} from '@/services/storage/snapshotManifest';

/**
 * Resolves the build-time official snapshot release feed URL from
 * `EXPO_PUBLIC_SNAPSHOT_MANIFEST_URL`, falling back to the stable unversioned
 * `snapshot-latest/latest.manifest.json` pointer.
 */
export function getOfficialSnapshotManifestUrl(): string {
  return (
    resolveOfficialManifestUrl(
      process.env.EXPO_PUBLIC_SNAPSHOT_MANIFEST_URL,
    ) ?? DEFAULT_OFFICIAL_SNAPSHOT_MANIFEST_URL
  );
}

/**
 * Creates Expo-native transport, staging filesystem, and atomic SQLite
 * installer adapters backed by `fetch` + `expo-sqlite` + pure-TS SHA-256.
 */
export function createExpoSnapshotSyncAdapters(): {
  readonly transport: SnapshotTransport;
  readonly fileSystem: SnapshotFileSystem;
  readonly installer: SnapshotInstaller;
} {
  // Keeps exact downloaded bytes mapped to their staged SQLite database name
  // until verification completes or cleanup runs.
  const stagedBytesByDbName = new Map<string, Uint8Array>();

  const transport: SnapshotTransport = {
    async fetchJson(url: string): Promise<unknown> {
      const response = await fetch(appendCacheBustParam(url, Date.now()), {
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache, no-store',
          Pragma: 'no-cache',
        },
      });
      if (!response.ok) {
        throw new SnapshotDownloadError(
          `Failed to fetch manifest (${response.status} ${response.statusText}).`,
        );
      }
      return response.json();
    },

    async downloadBytes(url: string): Promise<Uint8Array> {
      const response = await fetch(appendCacheBustParam(url, Date.now()), {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache, no-store',
          Pragma: 'no-cache',
        },
      });
      if (!response.ok) {
        throw new SnapshotDownloadError(
          `Failed to download snapshot (${response.status} ${response.statusText}).`,
        );
      }
      const buffer = await response.arrayBuffer();
      return new Uint8Array(buffer);
    },
  };

  const fileSystem: SnapshotFileSystem = {
    async stageBytesToTempFile(
      bytes: Uint8Array,
      preferredFilename: string,
    ): Promise<string> {
      const safeBase = preferredFilename.replace(/[^A-Za-z0-9._-]/g, '_');
      const uniqueSuffix = `${Date.now()}_${Math.floor(Math.random() * 1_000_000)}`;
      const stagedDbName = `staged_${uniqueSuffix}_${safeBase}`;
      stagedBytesByDbName.set(stagedDbName, bytes);
      return stagedDbName;
    },

    async inspectStagedFile(stagedPath: string): Promise<StagedFileVerification> {
      const bytes = stagedBytesByDbName.get(stagedPath);
      if (!bytes) {
        throw new SnapshotDownloadError(
          `Staged snapshot '${stagedPath}' is not available for verification.`,
        );
      }
      return {
        sizeBytes: bytes.byteLength,
        sha256Hex: sha256Hex(bytes),
      };
    },

    async deleteStagedFile(stagedPath: string): Promise<void> {
      stagedBytesByDbName.delete(stagedPath);
      try {
        await SQLite.deleteDatabaseAsync(stagedPath);
      } catch {
        // Ignore if database file was not yet materialized on disk.
      }
    },
  };

  const installer: SnapshotInstaller = {
    async getCurrentMetadata() {
      const state = await getActiveSnapshotState();
      return state.status === 'ready' ? state.metadata : null;
    },

    async installAtomically(stagedDbName: string) {
      const bytes = stagedBytesByDbName.get(stagedDbName);
      if (!bytes) {
        throw new SnapshotDownloadError(
          `Verified bytes for '${stagedDbName}' are missing before installation.`,
        );
      }

      // Clear any stale temp file before materializing verified SQLite bytes.
      await SQLite.deleteDatabaseAsync(stagedDbName).catch(() => undefined);
      const memoryDb = await SQLite.deserializeDatabaseAsync(bytes);
      const destDb = await SQLite.openDatabaseAsync(stagedDbName, {
        useNewConnection: true,
      });

      try {
        await SQLite.backupDatabaseAsync({
          sourceDatabase: memoryDb,
          destDatabase: destDb,
        });
      } finally {
        await memoryDb.closeAsync().catch(() => undefined);
        await destDb.closeAsync().catch(() => undefined);
        stagedBytesByDbName.delete(stagedDbName);
      }

      return installSnapshotAtomically(stagedDbName, {
        cleanupOnFailure: true,
      });
    },
  };

  return { transport, fileSystem, installer };
}

export interface DeviceDownloadOptions {
  readonly allowInsecureLocalDev?: boolean;
  readonly allowUnverifiedDowngrade?: boolean;
  readonly allowVersionDowngrade?: boolean;
  readonly onStateChange?: (state: SnapshotDownloadState) => void;
}

export async function downloadAndInstallSnapshotOnDevice(
  manifestUrl: string,
  options: DeviceDownloadOptions = {},
): Promise<DownloadAndInstallResult> {
  const adapters = createExpoSnapshotSyncAdapters();
  return downloadAndInstallSnapshot(manifestUrl, {
    ...adapters,
    allowInsecureLocalDev: options.allowInsecureLocalDev ?? __DEV__,
    allowUnverifiedDowngrade: options.allowUnverifiedDowngrade ?? false,
    allowVersionDowngrade: options.allowVersionDowngrade ?? false,
    onStateChange: options.onStateChange,
  });
}
