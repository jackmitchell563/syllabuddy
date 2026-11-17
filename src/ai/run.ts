/**
 * One way to call a model, whichever provider the student chose: build the model, stream one
 * schema-checked answer, and turn every failure into an AiError.
 * Facts behind each choice: reference/models-notes.md (sections 5 to 7) and reference/ai-sdk-notes.md.
 */
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogle } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import {
  APICallError,
  EmptyResponseBodyError,
  InvalidResponseDataError,
  JSONParseError,
  LoadAPIKeyError,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  RetryError,
  StreamProviderError,
  TypeValidationError,
  extractJsonMiddleware,
  streamText,
  wrapLanguageModel,
  type LanguageModel,
} from 'ai';
import { z } from 'zod';
import { PROVIDERS } from '../shared/providers';
import type { ErrorCode, ProviderId } from '../shared/types';
import { AiError } from './error';
import type { ModelSettings } from './index';

// The SDK prints every provider warning with console.warn unless this is false.
(globalThis as { AI_SDK_LOG_WARNINGS?: boolean }).AI_SDK_LOG_WARNINGS = false;

/** Whole-call budget, retry included. Local models read a syllabus in one to several minutes on a laptop. */
export const TIMEOUT_MS = { cloud: 180_000, local: 600_000 };

/** A worker fetch to a granted host sends that host's cookies unless told not to (chrome-notes section 9). */
const bareFetch: typeof fetch = (url, init) => fetch(url, { ...init, credentials: 'omit' });

export function localBase(s: ModelSettings): string {
  return (s.baseUrl.trim() || PROVIDERS.local.baseUrl).replace(/\/+$/, '');
}

/** The model to use: the student's choice, else the provider's default, else (local) the first one installed. */
async function modelId(s: ModelSettings, signal: AbortSignal): Promise<string> {
  const id = s.model.trim() || PROVIDERS[s.provider].defaultModel;
  if (id) return id;
  const key = s.apiKey.trim();
  const res = await bareFetch(`${localBase(s)}/models`, { headers: key ? { authorization: `Bearer ${key}` } : {}, signal });
  const text = await res.text();
  if (!res.ok) throw new APICallError({ message: text.slice(0, 300), url: res.url, requestBodyValues: {}, statusCode: res.status, responseBody: text });
  // Ollama answers {"data": null} when no model is installed.
  const first = (JSON.parse(text) as { data?: { id: string }[] | null }).data?.[0]?.id;
  if (!first) throw new AiError('model-not-found', 'No model is installed on the local server.');
  return first;
}

/** Small and local models wrap the object in prose, a code fence or <think> tags. Keep the outermost {...}. */
function outermostJson(text: string): string {
  const t = text.replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  return start !== -1 && end > start ? t.slice(start, end + 1) : t;
}

export function createModel(s: ModelSettings, id: string): LanguageModel {
  const apiKey = s.apiKey.trim();
  // baseURL is always spelled out: in Node (tests) the SDK otherwise reads it from the environment.
  const base = { apiKey, baseURL: PROVIDERS[s.provider].baseUrl, fetch: bareFetch };
  const model = (() => {
    switch (s.provider) {
      case 'anthropic':
        // Anthropic's switch for calls made from a browser.
        return createAnthropic({ ...base, headers: { 'anthropic-dangerous-direct-browser-access': 'true' } })(id);
      case 'openai':
        return createOpenAI(base)(id); // Responses API
      case 'google':
        return createGoogle(base)(id);
      case 'openrouter':
        return createOpenRouter(base)(id);
      case 'local':
        // Without supportsStructuredOutputs the provider sends { type: 'json_object' } and drops the schema.
        return createOpenAICompatible({ name: 'local', baseURL: localBase(s), apiKey: apiKey || undefined, fetch: bareFetch, supportsStructuredOutputs: true })(id);
    }
  })();
  return wrapLanguageModel({ model, middleware: extractJsonMiddleware({ transform: outermostJson }) });
}

/**
 * Keeps the default models from thinking at length before a short structured answer: thinking counts
 * against maxOutputTokens on Anthropic and Gemini. Sent on the wire as tested in models-notes section 6.
 * Local servers get nothing: some refuse a reasoning setting for models that cannot think.
 */
const QUICK = {
  anthropic: { effort: 'low' },
  // Without reasoningSummary: null the SDK asks for summaries, which OpenAI gates behind organization verification.
  openai: { reasoningEffort: 'low', reasoningSummary: null },
  google: { thinkingConfig: { thinkingLevel: 'low' } },
  openrouter: { reasoning: { effort: 'low' } },
} as const;

/** The model answered, but not with something that parses and fits the schema. */
class BadOutput extends Error {}

const UNUSABLE = [NoObjectGeneratedError, NoOutputGeneratedError, InvalidResponseDataError, JSONParseError, TypeValidationError, EmptyResponseBodyError];
const isBadOutput = (e: unknown) => e instanceof BadOutput || UNUSABLE.some((kind) => kind.isInstance(e));

