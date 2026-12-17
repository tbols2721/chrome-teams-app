// The side panel: the conversation, Ask AI, saved meetings and projects,
// preview, filters, speaker aliases, export, file import, diagnostics.

import { markedParts, MAX_MEETINGS, searchLibrary, type SearchHit, type SearchSource } from '../core/search';
import { MAX_MEETING_NOTES, NOTES_TEMPLATES, notesBlocks, notesPlainText, notesPrompt, notesTemplate } from '../core/notes';
import { quickQuestions } from '../core/questions';
import { EXPORTERS, getExporter, type FormatId } from '../core/exporters';
import { renderText } from '../core/exporters/text';
import { buildTranscript, isTranscript, type Transcript } from '../core/model';
import { parseStreamJson, parseVtt } from '../core/parsers';
import { buildFilename, exportOptions, prepare, renderExport, type Prepared, type Rendered } from '../core/pipeline';
import {
  allowedFormats,
  DEFAULT_NOTICE,
  DEFAULT_POLICY,
  DEFAULT_SETTINGS,
  aiOn,
  aiModelOf,
  aiWebSearchOn,
  providerAllowed,
  libraryOn,
  resolveFormat,
  type Policy,
  type Settings,
} from '../core/settings';
import { formatDuration, formatShort, parseTimestamp } from '../core/time';
import { NO_FILTER, speakerStats, type ViewFilter } from '../core/transforms';
import { copyText, downloadRendered } from '../shared/actions';
import { imageFormat, withShotImages } from '../shared/screenshots';
import { ScreenshotsView } from './screenshots';
import { clear, el } from '../shared/dom';
import { newMeetingText, send, type CaptureProgress, type CaptureResponse, type NewMeetingResponse, type ScreenshotResponse, type TabStatus } from '../shared/messages';
import { ConversationView } from './conversation';
import { ChatView, type AskContext, type Availability } from './chat';
import { answerText, formatQuote, LINE_ACTIONS, linePrompt, type LineAction, type LineRef } from '../core/ai';
import { KEY_NAMES, loadKey } from '../shared/keys';
import { preloadProvider } from '../shared/ask';
import { PROVIDERS } from '../core/models';
import { listParticipants, participantLine } from '../core/participants';
import {
  annotationsKey,
  libraryItemKey,
  entriesOf,
  PROJECTS_KEY,
  type Project,
  LIBRARY_INDEX_KEY,
  MAX_NOTES,
  sanitizeAnnotations,
  transcriptId,
  type Annotations,
  type LibraryEntry,
  type MarkKind,
  segmentKey,
} from '../core/library';
import { loadAnnotations, loadIndex, loadItem, loadProjects, saveAnnotations } from '../shared/library';
import { loadPolicy, loadSettings, onStoreChanged, saveSettings } from '../shared/store';

const PREVIEW_LIMIT = 150_000;
/** The live mark shows while the captions update at least this often. */
const LIVE_WINDOW_MS = 8000;

let tabId: number | null = null;
let model: Transcript | null = null;
let settings: Settings = DEFAULT_SETTINGS;
let policy: Policy = DEFAULT_POLICY;
let filter: ViewFilter = { ...NO_FILTER };
let format: FormatId | null = null;
/** The export of the view: prepared when the preview shows or an action needs it; the file only for an action. */
let current: { prepared: Prepared; rendered: Rendered | null } | null = null;
/** The preview is on the screen (or near it). Off the screen, a live update does not render the export. */
let previewShown = false;
/** A live update skipped the preview: it renders when it comes into view. */
let previewStale = false;
/** The next preview render is for new caption lines only (see schedulePreview). */
let previewLiveOnly = true;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
let tabStatus: TabStatus | null = null;
/** The bookmarks and notes of the transcript on the screen. */
let annotations: Annotations = { marks: {}, notes: [] };
let annotationsId: string | null = null;
/** False while the bookmarks of the transcript load. Edits wait, so they do not replace the stored ones. */
let annotationsReady = false;
/** A meeting from the library. While it shows, the tab does not replace it. */
let viewingSaved: LibraryEntry | null = null;
/** The time of the copy that Copy or Download took from the page (see refreshForExport). */
let freshCapturedAt: string | null = null;
let projects: Project[] = [];
let libraryIndex: LibraryEntry[] = [];
/** The project filter of Saved meetings: "all", "none", or a project id. */
let libraryFilter = 'all';
let aiReady = false;

// --- Elements ---------------------------------------------------------------

const title = el('h1', { text: 'Recap Export' });
const stats = el('p', { class: 'quiet', text: 'No transcript yet.' });
const warnings = el('div', { class: 'warn', hidden: true });
const captureButton = el('button', { class: 'primary', text: 'Capture transcript' });
const searchPageButton = el('button', { text: 'Search this page', hidden: true, title: 'Look for a transcript without the usual page markers' });
const importButton = el('button', { text: 'Import file', title: 'Open a .vtt or .json transcript file' });
const newMeetingButton = el('button', {
  text: 'New meeting',
  title: 'Save the meeting of this tab and start empty for the next one',
});
const screenshotButton = el('button', {
  text: 'Screenshot',
  title: 'Take a screenshot of the content that someone shares in the meeting (Alt+Shift+S). It goes into the transcript at its time.',
});
const fileInput = el('input', { type: 'file', hidden: true, attrs: { accept: '.vtt,.json,text/vtt,application/json' } });
const stopButton = el('button', { text: 'Stop', hidden: true });
const progressFill = el('div');
const progressBar = el('div', { class: 'bar', hidden: true }, [progressFill]);
const status = el('div', { class: 'status', attrs: { role: 'status', 'aria-live': 'polite' } });

const formatSelect = el('select', { attrs: { 'aria-label': 'Export format' } });
const timestampsCheck = el('input', { type: 'checkbox' });
const headerCheck = el('input', { type: 'checkbox' });
const participantsCheck = el('input', { type: 'checkbox' });
const participantsList = el('ul', { class: 'participants' });
const participantsHint = el('p', { class: 'quiet small' });
const participantsTitle = el('summary', { text: 'Participants' });
const participantsSection = el('details', { class: 'participants-section', hidden: true }, [participantsTitle, participantsHint, participantsList]);
const screenshotsCheck = el('input', { type: 'checkbox' });
const meetingNotesCheck = el('input', { type: 'checkbox' });
const mergeCheck = el('input', { type: 'checkbox' });
const emailCheck = el('input', { type: 'checkbox' });
const phoneCheck = el('input', { type: 'checkbox' });
const anonymizeCheck = el('input', { type: 'checkbox' });

const speakersBody = el('tbody');
const fromInput = el('input', { type: 'text', placeholder: 'From 0:00', attrs: { 'aria-label': 'From time' } });
const toInput = el('input', { type: 'text', placeholder: 'To 1:00:00', attrs: { 'aria-label': 'To time' } });
const searchInput = el('input', { type: 'text', placeholder: 'Show only lines that contain…', attrs: { 'aria-label': 'Search' } });

