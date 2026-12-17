// Saved meetings: the list (by project), moving and deleting meetings, the
// project that new meetings go to, the search across all saved meetings, and
// the banner while a saved meeting shows.

import { annotationsKey, entriesOf, libraryItemKey, sanitizeAnnotations, type LibraryEntry } from '../core/library';
import { isTranscript } from '../core/model';
import { markedParts, MAX_MEETINGS, searchLibrary, type SearchHit, type SearchSource } from '../core/search';
import { libraryOn } from '../core/settings';
import { formatShort } from '../core/time';
import { clear, el } from '../shared/dom';
import { loadIndex, loadProjects } from '../shared/library';
import { send } from '../shared/messages';
import { showNotes } from './meeting-notes';
import { backToTab, openSaved } from './source';
import { emit, on, state } from './state';
import { confirmButton, entryLabel, fillSelect, setStatus } from './ui';
import { persist, revealLine } from './view';

const projectFilter = el('select', { attrs: { 'aria-label': 'Show the meetings of' } });
const activeProjectSelect = el('select', { attrs: { 'aria-label': 'New meetings go to' } });
const list = el('div', { class: 'stack library' });
const note = el('p', { class: 'quiet small' });
const searchBox = el('input', {
  type: 'search',
  placeholder: 'Search all saved meetings',
  attrs: { 'aria-label': 'Search all saved meetings', title: 'Words that must all be in a line (or in its speaker name), or "a phrase in quotes". On this computer only.' },
});
const results = el('div', { class: 'stack search-results', hidden: true, attrs: { 'aria-live': 'polite' } });
const summary = el('summary', { text: 'Saved meetings' });

export const librarySection = el('details', {}, [
  summary,
  note,
  el('label', { class: 'stack small' }, ['New meetings go to', activeProjectSelect]),
  el('label', { class: 'stack small' }, ['Show', projectFilter]),
  searchBox,
  results,
  list,
]);
export const savedBanner = el('div', { class: 'box saved-banner', hidden: true });
export const saveLibraryButton = el('button', { text: 'Save to library', hidden: true, title: 'Keep this transcript in Saved meetings on this computer' });

/** The project filter of the list: "all", "none", or a project id. */
let filter = 'all';

function projectName(id: string | null | undefined): string | null {
  return id ? (state.projects.find((project) => project.id === id)?.name ?? null) : null;
}

let libraryRun = 0;

/** Loads the saved meetings and projects, and draws the list. Others follow with the "library" event. */
export async function renderLibrary(): Promise<void> {
  const run = ++libraryRun;
  const [entries, projects] = await Promise.all([loadIndex(), loadProjects()]);
  // A newer load started while this one read: it draws.
  if (run !== libraryRun) return;
  state.libraryIndex = entries;
  state.projects = projects;
  draw();
  emit('library');
}

