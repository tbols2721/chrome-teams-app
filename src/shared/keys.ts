// The API keys of the AI providers. A key stays in this browser profile:
// chrome.storage.local when the user keeps it, or chrome.storage.session
// (cleared when the browser closes, not readable by content scripts) when not.
// Only the side panel and the options page read it; the Teams page never does.

import { AI_PROVIDERS, PROVIDERS, type AiProvider } from '../core/models';

/** "ai:key" is the Claude key of version 0.4, so it keeps its name. */
export function keyName(provider: AiProvider): string {
  return provider === 'anthropic' ? 'ai:key' : `ai:key:${provider}`;
}

export const KEY_NAMES = AI_PROVIDERS.map(keyName);

export async function loadKey(provider: AiProvider): Promise<string | null> {
  const name = keyName(provider);
  const [session, local] = await Promise.all([chrome.storage.session.get(name), chrome.storage.local.get(name)]);
  const value: unknown = session[name] ?? local[name];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export async function saveKey(provider: AiProvider, key: string, remember: boolean): Promise<void> {
  const name = keyName(provider);
  const value = key.trim();
  if (remember) {
    await chrome.storage.local.set({ [name]: value });
    await chrome.storage.session.remove(name);
  } else {
    await chrome.storage.session.set({ [name]: value });
    await chrome.storage.local.remove(name);
  }
}

export async function forgetKey(provider: AiProvider): Promise<void> {
  const name = keyName(provider);
  await Promise.all([chrome.storage.local.remove(name), chrome.storage.session.remove(name)]);
}

/** Moves the saved keys between the two storage areas when the user changes "keep the key". */
export async function moveKeys(remember: boolean): Promise<void> {
  for (const provider of AI_PROVIDERS) {
    const key = await loadKey(provider);
    if (key) await saveKey(provider, key, remember);
  }
}

// The requests work without the host permission: both SDKs send the headers
// that let the API answer a browser (CORS). With it, Chrome skips the CORS
// check, so a proxy or a CORS change cannot block the answers.
export function hasApiAccess(provider: AiProvider): Promise<boolean> {
  return chrome.permissions.contains({ origins: [PROVIDERS[provider].origin] });
}

/** Must run in a click handler (user gesture). */
export function requestApiAccess(provider: AiProvider): Promise<boolean> {
  return chrome.permissions.request({ origins: [PROVIDERS[provider].origin] });
}

export function removeApiAccess(provider: AiProvider): Promise<boolean> {
  return chrome.permissions.remove({ origins: [PROVIDERS[provider].origin] });
}