const preview = el('pre', { class: 'preview', attrs: { tabindex: '0', 'aria-label': 'Preview' } });
const counts = el('p', { class: 'quiet small' });
const copyButton = el('button', { text: 'Copy' });
const downloadButton = el('button', { class: 'primary', text: 'Download' });
const notice = el('div', { class: 'warn', hidden: true });
const diagnostics = el('pre', { class: 'preview' });
const conversation = new ConversationView({
  onMark: (key, kind) => void changeAnnotations((current) => setMark(current, key, kind)),
  onAddNote: (text) =>
    void changeAnnotations((current) => ({
      ...current,
      notes: [...current.notes, { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, atMs: noteTime(), text }].slice(-MAX_NOTES),
    })),
  onDeleteNote: (id) => void changeAnnotations((current) => ({ ...current, notes: current.notes.filter((note) => note.id !== id) })),
  onAsk: (action, line, question) => void askAboutLine(action, line, question),
  onQuote: (line) => void quoteLine(line),
});
const aiNotice = el('div', { class: 'warn', hidden: true });
const chat = new ChatView({
  context: () => askContext(),
  questions: () => (policy.aiDisabled ? [] : quickQuestions(policy.quickQuestions, settings.quickQuestions, currentProject()?.questions)),
  confirmSend: () => confirmAiNotice(),
  revealLine: (key) => {
    conversationSection.open = true;
    if (!conversation.reveal(key)) setStatus('That line is not in this transcript any more.', 'error');
  },
  copy: (text) => copyText(text),
});
const aiTitle = el('strong', { text: 'Ask AI' });
const screenshotsView = new ScreenshotsView({
  revealAt: (offsetMs) => {
    // The first line at or after the screenshot.
    const segment = model?.segments.find((item) => item.startMs !== null && item.startMs >= offsetMs) ?? model?.segments.at(-1);
    if (!segment) return;
    conversationSection.open = true;
    if (!conversation.reveal(segmentKey(segment))) setStatus('That line is not in this transcript any more.', 'error');
  },
  remove: async (id) => {
    await send({ type: 'screenshot-delete', ids: [id] });
    setStatus('The screenshot is deleted.', 'good');
  },
  setAuto: (on) => {
    void persist({ autoScreenshots: on });
    setStatus(on ? 'Automatic screenshots are on: a screenshot when someone starts to share, and each time the content changes.' : 'Automatic screenshots are off.', 'good');
  },
});
const aiSection = el('details', { class: 'ai', attrs: { open: '' } }, [el('summary', {}, [aiTitle]), aiNotice, chat.element]);

// --- Meeting notes ---------------------------------------------------------------

const notesTitle = el('summary', { text: 'Meeting notes' });
const notesHint = el('p', { class: 'quiet small' });
const notesBody = el('div', { class: 'meeting-notes' });
const notesTemplateSelect = el('select', { attrs: { 'aria-label': 'Template of the meeting notes' } });
for (const template of NOTES_TEMPLATES) notesTemplateSelect.append(el('option', { value: template.id, text: template.label }));
const writeNotesButton = el('button', { class: 'primary', text: 'Write notes' });
const copyNotesButton = el('button', { text: 'Copy' });
const editNotesButton = el('button', { text: 'Edit' });
const notesEditor = el('textarea', { hidden: true, attrs: { 'aria-label': 'Meeting notes', rows: '14', maxlength: String(MAX_MEETING_NOTES) } });
const saveNotesButton = el('button', { class: 'primary', text: 'Save', hidden: true });
const cancelNotesButton = el('button', { text: 'Cancel', hidden: true });
const deleteNotesButton = confirmButton('Delete', 'Delete now', () => void changeAnnotations(({ summary: _summary, ...rest }) => rest));
const notesSection = el('details', { class: 'notes-section', hidden: true }, [
  notesTitle,
  notesHint,
  notesBody,
  notesEditor,
  el('div', { class: 'row' }, [notesTemplateSelect, writeNotesButton, copyNotesButton, editNotesButton, saveNotesButton, cancelNotesButton, deleteNotesButton]),
]);
let notesShown = '';

/** The meeting notes of the transcript that shows, from its annotations. */
function renderMeetingNotes(): void {
  const summary = annotationsReady && model ? annotations.summary : undefined;
  notesSection.hidden = !model || (policy.aiDisabled && !summary);
  notesTitle.textContent = summary ? `Meeting notes (${notesTemplate(summary.template).label})` : 'Meeting notes';
  for (const button of [copyNotesButton, editNotesButton, deleteNotesButton]) button.hidden = !summary || !notesEditor.hidden;
  writeNotesButton.textContent = summary ? 'Write again' : 'Write notes';
  writeNotesButton.disabled = !aiReady || policy.aiDisabled;
  notesTemplateSelect.disabled = writeNotesButton.disabled;
  if (summary) {
    const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(summary.createdAt));
    notesHint.textContent = `${summary.model === 'edited' ? 'Edited by you' : `Written by ${summary.model}`} on ${when}. They go at the top of the exports.`;
  } else {
    notesHint.textContent = aiReady
      ? 'Ask AI writes notes from a template: a summary, the decisions, the action items with owners, and more. They are saved with the meeting and go at the top of the exports.'
      : 'Turn on Ask AI and add a key to write notes from a template. They are saved with the meeting and go at the top of the exports.';
  }
  const key = summary ? `${summary.createdAt}|${summary.text}` : '';
  if (key === notesShown) return;
  notesShown = key;
  clear(notesBody);
  if (!summary) return;
  let list: HTMLUListElement | null = null;
  for (const block of notesBlocks(summary.text)) {
    if (block.kind === 'item') {
      if (!list) {
        list = el('ul');
        notesBody.append(list);
      }
      list.append(el('li', { text: block.text }));
      continue;
    }
    list = null;
    notesBody.append(el(block.kind === 'heading' ? 'h4' : 'p', { text: block.text }));
  }
}

/** Ask AI writes the notes from the selected template; the answer is saved with the meeting. */
async function writeMeetingNotes(): Promise<void> {
  if (!model) return;
  const template = notesTemplate(notesTemplateSelect.value);
  if (settings.notesTemplate !== template.id) void persist({ notesTemplate: template.id });
  const id = transcriptId(model);
  aiSection.open = true;
  writeNotesButton.disabled = true;
  const answer = await chat.ask(notesPrompt(template), `Meeting notes: ${template.label}`);
  renderMeetingNotes();
  if (!answer) return;
  const text = answerText(answer).trim();
  if (!model || transcriptId(model) !== id) {
    setStatus('The notes were not saved: another meeting shows now. They are in the chat of that meeting.', 'error');
    return;
  }
  if (!text) return;
  await changeAnnotations((current) => ({ ...current, summary: { text, template: template.id, model: answer.model, createdAt: Date.now() } }));
  notesSection.open = true;
  setStatus('The meeting notes are saved with the meeting.', 'good');
}

function editMeetingNotes(editing: boolean): void {
  notesEditor.hidden = !editing;
  notesBody.hidden = editing;
  saveNotesButton.hidden = !editing;
  cancelNotesButton.hidden = !editing;
  if (editing) {
    notesEditor.value = annotations.summary?.text ?? '';
    notesEditor.focus();
  }
  renderMeetingNotes();
}