function draw(): void {
  const { libraryIndex: entries, projects, settings, policy } = state;
  clear(list);
  note.textContent = libraryOn(settings, policy)
    ? 'Caption recordings are saved on this computer as the meeting goes. Saving never sends them anywhere.' +
      (settings.libraryDays > 0 || policy.libraryMaxDays > 0 ? ' Old meetings are deleted after the time set in Options.' : '')
    : 'Saving meetings is off. Turn it on in Options.';

  // Projects: each Chrome profile has its own list, so each client can have its own profile.
  const projectOptions = projects.map((project) => ({ value: project.id, text: project.name }));
  fillSelect(activeProjectSelect, [{ value: '', text: 'No project' }, ...projectOptions], settings.activeProjectId);
  if (filter !== 'all' && filter !== 'none' && !projects.some((project) => project.id === filter)) filter = 'all';
  fillSelect(
    projectFilter,
    [
      { value: 'all', text: `All meetings (${entries.length})` },
      { value: 'none', text: 'No project' },
      ...projectOptions.map((option) => ({ ...option, text: `Project: ${option.text}` })),
    ],
    filter,
  );
  activeProjectSelect.parentElement!.hidden = projects.length === 0;
  projectFilter.parentElement!.hidden = projects.length === 0;

  summary.textContent = entries.length > 0 ? `Saved meetings (${entries.length})` : 'Saved meetings';
  const shown = entriesOf(entries, filter);
  searchBox.hidden = entries.length === 0;
  if (searchBox.value.trim()) void runSearch();
  if (shown.length === 0) {
    list.append(el('p', { class: 'quiet small', text: entries.length === 0 ? 'No saved meetings.' : 'No saved meetings in this project.' }));
    if (entries.length === 0) return;
  }
  for (const entry of shown) {
    const name = projectName(entry.projectId);
    const move = el('select', { attrs: { 'aria-label': `Project of ${entry.title}` } });
    fillSelect(move, [{ value: '', text: 'No project' }, ...projectOptions], entry.projectId ?? '');
    move.addEventListener('change', () => void moveToProject([entry.id], move.value || null));
    list.append(
      el('div', { class: 'saved' + (state.viewingSaved?.id === entry.id ? ' current' : '') }, [
        el('div', { class: 'saved-text' }, [
          el('strong', { text: entry.title }),
          el('div', { class: 'quiet small', text: entryLabel(entry) + (name && filter === 'all' ? ` \u00b7 ${name}` : '') }),
        ]),
        el('div', { class: 'row' }, [
          el('button', { text: 'Open', on: { click: () => void openSaved(entry) } }),
          ...(projects.length > 0 ? [move] : []),
          confirmButton('Delete', 'Delete now', () => void deleteSaved([entry.id])),
        ]),
      ]),
    );
  }
  if (shown.length > 0) {
    const all = filter === 'all';
    list.append(
      el('div', { class: 'row' }, [
        confirmButton(all ? 'Delete all saved meetings' : 'Delete the meetings shown', 'Select again to delete them', () =>
          void deleteSaved(shown.map((entry) => entry.id)),
        ),
      ]),
    );
  }
}

async function moveToProject(ids: string[], projectId: string | null): Promise<void> {
  await send({ type: 'library-move', ids, projectId });
  const name = projectName(projectId);
  setStatus(name ? `Moved to the project ${name}.` : 'Moved out of its project.', 'good');
}

async function deleteSaved(ids: string[]): Promise<void> {
  await send({ type: 'library-delete', ids });
  if (state.viewingSaved && ids.includes(state.viewingSaved.id)) await backToTab();
  setStatus(ids.length === 1 ? 'The saved meeting is deleted.' : `${ids.length} saved meetings are deleted.`, 'good');
}

// --- Search all saved meetings --------------------------------------------------

/** The saved transcripts and notes that the search read, by id, until the meeting is saved again. */
const searchCache = new Map<string, { savedAt: number; source: SearchSource }>();
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchToken = 0;

async function searchSources(entries: LibraryEntry[]): Promise<SearchSource[]> {
  // A deleted meeting leaves the cache, so its text does not stay in memory.
  const kept = new Set(state.libraryIndex.map((entry) => entry.id));
  for (const id of searchCache.keys()) if (!kept.has(id)) searchCache.delete(id);
  const missing = entries.filter((entry) => searchCache.get(entry.id)?.savedAt !== entry.savedAt);
  if (missing.length > 0) {
    const stored = await chrome.storage.local.get(missing.flatMap((entry) => [libraryItemKey(entry.id), annotationsKey(entry.id)]));
    for (const entry of missing) {
      const item: unknown = stored[libraryItemKey(entry.id)];
      if (!isTranscript(item)) continue;
      const annotations = sanitizeAnnotations(stored[annotationsKey(entry.id)]);
      searchCache.set(entry.id, { savedAt: entry.savedAt, source: { entry, transcript: item, annotations } });
    }
  }
  return entries.flatMap((entry) => {
    const cached = searchCache.get(entry.id);
    return cached ? [{ ...cached.source, entry }] : [];
  });
}

