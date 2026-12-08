/**
 * Optional Gemini enhancement client for the AI Metro Assistant.
 *
 * Strictly offline-first: the API key is optional and user-supplied, passed via
 * the `x-goog-api-key` header (never in the URL), and Gemini is instructed to
 * rephrase ONLY the pre-verified facts from `OfflineAssistantEngine`. Any
 * network error, timeout, or malformed response silently falls back to the
 * deterministic offline answer.
 */

import type { AssistantResponse } from './types';

export const GEMINI_API_KEY_SETTING = 'gemini_api_key' as const;
export const GEMINI_GENERATE_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent';

export interface GeminiFetchResponse {
  readonly ok: boolean;
  readonly status: number;
  json(): Promise<unknown>;
}

export type GeminiFetchFn = (
  url: string,
  init: {
    readonly method: string;
    readonly headers: Record<string, string>;
    readonly body: string;
    readonly signal?: unknown;
  },
) => Promise<GeminiFetchFnResult>;

type GeminiFetchFnResult = GeminiFetchResponse;

export interface EnhanceWithGeminiParams {
  readonly userQuery: string;
  readonly offlineResponse: AssistantResponse;
  readonly apiKey: string | null | undefined;
  readonly fetchImpl?: GeminiFetchFn;
  readonly timeoutMs?: number;
}

interface GlobalWithRuntime {
  readonly fetch?: GeminiFetchFn;
  readonly AbortController?: new () => {
    readonly signal: unknown;
    abort(): void;
  };
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
}

function buildGroundedPrompt(
  userQuery: string,
  offlineResponse: AssistantResponse,
): string {
  return [
    'You are the Delhi Transit metro assistant.',
    'Rewrite a concise, friendly commuter reply using ONLY the VERIFIED_FACTS below.',
    'Strict rules:',
    '- Do NOT invent, alter, or guess any station name, gate number, route, fare, timing, parking detail, or live delay.',
    '- Keep every number, INR fare, time, and station/gate name consistent with VERIFIED_FACTS.',
    '- If VERIFIED_FACTS states information is unavailable or not supported offline, clearly repeat that boundary.',
    '- Keep the answer concise (2 to 5 short lines, plain text).',
    '',
    `USER_QUESTION: ${userQuery.trim()}`,
    '',
    'VERIFIED_FACTS:',
    offlineResponse.groundingFactsText,
  ].join('\n');
}

function extractGeminiCandidateText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const candidates = (payload as { readonly candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;

  const first = candidates[0] as {
    readonly content?: { readonly parts?: readonly { readonly text?: unknown }[] };
  };
  const parts = first?.content?.parts;
  if (!Array.isArray(parts)) return null;

  const joined = parts
    .map((p) => (typeof p?.text === 'string' ? p.text : ''))
    .join('')
    .trim();

  return joined.length > 0 ? joined : null;
}

/**
 * Enhances an already-verified `AssistantResponse` using Gemini when `apiKey`
 * is configured and the network call succeeds; otherwise returns `offlineResponse`
 * unchanged (`usedGemini: false`).
 */
export async function enhanceWithGemini(
  params: EnhanceWithGeminiParams,
): Promise<AssistantResponse> {
  const apiKey = typeof params.apiKey === 'string' ? params.apiKey.trim() : '';
  if (!apiKey) {
    return params.offlineResponse;
  }

  const runtime = globalThis as unknown as GlobalWithRuntime;
  const fetchFn = params.fetchImpl ?? runtime.fetch;
  if (!fetchFn) {
    return params.offlineResponse;
  }

  const timeoutMs = params.timeoutMs ?? 8000;
  const controller =
    typeof runtime.AbortController === 'function'
      ? new runtime.AbortController()
      : null;

  let timeoutHandle: unknown = null;
  if (controller && typeof runtime.setTimeout === 'function') {
    timeoutHandle = runtime.setTimeout(() => controller.abort(), timeoutMs);
  }

  try {
    const response = await fetchFn(GEMINI_GENERATE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: buildGroundedPrompt(
                  params.userQuery,
                  params.offlineResponse,
                ),
              },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 280,
        },
      }),
      signal: controller?.signal,
    });

    if (!response.ok) {
      return params.offlineResponse;
    }

    const payload = await response.json();
    const text = extractGeminiCandidateText(payload);
    if (!text) {
      return params.offlineResponse;
    }

    return {
      ...params.offlineResponse,
      summaryText: text,
      groundingSource: 'OFFLINE_SNAPSHOT_PLUS_GEMINI',
      usedGemini: true,
    };
  } catch {
    return params.offlineResponse;
  } finally {
    if (timeoutHandle !== null && typeof runtime.clearTimeout === 'function') {
      runtime.clearTimeout(timeoutHandle);
    }
  }
}