writeNotesButton.addEventListener('click', () => void writeMeetingNotes());
copyNotesButton.addEventListener('click', () => {
  const text = annotations.summary?.text;
  if (!text) return;
  void copyText(notesPlainText(text).join('\n')).then((ok) => setStatus(ok ? 'Copied the meeting notes.' : 'The browser refused the copy.', ok ? 'good' : 'error'));
});
editNotesButton.addEventListener('click', () => editMeetingNotes(true));
cancelNotesButton.addEventListener('click', () => editMeetingNotes(false));
saveNotesButton.addEventListener('click', () => {
  const text = notesEditor.value.trim();
  void changeAnnotations(({ summary, ...rest }) =>
    text ? { ...rest, summary: { text, template: summary?.template ?? 'standard', model: 'edited', createdAt: Date.now() } } : rest,
  ).then(() => editMeetingNotes(false));
});
const projectFilter = el('select', { attrs: { 'aria-label': 'Show the meetings of' } });
const activeProjectSelect = el('select', { attrs: { 'aria-label': 'New meetings go to' } });
const savedBanner = el('div', { class: 'box saved-banner', hidden: true });
const saveLibraryButton = el('button', { text: 'Save to library', hidden: true, title: 'Keep this transcript in Saved meetings on this computer' });
const libraryList = el('div', { class: 'stack library' });
const libraryNote = el('p', { class: 'quiet small' });
const librarySearch = el('input', {
  type: 'search',
  placeholder: 'Search all saved meetings',
  attrs: { 'aria-label': 'Search all saved meetings', title: 'Words that must all be in a line (or in its speaker name), or "a phrase in quotes". On this computer only.' },
});
const searchResults = el('div', { class: 'stack search-results', hidden: true, attrs: { 'aria-live': 'polite' } });
const librarySection = el('details', {}, [
  el('summary', { text: 'Saved meetings' }),
  libraryNote,
  el('label', { class: 'stack small' }, ['New meetings go to', activeProjectSelect]),
  el('label', { class: 'stack small' }, ['Show', projectFilter]),
  librarySearch,
  searchResults,
  libraryList,
]);
const liveMark = el('span', { class: 'live', text: '● Live', hidden: true, title: 'New caption lines arrive as people speak' });
const conversationSection = el('details', { attrs: { open: '' } }, [
  el('summary', {}, [el('strong', { text: 'Conversation ' }), liveMark]),
  conversation.element,
]);
let lastLiveUpdate = 0;

function check(input: HTMLInputElement, label: string): HTMLElement {
  return el('label', { class: 'check' }, [input, label]);
}

function setStatus(text: string, kind: 'info' | 'good' | 'error' = 'info'): void {
  status.textContent = text;
  status.className = kind === 'info' ? 'status' : `status ${kind}`;
}

// --- Rendering --------------------------------------------------------------

function renderFormats(): void {
  const allowed = allowedFormats(policy);
  clear(formatSelect);
  for (const exporter of EXPORTERS) {
    if (!allowed.includes(exporter.id)) continue;
    formatSelect.append(el('option', { value: exporter.id, text: exporter.label }));
  }
  format = resolveFormat(format ?? settings.defaultFormat, policy);
  if (format) formatSelect.value = format;
}

function renderControls(): void {
  renderFormats();
  timestampsCheck.checked = settings.timestamps;
  headerCheck.checked = settings.header;
  participantsCheck.checked = settings.participants;
  participantsCheck.disabled = policy.participantsDisabled;
  notesTemplateSelect.value = notesTemplate(settings.notesTemplate).id;
  meetingNotesCheck.checked = settings.meetingNotes;
  screenshotsCheck.checked = settings.screenshots;
  screenshotsCheck.disabled = policy.screenshotsDisabled;
  screenshotButton.hidden = policy.screenshotsDisabled;
  screenshotsView.setAuto(settings.autoScreenshots, policy.screenshotsDisabled);
  mergeCheck.checked = settings.merge;
  emailCheck.checked = settings.redactEmail || policy.forceRedaction;
  phoneCheck.checked = settings.redactPhone || policy.forceRedaction;
  emailCheck.disabled = policy.forceRedaction;
  phoneCheck.disabled = policy.forceRedaction;
  anonymizeCheck.checked = settings.anonymize;
  copyButton.hidden = policy.clipboardDisabled;
  const blocked = policy.exportDisabled;
  for (const button of [captureButton, importButton, copyButton, downloadButton]) button.disabled = blocked;
  if (blocked) setStatus('Your organization has disabled transcript export.', 'error');
}

function renderHeader(): void {
  if (!model) {
    title.textContent = 'Recap Export';
    const captions = tabStatus?.state.captions ?? 0;
    stats.textContent = tabStatus?.state.found
      ? 'A transcript panel is open on this tab. Select "Capture transcript".'
      : captions > 0
        ? `Live captions recorded on this tab: ${captions} lines. Select "Capture transcript".`
        : 'Open a meeting recap in Teams and select Transcript, or turn on live captions in a meeting. Then select "Capture transcript".';
    warnings.hidden = true;
    return;
  }
  title.textContent = model.meeting.title;
  const parts = [
    `${model.segments.length} lines`,
    `${model.speakers.length} speakers`,
    formatDuration(model.meeting.durationSec),
    model.capture.method === 'dom'
      ? 'from the page'
      : model.capture.method === 'network'
        ? 'from the network'
        : model.capture.method === 'captions'
          ? 'from live captions'
          : 'from a file',
  ].filter((part) => part);
  stats.textContent = parts.join(' · ');
}

/**
 * Everyone on the call: the people that the page listed (People panel,
 * attendance report) and the speakers. The original names, as in the
 * conversation; the export applies the privacy settings.
 */
function renderParticipants(): void {
  clear(participantsList);
  if (!model || policy.participantsDisabled) {
    participantsSection.hidden = true;
    return;
  }
  const people = listParticipants(model.participants, model.speakers.map((speaker) => speaker.name));
  participantsSection.hidden = people.length === 0;
  participantsTitle.textContent = `Participants (${people.length})`;
  participantsList.append(...people.map((item) => el('li', { text: participantLine(item) })));
  const listed = (model.participants?.length ?? 0) > 0;
  participantsHint.textContent = listed
    ? 'From the People panel or the attendance report of Teams, and the speakers. The export lists them at the top.'
    : model.capture.method === 'dom' || model.capture.method === 'network'
      ? 'Only the speakers. To list everyone with their email addresses, open the Attendance tab of the recap, then capture again.'
      : 'Only the speakers. To list everyone on the call, also the people who do not speak, open People in the Teams meeting once.';
}

function renderWarnings(extra: string[]): void {
  const lines = [...(model?.capture.warnings ?? []), ...extra];
  clear(warnings);
  warnings.hidden = lines.length === 0;
  if (lines.length > 0) warnings.append(el('ul', {}, lines.map((line) => el('li', { text: line }))));
}

function renderSpeakers(): void {
  clear(speakersBody);
  if (!model) return;
  for (const entry of speakerStats(model)) {
    const included = filter.speakers === null || filter.speakers.includes(entry.id);
    const include = el('input', {
      type: 'checkbox',
      checked: included,
      attrs: { 'aria-label': `Include ${entry.name}` },
      on: {
        change: () => {
          const all = (model?.speakers ?? []).map((speaker) => speaker.id);
          const selected = new Set(filter.speakers ?? all);
          if (include.checked) selected.add(entry.id);
          else selected.delete(entry.id);
          filter = { ...filter, speakers: selected.size === all.length ? null : [...selected] };
          schedulePreview();
        },
      },
    });
    const alias = el('input', {
      type: 'text',
      value: settings.aliases[entry.name] ?? '',
      placeholder: 'Rename',
      attrs: { 'aria-label': `New name for ${entry.name}` },
      on: {
        change: () => {
          const aliases = { ...settings.aliases };
          const value = alias.value.trim();
          if (value) aliases[entry.name] = value;
          else delete aliases[entry.name];
          void persist({ aliases });
        },
      },
    });
    speakersBody.append(
      el('tr', {}, [
        el('td', {}, [include]),
        el('td', { text: entry.name }),
        el('td', { class: 'num', text: `${entry.segments} · ${formatShort(entry.talkMs)}` }),
        el('td', {}, [alias]),
      ]),
    );
  }
}

