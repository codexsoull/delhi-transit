/**
 * Pure TypeScript offline-first Feedback & Issue Reporting service backed by
 * Google Forms (`formResponse`).
 *
 * Zero React Native / Expo imports so unit tests run directly in Node CI.
 */

export const FEEDBACK_FORM_ENDPOINT =
  'https://docs.google.com/forms/d/e/1FAIpQLSesJn-jXiA5296tC1fKtwgV2cg4_MuRZekqWDiPPTZMWrbrXA/formResponse';

export const FEEDBACK_ENTRY_IDS = {
  category: 'entry.746692522',
  message: 'entry.2026489079',
  contact: 'entry.1385794988',
  context: 'entry.823013792',
  appInfo: 'entry.1188876907',
} as const;

export const FEEDBACK_CATEGORIES = [
  'Wrong Gate / Timing',
  'Fare / Route',
  'Map Issue',
  'App Bug',
  'Idea',
] as const;

export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const PENDING_FEEDBACK_QUEUE_KEY = 'pending_feedback_queue';
export const MAX_PENDING_FEEDBACK_ITEMS = 20;
export const MIN_FEEDBACK_MESSAGE_LENGTH = 5;
export const MAX_FEEDBACK_MESSAGE_LENGTH = 2000;
const DEFAULT_TIMEOUT_MS = 10_000;

export interface FeedbackSubmissionInput {
  readonly category: FeedbackCategory;
  readonly message: string;
  readonly contact?: string;
  readonly context?: string;
  readonly appInfo: string;
}

export interface QueuedFeedbackItem {
  readonly id: string;
  readonly category: FeedbackCategory;
  readonly message: string;
  readonly contact: string;
  readonly context: string;
  readonly appInfo: string;
  readonly createdAtUtc: string;
}

export interface FeedbackStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string | null): Promise<void>;
}

export interface FeedbackFetchResponse {
  readonly status: number;
}

export type FeedbackFetchFn = (
  url: string,
  init: {
    readonly method: 'POST';
    readonly headers: Record<string, string>;
    readonly body: string;
    readonly signal?: AbortSignal;
  },
) => Promise<FeedbackFetchResponse>;

export interface FeedbackTransportDeps {
  readonly storage: FeedbackStorageAdapter;
  readonly isOnline: () => Promise<boolean>;
  readonly fetchFn?: FeedbackFetchFn;
  readonly timeoutMs?: number;
  readonly now?: () => number;
}

export type FeedbackSubmitResult =
  | { readonly status: 'sent' }
  | { readonly status: 'queued'; readonly pendingCount: number }
  | { readonly status: 'invalid'; readonly error: string };

export interface FeedbackFlushResult {
  readonly sentCount: number;
  readonly remainingCount: number;
}

export interface FeedbackMessageValidation {
  readonly valid: boolean;
  readonly trimmed: string;
  readonly error: string | null;
}

export function validateFeedbackMessage(raw: string): FeedbackMessageValidation {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      valid: false,
      trimmed,
      error: 'Please enter a short description before sending.',
    };
  }
  if (trimmed.length < MIN_FEEDBACK_MESSAGE_LENGTH) {
    return {
      valid: false,
      trimmed,
      error: `Please enter at least ${MIN_FEEDBACK_MESSAGE_LENGTH} characters.`,
    };
  }
  if (trimmed.length > MAX_FEEDBACK_MESSAGE_LENGTH) {
    return {
      valid: false,
      trimmed,
      error: `Please keep your message under ${MAX_FEEDBACK_MESSAGE_LENGTH} characters.`,
    };
  }
  return { valid: true, trimmed, error: null };
}

export interface FeedbackAppInfoParams {
  readonly appVersion: string;
  readonly snapshotId: string | null;
  readonly schemaVersion: string | null;
  readonly os: string;
  readonly osVersion: string;
}

export function formatFeedbackAppInfo(params: FeedbackAppInfoParams): string {
  const snapLabel = params.snapshotId
    ? `${params.snapshotId} (${params.schemaVersion ?? 'unknown'})`
    : 'none';
  return `Delhi Transit v${params.appVersion} | Snapshot: ${snapLabel} | ${params.os} ${params.osVersion}`;
}

export function buildGoogleFormsBody(
  item: Pick<
    QueuedFeedbackItem,
    'category' | 'message' | 'contact' | 'context' | 'appInfo'
  >,
): string {
  const params = new URLSearchParams();
  params.set(FEEDBACK_ENTRY_IDS.category, item.category);
  params.set(FEEDBACK_ENTRY_IDS.message, item.message);
  params.set(FEEDBACK_ENTRY_IDS.contact, item.contact);
  params.set(FEEDBACK_ENTRY_IDS.context, item.context);
  params.set(FEEDBACK_ENTRY_IDS.appInfo, item.appInfo);
  params.set('submit', 'Submit');
  return params.toString();
}

