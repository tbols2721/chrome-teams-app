// The service worker. It routes messages, keeps the last capture for each tab
// in session storage, and registers the optional scripts.

import { recordingScope, snapshotFor, isCapturePattern, recordBytes } from '../shared/capture-boundary';
import { libraryOn, networkCaptureOn } from '../core/settings';
import { retentionDays } from '../core/library';
import {
  deleteEntriesNow,
  deleteMeetingShotNow,
  deleteProjectNow,
  moveEntriesNow,
  pruneLibraryNow,
  replaceEntryNow,
  purgeLibraryNow,
  saveProjectNow,
  serial,
  writeTranscriptNow,
} from '../shared/library';
import { isTranscript, type Transcript } from '../core/model';
import { addStep, applyPatch, keepSince, nextRevision, tail, type RevisionStep } from '../core/sync';
import {
  NO_FRAME_STATE,
  type Broadcast,
  type CaptureResponse,
  type ContentRequest,
  type FrameState,
  type ModelReply,
  type ModelStored,
  type NewMeetingResponse,
  type ScreenshotResponse,
  type TabStatus,
  type WorkerRequest,
} from '../shared/messages';
import { loadPolicy, loadSettings, onStoreChanged } from '../shared/store';
import { saveShotNow } from '../shared/screenshots';

const STATIC_HOSTS = ['https://teams.microsoft.com/*', 'https://teams.cloud.microsoft/*'];
const CONTENT_SCRIPT_ID = 'recap-export-content-optional';
const OBSERVER_SCRIPT_ID = 'recap-export-observer';

// The root manifest points into dist/. The packaged manifest points at the
// same runtime files from inside dist/. The active worker path gives their prefix.
function runtimeFile(file: string): string {
  const background = chrome.runtime.getManifest().background;
  const worker = background && 'service_worker' in background ? background.service_worker : '';
  return worker.startsWith('dist/') ? `dist/${file}` : file;
}

type FrameMap = Record<string, FrameState>;

const framesKey = (tabId: number): string => `frames:${tabId}`;
const modelKey = (tabId: number): string => `model:${tabId}`;
const modelRevKey = (tabId: number): string => `modelRev:${tabId}`;
// One bounded slot per frame and kind, with the browser-supplied owner in its value.
const captionsKey = (tabId: number, frameId: number, previous = false): string =>
  `captions:${tabId}:${frameId}${previous ? ':previous' : ''}`;

async function getFrames(tabId: number): Promise<FrameMap> {
  const stored = await chrome.storage.session.get(framesKey(tabId));
  return (stored[framesKey(tabId)] as FrameMap | undefined) ?? {};
}

function rank(state: FrameState): number {
  return (state.found ? 4 : 0) + (state.network ? 2 : 0) + ((state.captions ?? 0) > 0 ? 1 : 0);
}

/** The frame that has the transcript. A frame with a panel wins over a frame with only a payload. */
function bestFrame(frames: FrameMap): { frameId: number; state: FrameState } | null {
  let best: { frameId: number; state: FrameState } | null = null;
  for (const [frameId, state] of Object.entries(frames)) {
    if (rank(state) > 0 && (!best || rank(state) > rank(best.state))) best = { frameId: Number(frameId), state };
  }
  return best;
}

let frameChain: Promise<void> = Promise.resolve();

/** Frame reports arrive at the same time, so the updates run one after the other. */
function setFrameState(tabId: number, frameId: number, state: FrameState): Promise<void> {
  frameChain = frameChain
    .then(async () => {
      const frames = await getFrames(tabId);
      frames[String(frameId)] = state;
      await chrome.storage.session.set({ [framesKey(tabId)]: frames });
      await chrome.action.setBadgeBackgroundColor({ tabId, color: '#4f52b2' });
      await chrome.action.setBadgeText({ tabId, text: bestFrame(frames) ? 'ON' : '' });
    })
    .catch(() => undefined);
  return frameChain;
}

