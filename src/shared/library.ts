// Library storage in chrome.storage.local. The data stays on this computer.
// Only the service worker writes the library, one write after the other.
// The side panel writes the bookmarks and notes of the meeting it shows.

import { recordBytes, MAX_LIBRARY_ENTRIES, MAX_LOCAL_BYTES } from './capture-boundary';
import { deleteOwnedShotsNow, pruneShotsNow, shotIds } from './screenshots';
import { isTranscript, type Transcript } from '../core/model';
import {
  annotationsKey,
  entryFor,
  expiredIds,
  hasAnnotations,
  isLibraryEntry,
  LIBRARY_INDEX_KEY,
  libraryItemKey,
  sanitizeAnnotations,
  transcriptId,
  chatKey,
  projectForSave,
  PROJECTS_KEY,
  sanitizeProjects,
  shotsInUse,
  type Annotations,
  type LibraryEntry,
  type Project,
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
  if (!hasAnnotations(annotations)) {
    await chrome.storage.local.remove(annotationsKey(id));
  } else {
    // The time lets the retention delete the notes of a transcript that is not in the library.
    await chrome.storage.local.set({ [annotationsKey(id)]: { ...annotations, updatedAt: Date.now() } });
  }
}

export async function loadProjects(): Promise<Project[]> {
  const stored = await chrome.storage.local.get(PROJECTS_KEY);
  return sanitizeProjects(stored[PROJECTS_KEY]);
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

/**
 * Worker only, inside serial(). Saves or replaces one meeting. A new meeting
 * goes to the active project. Null when the user deleted it.
 */
export async function writeTranscriptNow(
  model: Transcript,
  ended: boolean,
  activeProjectId = '',
  now = Date.now(),
): Promise<LibraryEntry | null> {
  const size = recordBytes(model);
  if (size === null || !isTranscript(model)) throw new Error('Recording exceeds the supported size or format.');
  const id = transcriptId(model);
  if ((await deletedIds()).includes(id)) return null;
  const all = await loadIndex();
  if (!all.some(item => item.id === id) && all.length >= MAX_LIBRARY_ENTRIES) throw new Error('Saved meetings is full. Delete older meetings to free space.');
  const projectId = projectForSave(
    all.find((item) => item.id === id),
    activeProjectId,
    await loadProjects(),
  );
  const entry = entryFor(model, now, ended, projectId);
  const index = all.filter((item) => item.id !== id);
  const updates = { [libraryItemKey(entry.id)]: model, [LIBRARY_INDEX_KEY]: sortEntries([entry, ...index]) };
  const [used, replaced] = await Promise.all([chrome.storage.local.getBytesInUse(null), chrome.storage.local.getBytesInUse(Object.keys(updates))]);
  const indexBytes = new TextEncoder().encode(JSON.stringify(updates[LIBRARY_INDEX_KEY])).length;
  if (used - replaced + size + indexBytes + 1024 > MAX_LOCAL_BYTES) throw new Error('Saved meetings is full. Delete older meetings to free space.');
  await chrome.storage.local.set(updates);
  return entry;
}

/** Worker only, inside serial(). Moves meetings to a project, or to no project (null). */
export async function moveEntriesNow(ids: string[], projectId: string | null): Promise<void> {
  const projects = await loadProjects();
  const target = projectId && projects.some((project) => project.id === projectId) ? projectId : null;
  const move = new Set(ids);
  const index = (await loadIndex()).map((entry) => (move.has(entry.id) ? { ...entry, projectId: target } : entry));
  await chrome.storage.local.set({ [LIBRARY_INDEX_KEY]: index });
}

/** Worker only, inside serial(). Adds or changes a project. */
export async function saveProjectNow(project: Project): Promise<void> {
  const projects = (await loadProjects()).filter((item) => item.id !== project.id);
  await chrome.storage.local.set({ [PROJECTS_KEY]: sanitizeProjects([...projects, project]) });
}

/** Worker only, inside serial(). Deletes a project. Its meetings stay, with no project. */
export async function deleteProjectNow(id: string): Promise<void> {
  const projects = (await loadProjects()).filter((item) => item.id !== id);
  const index = (await loadIndex()).map((entry) => (entry.projectId === id ? { ...entry, projectId: null } : entry));
  await chrome.storage.local.set({ [PROJECTS_KEY]: projects, [LIBRARY_INDEX_KEY]: index });
}

/** Legacy indexes omitted shot IDs. Count those references too, without loading images. */
async function retainedShots(entries: LibraryEntry[]): Promise<Set<string>> {
  const {used, unknown} = shotsInUse(entries);
  for (const id of unknown) for (const shot of shotIds(await loadItem(id))) used.add(shot);
  return used;
}

export async function deleteMeetingShotNow(meeting: string, ref: { id: string; receipt: string }): Promise<boolean> {
  const other = (await loadIndex()).filter(entry => entry.id !== meeting);
  return deleteOwnedShotsNow([ref], meeting, await retainedShots(other));
}

/**
 * Worker only, inside serial(). Deletes meetings with their bookmarks and
 * notes. "remember" keeps a recording that a tab still has from coming back.
 */
export async function deleteEntriesNow(ids: string[], remember: boolean): Promise<void> {
  if (ids.length === 0) return;
  const drop = new Set(ids);
  const all = await loadIndex();
  const index = all.filter(item => !drop.has(item.id));
  const removed = all.filter(item => drop.has(item.id) && (!item.shots || item.shots.length));
  if (removed.length) {
    const retained = await retainedShots(index);
    // An old meeting cannot authorize a delete by copying another meeting's ID.
    for (const entry of removed) {
      const shots = (await loadItem(entry.id))?.screenshots ?? [];
      await deleteOwnedShotsNow(shots, entry.id, retained);
    }
  }
  await chrome.storage.local.remove(ids.flatMap((id) => [libraryItemKey(id), annotationsKey(id), chatKey(id)]));
  await chrome.storage.local.set({ [LIBRARY_INDEX_KEY]: index });
  if (remember) {
    const deleted = [...(await deletedIds()).filter((id) => !drop.has(id)), ...ids].slice(-MAX_DELETED);
    await chrome.storage.session.set({ [DELETED_KEY]: deleted });
  }
}

/**
 * Worker only, inside serial(). A longer capture of the same recap replaces
 * the earlier entry: its notes, chat, and project go to the new entry.
 */
export async function replaceEntryNow(oldId: string, newId: string): Promise<void> {
  if (oldId === newId) return;
  const index = await loadIndex();
  const old = index.find((entry) => entry.id === oldId);
  const next = index.find((entry) => entry.id === newId);
  if (!old || !next) return;
  const stored = await chrome.storage.local.get([annotationsKey(oldId), chatKey(oldId), annotationsKey(newId), chatKey(newId)]);
  const moved: Record<string, unknown> = {};
  for (const key of [annotationsKey, chatKey]) {
    if (stored[key(oldId)] !== undefined && stored[key(newId)] === undefined) moved[key(newId)] = stored[key(oldId)];
  }
  if (Object.keys(moved).length > 0) await chrome.storage.local.set(moved);
  if (old.projectId && !next.projectId) await moveEntriesNow([newId], old.projectId);
  await deleteEntriesNow([oldId], false);
}

/**
 * Worker only, inside serial(). Deletes the meetings that are older than the
 * retention period, and old notes of transcripts that are not in the library.
 */
export async function pruneLibraryNow(days: number, now = Date.now()): Promise<number> {
  const index = await loadIndex();
  const ids = expiredIds(index, days, now);
  await deleteEntriesNow(ids, false);
  // Screenshot images that no saved meeting uses. The index has the ids; an entry from before 0.5.1
  // has none, so its transcript is read one time and the index gets its ids.
  const kept = await loadIndex();
  const { used, unknown } = shotsInUse(kept);
  if (unknown.length > 0) {
    const items = await chrome.storage.local.get(unknown.map(libraryItemKey));
    const found = new Map<string, string[]>();
    for (const id of unknown) {
      const item: unknown = items[libraryItemKey(id)];
      const shots = shotIds(isTranscript(item) ? item : null);
      found.set(id, shots);
      for (const shot of shots) used.add(shot);
    }
    await chrome.storage.local.set({ [LIBRARY_INDEX_KEY]: kept.map((entry) => (found.has(entry.id) ? { ...entry, shots: found.get(entry.id) } : entry)) });
  }
  await pruneShotsNow(used, now);
  if (days > 0) {
    const kept = new Set(index.map((entry) => entry.id));
    const limit = now - days * 86_400_000;
    // Only the notes and chats: the other keys can be large (transcripts, images).
    const all = await chrome.storage.local.get((await localKeys()).filter((key) => key.startsWith('notes:') || key.startsWith('chat:')));
    const orphans = Object.entries(all)
      .filter(([key, value]) => {
        // Notes and Ask Claude chats of transcripts that are not in the library.
        const prefix = key.startsWith('notes:') ? 'notes:' : key.startsWith('chat:') ? 'chat:' : null;
        if (!prefix || kept.has(key.slice(prefix.length))) return false;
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
  // Also the notes, chats, and screenshots of meetings that were never saved.
  const left = (await localKeys()).filter((key) => key.startsWith('notes:') || key.startsWith('chat:'));
  if (left.length > 0) await chrome.storage.local.remove(left);
  // Not the pictures of a recording that runs now: they go after 2 days, as the recording does.
  await pruneShotsNow(new Set(), Date.now());
}

/** The keys of chrome.storage.local, without loading the values where Chrome can (getKeys, Chrome 130). */
async function localKeys(): Promise<string[]> {
  const area = chrome.storage.local as typeof chrome.storage.local & { getKeys?: () => Promise<string[]> };
  if (typeof area.getKeys === 'function') return area.getKeys();
  return Object.keys(await chrome.storage.local.get(null));
}

export { transcriptId };
