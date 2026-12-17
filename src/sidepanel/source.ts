// Which transcript the panel shows: the one of the active tab (live captions
// or a capture), a saved meeting, or a file. A saved meeting stays until the
// user goes back to the tab.

import type { LibraryEntry } from '../core/library';
import { isTranscript, type Transcript } from '../core/model';
import { loadItem } from '../shared/library';
import { applyPatch } from '../core/sync';
import { send, type ModelReply, type TabStatus } from '../shared/messages';
import { syncAnnotations } from './annotations';
import { emit, state } from './state';
import { setStatus } from './ui';
import { conversationSection, markLive, renderLiveMark, renderNow, scheduleRender } from './view';

/** The time of the copy that Copy or Download took from the page (see refreshForExport in export.ts). */
let freshCapturedAt: string | null = null;

/** Another transcript shows, or none: each section starts over with it. */
export function setModel(next: Transcript | null): void {
  state.model = next;
  emit('model');
  renderNow();
  void syncAnnotations();
}

function peopleKey(transcript: Transcript | null): string {
  return JSON.stringify([transcript?.speakers ?? [], transcript?.participants ?? []]);
}

/**
 * New caption lines of the same meeting. The filters, the speaker table, and
 * the scroll position stay, so a user can type an alias while people speak.
 */
function updateLive(next: Transcript): void {
  // New people change the header of the export: that renders it. New lines alone wait for the preview to show.
  const peopleChanged = peopleKey(state.model) !== peopleKey(next);
  state.model = next;
  void syncAnnotations();
  markLive();
  emit('lines');
  scheduleRender(!peopleChanged);
}

/** A new copy of the same view, for Copy or Download: the filters, the speaker table, and the scroll position stay. */
export function adoptFresh(next: Transcript): void {
  state.model = next;
  freshCapturedAt = next.capture.capturedAt;
  void syncAnnotations();
  emit('lines');
  renderNow();
}

/** The transcript of the tab as the worker has it, by revision: the next read gets only the lines after the ones that stay. */
let tabCopy: { tabId: number; rev: number; model: Transcript } | null = null;

/** The transcript of a reply, with the lines of the copy that it keeps. Undefined: the copy does not fit; read all of it. */
function readReply(tabId: number, reply: ModelReply): Transcript | null | undefined {
  const base = tabCopy?.tabId === tabId ? tabCopy : null;
  // An answer to an older read (reads can cross): the copy has a newer revision.
  if (base && reply.rev < base.rev) return base.model;
  if (reply.keep > 0 && (!base || reply.keep > base.model.segments.length)) return undefined;
  const model = base && reply.keep > 0 ? applyPatch(base.model, reply.keep, reply.model) : reply.model;
  if (!isTranscript(model)) return null;
  tabCopy = { tabId, rev: reply.rev, model };
  return model;
}

async function readTab(tabId: number): Promise<Transcript | null> {
  const since = tabCopy?.tabId === tabId ? tabCopy.rev : undefined;
  const reply = await send<ModelReply | null>({ type: 'get-model', tabId, ...(since === undefined ? {} : { since }) });
  if (!reply) {
    if (tabCopy?.tabId === tabId) tabCopy = null;
    return null;
  }
  const model = readReply(tabId, reply);
  if (model !== undefined) return model;
  tabCopy = null;
  return readTab(tabId);
}

/** Reads the transcript of the active tab (live: a caption update of the tab). */
export async function refreshFromTab(live = false): Promise<void> {
  // A saved meeting stays until the user goes back to the tab.
  if (state.viewingSaved) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const nextTab = tab?.id ?? null;
  const sameTab = nextTab === state.tabId;
  state.tabId = nextTab;
  if (state.tabId === null) return;
  state.tabStatus = (await send<TabStatus>({ type: 'tab-status', tabId: state.tabId })) ?? null;
  const tabId = state.tabId;
  const next = await readTab(tabId);
  // The user opened a saved meeting, or another tab, while this read ran.
  if (state.viewingSaved || state.tabId !== tabId) return;
  const model = state.model;
  const sameRecording =
    next !== null &&
    model !== null &&
    next.capture.method === 'captions' &&
    model.capture.method === 'captions' &&
    next.meeting.start === model.meeting.start;
  if (live && sameTab && sameRecording) updateLive(next);
  // The copy that Copy or Download just took: the view stays.
  else if (sameTab && next !== null && freshCapturedAt !== null && next.capture.capturedAt === freshCapturedAt) adoptFresh(next);
  else {
    setModel(next);
    if (live) markLive();
    else renderLiveMark();
  }
}

export async function openSaved(entry: LibraryEntry): Promise<boolean> {
  const item = await loadItem(entry.id);
  if (!item) {
    setStatus('This saved meeting cannot be read. Delete it.', 'error');
    return false;
  }
  state.viewingSaved = entry;
  setModel(item);
  renderLiveMark();
  setStatus(`Opened the saved meeting "${entry.title}".`, 'good');
  conversationSection.open = true;
  conversationSection.scrollIntoView({ block: 'start' });
  return true;
}

export async function backToTab(): Promise<void> {
  state.viewingSaved = null;
  await refreshFromTab();
}