// The transcript of each tab. In a meeting it changes each second, so the
// worker keeps it in memory with its revision (see core/sync.ts), and writes
// a live one to session storage at most every few seconds. Session storage is
// for a restart of the worker; the content script then sends it all again.

interface TabModel {
  rev: number;
  model: Transcript;
  steps: RevisionStep[];
}

const tabModels = new Map<number, TabModel>();
const persistTimers = new Map<number, ReturnType<typeof setTimeout>>();
const LIVE_PERSIST_MS = 5000;

let modelChain: Promise<unknown> = Promise.resolve();

/** The model operations run one after the other: a patch applies to exactly the revision it names. */
function withModels<T>(run: () => Promise<T>): Promise<T> {
  const result = modelChain.then(run);
  modelChain = result.catch(() => undefined);
  return result;
}

async function tabModel(tabId: number): Promise<TabModel | null> {
  const cached = tabModels.get(tabId);
  if (cached) return cached;
  const stored = await chrome.storage.session.get([modelKey(tabId), modelRevKey(tabId)]);
  const model: unknown = stored[modelKey(tabId)];
  if (!isTranscript(model)) return null;
  const savedRev: unknown = stored[modelRevKey(tabId)];
  const rev = typeof savedRev === 'number' ? savedRev : nextRevision(0);
  const entry = { rev, model, steps: [{ rev, keep: 0 }] };
  tabModels.set(tabId, entry);
  return entry;
}

async function persistModel(tabId: number): Promise<void> {
  clearTimeout(persistTimers.get(tabId));
  persistTimers.delete(tabId);
  const entry = tabModels.get(tabId);
  if (entry) await chrome.storage.session.set({ [modelKey(tabId)]: entry.model, [modelRevKey(tabId)]: entry.rev });
}

async function forgetModel(tabId: number): Promise<void> {
  clearTimeout(persistTimers.get(tabId));
  persistTimers.delete(tabId);
  tabModels.delete(tabId);
  await chrome.storage.session.remove([modelKey(tabId), modelRevKey(tabId)]);
}

/** Stores a new revision (keep: the lines it shares with the one before) and tells the side panels. Run it in withModels. */
async function storeModel(tabId: number, model: Transcript, live = false, keep = 0): Promise<number> {
  if (recordBytes(model) === null || !isTranscript(model)) throw new Error('Recording exceeds the supported size or format.');
  const previous = await tabModel(tabId);
  const rev = nextRevision(previous?.rev ?? 0);
  tabModels.set(tabId, { rev, model, steps: addStep(previous?.steps ?? [], { rev, keep }) });
  if (!live) await persistModel(tabId);
  else if (!persistTimers.has(tabId)) persistTimers.set(tabId, setTimeout(() => void persistModel(tabId), LIVE_PERSIST_MS));
  const broadcast: Broadcast = { type: 'model-updated', tabId, live };
  chrome.runtime.sendMessage(broadcast).catch(() => undefined);
  return rev;
}

/** A transcript from a content script: all of it, or the lines after the part of a revision that the worker has. */
function modelCaptured(tabId: number, message: Extract<WorkerRequest, { type: 'model-captured' }>): Promise<ModelStored> {
  return withModels(async () => {
    if (!message.base) return { ok: true, rev: await storeModel(tabId, message.model, message.live) };
    const entry = await tabModel(tabId);
    const { rev, keep } = message.base;
    // Not the revision that the content script built on (a restart, or another transcript in between): it sends all.
    if (!entry || entry.rev !== rev || keep > entry.model.segments.length) return { ok: false, rev: null };
    return { ok: true, rev: await storeModel(tabId, applyPatch(entry.model, keep, message.model), message.live, keep) };
  });
}

