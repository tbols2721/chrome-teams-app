import {
  addStep,
  applyPatch,
  keepSince,
  nextRevision,
  tail
} from "../chunks/chunk-OZM47JWM.js";
import {
  deleteEntriesNow,
  deleteMeetingShotNow,
  deleteProjectNow,
  isCapturePattern,
  moveEntriesNow,
  pruneLibraryNow,
  purgeLibraryNow,
  recordBytes,
  recordingScope,
  replaceEntryNow,
  saveProjectNow,
  saveShotNow,
  serial,
  snapshotFor,
  writeTranscriptNow
} from "../chunks/chunk-5LGDL4BO.js";
import {
  NO_FRAME_STATE,
  libraryOn,
  loadPolicy,
  loadSettings,
  networkCaptureOn,
  onStoreChanged
} from "../chunks/chunk-ZGT3CCAX.js";
import {
  retentionDays
} from "../chunks/chunk-HICVFTOT.js";
import {
  isTranscript
} from "../chunks/chunk-ZTCAO2RM.js";
import "../chunks/chunk-TRK4YWUA.js";
import "../chunks/chunk-NZLE2WMY.js";

// src/background/worker.ts
var STATIC_HOSTS = ["https://teams.microsoft.com/*", "https://teams.cloud.microsoft/*"];
var CONTENT_SCRIPT_ID = "recap-export-content-optional";
var OBSERVER_SCRIPT_ID = "recap-export-observer";
function runtimeFile(file) {
  const background = chrome.runtime.getManifest().background;
  const worker = background && "service_worker" in background ? background.service_worker : "";
  return worker.startsWith("dist/") ? `dist/${file}` : file;
}
var framesKey = (tabId) => `frames:${tabId}`;
var modelKey = (tabId) => `model:${tabId}`;
var modelRevKey = (tabId) => `modelRev:${tabId}`;
var captionsKey = (tabId, frameId, previous = false) => `captions:${tabId}:${frameId}${previous ? ":previous" : ""}`;
async function getFrames(tabId) {
  const stored = await chrome.storage.session.get(framesKey(tabId));
  return stored[framesKey(tabId)] ?? {};
}
function rank(state) {
  return (state.found ? 4 : 0) + (state.network ? 2 : 0) + ((state.captions ?? 0) > 0 ? 1 : 0);
}
function bestFrame(frames) {
  let best = null;
  for (const [frameId, state] of Object.entries(frames)) {
    if (rank(state) > 0 && (!best || rank(state) > rank(best.state))) best = { frameId: Number(frameId), state };
  }
  return best;
}
var frameChain = Promise.resolve();
function setFrameState(tabId, frameId, state) {
  frameChain = frameChain.then(async () => {
    const frames = await getFrames(tabId);
    frames[String(frameId)] = state;
    await chrome.storage.session.set({ [framesKey(tabId)]: frames });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: "#4f52b2" });
    await chrome.action.setBadgeText({ tabId, text: bestFrame(frames) ? "ON" : "" });
  }).catch(() => void 0);
  return frameChain;
}
var tabModels = /* @__PURE__ */ new Map();
var persistTimers = /* @__PURE__ */ new Map();
var LIVE_PERSIST_MS = 5e3;
var modelChain = Promise.resolve();
function withModels(run) {
  const result = modelChain.then(run);
  modelChain = result.catch(() => void 0);
  return result;
}
async function tabModel(tabId) {
  const cached = tabModels.get(tabId);
  if (cached) return cached;
  const stored = await chrome.storage.session.get([modelKey(tabId), modelRevKey(tabId)]);
  const model = stored[modelKey(tabId)];
  if (!isTranscript(model)) return null;
  const savedRev = stored[modelRevKey(tabId)];
  const rev = typeof savedRev === "number" ? savedRev : nextRevision(0);
  const entry = { rev, model, steps: [{ rev, keep: 0 }] };
  tabModels.set(tabId, entry);
  return entry;
}
async function persistModel(tabId) {
  clearTimeout(persistTimers.get(tabId));
  persistTimers.delete(tabId);
  const entry = tabModels.get(tabId);
  if (entry) await chrome.storage.session.set({ [modelKey(tabId)]: entry.model, [modelRevKey(tabId)]: entry.rev });
}
async function forgetModel(tabId) {
  clearTimeout(persistTimers.get(tabId));
  persistTimers.delete(tabId);
  tabModels.delete(tabId);
  await chrome.storage.session.remove([modelKey(tabId), modelRevKey(tabId)]);
}
async function storeModel(tabId, model, live = false, keep = 0) {
  if (recordBytes(model) === null || !isTranscript(model)) throw new Error("Recording exceeds the supported size or format.");
  const previous = await tabModel(tabId);
  const rev = nextRevision(previous?.rev ?? 0);
  tabModels.set(tabId, { rev, model, steps: addStep(previous?.steps ?? [], { rev, keep }) });
  if (!live) await persistModel(tabId);
  else if (!persistTimers.has(tabId)) persistTimers.set(tabId, setTimeout(() => void persistModel(tabId), LIVE_PERSIST_MS));
  const broadcast = { type: "model-updated", tabId, live };
  chrome.runtime.sendMessage(broadcast).catch(() => void 0);
  return rev;
}
function modelCaptured(tabId, message) {
  return withModels(async () => {
    if (!message.base) return { ok: true, rev: await storeModel(tabId, message.model, message.live) };
    const entry = await tabModel(tabId);
    const { rev, keep } = message.base;
    if (!entry || entry.rev !== rev || keep > entry.model.segments.length) return { ok: false, rev: null };
    return { ok: true, rev: await storeModel(tabId, applyPatch(entry.model, keep, message.model), message.live, keep) };
  });
}
function modelFor(tabId, since) {
  return withModels(async () => {
    const entry = await tabModel(tabId);
    if (!entry) return null;
    const keep = since === void 0 ? 0 : keepSince(entry.steps, since, { rev: entry.rev, lines: entry.model.segments.length }) ?? 0;
    return { rev: entry.rev, keep, model: tail(entry.model, keep) };
  });
}
async function sendToTab(tabId, message, frameId) {
  try {
    if (frameId === void 0) return await chrome.tabs.sendMessage(tabId, message);
    return await chrome.tabs.sendMessage(tabId, message, { frameId });
  } catch {
    return void 0;
  }
}
async function captureTab(tabId, force) {
  const best = bestFrame(await getFrames(tabId));
  let response = await sendToTab(tabId, { type: "rx-capture", force }, best?.frameId);
  if (!response && best) response = await sendToTab(tabId, { type: "rx-capture", force });
  if (response) return response;
  return {
    ok: false,
    error: force ? "No transcript was found on this tab. Open the meeting recap, select Transcript, and try again." : "No transcript panel is open on this tab, and no live captions were recorded. In a meeting, turn on live captions."
  };
}
async function newMeeting(tabId) {
  const response = await sendToTab(tabId, { type: "rx-new-meeting" });
  await withModels(() => forgetModel(tabId));
  const broadcast = { type: "model-updated", tabId };
  chrome.runtime.sendMessage(broadcast).catch(() => void 0);
  return response ?? { ok: true, lines: 0, saved: false };
}
async function takeScreenshot(tabId) {
  const response = await sendToTab(tabId, { type: "rx-screenshot" });
  return response ?? { ok: false, error: "No shared content is on the screen of this tab. When someone shares, select Screenshot again." };
}
async function handle(message, sender) {
  const senderTab = sender.tab?.id;
  const ui = sender.id === chrome.runtime.id && !!sender.url?.startsWith(chrome.runtime.getURL(""));
  const scope = recordingScope(sender);
  if (!ui) {
    if (message.type === "captions-load" && !scope) return null;
    const allowed = /* @__PURE__ */ new Set([
      "panel-state",
      "model-captured",
      "captions-save",
      "captions-load",
      "captions-clear",
      "library-save",
      "screenshot",
      "screenshot-save",
      "new-meeting",
      "keyword-alert"
    ]);
    if (!allowed.has(message.type) || !scope && message.type !== "panel-state") return { ok: false };
    if ((message.type === "new-meeting" || message.type === "screenshot") && message.tabId !== void 0) return { ok: false };
  }
  switch (message.type) {
    case "panel-state":
      if (senderTab !== void 0) await setFrameState(senderTab, sender.frameId ?? 0, message.state);
      return { ok: true };
    case "model-captured":
      return senderTab === void 0 ? { ok: false, rev: null } : modelCaptured(senderTab, message);
    case "set-model":
      await withModels(() => storeModel(message.tabId, message.model));
      return { ok: true };
    case "captions-save": {
      if (senderTab === void 0) return { ok: false };
      const key = captionsKey(senderTab, sender.frameId ?? 0, message.previous);
      if (!scope || message.snapshot && recordBytes(message.snapshot) === null) return { ok: false };
      if (message.snapshot) await chrome.storage.session.set({ [key]: { owner: scope, snapshot: message.snapshot } });
      else if (snapshotFor((await chrome.storage.session.get(key))[key], scope)) await chrome.storage.session.remove(key);
      return { ok: true };
    }
    case "captions-load": {
      if (senderTab === void 0) return null;
      const current = captionsKey(senderTab, sender.frameId ?? 0);
      const previous = captionsKey(senderTab, sender.frameId ?? 0, true);
      const stored = await chrome.storage.session.get([current, previous]);
      return { current: snapshotFor(stored[current], scope), previous: snapshotFor(stored[previous], scope) };
    }
    case "captions-clear":
      if (senderTab !== void 0 && scope) {
        const key = captionsKey(senderTab, sender.frameId ?? 0);
        if (snapshotFor((await chrome.storage.session.get(key))[key], scope)) await chrome.storage.session.remove(key);
      }
      return { ok: true };
    case "library-save": {
      const { model, ended } = message;
      return serial(async () => {
        const [settings, policy] = await Promise.all([loadSettings(), loadPolicy()]);
        if (!libraryOn(settings, policy) || model.segments.length === 0) return { ok: false };
        const entry = await writeTranscriptNow(model, ended === true, settings.activeProjectId);
        if (!entry) return { ok: false, deleted: true };
        if (scope && senderTab !== void 0) {
          const key = `recap-owner:${senderTab}:${sender.frameId ?? 0}`;
          const prior = (await chrome.storage.session.get(key))[key];
          if (message.replaces && prior?.owner === scope && prior.id === message.replaces) await replaceEntryNow(message.replaces, entry.id);
          await chrome.storage.session.set({ [key]: { owner: scope, id: entry.id } });
        }
        await pruneLibraryNow(retentionDays(settings.libraryDays, policy.libraryMaxDays));
        return { ok: true, id: entry.id, projectId: entry.projectId ?? null };
      });
    }
    case "screenshot": {
      const tabId = message.tabId ?? senderTab;
      return tabId === void 0 ? { ok: false } : takeScreenshot(tabId);
    }
    case "screenshot-save": {
      if ((await loadPolicy()).screenshotsDisabled) return { ok: false };
      const { id, image, takenAt } = message;
      if (!scope) return { ok: false };
      const receipt = await serial(() => saveShotNow(id, image, takenAt, message.meeting));
      return { ok: !!receipt, receipt };
    }
    case "screenshot-delete": {
      return { ok: await serial(() => deleteMeetingShotNow(message.meeting, message)) };
    }
    case "library-delete": {
      const ids = message.ids.filter((id) => typeof id === "string");
      await serial(() => deleteEntriesNow(ids, true));
      return { ok: true };
    }
    case "library-move": {
      const { ids, projectId } = message;
      await serial(() => moveEntriesNow(ids, projectId));
      return { ok: true };
    }
    case "project-save": {
      const { project } = message;
      await serial(() => saveProjectNow(project));
      return { ok: true };
    }
    case "project-delete": {
      const { id } = message;
      await serial(() => deleteProjectNow(id));
      return { ok: true };
    }
    case "keyword-alert":
      if (senderTab !== void 0) await notifyKeyword(senderTab, sender.tab?.windowId, message);
      return { ok: true };
    case "get-model":
      return modelFor(message.tabId, message.since);
    case "tab-status": {
      const frames = await getFrames(message.tabId);
      const status = {
        state: bestFrame(frames)?.state ?? NO_FRAME_STATE,
        hasModel: await withModels(() => tabModel(message.tabId)) !== null
      };
      return status;
    }
    case "new-meeting": {
      const tabId = message.tabId ?? senderTab;
      if (tabId === void 0) return { ok: false, lines: 0, saved: false };
      return newMeeting(tabId);
    }
    case "capture":
      return captureTab(message.tabId, message.force ?? false);
    case "cancel": {
      await sendToTab(message.tabId, { type: "rx-cancel" });
      return { ok: true };
    }
    case "quick": {
      const best = bestFrame(await getFrames(message.tabId));
      const response = await sendToTab(message.tabId, { type: "rx-quick", action: message.action }, best?.frameId);
      return response ?? { ok: false };
    }
    default:
      return void 0;
  }
}
var ALERT_REPEAT_MS = 2e4;
var lastAlert = /* @__PURE__ */ new Map();
async function notifyKeyword(tabId, windowId, alert) {
  if (!chrome.notifications?.create) return;
  if (!await chrome.permissions.contains({ permissions: ["notifications"] })) return;
  const key = `${tabId}|${alert.keywords.join("|").toLowerCase()}`;
  const now = Date.now();
  if (now - (lastAlert.get(key) ?? 0) < ALERT_REPEAT_MS) return;
  lastAlert.set(key, now);
  const text = alert.text.length > 180 ? `${alert.text.slice(0, 177)}...` : alert.text;
  try {
    await chrome.notifications.create(`kw|${tabId}|${windowId ?? -1}|${now}`, {
      type: "basic",
      iconUrl: chrome.runtime.getURL(runtimeFile("icons/128.png")),
      title: `"${alert.keywords.join('", "')}" in ${alert.title || "the meeting"}`,
      message: `${alert.speaker}: ${text}`,
      priority: 2
    });
  } catch {
  }
}
chrome.notifications?.onClicked.addListener((id) => {
  const [kind, tab, window] = id.split("|");
  if (kind !== "kw") return;
  const tabId = Number(tab);
  const windowId = Number(window);
  void chrome.tabs.update(tabId, { active: true }).catch(() => void 0);
  if (windowId >= 0) void chrome.windows.update(windowId, { focused: true }).catch(() => void 0);
  void chrome.notifications.clear(id);
});
function pruneNow() {
  return serial(async () => {
    const [settings, policy] = await Promise.all([loadSettings(), loadPolicy()]);
    if (policy.libraryDisabled) await purgeLibraryNow();
    else await pruneLibraryNow(retentionDays(settings.libraryDays, policy.libraryMaxDays));
  });
}
chrome.runtime.onStartup.addListener(() => void pruneNow().catch(() => void 0));
chrome.runtime.onInstalled.addListener(() => void pruneNow().catch(() => void 0));
onStoreChanged(() => void pruneNow().catch(() => void 0));
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.type === "open-panel") {
    const tabId = sender.tab?.id;
    if (tabId !== void 0) chrome.sidePanel.open({ tabId }).catch(() => void 0);
    return false;
  }
  if (message.type === "progress") return false;
  handle(message, sender).then(respond, (error) => respond({ ok: false, error: String(error) }));
  return true;
});
var syncChain = Promise.resolve();
async function syncScriptsNow() {
  const [settings, policy, granted] = await Promise.all([loadSettings(), loadPolicy(), chrome.permissions.getAll()]);
  const optionalHosts = (granted.origins ?? []).filter((origin) => isCapturePattern(origin) && !STATIC_HOSTS.includes(origin));
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [CONTENT_SCRIPT_ID, OBSERVER_SCRIPT_ID] });
  if (existing.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: existing.map((script) => script.id) });
  }
  const scripts = [];
  if (optionalHosts.length > 0) {
    scripts.push({
      id: CONTENT_SCRIPT_ID,
      js: [runtimeFile("content/main.js")],
      matches: optionalHosts,
      allFrames: true,
      runAt: "document_idle"
    });
  }
  if (networkCaptureOn(settings, policy)) {
    scripts.push({
      id: OBSERVER_SCRIPT_ID,
      js: [runtimeFile("injected/observer.js")],
      matches: [...STATIC_HOSTS, ...optionalHosts],
      allFrames: true,
      runAt: "document_start",
      world: "MAIN"
    });
  }
  if (scripts.length > 0) await chrome.scripting.registerContentScripts(scripts);
}
function syncScripts() {
  syncChain = syncChain.then(syncScriptsNow).catch((error) => console.warn("Recap Export: script sync failed", error));
}
chrome.runtime.onInstalled.addListener(syncScripts);
async function injectIntoOpenTabs() {
  const granted = await chrome.permissions.getAll();
  const hosts = [.../* @__PURE__ */ new Set([...STATIC_HOSTS, ...(granted.origins ?? []).filter(isCapturePattern)])];
  const tabs = await chrome.tabs.query({ url: hosts });
  for (const tab of tabs) {
    if (tab.id === void 0 || tab.discarded) continue;
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: [runtimeFile("content/main.js")] }).catch(() => void 0);
  }
}
chrome.runtime.onInstalled.addListener(() => void injectIntoOpenTabs().catch(() => void 0));
chrome.runtime.onStartup.addListener(syncScripts);
chrome.permissions.onAdded.addListener(syncScripts);
chrome.permissions.onRemoved.addListener(syncScripts);
onStoreChanged(syncScripts);
chrome.tabs.onRemoved.addListener((tabId) => {
  void withModels(() => forgetModel(tabId));
  const keys = chrome.storage.session.getKeys ? chrome.storage.session.getKeys() : chrome.storage.session.get(null).then(Object.keys);
  void keys.then((names) => {
    const captionKeys = names.filter((key) => key.startsWith(`captions:${tabId}:`) || key.startsWith(`recap-owner:${tabId}:`));
    return chrome.storage.session.remove([framesKey(tabId), ...captionKeys]);
  });
});
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== "loading" && !change.url) return;
  void withModels(() => forgetModel(tabId));
  frameChain = frameChain.then(() => chrome.storage.session.remove(framesKey(tabId))).catch(() => void 0);
});
chrome.commands.onCommand.addListener((command, tab) => {
  const tabId = tab?.id;
  if (tabId === void 0) return;
  if (command === "take-screenshot") {
    void takeScreenshot(tabId);
    return;
  }
  const action = command === "copy-transcript" ? "copy" : command === "download-transcript" ? "download" : null;
  if (!action) return;
  void getFrames(tabId).then((frames) => sendToTab(tabId, { type: "rx-quick", action }, bestFrame(frames)?.frameId));
});