function unwrap(e: unknown): unknown {
  return RetryError.isInstance(e) ? e.lastError : e;
}

/** True when the endpoint rejected the request itself, which is what a server without schema support does. */
function refused(e: unknown, provider: ProviderId): boolean {
  e = unwrap(e);
  if (!APICallError.isInstance(e) || e.statusCode == null) return false;
  const text = `${e.message} ${e.responseBody ?? ''}`;
  if (e.statusCode === 404) return /no endpoints found/i.test(text); // OpenRouter: no host of this model takes the parameters
  return (e.statusCode === 400 || e.statusCode === 422) && explain(provider, e.statusCode, text).code === 'unknown';
}

export interface RunOptions<T> {
  settings: ModelSettings;
  system: string;
  prompt: string;
  schema: z.ZodType<T>;
  /** Page images of a scanned syllabus, as data URLs. */
  images?: string[];
  /** Cap on the answer, thinking included. Always set: unset, Anthropic is sent the model's maximum. */
  maxOutputTokens: number;
  /** HTTP retries for 429 and 5xx (waits of 2 s, then 4 s). Tests pass 0. */
  maxRetries?: number;
  /** Ask for no thinking at all where the model allows it (see noThinking below). */
  noThinking?: boolean;
  /** Called with the answer text so far, each time more of it arrives. */
  onText?: (soFar: string) => void;
}

/**
 * How to switch thinking off, for the models where that is known to be accepted (Anthropic's model
 * pages, 2026-11): Haiku 5.5 takes `disabled`; Sonnet 5.5 rejects it and takes `between_tools`;
 * Opus 5.5 and Fable 5.2 cannot stop thinking. Every other model and provider keeps QUICK.
 * shortcut: Anthropic only; add OpenAI, Google and OpenRouter once their off-switch is checked against a real key.
 */
function noThinking(provider: ProviderId, id: string): object {
  if (provider !== 'anthropic') return {};
  if (id.includes('haiku-5-5')) return { thinking: { type: 'disabled' } };
  if (id.includes('sonnet-5-5')) return { thinking: { type: 'between_tools' } };
  return {};
}

/**
 * One schema-checked answer. Streams, validates against the zod schema, and asks once more with a short
 * nudge when the answer cannot be used. When the endpoint refuses the request (no schema support),
 * it asks again in plain text with the schema written into the prompt, and parses that leniently.
 * Throws AiError and nothing else.
 */
export async function runStructured<T>(o: RunOptions<T>): Promise<T> {
  const s = o.settings;
  const local = s.provider === 'local';
  const signal = AbortSignal.timeout(local ? TIMEOUT_MS.local : TIMEOUT_MS.cloud);
  const spelledOut = `${o.system}\n\nAnswer with one JSON object and nothing else. It must match this JSON schema:\n${JSON.stringify(z.toJSONSchema(o.schema))}`;

  async function attempt(model: LanguageModel, id: string, plain: boolean, nudge: string, thinkingOff: boolean): Promise<T> {
    let failure: unknown;
    let soFar = '';
    const began = Date.now();
    let firstText = 0;
    const result = streamText({
      model,
      // A local server turns the schema into a grammar and never shows it to the model, so it is also written out.
      instructions: plain || local ? spelledOut : o.system,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: o.prompt + nudge },
            ...(o.images ?? []).map((data) => ({ type: 'file' as const, mediaType: 'image', data })),
          ],
        },
      ],
      ...(plain ? {} : { output: Output.object({ schema: o.schema }), providerOptions: s.provider === 'local' ? undefined : { [s.provider]: { ...QUICK[s.provider], ...(thinkingOff ? noThinking(s.provider, id) : {}) } } }),
      maxOutputTokens: o.maxOutputTokens,
      maxRetries: o.maxRetries ?? 2,
      streamRetries: o.maxRetries ?? 2,
      abortSignal: signal,
      onChunk: ({ chunk }) => {
        if (chunk.type !== 'text-delta') return;
        firstText ||= Date.now() - began;
        o.onText?.((soFar += chunk.text));
      },
      // streamText reports HTTP and stream errors here; the result promises then reject with a bare NoOutputGeneratedError.
      onError: ({ error }) => {
        failure = error;
      },
    });
    try {
      if (!plain) return (await result.output) as T;
      const parsed = o.schema.safeParse(JSON.parse(await result.text));
      if (!parsed.success) throw new BadOutput(parsed.error.message);
      return parsed.data;
    } catch (e) {
      throw failure ?? (e instanceof SyntaxError ? new BadOutput(e.message) : e);
    } finally {
      // Where a slow call spends its time: before the first word of the answer (queueing, thinking), or writing it.
      const usage = await Promise.resolve(result.usage).catch(() => null);
      console.info('[Syllabuddy] model call', { model: id, firstTextMs: firstText, totalMs: Date.now() - began, answerChars: soFar.length, inputTokens: usage?.inputTokens, outputTokens: usage?.outputTokens });
    }
  }

  try {
    if (PROVIDERS[s.provider].needsKey && !s.apiKey.trim()) throw new AiError('no-key');
    const id = await modelId(s, signal);
    const model = createModel(s, id);
    let plain = false;
    let nudge = '';
    // Only where there is an off-switch to send; elsewhere a refusal has nothing to do with it.
    let thinkingOff = !!o.noThinking && Object.keys(noThinking(s.provider, id)).length > 0;
    for (;;) {
      try {
        return await attempt(model, id, plain, nudge, thinkingOff);
      } catch (e) {
        if (signal.aborted) throw new AiError('timeout');
        // A refused request may only be objecting to the thinking switch: drop that first. Going straight to
        // plain text would also drop the low-effort setting, and the model would think at its slow default.
        if (thinkingOff && !plain && refused(e, s.provider)) thinkingOff = false;
        else if (!plain && refused(e, s.provider)) plain = true;
        else if (!nudge && isBadOutput(e)) nudge = '\n\nYour previous answer could not be used: it was not one JSON object that matches the schema. Answer again with only that JSON object, every field present.';
        else throw e;
      }
    }
  } catch (e) {
    throw toAiError(e, s.provider);
  }
}