/** The transcript of a tab for a side panel: the lines after the part of revision since that it has, or all. */
function modelFor(tabId: number, since: number | undefined): Promise<ModelReply | null> {
  return withModels(async () => {
    const entry = await tabModel(tabId);
    if (!entry) return null;
    const keep = since === undefined ? 0 : (keepSince(entry.steps, since, { rev: entry.rev, lines: entry.model.segments.length }) ?? 0);
    return { rev: entry.rev, keep, model: tail(entry.model, keep) };
  });
}

async function sendToTab<T>(tabId: number, message: ContentRequest, frameId?: number): Promise<T | undefined> {
  try {
    if (frameId === undefined) return (await chrome.tabs.sendMessage(tabId, message)) as T | undefined;
    return (await chrome.tabs.sendMessage(tabId, message, { frameId })) as T | undefined;
  } catch {
    return undefined;
  }
}

async function captureTab(tabId: number, force: boolean): Promise<CaptureResponse> {
  const best = bestFrame(await getFrames(tabId));
  // With no known frame, ask all frames. Only a frame that has a transcript answers.
  let response = await sendToTab<CaptureResponse>(tabId, { type: 'rx-capture', force }, best?.frameId);
  // The known frame can be gone. Ask all frames before the capture fails.
  if (!response && best) response = await sendToTab<CaptureResponse>(tabId, { type: 'rx-capture', force });
  if (response) return response;
  return {
    ok: false,
    error: force
      ? 'No transcript was found on this tab. Open the meeting recap, select Transcript, and try again.'
      : 'No transcript panel is open on this tab, and no live captions were recorded. In a meeting, turn on live captions.',
  };
}

/**
 * Each frame ends its recording (only a frame with lines answers), then the
 * transcript of the tab is cleared, so the side panel starts empty.
 */
async function newMeeting(tabId: number): Promise<NewMeetingResponse> {
  const response = await sendToTab<NewMeetingResponse>(tabId, { type: 'rx-new-meeting' });
  await withModels(() => forgetModel(tabId));
  const broadcast: Broadcast = { type: 'model-updated', tabId };
  chrome.runtime.sendMessage(broadcast).catch(() => undefined);
  return response ?? { ok: true, lines: 0, saved: false };
}

/** A screenshot of the shared content: the frame that shows a share answers. */
async function takeScreenshot(tabId: number): Promise<ScreenshotResponse> {
  const response = await sendToTab<ScreenshotResponse>(tabId, { type: 'rx-screenshot' });
  return response ?? { ok: false, error: 'No shared content is on the screen of this tab. When someone shares, select Screenshot again.' };
}