function renderDiagnostics(): void {
  const report = {
    extensionVersion: chrome.runtime.getManifest().version,
    browser: navigator.userAgent,
    tab: tabStatus?.state ?? null,
    capture: model
      ? {
          host: model.meeting.host,
          method: model.capture.method,
          adapter: model.capture.adapter,
          capturedAt: model.capture.capturedAt,
          complete: model.capture.complete,
          lines: model.segments.length,
          speakers: model.speakers.length,
          durationSec: model.meeting.durationSec,
          linesWithoutTime: model.segments.filter((segment) => segment.startMs === null).length,
          warnings: model.capture.warnings,
        }
      : null,
    settings: {
      networkCapture: settings.networkCapture,
      captureCaptions: settings.captureCaptions,
      customSelectors: settings.customSelectors !== null,
    },
    policy: { ...policy, redactionPatterns: policy.redactionPatterns.length, noticeText: policy.noticeText.length > 0 },
  };
  // The report has no transcript text and no speaker names.
  diagnostics.textContent = JSON.stringify(report, null, 2);
}

/**
 * Updates the view after a change of the transcript, the settings, the
 * filter, or the bookmarks. New caption lines arrive each second in a
 * meeting: for them, the export is prepared only when the preview is on the
 * screen, because preparing a long meeting each second was most of the work
 * of the panel. Any other change renders the preview at once.
 */
function renderPreview(liveOnly = false): void {
  current = null;
  renderMeetingNotes();
  // The conversation has its own search, so the export filter does not apply to it.
  const view = model ? prepare(model, settings, policy) : null;
  conversation.update(view?.transcript ?? null, conversationExtras());
  const extra: string[] = [];
  if (view && view.invalidPatterns.length > 0) {
    extra.push(`These redaction patterns are not valid and were not used: ${view.invalidPatterns.join(', ')}`);
  }
  renderWarnings(extra);
  renderDiagnostics();
  if (!model || !format) {
    preview.textContent = '';
    counts.textContent = '';
    return;
  }
  previewStale = liveOnly && !previewShown;
  if (!previewStale) renderExportPreview();
}

/** The prepared export of the view (with the filter and the bookmarks), made when it is needed. */
function exportNow(): { prepared: Prepared; rendered: Rendered | null } | null {
  if (!model || !format) return null;
  current ??= { prepared: prepare(model, settings, policy, filter, annotations), rendered: null };
  return current;
}

/** The file of the export. Word is made only here, for Download, not for the preview. */
function renderedNow(): { prepared: Prepared; rendered: Rendered } | null {
  const now = exportNow();
  if (!now || !format) return null;
  now.rendered ??= renderExport(now.prepared.transcript, format, settings);
  return { prepared: now.prepared, rendered: now.rendered };
}

function renderExportPreview(): void {
  const now = exportNow();
  if (!now || !format || !model) return;
  const exporter = getExporter(format);
  // A text format shows the export itself (Copy takes the same text); Word and Web page show plain text.
  const textual = !exporter.binary && format !== 'html';
  const text = textual ? (renderedNow()!.rendered.data as string) : renderText(now.prepared.transcript, exportOptions(settings));
  preview.textContent =
    text.length > PREVIEW_LIMIT
      ? `${text.slice(0, PREVIEW_LIMIT)}\n\n\u2026 The preview stops here. The export has all the text.`
      : text;
  const shown = now.prepared.transcript.segments.length;
  const parts = [`${shown} of ${model.segments.length} lines`, buildFilename(settings.filenameTemplate, now.prepared.transcript, format)];
  if (now.prepared.redactions > 0) parts.push(`${now.prepared.redactions} redactions`);
  if (exporter.binary) parts.push('the preview shows plain text');
  counts.textContent = parts.join(' \u00b7 ');
  copyButton.disabled = exporter.binary || policy.exportDisabled;
}

new IntersectionObserver(
  (entries) => {
    previewShown = entries.some((entry) => entry.isIntersecting);
    if (previewShown && previewStale) {
      previewStale = false;
      renderExportPreview();
    }
  },
  // A little before it comes into view, so that the text is there when it does.
  { rootMargin: '300px 0px' },
).observe(preview);

function conversationExtras(): { annotations: Annotations; keywords: string[] } {
  conversation.setNoteHint(noteTime() === null ? 'Add a note' : 'Add a note at this time');
  return { annotations, keywords: settings.alertKeywords };
}

// --- Bookmarks and notes ---------------------------------------------------------

function setMark(current: Annotations, key: string, kind: MarkKind | null): Annotations {
  const marks = { ...current.marks };
  if (kind) marks[key] = kind;
  else delete marks[key];
  return { ...current, marks };
}

/** The time of a new note: now, in a live recording; no time, in a finished transcript. */
function noteTime(): number | null {
  if (!model || viewingSaved || model.capture.method !== 'captions' || !model.meeting.start) return null;
  const at = Date.now() - Date.parse(model.meeting.start);
  return Number.isFinite(at) && at >= 0 && at < 24 * 3_600_000 ? at : null;
}

async function changeAnnotations(change: (current: Annotations) => Annotations): Promise<void> {
  if (!model) return;
  const id = transcriptId(model);
  if (id !== annotationsId || !annotationsReady) {
    setStatus('The bookmarks are still loading. Try again.', 'error');
    return;
  }
  annotations = change(annotations);
  schedulePreview();
  await saveAnnotations(id, annotations);
}

/** Loads the bookmarks and notes when a different transcript shows. */
async function syncAnnotations(): Promise<void> {
  const id = model ? transcriptId(model) : null;
  if (id === annotationsId) return;
  annotationsId = id;
  annotations = { marks: {}, notes: [] };
  annotationsReady = id === null;
  if (id === null) return;
  const loaded = await loadAnnotations(id);
  if (annotationsId !== id) return;
  annotations = loaded;
  annotationsReady = true;
  schedulePreview();
}

// --- Saved meetings --------------------------------------------------------------

function entryLabel(entry: LibraryEntry): string {
  const when = entry.start ? new Date(entry.start) : new Date(entry.savedAt);
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(when);
  const parts = [date, `${entry.lines} lines`];
  const duration = formatDuration(entry.durationSec);
  if (duration) parts.push(duration);
  if (!entry.ended && entry.method === 'captions') parts.push('recording');
  return parts.join(' \u00b7 ');
}

/** A delete button that asks for a second click. */
function confirmButton(label: string, confirmLabel: string, action: () => void): HTMLButtonElement {
  let armed: ReturnType<typeof setTimeout> | undefined;
  const button = el('button', { text: label });
  button.addEventListener('click', () => {
    if (armed === undefined) {
      button.textContent = confirmLabel;
      button.classList.add('danger');
      armed = setTimeout(() => {
        armed = undefined;
        button.textContent = label;
        button.classList.remove('danger');
      }, 4000);
      return;
    }
    clearTimeout(armed);
    armed = undefined;
    action();
  });
  return button;
}

function projectName(id: string | null | undefined): string | null {
  return id ? (projects.find((project) => project.id === id)?.name ?? null) : null;
}

function fillProjectSelect(select: HTMLSelectElement, options: Array<{ value: string; text: string }>, value: string): void {
  clear(select);
  for (const option of options) select.append(el('option', { value: option.value, text: option.text }));
  select.value = options.some((option) => option.value === value) ? value : (options[0]?.value ?? '');
}

