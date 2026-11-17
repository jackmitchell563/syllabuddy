/**
 * "Check my key": asks the provider for its model list. Ported from the tested code in
 * reference/models-notes.md section 7 (scratch/models/check-provider.mjs).
 */
import type { ProviderCheck } from '../shared/messages';
import type { AppError, ProviderId } from '../shared/types';
import type { ModelSettings } from './index';
import { explain, localBase } from './run';

interface Listing {
  /** GET this first when the list cannot tell a good key from a bad one. */
  validate?: string;
  list: string;
  headers: (key: string) => Record<string, string>;
  ids: (json: any) => string[];
}

const bearer = (key: string): Record<string, string> => (key ? { authorization: `Bearer ${key}` } : {});

const LISTINGS: Record<ProviderId, Listing> = {
  anthropic: {
    list: 'https://api.anthropic.com/v1/models?limit=1000',
    headers: (key) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' }),
    ids: (j) => j.data.map((m: { id: string }) => m.id),
  },
  openai: {
    list: 'https://api.openai.com/v1/models',
    headers: bearer,
    // The list also holds image, audio, embedding and special-access models.
    ids: (j) => j.data.map((m: { id: string }) => m.id).filter((id: string) => /^(gpt-\d|o\d)/.test(id) && !/image|audio|realtime|transcribe|tts|live|search|codex|cyber|rosalind|law/.test(id)),
  },
  google: {
    list: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000',
    headers: (key) => ({ 'x-goog-api-key': key }),
    ids: (j) =>
      j.models
        .filter((m: { supportedGenerationMethods?: string[] }) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
        .map((m: { name: string }) => m.name.replace(/^models\//, ''))
        .filter((id: string) => /^gemini-/.test(id) && !/image|tts|live|audio|embedding|robotics|computer-use|omni|banana|transcribe|decision/.test(id)),
  },
  openrouter: {
    // The model list is public and answers 200 for any key, so it cannot check one. /key can.
    validate: 'https://openrouter.ai/api/v1/key',
    list: 'https://openrouter.ai/api/v1/models?supported_parameters=structured_outputs',
    headers: bearer,
    // Batch endpoints and rolling aliases are not models to pick. The free router is, and the filter leaves it out.
    ids: (j) => [...j.data.map((m: { id: string }) => m.id).filter((id: string) => !id.endsWith(':batch') && !id.startsWith('~')), 'openrouter/free'],
  },
  local: {
    list: '', // `${baseUrl}/models`
    headers: bearer,
    // Ollama answers {"data": null} when no model is installed.
    ids: (j) => (j.data ?? []).map((m: { id: string }) => m.id),
  },
};

async function getJson(provider: ProviderId, url: string, headers: Record<string, string>): Promise<{ body?: unknown; error?: AppError }> {
  let res: Response;
  try {
    res = await fetch(url, { headers, credentials: 'omit', signal: AbortSignal.timeout(15_000) });
  } catch {
    return { error: { code: 'unreachable', message: provider === 'local' ? 'Nothing is answering at that address. Start the local model and try again.' : 'Could not reach the provider. Check your connection.' } };
  }
  const raw = await res.text();
  if (!res.ok) return { error: explain(provider, res.status, raw) };
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { error: { code: 'unknown', message: 'The provider sent a model list this extension could not read.' } };
  }
}

/** Never throws. For local, an empty list is success: nothing is installed yet. */
export async function checkProvider(s: ModelSettings): Promise<ProviderCheck> {
  const fail = (error: AppError): ProviderCheck => ({ ok: false, models: [], error });
  const p = LISTINGS[s.provider];
  const key = s.apiKey.trim();
  if (s.provider !== 'local' && !key) return fail({ code: 'no-key', message: 'No API key is saved. Paste one to continue.' });
  try {
    const headers = p.headers(key);
    if (p.validate) {
      const v = await getJson(s.provider, p.validate, headers);
      if (v.error) return fail(v.error);
    }
    const r = await getJson(s.provider, p.list || `${localBase(s)}/models`, headers);
    // A 404 on the list call means the address is wrong (usually a missing /v1), not a missing model.
    if (r.error?.code === 'model-not-found') return fail({ code: 'unreachable', message: 'No model server at that address. For Ollama and LM Studio it ends in /v1.' });
    if (r.error) return fail(r.error);
    return { ok: true, models: [...new Set(p.ids(r.body))].sort(), error: null };
  } catch {
    return fail({ code: 'unknown', message: 'The provider sent a model list this extension could not read.' });
  }
}