async function handle(message: WorkerRequest, sender: chrome.runtime.MessageSender): Promise<unknown> {
  const senderTab = sender.tab?.id;
  const ui = sender.id === chrome.runtime.id && !!sender.url?.startsWith(chrome.runtime.getURL(''));
  const scope = recordingScope(sender);
  if (!ui) {
    // Optional SharePoint frames report manual recap availability, but cannot persist
    // data, touch the library, or restore recordings. A grant is not a meeting.
    if (message.type === 'captions-load' && !scope) return null;
    const allowed = new Set(['panel-state', 'model-captured', 'captions-save', 'captions-load', 'captions-clear',
      'library-save', 'screenshot', 'screenshot-save', 'new-meeting', 'keyword-alert']);
    if (!allowed.has(message.type) || (!scope && message.type !== 'panel-state')) return { ok: false };
    if ((message.type === 'new-meeting' || message.type === 'screenshot') && message.tabId !== undefined) return { ok: false };
  }
  switch (message.type) {
    case 'panel-state':
      if (senderTab !== undefined) await setFrameState(senderTab, sender.frameId ?? 0, message.state);
      return { ok: true };
    case 'model-captured':
      return senderTab === undefined ? { ok: false, rev: null } : modelCaptured(senderTab, message);
    case 'set-model':
      await withModels(() => storeModel(message.tabId, message.model));
      return { ok: true };
    case 'captions-save': {
      if (senderTab === undefined) return { ok: false };
      const key = captionsKey(senderTab, sender.frameId ?? 0, message.previous);
      if (!scope || (message.snapshot && recordBytes(message.snapshot) === null)) return { ok: false };
      if (message.snapshot) await chrome.storage.session.set({ [key]: { owner: scope, snapshot: message.snapshot } });
      else if (snapshotFor((await chrome.storage.session.get(key))[key], scope)) await chrome.storage.session.remove(key);
      return { ok: true };
    }
    case 'captions-load': {
      if (senderTab === undefined) return null;
      const current = captionsKey(senderTab, sender.frameId ?? 0);
      const previous = captionsKey(senderTab, sender.frameId ?? 0, true);
      const stored = await chrome.storage.session.get([current, previous]);
      return { current: snapshotFor(stored[current], scope), previous: snapshotFor(stored[previous], scope) };
    }
    case 'captions-clear':
      if (senderTab !== undefined && scope) {
        const key = captionsKey(senderTab, sender.frameId ?? 0);
        if (snapshotFor((await chrome.storage.session.get(key))[key], scope)) await chrome.storage.session.remove(key);
      }
      return { ok: true };
    case 'library-save': {
      const { model, ended } = message;
      // The checks run in the queue too, so a delete that comes first wins.
      return serial(async () => {
        const [settings, policy] = await Promise.all([loadSettings(), loadPolicy()]);
        if (!libraryOn(settings, policy) || model.segments.length === 0) return { ok: false };
        const entry = await writeTranscriptNow(model, ended === true, settings.activeProjectId);
        if (!entry) return { ok: false, deleted: true };
        if (scope && senderTab !== undefined) {
          const key = `recap-owner:${senderTab}:${sender.frameId ?? 0}`;
          const prior = (await chrome.storage.session.get(key))[key];
          if (message.replaces && prior?.owner === scope && prior.id === message.replaces) await replaceEntryNow(message.replaces, entry.id);
          await chrome.storage.session.set({ [key]: { owner: scope, id: entry.id } });
        }
        await pruneLibraryNow(retentionDays(settings.libraryDays, policy.libraryMaxDays));
        return { ok: true, id: entry.id, projectId: entry.projectId ?? null };
      });
    }
    case 'screenshot': {
      const tabId = message.tabId ?? senderTab;
      return tabId === undefined ? { ok: false } : takeScreenshot(tabId);
    }
    case 'screenshot-save': {
      if ((await loadPolicy()).screenshotsDisabled) return { ok: false };
      const { id, image, takenAt } = message;
      if (!scope) return { ok: false };
      const receipt = await serial(() => saveShotNow(id, image, takenAt, message.meeting));
      return { ok: !!receipt, receipt };
    }
    case 'screenshot-delete': {
      return { ok: await serial(() => deleteMeetingShotNow(message.meeting, message)) };
    }
    case 'library-delete': {
      const ids = message.ids.filter((id) => typeof id === 'string');
      await serial(() => deleteEntriesNow(ids, true));
      return { ok: true };
    }
    case 'library-move': {
      const { ids, projectId } = message;
      await serial(() => moveEntriesNow(ids, projectId));
      return { ok: true };
    }
    case 'project-save': {
      const { project } = message;
      await serial(() => saveProjectNow(project));
      return { ok: true };
    }
    case 'project-delete': {
      const { id } = message;
      await serial(() => deleteProjectNow(id));
      return { ok: true };
    }
    case 'keyword-alert':
      if (senderTab !== undefined) await notifyKeyword(senderTab, sender.tab?.windowId, message);
      return { ok: true };
    case 'get-model':
      return modelFor(message.tabId, message.since);
    case 'tab-status': {
      const frames = await getFrames(message.tabId);
      const status: TabStatus = {
        state: bestFrame(frames)?.state ?? NO_FRAME_STATE,
        hasModel: (await withModels(() => tabModel(message.tabId))) !== null,
      };
      return status;
    }
    case 'new-meeting': {
      const tabId = message.tabId ?? senderTab;
      if (tabId === undefined) return { ok: false, lines: 0, saved: false };
      return newMeeting(tabId);
    }
    case 'capture':
      return captureTab(message.tabId, message.force ?? false);
    case 'cancel': {
      await sendToTab(message.tabId, { type: 'rx-cancel' });
      return { ok: true };
    }
    case 'quick': {
      const best = bestFrame(await getFrames(message.tabId));
      const response = await sendToTab<{ ok: boolean }>(message.tabId, { type: 'rx-quick', action: message.action }, best?.frameId);
      return response ?? { ok: false };
    }
    default:
      return undefined;
  }
}