async function renderLibrary(): Promise<void> {
  const [entries, loadedProjects] = await Promise.all([loadIndex(), loadProjects()]);
  libraryIndex = entries;
  projects = loadedProjects;
  // The project's quick questions follow its edits in Options and a move to another project.
  chat.renderQuick();
  clear(libraryList);
  const on = libraryOn(settings, policy);
  libraryNote.textContent = on
    ? 'Caption recordings are saved on this computer as the meeting goes. Saving never sends them anywhere.' +
      (settings.libraryDays > 0 || policy.libraryMaxDays > 0 ? ' Old meetings are deleted after the time set in Options.' : '')
    : 'Saving meetings is off. Turn it on in Options.';

  // Projects: each Chrome profile has its own list, so each client can have its own profile.
  const projectOptions = projects.map((project) => ({ value: project.id, text: project.name }));
  fillProjectSelect(activeProjectSelect, [{ value: '', text: 'No project' }, ...projectOptions], settings.activeProjectId);
  if (libraryFilter !== 'all' && libraryFilter !== 'none' && !projects.some((project) => project.id === libraryFilter)) libraryFilter = 'all';
  fillProjectSelect(
    projectFilter,
    [{ value: 'all', text: `All meetings (${entries.length})` }, { value: 'none', text: 'No project' }, ...projectOptions.map((option) => ({ ...option, text: `Project: ${option.text}` }))],
    libraryFilter,
  );
  activeProjectSelect.parentElement!.hidden = projects.length === 0;
  projectFilter.parentElement!.hidden = projects.length === 0;

  const summary = librarySection.querySelector('summary');
  if (summary) summary.textContent = entries.length > 0 ? `Saved meetings (${entries.length})` : 'Saved meetings';
  const shown = entriesOf(entries, libraryFilter);
  librarySearch.hidden = entries.length === 0;
  if (librarySearch.value.trim()) void runLibrarySearch();
  if (shown.length === 0) {
    libraryList.append(el('p', { class: 'quiet small', text: entries.length === 0 ? 'No saved meetings.' : 'No saved meetings in this project.' }));
    if (entries.length === 0) return;
  }
  for (const entry of shown) {
    const name = projectName(entry.projectId);
    const move = el('select', { attrs: { 'aria-label': `Project of ${entry.title}` } });
    fillProjectSelect(move, [{ value: '', text: 'No project' }, ...projectOptions], entry.projectId ?? '');
    move.addEventListener('change', () => void moveToProject([entry.id], move.value || null));
    libraryList.append(
      el('div', { class: 'saved' + (viewingSaved?.id === entry.id ? ' current' : '') }, [
        el('div', { class: 'saved-text' }, [
          el('strong', { text: entry.title }),
          el('div', { class: 'quiet small', text: entryLabel(entry) + (name && libraryFilter === 'all' ? ` \u00b7 ${name}` : '') }),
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
    const all = libraryFilter === 'all';
    libraryList.append(
      el('div', { class: 'row' }, [
        confirmButton(all ? 'Delete all saved meetings' : 'Delete the meetings shown', 'Select again to delete them', () =>
          void deleteSaved(shown.map((entry) => entry.id)),
        ),
      ]),
    );
  }
  void refreshAi();
}

async function moveToProject(ids: string[], projectId: string | null): Promise<void> {
  await send({ type: 'library-move', ids, projectId });
  const name = projectName(projectId);
  setStatus(name ? `Moved to the project ${name}.` : 'Moved out of its project.', 'good');
}

// --- Search all saved meetings ------------------------------------------------------

/** The saved transcripts and notes that the search read, by id, until the meeting is saved again. */
const searchCache = new Map<string, { savedAt: number; source: SearchSource }>();
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let searchToken = 0;

async function searchSources(entries: LibraryEntry[]): Promise<SearchSource[]> {
  // A deleted meeting leaves the cache, so its text does not stay in memory.
  const kept = new Set(libraryIndex.map((entry) => entry.id));
  for (const id of searchCache.keys()) if (!kept.has(id)) searchCache.delete(id);
  const missing = entries.filter((entry) => searchCache.get(entry.id)?.savedAt !== entry.savedAt);
  if (missing.length > 0) {
    const stored = await chrome.storage.local.get(missing.flatMap((entry) => [libraryItemKey(entry.id), annotationsKey(entry.id)]));
    for (const entry of missing) {
      const item: unknown = stored[libraryItemKey(entry.id)];
      if (!isTranscript(item)) continue;
      const notes = sanitizeAnnotations(stored[annotationsKey(entry.id)]);
      searchCache.set(entry.id, { savedAt: entry.savedAt, source: { entry, transcript: item, annotations: notes } });
    }
  }
  return entries.flatMap((entry) => {
    const cached = searchCache.get(entry.id);
    return cached ? [{ ...cached.source, entry }] : [];
  });
}

async function runLibrarySearch(): Promise<void> {
  const query = librarySearch.value.trim();
  const token = ++searchToken;
  libraryList.hidden = query.length > 0;
  if (!query) {
    searchResults.hidden = true;
    clear(searchResults);
    return;
  }
  const shown = entriesOf(libraryIndex, libraryFilter);
  const results = searchLibrary(await searchSources(shown), query);
  if (token !== searchToken) return;
  clear(searchResults);
  searchResults.hidden = false;
  const total = results.reduce((sum, result) => sum + result.total, 0);
  searchResults.append(
    el('p', {
      class: 'quiet small',
      text:
        results.length === 0
          ? `Nothing found in ${shown.length} saved ${shown.length === 1 ? 'meeting' : 'meetings'}.`
          : `${total} ${total === 1 ? 'match' : 'matches'} in ${results.length} ${results.length === 1 ? 'meeting' : 'meetings'}${results.length >= MAX_MEETINGS ? ' (the first 50)' : ''}.`,
    }),
  );
  for (const result of results) {
    const hits = result.hits.map((hit) => {
      const where = hit.kind === 'meeting-notes' ? 'Meeting notes' : hit.kind === 'note' ? 'Your note' : hit.speaker ?? '';
      const time = hit.startMs === null ? '' : `${formatShort(hit.startMs)} `;
      const text = el(
        'span',
        {},
        markedParts(hit.text, hit.ranges).map((part) => (part.mark ? el('mark', { text: part.text }) : part.text)),
      );
      return el(
        'button',
        { class: 'hit', title: 'Open the meeting at this place', on: { click: () => void openSearchHit(result.entry, hit) } },
        [el('span', { class: 'quiet small', text: `${time}${where}` }), text],
      );
    });
    const more = result.total > result.hits.length ? [el('p', { class: 'quiet small', text: `${result.total - result.hits.length} more in this meeting.` })] : [];
    searchResults.append(
      el('div', { class: 'saved search-result' }, [
        el('div', { class: 'saved-text' }, [el('strong', { text: result.entry.title }), el('div', { class: 'quiet small', text: entryLabel(result.entry) })]),
        ...hits,
        ...more,
      ]),
    );
  }
}

async function openSearchHit(entry: LibraryEntry, hit: SearchHit): Promise<void> {
  await openSaved(entry);
  if (hit.kind === 'meeting-notes') {
    notesSection.open = true;
    notesSection.scrollIntoView({ block: 'start' });
  } else if (hit.key && !conversation.reveal(hit.key)) {
    setStatus('That line is not in this meeting any more.', 'error');
  }
}

librarySearch.addEventListener('input', () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void runLibrarySearch(), 250);
});

async function openSaved(entry: LibraryEntry): Promise<void> {
  const item = await loadItem(entry.id);
  if (!item) {
    setStatus('This saved meeting cannot be read. Delete it.', 'error');
    return;
  }
  viewingSaved = entry;
  setModel(item);
  renderLiveMark();
  setStatus(`Opened the saved meeting "${entry.title}".`, 'good');
  conversationSection.open = true;
  conversationSection.scrollIntoView({ block: 'start' });
}

async function deleteSaved(ids: string[]): Promise<void> {
  await send({ type: 'library-delete', ids });
  if (viewingSaved && ids.includes(viewingSaved.id)) await backToTab();
  setStatus(ids.length === 1 ? 'The saved meeting is deleted.' : `${ids.length} saved meetings are deleted.`, 'good');
}

async function backToTab(): Promise<void> {
  viewingSaved = null;
  await refreshFromTab();
}

function renderSavedBanner(): void {
  clear(savedBanner);
  savedBanner.hidden = viewingSaved === null;
  if (viewingSaved) {
    savedBanner.append(
      el('span', { text: 'A saved meeting. ' }),
      el('button', { text: 'Back to this tab', on: { click: () => void backToTab() } }),
    );
  }
  const canSave = model !== null && model.capture.method !== 'captions' && viewingSaved === null && libraryOn(settings, policy);
  saveLibraryButton.hidden = !canSave;
}

async function saveCurrentToLibrary(): Promise<void> {
  if (!model) return;
  const response = await send<{ ok: boolean }>({ type: 'library-save', model, ended: true });
  setStatus(response?.ok ? 'Saved to Saved meetings.' : 'The transcript was not saved. Check Options.', response?.ok ? 'good' : 'error');
}

// --- Ask AI ------------------------------------------------------------------

/** The project of the meeting that shows: its saved project, or the active project for a new recording. */
function currentProject(): Project | null {
  if (!model) return null;
  const id = transcriptId(model);
  const entry = libraryIndex.find((item) => item.id === id);
  const projectId = entry ? entry.projectId : viewingSaved ? null : settings.activeProjectId;
  return projects.find((project) => project.id === projectId) ?? null;
}

function askContext(): AskContext | null {
  if (!model || !aiReady) return null;
  const id = transcriptId(model);
  const ready = annotationsReady && annotationsId === id;
  const prepared = prepare(model, settings, policy, NO_FILTER, ready ? annotations : undefined);
  return {
    id,
    transcript: prepared.transcript,
    project: currentProject(),
    provider: settings.aiProvider,
    model: aiModelOf(settings),
    effort: settings.aiEffort,
    webSearch: aiWebSearchOn(settings, policy),
    keep: libraryOn(settings, policy),
  };
}

const openOptions = { label: 'Open Options', run: () => void chrome.runtime.openOptionsPage() };

async function aiAvailability(): Promise<Availability> {
  const info = PROVIDERS[settings.aiProvider];
  if (policy.aiDisabled || policy.exportDisabled) return { ready: false, message: 'Your organization turned off Ask AI.' };
  if (!providerAllowed(policy, settings.aiProvider)) {
    return { ready: false, message: `Your organization does not permit ${info.name}. Select another provider in Options > Ask AI.`, action: openOptions };
  }
  if (!settings.aiEnabled) {
    return {
      ready: false,
      message: 'Ask AI is off. With it on, you can ask Claude or ChatGPT about the meeting with your own API key. Turn it on in Options.',
      action: openOptions,
    };
  }
  if (!(await loadKey(settings.aiProvider))) return { ready: false, message: `Add your ${info.company} API key in Options > Ask AI.`, action: openOptions };
  if (!model) return { ready: false, message: 'Open a meeting, a saved meeting, or a transcript to ask about it.' };
  return { ready: true };
}

let aiCheck = 0;
async function refreshAi(): Promise<void> {
  const token = ++aiCheck;
  const availability = await aiAvailability();
  if (token !== aiCheck) return;
  aiReady = availability.ready;
  if (aiReady) preloadProvider(settings.aiProvider);
  aiTitle.textContent = settings.aiEnabled ? `Ask ${PROVIDERS[settings.aiProvider].name}` : 'Ask AI';
  chat.setAvailability(availability);
  chat.renderQuick();
  renderMeetingNotes();
  aiSection.hidden = policy.aiDisabled;
  conversation.setAsk(aiOn(settings, policy), availability.ready ? '' : availability.message);
}

/** Shows the Ask AI notice one time (again after a change of provider). Resolves true when the user accepts it. */
function confirmAiNotice(): Promise<boolean> {
  if (settings.aiNoticeAccepted) return Promise.resolve(true);
  aiSection.open = true;
  return new Promise((resolve) => {
    clear(aiNotice);
    const done = (accepted: boolean): void => {
      aiNotice.hidden = true;
      if (accepted) void saveSettings({ aiNoticeAccepted: true }).then((next) => (settings = next));
      resolve(accepted);
    };
    const info = PROVIDERS[settings.aiProvider];
    aiNotice.append(
      el('p', {
        text:
          `Ask ${info.name} sends the text of this meeting, your bookmarks and notes, and your question to the ${info.name} API of ${info.company}, with your API key. ` +
          'The privacy settings below apply first: hidden names and removed email addresses and phone numbers are not sent. ' +
          `Web searches for "research", "verify", and "cite" go through ${info.company}. Make sure that the people in the meeting and your organization permit this.`,
      }),
      el('div', { class: 'row' }, [
        el('button', { class: 'primary', text: 'Send', on: { click: () => done(true) } }),
        el('button', { text: 'Cancel', on: { click: () => done(false) } }),
      ]),
    );
    aiNotice.hidden = false;
    aiNotice.scrollIntoView({ block: 'nearest' });
  });
}

async function askAboutLine(action: LineAction, line: LineRef, question?: string): Promise<void> {
  const short = line.quote.length > 80 ? `${line.quote.slice(0, 77)}...` : line.quote;
  const label = LINE_ACTIONS.find((item) => item.id === action)?.label ?? 'Ask';
  const prompt = action === 'ask' ? `${linePrompt('ask', line)}${question ?? ''}` : linePrompt(action, line);
  const shown = action === 'ask' ? `${question ?? ''} (about ${line.time}: \u201c${short}\u201d)` : `${label} ${line.time}: \u201c${short}\u201d`;
  aiSection.open = true;
  aiSection.scrollIntoView({ block: 'start' });
  await chat.ask(prompt, shown);
}

async function quoteLine(line: LineRef): Promise<void> {
  if (!model) return;
  const ok = await copyText(formatQuote(line, model));
  setStatus(ok ? 'Copied the quote.' : 'The browser refused the copy.', ok ? 'good' : 'error');
}

/** liveOnly: the change is new caption lines. Another change waiting in the same render makes it a full one. */
function schedulePreview(liveOnly = false): void {
  previewLiveOnly &&= liveOnly;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    const live = previewLiveOnly;
    previewLiveOnly = true;
    renderPreview(live);
  }, 120);
}

function renderScreenshots(): void {
  screenshotsView.element.hidden = policy.screenshotsDisabled || (!model?.screenshots?.length && tabId === null);
  void screenshotsView.update(policy.screenshotsDisabled ? null : model);
}

function renderAll(): void {
  renderControls();
  renderSavedBanner();
  renderHeader();
  renderParticipants();
  renderScreenshots();
  renderSpeakers();
  renderPreview();
}

// --- Actions ----------------------------------------------------------------

async function persist(patch: Partial<Settings>): Promise<void> {
  settings = await saveSettings(patch);
  schedulePreview();
}

function setModel(next: Transcript | null): void {
  model = next;
  filter = { ...NO_FILTER };
  fromInput.value = '';
  toInput.value = '';
  searchInput.value = '';
  renderAll();
  void syncAnnotations();
  void renderLibrary();
  void chat.setMeeting(next ? transcriptId(next) : null);
  void refreshAi();
}

function speakerKey(transcript: Transcript | null): string {
  return JSON.stringify(transcript?.speakers ?? []);
}

/**
 * New caption lines of the same meeting. The filters, the speaker table, and
 * the scroll position stay, so a user can type an alias while people speak.
 */
function updateLive(next: Transcript): void {
  const speakersChanged = speakerKey(model) !== speakerKey(next);
  // New people change the header of the export: that renders it. New lines alone wait for the preview to show.
  const peopleChanged = speakersChanged || JSON.stringify(model?.participants ?? []) !== JSON.stringify(next.participants ?? []);
  model = next;
  void syncAnnotations();
  lastLiveUpdate = Date.now();
  renderLiveMark();
  renderHeader();
  renderParticipants();
  renderScreenshots();
  if (speakersChanged) renderSpeakers();
  schedulePreview(!peopleChanged);
}

function renderLiveMark(): void {
  liveMark.hidden = !(viewingSaved === null && model?.capture.method === 'captions' && Date.now() - lastLiveUpdate < LIVE_WINDOW_MS);
}

async function refreshFromTab(live = false): Promise<void> {
  // A saved meeting stays until the user goes back to the tab.
  if (viewingSaved) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const nextTab = tab?.id ?? null;
  const sameTab = nextTab === tabId;
  tabId = nextTab;
  if (tabId === null) return;
  tabStatus = (await send<TabStatus>({ type: 'tab-status', tabId })) ?? null;
  const stored = await send<Transcript | null>({ type: 'get-model', tabId });
  // The user opened a saved meeting while this read ran.
  if (viewingSaved) return;
  const next = stored && isTranscript(stored) ? stored : null;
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
    if (live) lastLiveUpdate = Date.now();
    setModel(next);
    renderLiveMark();
  }
}

