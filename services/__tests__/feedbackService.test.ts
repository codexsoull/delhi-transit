/**
 * Pure TypeScript unit tests for the Google Forms offline-queued feedback service.
 * Uses strictly mocked `fetch` and in-memory storage (zero live network calls).
 */

import {
  buildGoogleFormsBody,
  FEEDBACK_ENTRY_IDS,
  FEEDBACK_FORM_ENDPOINT,
  flushPendingFeedback,
  formatFeedbackAppInfo,
  loadPendingFeedbackQueue,
  MAX_FEEDBACK_MESSAGE_LENGTH,
  MAX_PENDING_FEEDBACK_ITEMS,
  PENDING_FEEDBACK_QUEUE_KEY,
  submitFeedback,
  validateFeedbackMessage,
  type FeedbackFetchFn,
  type FeedbackStorageAdapter,
} from '../feedback/feedbackService';

function assert(condition: boolean, message: string): void {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function assertEqual<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(
      `Assertion failed (${label}): expected ${String(expected)}, got ${String(actual)}`,
    );
  }
}

function createMemoryStorage(): FeedbackStorageAdapter & {
  readonly map: Map<string, string>;
} {
  const map = new Map<string, string>();
  return {
    map,
    async getItem(key) {
      return map.get(key) ?? null;
    },
    async setItem(key, value) {
      if (value === null) {
        map.delete(key);
      } else {
        map.set(key, value);
      }
    },
  };
}

const tests: Array<{ name: string; fn: () => Promise<void> | void }> = [];
function registerTest(name: string, fn: () => Promise<void> | void): void {
  tests.push({ name, fn });
}

registerTest('buildGoogleFormsBody maps all 5 Google Forms entry IDs and submit=Submit', () => {
  const body = buildGoogleFormsBody({
    category: 'Wrong Gate / Timing',
    message: 'Gate 2 points to the wrong landmark.',
    contact: '@commuter',
    context: 'Station: Central Secretariat (52)',
    appInfo: 'Delhi Transit v1.3.0 | Snapshot: dmrc_ncr_v1.2.0 (1.5.0) | android 35',
  });
  const parsed = new URLSearchParams(body);
  assertEqual(parsed.get(FEEDBACK_ENTRY_IDS.category), 'Wrong Gate / Timing', 'category');
  assertEqual(parsed.get(FEEDBACK_ENTRY_IDS.message), 'Gate 2 points to the wrong landmark.', 'message');
  assertEqual(parsed.get(FEEDBACK_ENTRY_IDS.contact), '@commuter', 'contact');
  assertEqual(parsed.get(FEEDBACK_ENTRY_IDS.context), 'Station: Central Secretariat (52)', 'context');
  assertEqual(
    parsed.get(FEEDBACK_ENTRY_IDS.appInfo),
    'Delhi Transit v1.3.0 | Snapshot: dmrc_ncr_v1.2.0 (1.5.0) | android 35',
    'appInfo',
  );
  assertEqual(parsed.get('submit'), 'Submit', 'submit flag');
  assertEqual(FEEDBACK_ENTRY_IDS.category, 'entry.746692522', 'category ID');
  assertEqual(FEEDBACK_ENTRY_IDS.message, 'entry.2026489079', 'message ID');
  assertEqual(FEEDBACK_ENTRY_IDS.contact, 'entry.1385794988', 'contact ID');
  assertEqual(FEEDBACK_ENTRY_IDS.context, 'entry.823013792', 'context ID');
  assertEqual(FEEDBACK_ENTRY_IDS.appInfo, 'entry.1188876907', 'appInfo ID');
});

registerTest('validateFeedbackMessage rejects empty, too-short, and too-long messages', () => {
  assertEqual(validateFeedbackMessage('   ').valid, false, 'empty rejected');
  assertEqual(validateFeedbackMessage('hi!').valid, false, '3 chars rejected');
  assertEqual(
    validateFeedbackMessage('a'.repeat(MAX_FEEDBACK_MESSAGE_LENGTH + 1)).valid,
    false,
    'over max rejected',
  );
  const ok = validateFeedbackMessage('  Gate 2 label should be updated  ');
  assertEqual(ok.valid, true, 'valid message accepted');
  assertEqual(ok.trimmed, 'Gate 2 label should be updated', 'trimmed output');
});

registerTest('formatFeedbackAppInfo formats app version, snapshot metadata, and OS cleanly', () => {
  assertEqual(
    formatFeedbackAppInfo({
      appVersion: '1.3.0',
      snapshotId: 'dmrc_ncr_v1.2.0',
      schemaVersion: '1.5.0',
      os: 'android',
      osVersion: '35',
    }),
    'Delhi Transit v1.3.0 | Snapshot: dmrc_ncr_v1.2.0 (1.5.0) | android 35',
    'full appInfo',
  );
  assertEqual(
    formatFeedbackAppInfo({
      appVersion: '1.3.0',
      snapshotId: null,
      schemaVersion: null,
      os: 'android',
      osVersion: '35',
    }),
    'Delhi Transit v1.3.0 | Snapshot: none | android 35',
    'missing snapshot fallback',
  );
});

