// Updates the built-in model list (src/core/models.json) from the models
// endpoints of Anthropic and OpenAI. The "Update models" workflow runs it each
// week; run it by hand with:
//
//   ANTHROPIC_API_KEY=... OPENAI_API_KEY=... npm run update-models
//
// A provider without a key keeps its list. The file changes only when a list
// changes, so a run with nothing new makes no commit.

import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { readFileSync, writeFileSync } from 'node:fs';
import { CATALOG_LIMIT, cleanModelList, type AiProvider, type ModelInfo, type RawModel } from '../src/core/model-filter.ts';

const FILE = new URL('../src/core/models.json', import.meta.url);
/** The defaults of src/core/models.ts: a warning when a provider no longer lists one. */
const DEFAULTS: Record<AiProvider, string> = { anthropic: 'claude-opus-5-5', openai: 'gpt-6.2-sol' };

interface Catalog {
  updatedAt: string;
  source: string;
  anthropic: ModelInfo[];
  openai: ModelInfo[];
}

async function anthropicModels(key: string): Promise<RawModel[]> {
  const models: RawModel[] = [];
  for await (const model of new Anthropic({ apiKey: key }).models.list({ limit: 100 })) models.push(model);
  return models;
}

async function openaiModels(key: string): Promise<RawModel[]> {
  const models: RawModel[] = [];
  for await (const model of new OpenAI({ apiKey: key }).models.list()) models.push(model);
  return models;
}

/** A display name from an API: plain, short text. */
function safeName(name: string): string {
  return name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
}

async function main(): Promise<void> {
  const catalog = JSON.parse(readFileSync(FILE, 'utf8')) as Catalog;
  const next: Catalog = { ...catalog };
  const sources: string[] = [];
  const fetchers: Record<AiProvider, [string, (key: string) => Promise<RawModel[]>]> = {
    anthropic: ['ANTHROPIC_API_KEY', anthropicModels],
    openai: ['OPENAI_API_KEY', openaiModels],
  };
  for (const provider of Object.keys(fetchers) as AiProvider[]) {
    const [variable, fetch] = fetchers[provider];
    const key = process.env[variable]?.trim();
    if (!key) {
      console.log(`::notice::${variable} is not set: the ${provider} list stays as it is.`);
      continue;
    }
    const models = cleanModelList(provider, await fetch(key), true, CATALOG_LIMIT).map((model) => ({ id: model.id, name: safeName(model.name) }));
    // An empty answer is an error of the account or the endpoint, not "no models".
    if (models.length === 0) throw new Error(`The ${provider} models endpoint returned no models for questions.`);
    if (!models.some((model) => model.id === DEFAULTS[provider])) {
      console.log(`::warning::The ${provider} default model ${DEFAULTS[provider]} is no longer listed. Change PROVIDERS in src/core/models.ts.`);
    }
    next[provider] = models;
    sources.push(`${provider} models endpoint`);
  }
  const changed = (['anthropic', 'openai'] as const).some((provider) => JSON.stringify(next[provider]) !== JSON.stringify(catalog[provider]));
  if (!changed) {
    console.log('The model lists did not change.');
    return;
  }
  next.updatedAt = new Date().toISOString().slice(0, 10);
  next.source = sources.join(' and ');
  writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
  for (const provider of ['anthropic', 'openai'] as const) {
    const before = new Set(catalog[provider].map((model) => model.id));
    const after = new Set(next[provider].map((model) => model.id));
    for (const id of after) if (!before.has(id)) console.log(`+ ${provider}: ${id}`);
    for (const id of before) if (!after.has(id)) console.log(`- ${provider}: ${id}`);
  }
}

await main();
