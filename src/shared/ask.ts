// One question to the selected AI provider: the request, the stream, and the
// answer in the same form for Claude and OpenAI.

import { buildRequest, readAnswer, transcriptDocument, type Answer, type AskInput } from '../core/ai';
import { buildOpenAIRequest, readOpenAIAnswer } from '../core/ai-openai';
import type { AiProvider } from '../core/models';
import * as claude from './claude';
import { loadKey } from './keys';
import * as openai from './openai';
import type { StreamHandlers } from './claude';

export class MissingKeyError extends Error {}

export async function askProvider(provider: AiProvider, input: AskInput, handlers: StreamHandlers, signal: AbortSignal): Promise<Answer> {
  const key = await loadKey(provider);
  if (!key) throw new MissingKeyError('Add your API key in Options > Ask AI.');
  const document = transcriptDocument(input.transcript);
  if (provider === 'openai') {
    const response = await openai.streamAnswer(key, buildOpenAIRequest(input), handlers, signal);
    return readOpenAIAnswer(response, document, input.transcript);
  }
  const message = await claude.streamAnswer(key, buildRequest(input), handlers, signal);
  return readAnswer(message, document, input.model, input.transcript);
}

export function askErrorText(provider: AiProvider, error: unknown): string {
  if (error instanceof MissingKeyError) return error.message;
  return provider === 'openai' ? openai.errorText(error) : claude.errorText(error);
}

export function testProviderKey(provider: AiProvider, key: string, model: string): Promise<string> {
  return provider === 'openai' ? openai.testKey(key, model) : claude.testKey(key, model);
}

export function listProviderModels(provider: AiProvider, key: string) {
  return provider === 'openai' ? openai.listModels(key) : claude.listModels(key);
}
