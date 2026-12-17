// The OpenAI API client of the extension pages (Responses API). Only the side
// panel and the options page use it; the content script never sees the key.

import OpenAI from 'openai';
import { cleanText } from '../core/ai-openai';
import { cleanModelList, type ModelInfo } from '../core/model-filter';
import type { StreamHandlers } from './claude';

type CreateParams = Omit<OpenAI.Responses.ResponseCreateParamsNonStreaming, 'stream'>;
type Response = OpenAI.Responses.Response;

function client(key: string): OpenAI {
  // The key belongs to the user of this browser and stays in it, so a browser client is the intent.
  return new OpenAI({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

/** A free request that checks the key and the access to the model. */
export async function testKey(key: string, model: string): Promise<string> {
  const info = await client(key).models.retrieve(model);
  return info.id;
}

/** The OpenAI models for questions that this key can use, newest first. */
export async function listModels(key: string): Promise<ModelInfo[]> {
  const models: Array<{ id: string; created?: number }> = [];
  for await (const model of client(key).models.list()) models.push(model);
  return cleanModelList('openai', models);
}

/** Streams one answer and returns the complete response. */
export async function streamAnswer(key: string, params: CreateParams, handlers: StreamHandlers, signal: AbortSignal): Promise<Response> {
  const stream = client(key).responses.stream(params, { signal });
  stream.on('response.output_text.delta', (event) => {
    handlers.onStatus('');
    // Line citations show as text while the answer streams; the final answer turns them into buttons.
    handlers.onText(cleanText(event.delta));
  });
  stream.on('response.web_search_call.in_progress', () => handlers.onStatus('Searching the web...'));
  return stream.finalResponse();
}

function code(error: InstanceType<typeof OpenAI.APIError>): string {
  const value = (error as { code?: unknown }).code;
  return typeof value === 'string' ? value : '';
}

/** A message for the user. The checks go from the most specific error class to the least. */
export function errorText(error: unknown): string {
  if (error instanceof OpenAI.APIUserAbortError) return 'Stopped.';
  if (error instanceof OpenAI.AuthenticationError) return 'The OpenAI API refused the key. Check the key in Options > Ask AI.';
  if (error instanceof OpenAI.PermissionDeniedError) return `This key cannot do that: ${error.message}`;
  if (error instanceof OpenAI.NotFoundError) return 'The model was not found for this key. Select another model in Options > Ask AI.';
  if (error instanceof OpenAI.RateLimitError) {
    if (code(error) === 'insufficient_quota') return 'Your OpenAI account has no credits left, or reached its spending limit. Check Billing on platform.openai.com.';
    return 'The OpenAI API rate limit was reached. Wait a minute and try again.';
  }
  if (error instanceof OpenAI.BadRequestError) return `The OpenAI API refused the request: ${error.message}`;
  if (error instanceof OpenAI.InternalServerError) return 'The OpenAI API is busy or had an error. Try again.';
  if (error instanceof OpenAI.APIConnectionError) return 'The extension could not reach api.openai.com. Check the connection, then try again.';
  if (error instanceof OpenAI.APIError) return `The OpenAI API returned an error (${error.status ?? 'no status'}): ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}
