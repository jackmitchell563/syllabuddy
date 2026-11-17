/**
 * What the settings form needs to know about each provider.
 * Verified facts and their dates are in reference/models-notes.md (sections 3, 4 and 12).
 * Content scripts import this file, so it must stay free of the AI SDK.
 */
import type { ProviderId } from './types';

export interface ProviderInfo {
  id: ProviderId;
  /** Where a student gets an API key. null for local models. */
  keyUrl: string | null;
  /** One line under the key field. Describes a key; never use it to reject one. */
  keyHint: string;
  /** Used when the student has not picked a model. Empty for local: the first installed model is used. */
  defaultModel: string;
  needsKey: boolean;
  /** API root. For local this is only the preset; the student's own address is in Settings.baseUrl. */
  baseUrl: string;
  /** Other model ids worth offering first in the model menu, strongest first. */
  alsoOffer: string[];
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  anthropic: {
    id: 'anthropic',
    keyUrl: 'https://platform.claude.com/settings/keys',
    keyHint: 'Starts with sk-ant-. Pick the Default workspace when you create it.',
    defaultModel: 'claude-haiku-5-5',
    needsKey: true,
    baseUrl: 'https://api.anthropic.com/v1',
    alsoOffer: ['claude-fable-5-2', 'claude-opus-5-5', 'claude-sonnet-5-5'],
  },
  openai: {
    id: 'openai',
    keyUrl: 'https://platform.openai.com/api-keys',
    keyHint: 'Starts with sk-proj-. The account needs at least $5 of credit.',
    defaultModel: 'gpt-6-luna',
    needsKey: true,
    baseUrl: 'https://api.openai.com/v1',
    alsoOffer: ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6.1-terra'],
  },
  google: {
    id: 'google',
    keyUrl: 'https://aistudio.google.com/apikey',
    keyHint: 'Starts with AQ. (older keys start with AIza). Has a free tier.',
    defaultModel: 'gemini-4-hydrogen',
    needsKey: true,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    alsoOffer: ['gemini-4-carbon', 'gemini-3.8-flash'],
  },
  openrouter: {
    id: 'openrouter',
    keyUrl: 'https://openrouter.ai/keys',
    keyHint: 'Starts with sk-or-v1-. Free models work without credit.',
    defaultModel: 'anthropic/claude-haiku-5.5',
    needsKey: true,
    baseUrl: 'https://openrouter.ai/api/v1',
    alsoOffer: ['anthropic/claude-fable-5.2', 'anthropic/claude-sonnet-5.5', 'openrouter/free', 'openai/gpt-6.1-sol', 'google/gemini-4-hydrogen'],
  },
  local: {
    id: 'local',
    keyUrl: null,
    keyHint: 'No key needed. Ollama or LM Studio must be running.',
    defaultModel: '',
    needsKey: false,
    baseUrl: 'http://localhost:11434/v1',
    alsoOffer: [],
  },
};

export const PROVIDER_ORDER: ProviderId[] = ['anthropic', 'openai', 'google', 'openrouter', 'local'];

/** Address presets for `local`, with the models to suggest when none is installed. */
export const LOCAL_PRESETS = [
  { label: 'Ollama', baseUrl: 'http://localhost:11434/v1', getUrl: 'https://ollama.com/download', suggest: ['qwen3.5', 'gemma4:12b', 'qwen3.5:4b'] },
  { label: 'LM Studio', baseUrl: 'http://localhost:1234/v1', getUrl: 'https://lmstudio.ai/download', suggest: ['qwen3.5', 'gemma-4'] },
] as const;
