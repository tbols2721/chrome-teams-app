// The AI providers and their models. The built-in list (models.json) is
// updated by the build pipeline from the providers' models endpoints; the user
// can also refresh it with their own key in the options.

import catalog from './models.json';
import { keepModel, type AiProvider, type ModelInfo } from './model-filter';

export type { AiProvider, ModelInfo };
export const AI_PROVIDERS: AiProvider[] = ['anthropic', 'openai'];

export interface ProviderInfo {
  /** The name in the UI: "Ask Claude", "Ask ChatGPT". */
  name: string;
  company: string;
  host: string;
  origin: string;
  /** Where the user gets a key. */
  console: string;
  keyHint: string;
  defaultModel: string;
}

export const PROVIDERS: Record<AiProvider, ProviderInfo> = {
  anthropic: {
    name: 'Claude',
    company: 'Anthropic',
    host: 'api.anthropic.com',
    origin: 'https://api.anthropic.com/*',
    console: 'the Claude Console (platform.claude.com) under API keys',
    keyHint: 'sk-ant-...',
    defaultModel: 'claude-opus-5-5',
  },
  openai: {
    name: 'ChatGPT',
    company: 'OpenAI',
    host: 'api.openai.com',
    origin: 'https://api.openai.com/*',
    console: 'the OpenAI Platform (platform.openai.com) under API keys',
    keyHint: 'sk-...',
    defaultModel: 'gpt-6.2-sol',
  },
};

/** A short note for models that people know. Other models show only their name. */
const NOTES: Record<string, string> = {
  'claude-fable-5-2': 'most capable, slower, costs more',
  'claude-opus-5-5': 'best answers (recommended)',
  'claude-sonnet-5-5': 'faster, lower cost',
  'claude-haiku-5-5': 'fastest, lowest cost',
  'gpt-6.3-astra': 'most capable, costs more',
  'gpt-6.2-sol': 'balanced (recommended)',
  'gpt-6-luna': 'fastest, lowest cost',
};

/**
 * Claude prices in US dollars for one million tokens: input, output, cache
 * read, cache write (5 minutes). From the Claude API model documentation. A
 * model that is not here gets no cost estimate, only the token counts.
 */
export const CLAUDE_PRICES: Record<string, { input: number; output: number; cacheRead: number; cacheWrite: number }> = {
  'claude-fable-5-2': { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  'claude-opus-5-5': { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  'claude-sonnet-5-5': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
};

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{1,99}$/.test(value);
}

function isModelInfo(value: unknown): value is ModelInfo {
  const record = value as Partial<ModelInfo> | null;
  return typeof record === 'object' && record !== null && isModelId(record.id) && typeof record.name === 'string';
}

export function builtInModels(provider: AiProvider): ModelInfo[] {
  const list: unknown = (catalog as Record<string, unknown>)[provider];
  return Array.isArray(list) ? list.filter(isModelInfo).filter((model) => keepModel(provider, model.id)) : [];
}

export const CATALOG_UPDATED = (catalog as { updatedAt?: string }).updatedAt ?? '';

export function modelLabel(model: ModelInfo): string {
  const note = NOTES[model.id];
  return note ? `${model.name}: ${note}` : model.name;
}

/**
 * The model menu: the recommended model, the built-in list, the models from
 * the user's last refresh, and the selected model if it is in none of them.
 */
export function modelChoices(provider: AiProvider, refreshed: ModelInfo[], selected: string): ModelInfo[] {
  const recommended = PROVIDERS[provider].defaultModel;
  const all = [...builtInModels(provider), ...refreshed.filter(isModelInfo)];
  const seen = new Set<string>();
  const unique = all.filter((model) => (seen.has(model.id) ? false : (seen.add(model.id), true)));
  const ordered = [...unique.filter((model) => model.id === recommended), ...unique.filter((model) => model.id !== recommended)];
  if (isModelId(selected) && !seen.has(selected)) ordered.push({ id: selected, name: selected });
  return ordered;
}

/** Storage key of the user's refreshed model list. */
export const refreshedModelsKey = (provider: AiProvider): string => `ai:models:${provider}`;
