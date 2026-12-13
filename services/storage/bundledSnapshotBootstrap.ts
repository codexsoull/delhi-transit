import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import { BUNDLED_SNAPSHOT_ASSET } from '@/assets/snapshots/bundledSnapshot';
import {
  getDatabase,
  installSnapshotAtomically,
  isBundledBootstrapSuppressed,
  readInstalledSnapshotMetadata,
} from '@/services/storage/database';
import { verifyBundledSnapshotBytes } from '@/services/storage/snapshotDownloader';
import {
  parseSnapshotManifest,
  shouldSkipBundledAssetIo,
} from '@/services/storage/snapshotManifest';

export type BundledBootstrapResult =
  | { readonly status: 'installed'; readonly datasetVersionId: string }
  | { readonly status: 'upgraded'; readonly datasetVersionId: string }
  | { readonly status: 'already_installed' }
  | { readonly status: 'no_bundled_snapshot' }
  | { readonly status: 'suppressed' }
  | { readonly status: 'unsupported_platform' };

export interface BundledBootstrapDiagnostics {
  readonly status: string | null;
  readonly lastError: string | null;
}

let inflightBootstrap: Promise<BundledBootstrapResult> | null = null;
let lastDiagnostics: BundledBootstrapDiagnostics = {
  status: null,
  lastError: null,
};

export function getLastBundledBootstrapDiagnostics(): BundledBootstrapDiagnostics {
  return lastDiagnostics;
}

function recordDiagnostics(
  status: string,
  lastError: string | null = null,
): void {
  lastDiagnostics = { status, lastError };
}

async function readBundledAssetBytes(asset: Asset): Promise<Uint8Array> {
  const candidates: string[] = [];
  if (asset.localUri && asset.localUri.trim().length > 0) {
    candidates.push(asset.localUri);
  }
  if (asset.uri && asset.uri.trim().length > 0 && asset.uri !== asset.localUri) {
    candidates.push(asset.uri);
  }

  let lastReadError: unknown = null;

  // 1. Direct file read when expo-asset resolved a standard filesystem file:// path.
  for (const uri of candidates) {
    const isAndroidSpecialUri =
      uri.startsWith('file:///android_res/') ||
      uri.startsWith('file:///android_asset/') ||
      uri.startsWith('content://');
    if (uri.startsWith('file://') && !isAndroidSpecialUri) {
      try {
        const buffer = await new File(uri).arrayBuffer();
        return new Uint8Array(buffer);
      } catch (err) {
        lastReadError = err;
      }
    }
  }

  // 2. Fallback to fetch(uri) for Android release embedded resource URIs
  //    (file:///android_res/..., file:///android_asset/..., content://...).
  for (const uri of candidates) {
    try {
      const response = await fetch(uri);
      if (!response.ok) {
        throw new Error(
          `Asset fetch failed (${response.status} ${response.statusText}) for ${uri}`,
        );
      }
      const buffer = await response.arrayBuffer();
      return new Uint8Array(buffer);
    } catch (err) {
      lastReadError = err;
    }
  }

  const msg =
    lastReadError instanceof Error
      ? lastReadError.message
      : String(lastReadError ?? 'No readable URI resolved for bundled asset.');
  throw new Error(
    `Failed to read bundled offline snapshot bytes (${candidates.join(', ') || 'no URI'}): ${msg}`,
  );
}

async function runBundledBootstrap(): Promise<BundledBootstrapResult> {
  if (Platform.OS === 'web') {
    recordDiagnostics('unsupported_platform');
    return { status: 'unsupported_platform' };
  }

  if (!BUNDLED_SNAPSHOT_ASSET) {
    recordDiagnostics('no_bundled_snapshot');
    return { status: 'no_bundled_snapshot' };
  }

  try {
    const userDb = await getDatabase();
    const manifest = parseSnapshotManifest(BUNDLED_SNAPSHOT_ASSET.manifest);
    const currentMetadata = await readInstalledSnapshotMetadata();
    const suppressed = !currentMetadata
      ? await isBundledBootstrapSuppressed(userDb)
      : false;

    if (shouldSkipBundledAssetIo(currentMetadata, manifest, suppressed)) {
      const resultStatus = suppressed ? 'suppressed' : 'already_installed';
      recordDiagnostics(resultStatus);
      return { status: resultStatus };
    }

    const asset = Asset.fromModule(BUNDLED_SNAPSHOT_ASSET.assetModule);
    await asset.downloadAsync();

    const bytes = await readBundledAssetBytes(asset);
    verifyBundledSnapshotBytes(bytes, manifest);

    const safeName = manifest.snapshot_filename.replace(/[^A-Za-z0-9._-]/g, '_');
    const stagedDbName = `bundled_${safeName}`;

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
    }

    await installSnapshotAtomically(stagedDbName, {
      cleanupOnFailure: true,
    });

    const resultStatus = currentMetadata ? 'upgraded' : 'installed';
    recordDiagnostics(resultStatus);
    return {
      status: resultStatus,
      datasetVersionId: manifest.dataset_version_id,
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : String(error ?? 'Bootstrap failed.');
    recordDiagnostics('failed', message);
    console.warn('[DelhiTransit] Bundled snapshot bootstrap failed:', message);
    throw error;
  }
}

/**
 * Installs the pre-bundled offline SQLite snapshot on first app launch when no
 * active snapshot exists yet, or upgrades a stale local snapshot when a newer
 * bundled snapshot ships with an app update. Never downgrades newer OTA data.
 */
export async function ensureBundledSnapshotInstalled(): Promise<BundledBootstrapResult> {
  if (!inflightBootstrap) {
    inflightBootstrap = runBundledBootstrap().finally(() => {
      inflightBootstrap = null;
    });
  }
  return inflightBootstrap;
}