async function runSearch(): Promise<void> {
  const query = searchBox.value.trim();
  const token = ++searchToken;
  list.hidden = query.length > 0;
  if (!query) {
    results.hidden = true;
    clear(results);
    return;
  }
  const shown = entriesOf(state.libraryIndex, filter);
  const found = searchLibrary(await searchSources(shown), query);
  if (token !== searchToken) return;
  clear(results);
  results.hidden = false;
  const total = found.reduce((sum, result) => sum + result.total, 0);
  results.append(
    el('p', {
      class: 'quiet small',
      text:
        found.length === 0
          ? `Nothing found in ${shown.length} saved ${shown.length === 1 ? 'meeting' : 'meetings'}.`
          : `${total} ${total === 1 ? 'match' : 'matches'} in ${found.length} ${found.length === 1 ? 'meeting' : 'meetings'}${found.length >= MAX_MEETINGS ? ' (the first 50)' : ''}.`,
    }),
  );
  for (const result of found) {
    const hits = result.hits.map((hit) => {
      const where = hit.kind === 'meeting-notes' ? 'Meeting notes' : hit.kind === 'note' ? 'Your note' : (hit.speaker ?? '');
      const time = hit.startMs === null ? '' : `${formatShort(hit.startMs)} `;
      const text = el(
        'span',
        {},
        markedParts(hit.text, hit.ranges).map((part) => (part.mark ? el('mark', { text: part.text }) : part.text)),
      );
      return el(
        'button',
        { class: 'hit', title: 'Open the meeting at this place', on: { click: () => void openHit(result.entry, hit) } },
        [el('span', { class: 'quiet small', text: `${time}${where}` }), text],
      );
    });
    const more = result.total > result.hits.length ? [el('p', { class: 'quiet small', text: `${result.total - result.hits.length} more in this meeting.` })] : [];
    results.append(
      el('div', { class: 'saved search-result' }, [
        el('div', { class: 'saved-text' }, [el('strong', { text: result.entry.title }), el('div', { class: 'quiet small', text: entryLabel(result.entry) })]),
        ...hits,
        ...more,
      ]),
    );
  }
}

async function openHit(entry: LibraryEntry, hit: SearchHit): Promise<void> {
  if (!(await openSaved(entry))) return;
  if (hit.kind === 'meeting-notes') showNotes();
  else if (hit.key) revealLine(hit.key, 'That line is not in this meeting any more.');
}

// --- The banner of a saved meeting, and Save to library -----------------------------

function renderBanner(): void {
  clear(savedBanner);
  savedBanner.hidden = state.viewingSaved === null;
  if (state.viewingSaved) {
    savedBanner.append(el('span', { text: 'A saved meeting. ' }), el('button', { text: 'Back to this tab', on: { click: () => void backToTab() } }));
  }
  const model = state.model;
  saveLibraryButton.hidden = !(model !== null && model.capture.method !== 'captions' && state.viewingSaved === null && libraryOn(state.settings, state.policy));
}

async function saveToLibrary(): Promise<void> {
  if (!state.model) return;
  const response = await send<{ ok: boolean }>({ type: 'library-save', model: state.model, ended: true });
  setStatus(response?.ok ? 'Saved to Saved meetings.' : 'The transcript was not saved. Check Options.', response?.ok ? 'good' : 'error');
}

searchBox.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void runSearch(), 250);
});
saveLibraryButton.addEventListener('click', () => void saveToLibrary());
activeProjectSelect.addEventListener('change', () => {
  void persist({ activeProjectId: activeProjectSelect.value }).then(() => {
    const name = projectName(activeProjectSelect.value);
    setStatus(name ? `New meetings go to the project ${name}.` : 'New meetings go to no project.', 'good');
  });
});
projectFilter.addEventListener('change', () => {
  filter = projectFilter.value;
  draw();
});

on('settings', () => {
  renderBanner();
  void renderLibrary();
});
on('model', () => {
  renderBanner();
  // The current meeting is marked in the list.
  void renderLibrary();
});