// --- Keyword alerts -----------------------------------------------------------

const ALERT_REPEAT_MS = 20_000;
const lastAlert = new Map<string, number>();

/** A desktop notification. It needs the optional "notifications" permission, which the options page asks for. */
async function notifyKeyword(
  tabId: number,
  windowId: number | undefined,
  alert: Extract<WorkerRequest, { type: 'keyword-alert' }>,
): Promise<void> {
  if (!chrome.notifications?.create) return;
  if (!(await chrome.permissions.contains({ permissions: ['notifications'] }))) return;
  const key = `${tabId}|${alert.keywords.join('|').toLowerCase()}`;
  const now = Date.now();
  if (now - (lastAlert.get(key) ?? 0) < ALERT_REPEAT_MS) return;
  lastAlert.set(key, now);
  const text = alert.text.length > 180 ? `${alert.text.slice(0, 177)}...` : alert.text;
  try {
    await chrome.notifications.create(`kw|${tabId}|${windowId ?? -1}|${now}`, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL(runtimeFile('icons/128.png')),
      title: `"${alert.keywords.join('", "')}" in ${alert.title || 'the meeting'}`,
      message: `${alert.speaker}: ${text}`,
      priority: 2,
    });
  } catch {
    // The permission was removed.
  }
}

chrome.notifications?.onClicked.addListener((id) => {
  const [kind, tab, window] = id.split('|');
  if (kind !== 'kw') return;
  const tabId = Number(tab);
  const windowId = Number(window);
  void chrome.tabs.update(tabId, { active: true }).catch(() => undefined);
  if (windowId >= 0) void chrome.windows.update(windowId, { focused: true }).catch(() => undefined);
  void chrome.notifications.clear(id);
});

// --- Library retention ---------------------------------------------------------

function pruneNow(): Promise<void> {
  return serial(async () => {
    const [settings, policy] = await Promise.all([loadSettings(), loadPolicy()]);
    // An admin who turns the library off wants no meeting left on the computer.
    if (policy.libraryDisabled) await purgeLibraryNow();
    else await pruneLibraryNow(retentionDays(settings.libraryDays, policy.libraryMaxDays));
  });
}

chrome.runtime.onStartup.addListener(() => void pruneNow().catch(() => undefined));
chrome.runtime.onInstalled.addListener(() => void pruneNow().catch(() => undefined));
onStoreChanged(() => void pruneNow().catch(() => undefined));

chrome.runtime.onMessage.addListener((message: WorkerRequest, sender, respond) => {
  if (message.type === 'open-panel') {
    // This call must be in the same task as the message, or Chrome refuses it (user gesture).
    const tabId = sender.tab?.id;
    if (tabId !== undefined) chrome.sidePanel.open({ tabId }).catch(() => undefined);
    return false;
  }
  if (message.type === 'progress') return false; // The side panel listens for it.
  handle(message, sender).then(respond, (error: unknown) => respond({ ok: false, error: String(error) }));
  return true;
});

// --- Optional scripts -------------------------------------------------------

let syncChain: Promise<void> = Promise.resolve();