function isValidCategory(value: unknown): value is FeedbackCategory {
  return (
    typeof value === 'string' &&
    (FEEDBACK_CATEGORIES as readonly string[]).includes(value)
  );
}

function isQueuedFeedbackItem(value: unknown): value is QueuedFeedbackItem {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    isValidCategory(candidate.category) &&
    typeof candidate.message === 'string' &&
    typeof candidate.contact === 'string' &&
    typeof candidate.context === 'string' &&
    typeof candidate.appInfo === 'string' &&
    typeof candidate.createdAtUtc === 'string'
  );
}

export async function loadPendingFeedbackQueue(
  storage: FeedbackStorageAdapter,
): Promise<QueuedFeedbackItem[]> {
  try {
    const raw = await storage.getItem(PENDING_FEEDBACK_QUEUE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isQueuedFeedbackItem);
  } catch {
    return [];
  }
}

export async function savePendingFeedbackQueue(
  storage: FeedbackStorageAdapter,
  queue: readonly QueuedFeedbackItem[],
): Promise<void> {
  if (queue.length === 0) {
    await storage.setItem(PENDING_FEEDBACK_QUEUE_KEY, null);
    return;
  }
  const capped =
    queue.length > MAX_PENDING_FEEDBACK_ITEMS
      ? queue.slice(queue.length - MAX_PENDING_FEEDBACK_ITEMS)
      : queue;
  await storage.setItem(PENDING_FEEDBACK_QUEUE_KEY, JSON.stringify(capped));
}

async function postToGoogleForm(
  item: QueuedFeedbackItem,
  fetchFn: FeedbackFetchFn,
  timeoutMs: number,
): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(FEEDBACK_FORM_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      },
      body: buildGoogleFormsBody(item),
      signal: controller.signal,
    });
    return response.status >= 200 && response.status <= 299;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

let idSeq = 0;

export async function submitFeedback(
  input: FeedbackSubmissionInput,
  deps: FeedbackTransportDeps,
): Promise<FeedbackSubmitResult> {
  const validation = validateFeedbackMessage(input.message);
  if (!validation.valid) {
    return { status: 'invalid', error: validation.error ?? 'Invalid message.' };
  }

  const nowMs = deps.now ? deps.now() : Date.now();
  idSeq += 1;
  const item: QueuedFeedbackItem = {
    id: `fb-${nowMs}-${idSeq}`,
    category: input.category,
    message: validation.trimmed,
    contact: (input.contact ?? '').trim(),
    context: (input.context ?? '').trim(),
    appInfo: input.appInfo.trim(),
    createdAtUtc: new Date(nowMs).toISOString(),
  };

  const fetchFn: FeedbackFetchFn =
    deps.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let online = false;
  try {
    online = await deps.isOnline();
  } catch {
    online = false;
  }

  if (online) {
    const delivered = await postToGoogleForm(item, fetchFn, timeoutMs);
    if (delivered) {
      return { status: 'sent' };
    }
  }

  const existing = await loadPendingFeedbackQueue(deps.storage);
  const nextQueue = [...existing, item].slice(-MAX_PENDING_FEEDBACK_ITEMS);
  await savePendingFeedbackQueue(deps.storage, nextQueue);
  return { status: 'queued', pendingCount: nextQueue.length };
}

export async function flushPendingFeedback(
  deps: FeedbackTransportDeps,
): Promise<FeedbackFlushResult> {
  const queue = await loadPendingFeedbackQueue(deps.storage);
  if (queue.length === 0) {
    return { sentCount: 0, remainingCount: 0 };
  }

  let online = false;
  try {
    online = await deps.isOnline();
  } catch {
    online = false;
  }
  if (!online) {
    return { sentCount: 0, remainingCount: queue.length };
  }

  const fetchFn: FeedbackFetchFn =
    deps.fetchFn ?? ((url, init) => fetch(url, init));
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let sentCount = 0;
  let remaining = [...queue];

  for (const item of queue) {
    const delivered = await postToGoogleForm(item, fetchFn, timeoutMs);
    if (!delivered) {
      break;
    }
    sentCount += 1;
    remaining = remaining.slice(1);
    await savePendingFeedbackQueue(deps.storage, remaining);
  }

  return { sentCount, remainingCount: remaining.length };
}
