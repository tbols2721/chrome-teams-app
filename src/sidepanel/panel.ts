// The side panel: it puts the sections in the page, connects the messages of
// the extension and the storage changes to them, and starts.
//
// Each section is a module with its own elements; they share the state and
// its events in state.ts:
//   capture.ts       title, capture buttons, progress, warnings
//   participants.ts  everyone on the call
//   meeting-notes.ts the notes that Ask AI writes from a template
//   shots.ts         the screenshots of shared content
//   view.ts          the conversation and the render of each change
//   ai.ts            Ask AI (the chat is chat.ts)
//   saved.ts         Saved meetings, projects, and the search
//   export.ts        format, filter, speakers, privacy, preview, Copy, Download
//   diagnostics.ts   the report for a problem
// source.ts decides which transcript shows; annotations.ts keeps its bookmarks and notes.

import { LIBRARY_INDEX_KEY, PROJECTS_KEY } from '../core/library';
import { KEY_NAMES } from '../shared/keys';
import type { CaptureProgress } from '../shared/messages';
import { loadPolicy, loadSettings, onStoreChanged } from '../shared/store';
import { aiSection, refreshAi } from './ai';
import { takeStorageChange } from './annotations';
import { buttons, progressBar, showProgress, stats, title, warnings } from './capture';
import { diagnosticsSection } from './diagnostics';
import { exportActions, exportParts } from './export';
import { notesSection } from './meeting-notes';
import { participantsSection } from './participants';
import { librarySection, renderLibrary, saveLibraryButton, savedBanner } from './saved';
import { shotsSection } from './shots';
import { refreshFromTab } from './source';
import { emit, state } from './state';
import { statusLine } from './ui';
import { conversationSection, scheduleRender } from './view';

exportActions.append(saveLibraryButton);

document.getElementById('app')?.append(
  title,
  stats,
  buttons,
  progressBar,
  statusLine,
  savedBanner,
  warnings,
  participantsSection,
  notesSection,
  shotsSection,
  conversationSection,
  aiSection,
  librarySection,
  ...exportParts,
  diagnosticsSection,
);

chrome.runtime.onMessage.addListener((message: { type?: string; tabId?: number; live?: boolean; progress?: CaptureProgress }, sender) => {
  if (message.type === 'model-updated' && message.tabId === state.tabId) void refreshFromTab(message.live === true);
  if (message.type === 'progress' && message.progress && sender.tab?.id === state.tabId) showProgress(message.progress);
  return false;
});

chrome.tabs.onActivated.addListener(() => void refreshFromTab());

// Options, or the policy of the organization, changed.
onStoreChanged(() => {
  void Promise.all([loadSettings(), loadPolicy()]).then(([settings, policy]) => {
    state.settings = settings;
    state.policy = policy;
    emit('settings');
    scheduleRender();
  });
});

chrome.storage.onChanged.addListener((changes, area) => {
  // The API keys (local or session storage): Options can add or remove one while the panel is open.
  if (KEY_NAMES.some((name) => name in changes)) void refreshAi();
  if (area !== 'local') return;
  if (LIBRARY_INDEX_KEY in changes || PROJECTS_KEY in changes) void renderLibrary();
  // Bookmarks from a side panel in another window.
  takeStorageChange(changes);
});

void (async () => {
  [state.settings, state.policy] = await Promise.all([loadSettings(), loadPolicy()]);
  emit('settings');
  await refreshFromTab();
  await renderLibrary();
  await refreshAi();
  // The time to the first full view, for the speed test (tests/perf) and Diagnostics.
  performance.mark('recap:ready');
})();
