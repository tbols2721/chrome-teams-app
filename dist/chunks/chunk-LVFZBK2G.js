import {
  buildOpenAIRequest,
  buildRequest,
  readAnswer,
  readOpenAIAnswer,
  transcriptDocument
} from "./chunk-R4M45X7O.js";
import {
  AI_PROVIDERS,
  PROVIDERS
} from "./chunk-ZTCAO2RM.js";

// src/shared/keys.ts
function keyName(provider) {
  return provider === "anthropic" ? "ai:key" : `ai:key:${provider}`;
}
var KEY_NAMES = AI_PROVIDERS.map(keyName);
async function loadKey(provider) {
  const name = keyName(provider);
  const [session, local] = await Promise.all([chrome.storage.session.get(name), chrome.storage.local.get(name)]);
  const value = session[name] ?? local[name];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}
async function saveKey(provider, key, remember) {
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
async function forgetKey(provider) {
  const name = keyName(provider);
  await Promise.all([chrome.storage.local.remove(name), chrome.storage.session.remove(name)]);
}
async function moveKeys(remember) {
  for (const provider of AI_PROVIDERS) {
    const key = await loadKey(provider);
    if (key) await saveKey(provider, key, remember);
  }
}
function hasApiAccess(provider) {
  return chrome.permissions.contains({ origins: [PROVIDERS[provider].origin] });
}
function requestApiAccess(provider) {
  return chrome.permissions.request({ origins: [PROVIDERS[provider].origin] });
}
function removeApiAccess(provider) {
  return chrome.permissions.remove({ origins: [PROVIDERS[provider].origin] });
}

// src/shared/ask.ts
var claude = null;
var openai = null;
async function claudeClient() {
  claude ??= await import("./claude-53GG6WWC.js");
  return claude;
}
async function openaiClient() {
  openai ??= await import("./openai-RQ6LTSZW.js");
  return openai;
}
function preloadProvider(provider) {
  const load = () => void (provider === "openai" ? openaiClient() : claudeClient()).catch(() => void 0);
  if (typeof requestIdleCallback === "function") requestIdleCallback(load, { timeout: 5e3 });
  else setTimeout(load, 1e3);
}
var MissingKeyError = class extends Error {
};
async function askProvider(provider, authorize, handlers, signal) {
  const key = await loadKey(provider);
  if (!key) throw new MissingKeyError("Add your API key in Options > Ask AI.");
  if (provider === "openai") {
    const client2 = await openaiClient();
    const input2 = await authorize();
    const document2 = transcriptDocument(input2.transcript);
    const response = await client2.streamAnswer(key, buildOpenAIRequest(input2), handlers, signal);
    return readOpenAIAnswer(response, document2, input2.transcript);
  }
  const client = await claudeClient();
  const input = await authorize();
  const document = transcriptDocument(input.transcript);
  const message = await client.streamAnswer(key, buildRequest(input), handlers, signal);
  return readAnswer(message, document, input.model, input.transcript);
}
function askErrorText(provider, error) {
  if (error instanceof MissingKeyError) return error.message;
  const client = provider === "openai" ? openai : claude;
  if (client) return client.errorText(error);
  return error instanceof Error ? error.message : String(error);
}
async function testProviderKey(provider, key, model) {
  return provider === "openai" ? (await openaiClient()).testKey(key, model) : (await claudeClient()).testKey(key, model);
}
async function listProviderModels(provider, key) {
  return provider === "openai" ? (await openaiClient()).listModels(key) : (await claudeClient()).listModels(key);
}

export {
  KEY_NAMES,
  loadKey,
  saveKey,
  forgetKey,
  moveKeys,
  hasApiAccess,
  requestApiAccess,
  removeApiAccess,
  preloadProvider,
  askProvider,
  askErrorText,
  testProviderKey,
  listProviderModels
};
