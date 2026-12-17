// Which transcript the panel shows: the one of the active tab (live captions
// or a capture), a saved meeting, or a file. A saved meeting stays until the
// user goes back to the tab.

import type { LibraryEntry } from '../core/library';
import { isTranscript, type Transcript } from '../core/model';
import { loadItem } from '../shared/library';
import { send, type TabStatus } from '../shared/messages';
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
  const stored = await send<Transcript | null>({ type: 'get-model', tabId: state.tabId });
  // The user opened a saved meeting while this read ran.
  if (state.viewingSaved) return;
  const next = stored && isTranscript(stored) ? stored : null;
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
