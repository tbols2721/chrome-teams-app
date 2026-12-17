// Turns the model list of a provider's models endpoint into the list that the
// options show. Used by the extension (Refresh the model list) and by
// scripts/update-models.ts in the build pipeline, so it has no imports and only
// TypeScript that Node can strip.

export type AiProvider = 'anthropic' | 'openai';

export interface ModelInfo {
  id: string;
  name: string;
}

/** One model of a models endpoint. Anthropic: display_name, created_at. OpenAI: created (seconds). */
export interface RawModel {
  id: string;
  display_name?: string;
  created_at?: string;
  created?: number;
}

/** How many models the built-in list keeps for each provider, newest first. */
export const CATALOG_LIMIT = 12;

const OPENAI_SKIP =
  /(audio|realtime|tts|transcribe|image|embed|search|moderation|instruct|computer|deep-research|codex|cyber|healthcare|law|rosalind|daybreak|-\d{4}-\d{2}-\d{2}$|-\d{4}$)/;

/**
 * A model that answers questions about text. catalog: the built-in list, which
 * also leaves out models that only some organizations can use.
 */
export function keepModel(provider: AiProvider, id: string, catalog = false): boolean {
  if (!/^[a-z0-9][a-z0-9._-]{1,99}$/.test(id)) return false;
  if (provider === 'anthropic') {
    if (!id.startsWith('claude-') || /-\d{8}$/.test(id)) return false;
    // Claude 3 models are old; Mythos is for verified organizations only.
    if (/^claude-3/.test(id)) return false;
    return !(catalog && id.includes('mythos'));
  }
  if (!/^(gpt-\d|o\d)/.test(id) || OPENAI_SKIP.test(id)) return false;
  return !/^(gpt-3|gpt-4|o1)/.test(id);
}

/** "gpt-6.2-sol" -> "GPT-6.2 Sol"; "claude-opus-5-5" -> "Claude Opus 5.5". */
export function modelName(id: string): string {
  if (id.startsWith('gpt-')) {
    const [version, ...rest] = id.slice(4).split('-');
    return [`GPT-${version}`, ...rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1))].join(' ');
  }
  if (id.startsWith('claude-')) {
    const words = id.slice(7).split('-');
    const family = words.shift() ?? '';
    const version = words.join('.');
    return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)}${version ? ` ${version}` : ''}`;
  }
  return id;
}

function createdOf(model: RawModel): number {
  if (typeof model.created === 'number') return model.created * 1000;
  const parsed = model.created_at ? Date.parse(model.created_at) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}

/** The models to show, newest first, no repeats. limit 0: no limit. */
export function cleanModelList(provider: AiProvider, raw: RawModel[], catalog = false, limit = 0): ModelInfo[] {
  const seen = new Set<string>();
  const kept = raw
    .filter((model) => typeof model?.id === 'string' && keepModel(provider, model.id, catalog))
    .sort((a, b) => createdOf(b) - createdOf(a) || a.id.localeCompare(b.id))
    .filter((model) => (seen.has(model.id) ? false : (seen.add(model.id), true)))
    .map((model) => ({ id: model.id, name: model.display_name?.trim() || modelName(model.id) }));
  return limit > 0 ? kept.slice(0, limit) : kept;
}