/** One plain sentence for a provider's HTTP error. Order matters: specific before general. Tested table in models-notes section 7. */
export function explain(provider: ProviderId, status: number, body: string): { code: ErrorCode; message: string } {
  // Ollama answers 403 with an empty body to a request whose Origin it does not allow.
  if (provider === 'local' && status === 403) return { code: 'unreachable', message: 'The local model refused the extension. For Ollama, set OLLAMA_ORIGINS=chrome-extension://* and restart it.' };
  // Anthropic: organizations with zero data retention cannot be called from a browser at all.
  if (/CORS requests are not allowed/.test(body)) return { code: 'bad-key', message: 'This Anthropic organization does not allow calls from a browser. Use a key from a personal organization.' };
  // Google: the key is fine but the project has not passed free-tier verification.
  if (/FREE_TIER_VERIFICATION_REQUIRED|must be verified before it can use/.test(body)) return { code: 'account', message: 'Google needs this project verified before the free tier works. Verify it in AI Studio, then try again.' };
  // Out of credit: OpenAI 429 credit_balance_exhausted / insufficient_quota, OpenRouter 402, Anthropic 402 or 400 "credit balance is too low".
  if (status === 402 || /credit_balance_exhausted|insufficient_quota|billing_error|credit balance is too low|insufficient credits|spend_limit/i.test(body)) return { code: 'account', message: 'Your account has no credit left. Add credit, then try again.' };
  // Google answers 400 (not 401) to a bad key.
  if (status === 401 || /API_KEY_INVALID|api key not valid|invalid_api_key|authentication_error/i.test(body)) return { code: 'bad-key', message: 'That API key was not accepted. Check it and paste it again.' };
  if (status === 403) return { code: 'bad-key', message: 'That API key is not allowed to do this. Check the key and your account.' };
  if (status === 429) return { code: 'rate-limit', message: 'The provider is limiting requests right now. Try again in a minute.' };
  // OpenRouter answers 400 "not a valid model ID".
  if (status === 404 || /model_not_found|not a valid model/i.test(body)) return { code: 'model-not-found', message: 'The provider does not have that model. Pick another one.' };
  if (status === 408 || status === 504) return { code: 'timeout', message: 'The provider took too long to answer. Try again.' };
  if (status >= 500) return { code: 'unreachable', message: 'The provider is having trouble right now. Try again in a minute.' };
  return { code: 'unknown', message: `The provider answered with an error (${status}).` };
}

/** Turns anything the SDK, fetch or our own checks can throw into an AiError. */
export function toAiError(e: unknown, provider: ProviderId): AiError {
  if (e instanceof AiError) return e;
  e = unwrap(e);
  if (LoadAPIKeyError.isInstance(e)) return new AiError('no-key');
  const name = (e as { name?: string } | null)?.name;
  if (name === 'TimeoutError' || name === 'AbortError' || name === 'ResponseAborted') return new AiError('timeout');
  if (isBadOutput(e)) return new AiError('bad-output', (e as Error).message);
  // An HTTP error, or an error event inside a stream that started with 200.
  if (APICallError.isInstance(e) || StreamProviderError.isInstance(e)) {
    const body = `${e.message} ${APICallError.isInstance(e) ? (e.responseBody ?? '') : ''}`;
    // No status: nothing answered (Node wraps that; browsers throw TypeError), or the reply was not what the API promised.
    if (e.statusCode == null) return new AiError(e.isRetryable ? 'unreachable' : 'bad-output', e.message);
    const { code, message } = explain(provider, e.statusCode, body);
    return new AiError(code, message);
  }
  // Browsers report every network failure (offline, refused, DNS, blocked) as a bare TypeError.
  if (e instanceof TypeError) return new AiError('unreachable', e.message);
  return new AiError('unknown', e instanceof Error ? e.message : String(e));
}