function setBusy(busy: boolean): void {
  captureButton.disabled = busy || policy.exportDisabled;
  searchPageButton.disabled = busy;
  stopButton.hidden = !busy;
  progressBar.hidden = !busy;
  if (busy) progressFill.style.width = '0';
}

async function runCapture(force: boolean): Promise<void> {
  if (tabId === null) return;
  setBusy(true);
  setStatus('Reading the transcript…');
  const response = await send<CaptureResponse>({ type: 'capture', tabId, force });
  setBusy(false);
  if (!response) {
    setStatus('The page did not answer. Load the Teams tab again, then try again.', 'error');
    return;
  }
  if (!response.ok) {
    setStatus(response.error, 'error');
    searchPageButton.hidden = false;
    return;
  }
  searchPageButton.hidden = true;
  viewingSaved = null;
  setModel(response.model);
  const { capture } = response.model;
  // The page saves a complete recap capture in Saved meetings (autoSaveRecap in the content script).
  const saved = capture.complete && (capture.method === 'dom' || capture.method === 'network') && libraryOn(settings, policy);
  setStatus(
    capture.complete
      ? `Captured ${response.model.segments.length} lines.${saved ? ' Saved in Saved meetings.' : ''}`
      : 'The capture is not complete, so it is not saved. See the warnings, then capture again or select Save to library.',
    capture.complete ? 'good' : 'error',
  );
}

