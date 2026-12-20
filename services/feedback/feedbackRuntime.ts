/**
 * Expo / React Native runtime adapter for the offline-first Google Forms
 * feedback queue. Reuses `expoUserDataRepository` (`delhi_transit_user.sqlite`
 * `user_meta`) so zero extra dependencies are added.
 */

import Constants from 'expo-constants';
import * as Network from 'expo-network';
import { Platform } from 'react-native';

import {
  flushPendingFeedback,
  formatFeedbackAppInfo,
  loadPendingFeedbackQueue,
  submitFeedback,
  type FeedbackCategory,
  type FeedbackFlushResult,
  type FeedbackStorageAdapter,
  type FeedbackSubmitResult,
} from '@/services/feedback/feedbackService';
import { getActiveSnapshotState } from '@/services/storage/database';
import { expoUserDataRepository } from '@/services/storage/userDataRepository';

const userMetaStorageAdapter: FeedbackStorageAdapter = {
  getItem: (key) => expoUserDataRepository.getUserSetting(key),
  setItem: (key, value) => expoUserDataRepository.setUserSetting(key, value),
};

async function isDeviceOnline(): Promise<boolean> {
  try {
    const state = await Network.getNetworkStateAsync();
    return Boolean(state.isConnected) && state.isInternetReachable !== false;
  } catch {
    return false;
  }
}

async function resolveCurrentAppInfo(): Promise<string> {
  const appVersion = Constants.expoConfig?.version ?? '1.3.0';
  let snapshotId: string | null = null;
  let schemaVersion: string | null = null;
  try {
    const snap = await getActiveSnapshotState();
    if (snap.status === 'ready') {
      snapshotId = snap.metadata.datasetVersionId;
      schemaVersion = snap.metadata.schemaVersion;
    }
  } catch {
    // Keep null snapshot metadata if unavailable.
  }
  return formatFeedbackAppInfo({
    appVersion,
    snapshotId,
    schemaVersion,
    os: Platform.OS,
    osVersion: String(Platform.Version),
  });
}

type PendingCountListener = (count: number) => void;
let cachedPendingCount = 0;
const listeners = new Set<PendingCountListener>();

function emitPendingCount(count: number): void {
  cachedPendingCount = count;
  for (const listener of listeners) {
    listener(count);
  }
}

export function subscribeToPendingFeedbackCount(
  listener: PendingCountListener,
): () => void {
  listeners.add(listener);
  listener(cachedPendingCount);
  return () => {
    listeners.delete(listener);
  };
}

export async function refreshPendingFeedbackCount(): Promise<number> {
  const queue = await loadPendingFeedbackQueue(userMetaStorageAdapter);
  emitPendingCount(queue.length);
  return queue.length;
}

let inFlightFlush: Promise<FeedbackFlushResult> | null = null;

export async function flushAppPendingFeedback(): Promise<FeedbackFlushResult> {
  if (inFlightFlush) {
    return inFlightFlush;
  }
  inFlightFlush = flushPendingFeedback({
    storage: userMetaStorageAdapter,
    isOnline: isDeviceOnline,
  })
    .then((result) => {
      emitPendingCount(result.remainingCount);
      return result;
    })
    .finally(() => {
      inFlightFlush = null;
    });
  return inFlightFlush;
}

export async function submitAppFeedback(params: {
  readonly category: FeedbackCategory;
  readonly message: string;
  readonly contact?: string;
  readonly context?: string;
}): Promise<FeedbackSubmitResult> {
  const appInfo = await resolveCurrentAppInfo();
  const result = await submitFeedback(
    {
      category: params.category,
      message: params.message,
      contact: params.contact,
      context: params.context,
      appInfo,
    },
    {
      storage: userMetaStorageAdapter,
      isOnline: isDeviceOnline,
    },
  );
  if (result.status === 'queued') {
    emitPendingCount(result.pendingCount);
  } else if (result.status === 'sent') {
    refreshPendingFeedbackCount().catch(() => undefined);
  }
  return result;
}
