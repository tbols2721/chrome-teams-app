// The Claude API client of the extension pages. Only the side panel and the
// options page use it; the content script never sees the key.
//
// The key stays in this browser profile: chrome.storage.local when the user
// keeps it, or chrome.storage.session (cleared when the browser closes, and
// not readable by content scripts) when not.

import Anthropic from '@anthropic-ai/sdk';

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsStreaming;
type Message = Anthropic.Beta.Messages.BetaMessage;

export const API_ORIGIN = 'https://api.anthropic.com/*';
const KEY = 'ai:key';
/** A turn with web search can pause; the request then continues it. */
const MAX_CONTINUATIONS = 3;

export async function loadKey(): Promise<string | null> {
  const [session, local] = await Promise.all([chrome.storage.session.get(KEY), chrome.storage.local.get(KEY)]);
  const value: unknown = session[KEY] ?? local[KEY];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export async function saveKey(key: string, remember: boolean): Promise<void> {
  const value = key.trim();
  if (remember) {
    await chrome.storage.local.set({ [KEY]: value });
    await chrome.storage.session.remove(KEY);
  } else {
    await chrome.storage.session.set({ [KEY]: value });
    await chrome.storage.local.remove(KEY);
  }
}

export async function forgetKey(): Promise<void> {
  await Promise.all([chrome.storage.local.remove(KEY), chrome.storage.session.remove(KEY)]);
}

/** Moves a saved key between the two storage areas when the user changes "remember". */
export async function moveKey(remember: boolean): Promise<void> {
  const key = await loadKey();
  if (key) await saveKey(key, remember);
}

// The requests work without this permission: the SDK sends the header that
// lets the Claude API answer a browser (CORS). With the permission, Chrome
// skips the CORS check, so a proxy or a CORS change cannot block the answers.
export function hasApiAccess(): Promise<boolean> {
  return chrome.permissions.contains({ origins: [API_ORIGIN] });
}

/** Must run in a click handler (user gesture). */
export function requestApiAccess(): Promise<boolean> {
  return chrome.permissions.request({ origins: [API_ORIGIN] });
}

function client(key: string): Anthropic {
  // The key belongs to the user of this browser and stays in it, so a browser client is the intent.
  return new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

/** A free request that checks the key and the access to the model. */
export async function testKey(key: string, model: string): Promise<string> {
  const info = await client(key).models.retrieve(model);
  return info.display_name || info.id;
}

export interface StreamHandlers {
  onText(text: string): void;
  onStatus(status: string): void;
}

/**
 * Streams one answer. A paused turn (web search) continues up to a limit. The
 * result has the content and the usage of all parts.
 */
export async function streamAnswer(key: string, params: CreateParams, handlers: StreamHandlers, signal: AbortSignal): Promise<Message> {
  const api = client(key);
  let request = params;
  let combined: Message | null = null;
  for (let attempt = 0; attempt <= MAX_CONTINUATIONS; attempt += 1) {
    const { stream: _stream, ...body } = request;
    const stream = api.beta.messages.stream(body, { signal });
    stream.on('text', (delta) => handlers.onText(delta));
    stream.on('streamEvent', (event) => {
      if (event.type === 'content_block_start' && event.content_block.type === 'server_tool_use') handlers.onStatus('Searching the web...');
      if (event.type === 'content_block_start' && event.content_block.type === 'text') handlers.onStatus('');
    });
    const message = await stream.finalMessage();
    combined = combined ? merge(combined, message) : message;
    if (message.stop_reason !== 'pause_turn') break;
    request = { ...request, messages: [...request.messages, { role: 'assistant', content: message.content }] };
  }
  if (!combined) throw new Error('No answer.');
  return combined;
}

function merge(first: Message, next: Message): Message {
  const add = (a: number | null | undefined, b: number | null | undefined): number => (a ?? 0) + (b ?? 0);
  return {
    ...next,
    content: [...first.content, ...next.content],
    usage: {
      ...next.usage,
      input_tokens: add(first.usage.input_tokens, next.usage.input_tokens),
      output_tokens: add(first.usage.output_tokens, next.usage.output_tokens),
      cache_read_input_tokens: add(first.usage.cache_read_input_tokens, next.usage.cache_read_input_tokens),
      cache_creation_input_tokens: add(first.usage.cache_creation_input_tokens, next.usage.cache_creation_input_tokens),
      server_tool_use: {
        ...(next.usage.server_tool_use ?? first.usage.server_tool_use),
        web_search_requests: add(first.usage.server_tool_use?.web_search_requests, next.usage.server_tool_use?.web_search_requests),
      } as Message['usage']['server_tool_use'],
    },
  };
}

/** A message for the user. The checks go from the most specific error class to the least. */
export function errorText(error: unknown): string {
  if (error instanceof Anthropic.APIUserAbortError) return 'Stopped.';
  if (error instanceof Anthropic.AuthenticationError) return 'The Claude API refused the key. Check the key in Options > Ask Claude.';
  if (error instanceof Anthropic.PermissionDeniedError) return `This key cannot do that: ${error.message}`;
  if (error instanceof Anthropic.NotFoundError) return 'The model was not found for this key. Select another model in Options > Ask Claude.';
  if (error instanceof Anthropic.RateLimitError) return 'The Claude API rate limit was reached. Wait a minute and try again.';
  if (error instanceof Anthropic.BadRequestError) {
    if (/credit balance/i.test(error.message)) return 'Your Claude Console organization has no credits left. Add credits under Billing in the Claude Console.';
    return `The Claude API refused the request: ${error.message}`;
  }
  if (error instanceof Anthropic.InternalServerError) return 'The Claude API is busy or had an error. Try again.';
  if (error instanceof Anthropic.APIConnectionError) return 'The extension could not reach api.anthropic.com. Check the connection, then try again.';
  if (error instanceof Anthropic.APIError) return `The Claude API returned an error (${error.status ?? 'no status'}): ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}
