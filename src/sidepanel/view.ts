// The view of the transcript: the conversation, and the render pass that
// draws the parts of the panel that follow the transcript.
//
// Speed: a live meeting sends new lines each second. scheduleRender(true)
// says that a render is for new lines only; the export preview then waits
// until it is on the screen (see export.ts). Any other change, waiting in the
// same render, makes it a full render.

import type { LineAction, LineRef } from '../core/ai';
import type { Settings } from '../core/settings';
import { prepare, type Prepared } from '../core/pipeline';
import { el } from '../shared/dom';
import { loadSettings, loadPolicyStrict, onStoreChanged, saveSettings } from '../shared/store';
import { addNote, currentAnnotations, deleteNote, noteTime, onAnnotationsChange, setMark } from './annotations';
import { ConversationView } from './conversation';
import { state } from './state';
import { setStatus } from './ui';

/** The time that a render waits, so that changes close together make one render. */
const RENDER_DELAY_MS = 120;
/** The live mark shows while the captions update at least this often. */
const LIVE_WINDOW_MS = 8000;

/** The questions about a line. Ask AI (ai.ts) adds them; without it, the menu does nothing. */
export const lineActions: {
  ask?: (action: LineAction, line: LineRef, question?: string) => void;
  quote?: (line: LineRef) => void;
} = {};

export const conversation = new ConversationView({
  onMark: (key, kind) => void setMark(key, kind),
  onAddNote: (text) => void addNote(text),
  onDeleteNote: (id) => void deleteNote(id),
  onAsk: (action, line, question) => lineActions.ask?.(action, line, question),
  onQuote: (line) => lineActions.quote?.(line),
});

const liveMark = el('span', { class: 'live', text: '\u25cf Live', hidden: true, title: 'New caption lines arrive as people speak' });

export const conversationSection = el('details', { attrs: { open: '' } }, [
  el('summary', {}, [el('strong', { text: 'Conversation ' }), liveMark]),
  conversation.element,
]);

let lastLiveUpdate = 0;

/** New caption lines just arrived. */
export function markLive(): void {
  lastLiveUpdate = Date.now();
  renderLiveMark();
}

export function renderLiveMark(): void {
  const model = state.model;
  liveMark.hidden = !(state.viewingSaved === null && model?.capture.method === 'captions' && Date.now() - lastLiveUpdate < LIVE_WINDOW_MS);
}

// The live mark goes away when no new lines arrive.
setInterval(renderLiveMark, 2000);

/** Shows a line in the conversation (from a citation, a screenshot, or a search result). */
export function revealLine(key: string, missing = 'That line is not in this transcript any more.'): boolean {
  conversationSection.open = true;
  const found = conversation.reveal(key);
  if (!found) setStatus(missing, 'error');
  return found;
}

/**
 * What a render gives each section: whether it is for new lines only, and
 * the transcript with the privacy settings (no export filter, no bookmarks),
 * as the conversation shows it.
 */
export interface RenderPass {
  liveOnly: boolean;
  view: Prepared | null;
}

const renderers: Array<(pass: RenderPass) => void> = [];

/** A section that draws at each render, after the conversation. */
export function onRender(renderer: (pass: RenderPass) => void): void {
  renderers.push(renderer);
}

let timer: ReturnType<typeof setTimeout> | undefined;
let pendingLiveOnly = true;

export function renderNow(liveOnly = false): void {
  clearTimeout(timer);
  timer = undefined;
  pendingLiveOnly = true;
  const view = state.model ? prepare(state.model, state.settings, state.policy) : null;
  conversation.setNoteHint(noteTime() === null ? 'Add a note' : 'Add a note at this time');
  conversation.update(view?.transcript ?? null, { annotations: currentAnnotations(), keywords: state.settings.alertKeywords });
  for (const renderer of renderers) renderer({ liveOnly, view });
}

/** liveOnly: the change is new caption lines. Another change waiting in the same render makes it a full one. */
export function scheduleRender(liveOnly = false): void {
  pendingLiveOnly &&= liveOnly;
  clearTimeout(timer);
  timer = setTimeout(() => renderNow(pendingLiveOnly), RENDER_DELAY_MS);
}

onAnnotationsChange(() => scheduleRender());

// Serialize the panel's setting writes. A quick series of edits must not
// race the read-modify-write in saveSettings, especially privacy controls.
let settingsWrite: Promise<void> = Promise.resolve();
let settingsWriteFailed = false;
let privacyRevision = 0;
onStoreChanged(() => { privacyRevision++; });

/** Read an authoritative pair after queued changes, repeating if another edit
 * or cross-window policy notification arrived during the read. */
export async function freshPrivacy() {
  for (;;) {
    const revision = privacyRevision;
    if (!(await settingsSaved())) throw new Error('A setting could not be saved. Reload and check your privacy settings.');
    const [settings, policy] = await Promise.all([loadSettings(), loadPolicyStrict()]);
    if (revision === privacyRevision) return { settings, policy };
  }
}

/** Saves a change of the settings, and draws the view with it. */
export function persist(patch: Partial<Settings> | ((current: Settings) => Partial<Settings>)): Promise<void> {
  privacyRevision++;
  const next = settingsWrite.then(async () => {
    state.settings = await saveSettings(patch);
    scheduleRender();
  });
  settingsWrite = next.catch(() => {
    settingsWriteFailed = true;
    setStatus('A setting could not be saved. Reload the side panel and check the privacy settings before exporting.', 'error');
  });
  // The panel already reports the failure and settingsSaved() remains false.
  // Callers that only schedule a change must not create an unhandled rejection.
  return settingsWrite;
}

/** Wait for edits already made in this panel, including another queued edit. */
export async function settingsSaved(): Promise<boolean> {
  let pending: Promise<void>;
  do {
    pending = settingsWrite;
    await pending;
  } while (pending !== settingsWrite);
  return !settingsWriteFailed;
}