/**
 * Ends the recording of this tab (it goes to Saved meetings) and clears the
 * view, so the next meeting starts empty. The chat, notes, and bookmarks
 * belong to each meeting, so they start empty too.
 */
async function startNewMeeting(): Promise<void> {
  if (tabId === null) return;
  newMeetingButton.disabled = true;
  const response = await send<NewMeetingResponse>({ type: 'new-meeting', tabId });
  newMeetingButton.disabled = false;
  viewingSaved = null;
  searchPageButton.hidden = true;
  setModel(null);
  setStatus(response ? newMeetingText(response) : 'The page did not answer. Load the Teams tab again, then try again.', response ? 'good' : 'error');
}

async function takeScreenshot(): Promise<void> {
  if (tabId === null) return;
  screenshotButton.disabled = true;
  const response = await send<ScreenshotResponse>({ type: 'screenshot', tabId });
  screenshotButton.disabled = false;
  if (response?.ok) {
    setStatus(`Screenshot ${response.count ?? ''} is saved. It goes into the Word and Web page exports at its time.`.replace('  ', ' '), 'good');
    screenshotsView.element.open = true;
  } else {
    setStatus(response?.error ?? 'No shared content is on the screen of this tab. When someone shares, select Screenshot again.', 'error');
  }
}

async function importFile(file: File): Promise<void> {
  try {
    const text = await file.text();
    const name = file.name.replace(/\.[^.]+$/, '');
    let next: Transcript | null = null;
    if (/^\uFEFF?WEBVTT/.test(text)) {
      const rows = parseVtt(text);
      if (rows.length > 0) next = buildTranscript(rows, { meeting: { title: name, host: 'file' }, method: 'import', adapter: 'vtt-file' });
    } else {
      const parsed: unknown = JSON.parse(text);
      if (isTranscript(parsed)) {
        next = parsed;
      } else {
        const rows = parseStreamJson(parsed);
        if (rows) next = buildTranscript(rows, { meeting: { title: name, host: 'file' }, method: 'import', adapter: 'json-file' });
      }
    }
    if (!next) throw new Error('not a transcript');
    viewingSaved = null;
    setModel(next);
    if (tabId !== null) void send({ type: 'set-model', tabId, model: next });
    setStatus(`Imported ${next.segments.length} lines from ${file.name}.`, 'good');
  } catch {
    setStatus('The file is not a WebVTT transcript or a transcript JSON file.', 'error');
  }
}

/** Shows the access notice one time. Resolves true when the user accepts it. */
function confirmNotice(): Promise<boolean> {
  if (settings.noticeAccepted) return Promise.resolve(true);
  return new Promise((resolve) => {
    clear(notice);
    const done = (accepted: boolean): void => {
      notice.hidden = true;
      if (accepted) void saveSettings({ noticeAccepted: true }).then((next) => (settings = next));
      resolve(accepted);
    };
    notice.append(
      el('p', { text: policy.noticeText || DEFAULT_NOTICE }),
      el('div', { class: 'row' }, [
        el('button', { class: 'primary', text: 'I understand', on: { click: () => done(true) } }),
        el('button', { text: 'Cancel', on: { click: () => done(false) } }),
      ]),
    );
    notice.hidden = false;
    notice.scrollIntoView({ block: 'nearest' });
  });
}

/**
 * The copy in the panel is from the last capture or caption update; the page
 * can have more lines since (a recap that loaded more, a recording that grew).
 * Copy and Download take the transcript again first, as the page control does,
 * and keep the filters of the panel.
 */
async function refreshForExport(): Promise<void> {
  if (viewingSaved || tabId === null || !model || model.capture.method === 'import') return;
  setBusy(true);
  setStatus('Reading the whole transcript from the page…');
  const response = await send<CaptureResponse>({ type: 'capture', tabId, force: false });
  setBusy(false);
  if (!response?.ok || viewingSaved) {
    setStatus('The page did not give the transcript again: the export has the lines in this panel.', 'error');
    return;
  }
  adoptFresh(response.model);
}

/** A new copy of the same view: the filters, the speaker table, and the scroll position stay. */
function adoptFresh(next: Transcript): void {
  const speakersChanged = speakerKey(model) !== speakerKey(next);
  model = next;
  freshCapturedAt = next.capture.capturedAt;
  void syncAnnotations();
  renderHeader();
  renderParticipants();
  renderScreenshots();
  if (speakersChanged) renderSpeakers();
  clearTimeout(previewTimer);
  renderPreview();
}

