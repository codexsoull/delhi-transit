import Constants from 'expo-constants';

import { downloadAndInstallSnapshotOnDevice } from '@/services/storage/expoSnapshotAdapter';
import type {
  DownloadAndInstallResult,
  SnapshotDownloadState,
} from '@/services/storage/snapshotDownloader';

export const DEV_LAN_SNAPSHOT_PORT = 8787;
export const DEV_LAN_MANIFEST_FILENAME = 'dev_lan.manifest.json';

/**
 * Derives the local LAN manifest URL for the `__DEV__` Python snapshot HTTP
 * server using Expo's `hostUri` (e.g. `192.168.1.6:8081` -> `http://192.168.1.6:8787/dev_lan.manifest.json`).
 */
export function getDefaultDevLanManifestUrl(): string {
  const hostUri = Constants.expoConfig?.hostUri ?? '';
  const host = hostUri.split(':')[0]?.trim();
  const safeHost = host && host.length > 0 ? host : '192.168.1.6';
  return `http://${safeHost}:${DEV_LAN_SNAPSHOT_PORT}/${DEV_LAN_MANIFEST_FILENAME}`;
}

export async function syncDevLanSnapshot(options?: {
  readonly onStateChange?: (state: SnapshotDownloadState) => void;
}): Promise<DownloadAndInstallResult> {
  if (!__DEV__) {
    throw new Error('LAN dev snapshot sync is strictly restricted to __DEV__ builds.');
  }
  const url = getDefaultDevLanManifestUrl();
  return downloadAndInstallSnapshotOnDevice(url, {
    allowInsecureLocalDev: true,
    allowUnverifiedDowngrade: true,
    allowVersionDowngrade: true,
    onStateChange: options?.onStateChange,
  });
}
