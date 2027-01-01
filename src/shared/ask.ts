// One question to the selected AI provider: the request, the stream, and the
// answer in the same form for Claude and OpenAI.
//
// The SDKs are large (about 2 MB together), and most people never use Ask AI,
// so each one loads only when it is needed: the first question, a key test,
// or a model list. preloadProvider() loads it in idle time when Ask AI is
// ready, so that the first question does not wait for it.

import { buildRequest, readAnswer, transcriptDocument, type Answer, type AskInput } from '../core/ai';
import { buildOpenAIRequest, readOpenAIAnswer } from '../core/ai-openai';
import type { AiProvider } from '../core/models';
import type { ModelInfo } from '../core/model-filter';
import { loadKey } from './keys';
import type { StreamHandlers } from './claude';

type ClaudeClient = typeof import('./claude');
type OpenAIClient = typeof import('./openai');

let claude: ClaudeClient | null = null;
let openai: OpenAIClient | null = null;

async function claudeClient(): Promise<ClaudeClient> {
  claude ??= await import('./claude');
  return claude;
}

async function openaiClient(): Promise<OpenAIClient> {
  openai ??= await import('./openai');
  return openai;
}

/** Loads the SDK of the provider when the browser is idle. */
export function preloadProvider(provider: AiProvider): void {
  const load = (): void => void (provider === 'openai' ? openaiClient() : claudeClient()).catch(() => undefined);
  if (typeof requestIdleCallback === 'function') requestIdleCallback(load, { timeout: 5000 });
  else setTimeout(load, 1000);
}

export class MissingKeyError extends Error {}

export async function askProvider(provider: AiProvider, authorize: () => Promise<AskInput>, handlers: StreamHandlers, signal: AbortSignal): Promise<Answer> {
  const key = await loadKey(provider);
  if (!key) throw new MissingKeyError('Add your API key in Options > Ask AI.');
  if (provider === 'openai') {
    const client = await openaiClient();
    const input = await authorize();
    const document = transcriptDocument(input.transcript);
    const response = await client.streamAnswer(key, buildOpenAIRequest(input), handlers, signal);
    return readOpenAIAnswer(response, document, input.transcript);
  }
  const client = await claudeClient();
  const input = await authorize();
  const document = transcriptDocument(input.transcript);
  const message = await client.streamAnswer(key, buildRequest(input), handlers, signal);
  return readAnswer(message, document, input.model, input.transcript);
}

/**
 * A message for the user. An error of an SDK comes after its SDK loaded, so
 * the SDK is here to tell its error classes apart.
 */
export function askErrorText(provider: AiProvider, error: unknown): string {
  if (error instanceof MissingKeyError) return error.message;
  const client = provider === 'openai' ? openai : claude;
  if (client) return client.errorText(error);
  return error instanceof Error ? error.message : String(error);
}

export async function testProviderKey(provider: AiProvider, key: string, model: string): Promise<string> {
  return provider === 'openai' ? (await openaiClient()).testKey(key, model) : (await claudeClient()).testKey(key, model);
}

export async function listProviderModels(provider: AiProvider, key: string): Promise<ModelInfo[]> {
  return provider === 'openai' ? (await openaiClient()).listModels(key) : (await claudeClient()).listModels(key);
}