async function syncScriptsNow(): Promise<void> {
  const [settings, policy, granted] = await Promise.all([loadSettings(), loadPolicy(), chrome.permissions.getAll()]);
  const optionalHosts = (granted.origins ?? []).filter((origin) => isCapturePattern(origin) && !STATIC_HOSTS.includes(origin));

  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [CONTENT_SCRIPT_ID, OBSERVER_SCRIPT_ID] });
  if (existing.length > 0) {
    await chrome.scripting.unregisterContentScripts({ ids: existing.map((script) => script.id) });
  }

  const scripts: chrome.scripting.RegisteredContentScript[] = [];
  if (optionalHosts.length > 0) {
    scripts.push({
      id: CONTENT_SCRIPT_ID,
      js: [runtimeFile('content/main.js')],
      matches: optionalHosts,
      allFrames: true,
      runAt: 'document_idle',
    });
  }
  if (networkCaptureOn(settings, policy)) {
    scripts.push({
      id: OBSERVER_SCRIPT_ID,
      js: [runtimeFile('injected/observer.js')],
      matches: [...STATIC_HOSTS, ...optionalHosts],
      allFrames: true,
      runAt: 'document_start',
      world: 'MAIN',
    });
  }
  if (scripts.length > 0) await chrome.scripting.registerContentScripts(scripts);
}

function syncScripts(): void {
  syncChain = syncChain.then(syncScriptsNow).catch((error: unknown) => console.warn('Recap Export: script sync failed', error));
}

chrome.runtime.onInstalled.addListener(syncScripts);

/**
 * Chrome adds content scripts only to pages that load after the install. A
 * user often installs or updates the extension in a meeting, and a page load
 * leaves the meeting, so the worker adds the script to the open Teams tabs.
 */
async function injectIntoOpenTabs(): Promise<void> {
  const granted = await chrome.permissions.getAll();
  const hosts = [...new Set([...STATIC_HOSTS, ...(granted.origins ?? []).filter(isCapturePattern)])];
  const tabs = await chrome.tabs.query({ url: hosts });
  for (const tab of tabs) {
    if (tab.id === undefined || tab.discarded) continue;
    await chrome.scripting
      .executeScript({ target: { tabId: tab.id, allFrames: true }, files: [runtimeFile('content/main.js')] })
      .catch(() => undefined);
  }
}

chrome.runtime.onInstalled.addListener(() => void injectIntoOpenTabs().catch(() => undefined));
chrome.runtime.onStartup.addListener(syncScripts);
chrome.permissions.onAdded.addListener(syncScripts);
chrome.permissions.onRemoved.addListener(syncScripts);
onStoreChanged(syncScripts);

chrome.tabs.onRemoved.addListener((tabId) => {
  void withModels(() => forgetModel(tabId));
  // The key names only: a read of all values would copy every recording of the session.
  const keys = chrome.storage.session.getKeys ? chrome.storage.session.getKeys() : chrome.storage.session.get(null).then(Object.keys);
  void keys.then((names) => {
    const captionKeys = names.filter((key) => key.startsWith(`captions:${tabId}:`) || key.startsWith(`recap-owner:${tabId}:`));
    return chrome.storage.session.remove([framesKey(tabId), ...captionKeys]);
  });
});

// A page load in the top frame clears the frame states of the tab. The content
// scripts of the new page report again.
chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (change.status !== 'loading' && !change.url) return;
  void withModels(() => forgetModel(tabId));
  frameChain = frameChain.then(() => chrome.storage.session.remove(framesKey(tabId))).catch(() => undefined);
});

// Keyboard shortcuts. The page shows the progress and the result.
chrome.commands.onCommand.addListener((command, tab) => {
  const tabId = tab?.id;
  if (tabId === undefined) return;
  if (command === 'take-screenshot') {
    void takeScreenshot(tabId);
    return;
  }
  const action = command === 'copy-transcript' ? 'copy' : command === 'download-transcript' ? 'download' : null;
  if (!action) return;
  void getFrames(tabId).then((frames) => sendToTab(tabId, { type: 'rx-quick', action }, bestFrame(frames)?.frameId));
});
