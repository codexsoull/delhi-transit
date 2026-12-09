import { Asset } from 'expo-asset';
import { File } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import { BUNDLED_SNAPSHOT_ASSET } from '@/assets/snapshots/bundledSnapshot';
import {
  getDatabase,
  hasActiveSnapshotPointer,
  installSnapshotAtomically,
  isBundledBootstrapSuppressed,
} from '@/services/storage/database';
import { sha256Hex } from '@/services/storage/snapshotDownloader';
import { parseSnapshotManifest } from '@/services/storage/snapshotManifest';

export type BundledBootstrapResult =
  | { readonly status: 'installed'; readonly datasetVersionId: string }
  | { readonly status: 'already_installed' }
  | { readonly status: 'no_bundled_snapshot' }
  | { readonly status: 'suppressed' }
  | { readonly status: 'unsupported_platform' };

let inflightBootstrap: Promise<BundledBootstrapResult> | null = null;

async function runBundledBootstrap(): Promise<BundledBootstrapResult> {
  if (Platform.OS === 'web') {
    return { status: 'unsupported_platform' };
  }

  if (!BUNDLED_SNAPSHOT_ASSET) {
    return { status: 'no_bundled_snapshot' };
  }

  const userDb = await getDatabase();
  if (await hasActiveSnapshotPointer(userDb)) {
    return { status: 'already_installed' };
  }
  if (await isBundledBootstrapSuppressed(userDb)) {
    return { status: 'suppressed' };
  }

  const manifest = parseSnapshotManifest(BUNDLED_SNAPSHOT_ASSET.manifest);
  const asset = await Asset.fromModule(
    BUNDLED_SNAPSHOT_ASSET.assetModule,
  ).downloadAsync();
  if (!asset.localUri) {
    throw new Error('Bundled offline snapshot asset has no readable localUri.');
  }

  const buffer = await new File(asset.localUri).arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (bytes.byteLength !== manifest.sqlite_size_bytes) {
    throw new Error(
      `Bundled snapshot size mismatch (expected ${manifest.sqlite_size_bytes}, got ${bytes.byteLength}).`,
    );
  }
  const actualSha = sha256Hex(bytes);
  if (actualSha !== manifest.sqlite_sha256) {
    throw new Error('Bundled snapshot SHA-256 verification failed.');
  }

  const safeName = manifest.snapshot_filename.replace(/[^A-Za-z0-9._-]/g, '_');
  const stagedDbName = `bundled_${safeName}`;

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

  return {
    status: 'installed',
    datasetVersionId: manifest.dataset_version_id,
  };
}

/**
 * Installs the pre-bundled offline SQLite snapshot on first app launch when no
 * active snapshot exists yet. Never overwrites user-downloaded updates.
 */
export async function ensureBundledSnapshotInstalled(): Promise<BundledBootstrapResult> {
  if (!inflightBootstrap) {
    inflightBootstrap = runBundledBootstrap().finally(() => {
      inflightBootstrap = null;
    });
  }
  return inflightBootstrap;
}
