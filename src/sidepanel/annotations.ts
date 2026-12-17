// The bookmarks, notes, and meeting notes of the transcript on the screen:
// loaded when another transcript shows, saved at each change, and taken
// from storage when a side panel in another window changes them.

import { annotationsKey, MAX_NOTES, sanitizeAnnotations, transcriptId, type Annotations, type MarkKind } from '../core/library';
import { loadAnnotations, saveAnnotations } from '../shared/library';
import { state } from './state';
import { setStatus } from './ui';

let annotations: Annotations = { marks: {}, notes: [] };
let loadedId: string | null = null;
/** False while the bookmarks of the transcript load. Edits wait, so they do not replace the stored ones. */
let ready = false;
const changeListeners: Array<() => void> = [];

/** The bookmarks and notes on the screen (empty while they load). */
export function currentAnnotations(): Annotations {
  return annotations;
}

/** True when the annotations of this transcript are loaded. */
export function annotationsReadyFor(id: string): boolean {
  return ready && loadedId === id;
}

/** The view draws again when the annotations change. */
export function onAnnotationsChange(listener: () => void): void {
  changeListeners.push(listener);
}

function changed(): void {
  for (const listener of changeListeners) listener();
}

export async function changeAnnotations(change: (current: Annotations) => Annotations): Promise<void> {
  if (!state.model) return;
  const id = transcriptId(state.model);
  if (id !== loadedId || !ready) {
    setStatus('The bookmarks are still loading. Try again.', 'error');
    return;
  }
  annotations = change(annotations);
  changed();
  await saveAnnotations(id, annotations);
}

export function setMark(key: string, kind: MarkKind | null): Promise<void> {
  return changeAnnotations((current) => {
    const marks = { ...current.marks };
    if (kind) marks[key] = kind;
    else delete marks[key];
    return { ...current, marks };
  });
}

export function addNote(text: string): Promise<void> {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return changeAnnotations((current) => ({ ...current, notes: [...current.notes, { id, atMs: noteTime(), text }].slice(-MAX_NOTES) }));
}

export function deleteNote(id: string): Promise<void> {
  return changeAnnotations((current) => ({ ...current, notes: current.notes.filter((note) => note.id !== id) }));
}

/** The time of a new note: now, in a live recording; no time, in a finished transcript. */
export function noteTime(): number | null {
  const model = state.model;
  if (!model || state.viewingSaved || model.capture.method !== 'captions' || !model.meeting.start) return null;
  const at = Date.now() - Date.parse(model.meeting.start);
  return Number.isFinite(at) && at >= 0 && at < 24 * 3_600_000 ? at : null;
}

/** Loads the bookmarks and notes when a different transcript shows. */
export async function syncAnnotations(): Promise<void> {
  const id = state.model ? transcriptId(state.model) : null;
  if (id === loadedId) return;
  loadedId = id;
  annotations = { marks: {}, notes: [] };
  ready = id === null;
  if (id === null) return;
  const loaded = await loadAnnotations(id);
  if (loadedId !== id) return;
  annotations = loaded;
  ready = true;
  changed();
}

/**
 * Bookmarks from a side panel in another window. The new value of the
 * change, not a new read: a read could return an older state.
 */
export function takeStorageChange(changes: Record<string, chrome.storage.StorageChange>): void {
  const key = loadedId === null ? null : annotationsKey(loadedId);
  if (!key || !(key in changes) || !ready) return;
  const loaded = sanitizeAnnotations(changes[key]?.newValue);
  if (JSON.stringify(loaded) === JSON.stringify(annotations)) return;
  annotations = loaded;
  changed();
}