async function runExport(action: 'copy' | 'download'): Promise<void> {
  if (!model || !format || policy.exportDisabled) return;
  if (!(await confirmNotice())) return;
  await refreshForExport();
  const now = renderedNow();
  if (!now) return;
  const { rendered, prepared } = now;
  if (prepared.transcript.segments.length === 0) {
    setStatus('The filter leaves no lines to export.', 'error');
    return;
  }
  if (action === 'download') {
    // Word and Web page show the screenshots: their images load only for the file.
    const file = imageFormat(rendered.format) && prepared.transcript.screenshots?.length
      ? renderExport(await withShotImages(prepared.transcript), rendered.format, settings)
      : rendered;
    downloadRendered(file);
    setStatus(`Saved ${file.filename}.`, 'good');
    return;
  }
  if (policy.clipboardDisabled || rendered.binary) return;
  const ok = await copyText(rendered.data as string);
  setStatus(
    ok ? `Copied ${prepared.transcript.segments.length} lines as ${getExporter(rendered.format).label}.` : 'The browser refused the copy. Select Copy again, or use Download.',
    ok ? 'good' : 'error',
  );
}

function timeFilter(input: HTMLInputElement): number | null {
  const value = input.value.trim();
  if (!value) return null;
  return parseTimestamp(value)?.ms ?? null;
}

// --- Wiring -----------------------------------------------------------------

captureButton.addEventListener('click', () => void runCapture(false));
searchPageButton.addEventListener('click', () => void runCapture(true));
stopButton.addEventListener('click', () => tabId !== null && void send({ type: 'cancel', tabId }));
importButton.addEventListener('click', () => fileInput.click());
newMeetingButton.addEventListener('click', () => void startNewMeeting());
screenshotButton.addEventListener('click', () => void takeScreenshot());
screenshotsCheck.addEventListener('change', () => void persist({ screenshots: screenshotsCheck.checked }));
meetingNotesCheck.addEventListener('change', () => void persist({ meetingNotes: meetingNotesCheck.checked }));
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void importFile(file);
  fileInput.value = '';
});
formatSelect.addEventListener('change', () => {
  format = formatSelect.value as FormatId;
  void persist({ defaultFormat: format });
});
timestampsCheck.addEventListener('change', () => void persist({ timestamps: timestampsCheck.checked }));
headerCheck.addEventListener('change', () => void persist({ header: headerCheck.checked }));
participantsCheck.addEventListener('change', () => void persist({ participants: participantsCheck.checked }));
mergeCheck.addEventListener('change', () => void persist({ merge: mergeCheck.checked }));
emailCheck.addEventListener('change', () => void persist({ redactEmail: emailCheck.checked }));
phoneCheck.addEventListener('change', () => void persist({ redactPhone: phoneCheck.checked }));
anonymizeCheck.addEventListener('change', () => void persist({ anonymize: anonymizeCheck.checked }));
for (const input of [fromInput, toInput, searchInput]) {
  input.addEventListener('input', () => {
    filter = { ...filter, fromMs: timeFilter(fromInput), toMs: timeFilter(toInput), query: searchInput.value };
    schedulePreview();
  });
}
saveLibraryButton.addEventListener('click', () => void saveCurrentToLibrary());
activeProjectSelect.addEventListener('change', () => {
  void persist({ activeProjectId: activeProjectSelect.value }).then(() => {
    const name = projectName(activeProjectSelect.value);
    setStatus(name ? `New meetings go to the project ${name}.` : 'New meetings go to no project.', 'good');
  });
});
projectFilter.addEventListener('change', () => {
  libraryFilter = projectFilter.value;
  void renderLibrary();
});
copyButton.addEventListener('click', () => void runExport('copy'));
downloadButton.addEventListener('click', () => void runExport('download'));

chrome.runtime.onMessage.addListener((message: { type?: string; tabId?: number; live?: boolean; progress?: CaptureProgress }, sender) => {
  if (message.type === 'model-updated' && message.tabId === tabId) void refreshFromTab(message.live === true);
  if (message.type === 'progress' && message.progress && sender.tab?.id === tabId) {
    const { fraction, rows, expected } = message.progress;
    progressFill.style.width = `${Math.round(fraction * 100)}%`;
    setStatus(`Reading the transcript: ${rows}${expected ? ` of ${expected}` : ''} lines`);
  }
  return false;
});
chrome.tabs.onActivated.addListener(() => void refreshFromTab());
onStoreChanged(() => {
  void Promise.all([loadSettings(), loadPolicy()]).then(([nextSettings, nextPolicy]) => {
    settings = nextSettings;
    policy = nextPolicy;
    renderControls();
    renderSavedBanner();
    schedulePreview();
    void renderLibrary();
    void refreshAi();
  });
});
chrome.storage.onChanged.addListener((changes, area) => {
  // The API keys (local or session storage): Options can add or remove one while the panel is open.
  if (KEY_NAMES.some((name) => name in changes)) void refreshAi();
  if (area !== 'local') return;
  if (LIBRARY_INDEX_KEY in changes || PROJECTS_KEY in changes) void renderLibrary();
  // Bookmarks from a side panel in another window.
  // The new value of the change, not a new read: a read could return an older state.
  const key = annotationsId === null ? null : annotationsKey(annotationsId);
  if (key && key in changes && annotationsReady) {
    const loaded = sanitizeAnnotations(changes[key]?.newValue);
    if (JSON.stringify(loaded) !== JSON.stringify(annotations)) {
      annotations = loaded;
      schedulePreview();
    }
  }
});

const app = document.getElementById('app');
app?.append(
  title,
  stats,
  el('div', { class: 'row' }, [captureButton, searchPageButton, importButton, stopButton, screenshotButton, newMeetingButton, fileInput]),
  progressBar,
  status,
  savedBanner,
  warnings,
  participantsSection,
  notesSection,
  screenshotsView.element,
  conversationSection,
  aiSection,
  librarySection,
  el('h2', { text: 'Format' }),
  el('div', { class: 'stack' }, [
    formatSelect,
    el('div', { class: 'row' }, [check(timestampsCheck, 'Timestamps'), check(headerCheck, 'Header'), check(participantsCheck, 'Participants'), check(meetingNotesCheck, 'Meeting notes'), check(screenshotsCheck, 'Screenshots'), check(mergeCheck, 'Join lines of one speaker')]),
  ]),
  el('h2', { text: 'Filter the export' }),
  el('div', { class: 'stack' }, [el('div', { class: 'row spread' }, [fromInput, toInput]), searchInput]),
  el('h2', { text: 'Speakers' }),
  el('table', { class: 'speakers' }, [speakersBody]),
  el('h2', { text: 'Privacy' }),
  el('div', { class: 'row' }, [check(emailCheck, 'Remove email addresses'), check(phoneCheck, 'Remove phone numbers'), check(anonymizeCheck, 'Hide speaker names')]),
  el('h2', { text: 'Preview' }),
  preview,
  counts,
  notice,
  el('div', { class: 'row' }, [copyButton, downloadButton, saveLibraryButton]),
  el('details', {}, [
    el('summary', { text: 'Diagnostics' }),
    el('p', { class: 'quiet small', text: 'This report has no transcript text and no names. Send it when you report a problem.' }),
    diagnostics,
    el('div', { class: 'row' }, [
      el('button', {
        text: 'Copy diagnostics',
        on: { click: () => void copyText(diagnostics.textContent ?? '').then((ok) => setStatus(ok ? 'Copied the diagnostics.' : 'The browser refused the copy.', ok ? 'good' : 'error')) },
      }),
      el('button', { text: 'Options', on: { click: () => void chrome.runtime.openOptionsPage() } }),
    ]),
  ]),
);

void (async () => {
  [settings, policy] = await Promise.all([loadSettings(), loadPolicy()]);
  renderControls();
  await refreshFromTab();
  await renderLibrary();
  await refreshAi();
  // The time to the first full view, for the speed test (tests/perf) and Diagnostics.
  performance.mark('recap:ready');
})();

// The live mark goes away when no new lines arrive.
setInterval(renderLiveMark, 2000);