registerTest('submitFeedback delivers online with HTTP 200 and leaves queue empty', async () => {
  const storage = createMemoryStorage();
  let capturedUrl = '';
  let capturedMethod = '';
  let capturedBody = '';
  const mockFetch: FeedbackFetchFn = async (url, init) => {
    capturedUrl = url;
    capturedMethod = init.method;
    capturedBody = init.body;
    return { status: 200 };
  };

  const res = await submitFeedback(
    {
      category: 'Map Issue',
      message: 'Central Delhi label feels cramped.',
      contact: 'test@example.com',
      context: 'Screen: Map',
      appInfo: 'Delhi Transit v1.3.0',
    },
    {
      storage,
      isOnline: async () => true,
      fetchFn: mockFetch,
    },
  );

  assertEqual(res.status, 'sent', 'sent status');
  assertEqual(capturedUrl, FEEDBACK_FORM_ENDPOINT, 'endpoint matches');
  assertEqual(capturedMethod, 'POST', 'POST method');
  assert(capturedBody.includes('entry.746692522='), 'encoded body sent');
  assertEqual((await loadPendingFeedbackQueue(storage)).length, 0, 'queue empty');
});

registerTest('submitFeedback rejects invalid message without calling fetch or queueing', async () => {
  const storage = createMemoryStorage();
  let called = false;
  const res = await submitFeedback(
    {
      category: 'Idea',
      message: 'ok',
      appInfo: 'Delhi Transit v1.3.0',
    },
    {
      storage,
      isOnline: async () => true,
      fetchFn: async () => {
        called = true;
        return { status: 200 };
      },
    },
  );
  assertEqual(res.status, 'invalid', 'invalid status');
  assertEqual(called, false, 'fetch not called');
  assertEqual(storage.map.has(PENDING_FEEDBACK_QUEUE_KEY), false, 'not queued');
});

registerTest('submitFeedback queues offline & on network failure, capping at MAX_PENDING_FEEDBACK_ITEMS', async () => {
  const storage = createMemoryStorage();
  const offlineRes = await submitFeedback(
    {
      category: 'Fare / Route',
      message: 'Offline queued feedback item #1',
      context: 'Route: A -> B',
      appInfo: 'Delhi Transit v1.3.0',
    },
    {
      storage,
      isOnline: async () => false,
      fetchFn: async () => {
        throw new Error('Should not be called while offline');
      },
      now: () => 1000,
    },
  );
  assertEqual(offlineRes.status, 'queued', 'offline queued');

  const failingFetchRes = await submitFeedback(
    {
      category: 'App Bug',
      message: 'Network failure queued item #2',
      appInfo: 'Delhi Transit v1.3.0',
    },
    {
      storage,
      isOnline: async () => true,
      fetchFn: async () => {
        throw new Error('Network unreachable');
      },
      now: () => 2000,
    },
  );
  assertEqual(failingFetchRes.status, 'queued', 'network error queued');
  assertEqual((await loadPendingFeedbackQueue(storage)).length, 2, '2 queued');

  for (let i = 0; i < MAX_PENDING_FEEDBACK_ITEMS + 3; i += 1) {
    await submitFeedback(
      {
        category: 'Idea',
        message: `Batch queued feedback item ${i}`,
        appInfo: 'Delhi Transit v1.3.0',
      },
      {
        storage,
        isOnline: async () => false,
        now: () => 3000 + i,
      },
    );
  }
  const capped = await loadPendingFeedbackQueue(storage);
  assertEqual(capped.length, MAX_PENDING_FEEDBACK_ITEMS, 'queue capped at 20');
});

registerTest('flushPendingFeedback delivers sequentially and preserves unsent items on mid-flush failure', async () => {
  const storage = createMemoryStorage();
  await submitFeedback(
    { category: 'Idea', message: 'First queued message', appInfo: 'Delhi Transit v1.3.0' },
    { storage, isOnline: async () => false, now: () => 10 },
  );
  await submitFeedback(
    { category: 'App Bug', message: 'Second queued message', appInfo: 'Delhi Transit v1.3.0' },
    { storage, isOnline: async () => false, now: () => 20 },
  );
  await submitFeedback(
    { category: 'Map Issue', message: 'Third queued message', appInfo: 'Delhi Transit v1.3.0' },
    { storage, isOnline: async () => false, now: () => 30 },
  );

  // First succeeds, second fails with 500 -> stop and leave 2 remaining
  let callCount = 0;
  const partialFlush = await flushPendingFeedback({
    storage,
    isOnline: async () => true,
    fetchFn: async () => {
      callCount += 1;
      return { status: callCount === 1 ? 200 : 500 };
    },
  });
  assertEqual(partialFlush.sentCount, 1, '1 sent on partial flush');
  assertEqual(partialFlush.remainingCount, 2, '2 remaining after failure');
  const afterPartial = await loadPendingFeedbackQueue(storage);
  assertEqual(afterPartial[0]?.message, 'Second queued message', 'FIFO order preserved');

  // Now remaining 2 succeed and queue clears completely
  const finalFlush = await flushPendingFeedback({
    storage,
    isOnline: async () => true,
    fetchFn: async () => ({ status: 200 }),
  });
  assertEqual(finalFlush.sentCount, 2, 'remaining 2 sent');
  assertEqual(finalFlush.remainingCount, 0, 'queue completely cleared');
  assertEqual((await loadPendingFeedbackQueue(storage)).length, 0, 'storage empty');
});

(async () => {
  let passed = 0;
  let failed = 0;
  for (const test of tests) {
    try {
      await test.fn();
      passed += 1;
      console.log(`PASS: ${test.name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL: ${test.name}`);
      console.error(error instanceof Error ? error.stack ?? error.message : String(error));
    }
  }

  console.log(`\nFeedback Service Tests: ${passed}/${tests.length} passed, ${failed} failed.`);
  if (failed > 0) {
    throw new Error(`${failed} feedback service test(s) failed.`);
  }
})();
