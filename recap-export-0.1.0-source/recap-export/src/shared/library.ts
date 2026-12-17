// Library storage in chrome.storage.local. The data stays on this computer.
// Only the service worker writes the library, one write after the other.
// The side panel writes the bookmarks and notes of the meeting it shows.

import { isTranscript, type Transcript } from '../core/model';
import {
  annotationsKey,
  entryFor,
  expiredIds,
  isLibraryEntry,
  LIBRARY_INDEX_KEY,
  libraryItemKey,
  sanitizeAnnotations,
  transcriptId,
  type Annotations,
  type LibraryEntry,
} from '../core/library';

export async function loadIndex(): Promise<LibraryEntry[]> {
  const stored = await chrome.storage.local.get(LIBRARY_INDEX_KEY);
  const value: unknown = stored[LIBRARY_INDEX_KEY];
  return Array.isArray(value) ? value.filter(isLibraryEntry) : [];
}

export async function loadItem(id: string): Promise<Transcript | null> {
  const stored = await chrome.storage.local.get(libraryItemKey(id));
  const value: unknown = stored[libraryItemKey(id)];
  return isTranscript(value) ? value : null;
}

export async function loadAnnotations(id: string): Promise<Annotations> {
  const stored = await chrome.storage.local.get(annotationsKey(id));
  return sanitizeAnnotations(stored[annotationsKey(id)]);
}

export async function saveAnnotations(id: string, annotations: Annotations): Promise<void> {
  if (annotations.notes.length === 0 && Object.keys(annotations.marks).length === 0) {
    await chrome.storage.local.remove(annotationsKey(id));
  } else {
    // The time lets the retention delete the notes of a transcript that is not in the library.
    await chrome.storage.local.set({ [annotationsKey(id)]: { ...annotations, updatedAt: Date.now() } });
  }
}

/** Newest first. */
function sortEntries(entries: LibraryEntry[]): LibraryEntry[] {
  return [...entries].sort((a, b) => b.savedAt - a.savedAt);
}

// The ids that the user deleted in this browser session. A tab that still
// records the meeting must not save it again.
const DELETED_KEY = 'library:deleted';
const MAX_DELETED = 500;

let chain: Promise<unknown> = Promise.resolve();

/** Worker only. Runs the library changes one after the other, also their checks. */
export function serial<T>(task: () => Promise<T>): Promise<T> {
  const next = chain.then(task, task);
  chain = next.catch(() => undefined);
  return next;
}

async function deletedIds(): Promise<string[]> {
  const stored = await chrome.storage.session.get(DELETED_KEY);
  const value: unknown = stored[DELETED_KEY];
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

/** Worker only, inside serial(). Saves or replaces one meeting. Null when the user deleted it. */
export async function writeTranscriptNow(model: Transcript, ended: boolean, now = Date.now()): Promise<LibraryEntry | null> {
  const entry = entryFor(model, now, ended);
  if ((await deletedIds()).includes(entry.id)) return null;
  const index = (await loadIndex()).filter((item) => item.id !== entry.id);
  await chrome.storage.local.set({ [libraryItemKey(entry.id)]: model, [LIBRARY_INDEX_KEY]: sortEntries([entry, ...index]) });
  return entry;
}

/**
 * Worker only, inside serial(). Deletes meetings with their bookmarks and
 * notes. "remember" keeps a recording that a tab still has from coming back.
 */
export async function deleteEntriesNow(ids: string[], remember: boolean): Promise<void> {
  if (ids.length === 0) return;
  const drop = new Set(ids);
  const index = (await loadIndex()).filter((item) => !drop.has(item.id));
  await chrome.storage.local.remove(ids.flatMap((id) => [libraryItemKey(id), annotationsKey(id)]));
  await chrome.storage.local.set({ [LIBRARY_INDEX_KEY]: index });
  if (remember) {
    const deleted = [...(await deletedIds()).filter((id) => !drop.has(id)), ...ids].slice(-MAX_DELETED);
    await chrome.storage.session.set({ [DELETED_KEY]: deleted });
  }
}

/**
 * Worker only, inside serial(). Deletes the meetings that are older than the
 * retention period, and old notes of transcripts that are not in the library.
 */
export async function pruneLibraryNow(days: number, now = Date.now()): Promise<number> {
  const index = await loadIndex();
  const ids = expiredIds(index, days, now);
  await deleteEntriesNow(ids, false);
  if (days > 0) {
    const kept = new Set(index.map((entry) => entry.id));
    const limit = now - days * 86_400_000;
    const all = await chrome.storage.local.get(null);
    const orphans = Object.entries(all)
      .filter(([key, value]) => {
        if (!key.startsWith('notes:') || kept.has(key.slice('notes:'.length))) return false;
        const updatedAt = (value as { updatedAt?: unknown } | null)?.updatedAt;
        return typeof updatedAt !== 'number' || updatedAt < limit;
      })
      .map(([key]) => key);
    if (orphans.length > 0) await chrome.storage.local.remove(orphans);
  }
  return ids.length;
}

/** Worker only, inside serial(). Deletes all meetings (the policy turned the library off). */
export async function purgeLibraryNow(): Promise<void> {
  await deleteEntriesNow((await loadIndex()).map((entry) => entry.id), true);
}

export { transcriptId };
