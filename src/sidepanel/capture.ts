// The top of the side panel: the title and numbers of the transcript, the
// capture buttons (capture, search the page, import a file, stop, screenshot,
// new meeting), the progress of a capture, and the warnings.

import { buildTranscript, isTranscript, type Transcript } from '../core/model';
import { parseStreamJson, parseVtt } from '../core/parsers';
import { libraryOn } from '../core/settings';
import { formatDuration } from '../core/time';
import { clear, el } from '../shared/dom';
import { newMeetingText, send, type CaptureProgress, type CaptureResponse, type NewMeetingResponse, type ScreenshotResponse } from '../shared/messages';
import { openShots } from './shots';
import { setModel } from './source';
import { on, state } from './state';
import { setStatus } from './ui';
import { onRender } from './view';

export const title = el('h1', { text: 'Recap Export' });
export const stats = el('p', { class: 'quiet', text: 'No transcript yet.' });
export const warnings = el('div', { class: 'warn', hidden: true });

const captureButton = el('button', { class: 'primary', text: 'Capture transcript' });
const searchPageButton = el('button', { text: 'Search this page', hidden: true, title: 'Look for a transcript without the usual page markers' });
const importButton = el('button', { text: 'Import file', title: 'Open a .vtt or .json transcript file' });
const newMeetingButton = el('button', { text: 'New meeting', title: 'Save the meeting of this tab and start empty for the next one' });
const screenshotButton = el('button', {
  text: 'Screenshot',
  title: 'Take a screenshot of the content that someone shares in the meeting (Alt+Shift+S). It goes into the transcript at its time.',
});
const fileInput = el('input', { type: 'file', hidden: true, attrs: { accept: '.vtt,.json,text/vtt,application/json' } });
const stopButton = el('button', { text: 'Stop', hidden: true });
const progressFill = el('div');

export const buttons = el('div', { class: 'row' }, [captureButton, searchPageButton, importButton, stopButton, screenshotButton, newMeetingButton, fileInput]);
export const progressBar = el('div', { class: 'bar', hidden: true }, [progressFill]);

function renderHeader(): void {
  const model = state.model;
  if (!model) {
    title.textContent = 'Recap Export';
    const captions = state.tabStatus?.state.captions ?? 0;
    stats.textContent = state.tabStatus?.state.found
      ? 'A transcript panel is open on this tab. Select "Capture transcript".'
      : captions > 0
        ? `Live captions recorded on this tab: ${captions} lines. Select "Capture transcript".`
        : 'Open a meeting recap in Teams and select Transcript, or turn on live captions in a meeting. Then select "Capture transcript".';
    warnings.hidden = true;
    return;
  }
  title.textContent = model.meeting.title;
  const source =
    model.capture.method === 'dom'
      ? 'from the page'
      : model.capture.method === 'network'
        ? 'from the network'
        : model.capture.method === 'captions'
          ? 'from live captions'
          : 'from a file';
  stats.textContent = [`${model.segments.length} lines`, `${model.speakers.length} speakers`, formatDuration(model.meeting.durationSec), source]
    .filter((part) => part)
    .join(' \u00b7 ');
}

function renderWarnings(invalidPatterns: string[]): void {
  const lines = [...(state.model?.capture.warnings ?? [])];
  if (invalidPatterns.length > 0) lines.push(`These redaction patterns are not valid and were not used: ${invalidPatterns.join(', ')}`);
  clear(warnings);
  warnings.hidden = lines.length === 0;
  if (lines.length > 0) warnings.append(el('ul', {}, lines.map((line) => el('li', { text: line }))));
}

function renderButtons(): void {
  const blocked = state.policy.exportDisabled;
  for (const button of [captureButton, importButton]) button.disabled = blocked;
  screenshotButton.hidden = state.policy.screenshotsDisabled;
  if (blocked) setStatus('Your organization has disabled transcript export.', 'error');
}

export function setBusy(busy: boolean): void {
  captureButton.disabled = busy || state.policy.exportDisabled;
  searchPageButton.disabled = busy;
  stopButton.hidden = !busy;
  progressBar.hidden = !busy;
  if (busy) progressFill.style.width = '0';
}

export function showProgress(progress: CaptureProgress): void {
  const { fraction, rows, expected } = progress;
  progressFill.style.width = `${Math.round(fraction * 100)}%`;
  setStatus(`Reading the transcript: ${rows}${expected ? ` of ${expected}` : ''} lines`);
}

async function runCapture(force: boolean): Promise<void> {
  if (state.tabId === null) return;
  setBusy(true);
  setStatus('Reading the transcript\u2026');
  const response = await send<CaptureResponse>({ type: 'capture', tabId: state.tabId, force });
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
  state.viewingSaved = null;
  setModel(response.model);
  const { capture } = response.model;
  // The page saves a complete recap capture in Saved meetings (autoSaveRecap in the content script).
  const saved = capture.complete && (capture.method === 'dom' || capture.method === 'network') && libraryOn(state.settings, state.policy);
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
  if (state.tabId === null) return;
  newMeetingButton.disabled = true;
  const response = await send<NewMeetingResponse>({ type: 'new-meeting', tabId: state.tabId });
  newMeetingButton.disabled = false;
  state.viewingSaved = null;
  searchPageButton.hidden = true;
  setModel(null);
  setStatus(response ? newMeetingText(response) : 'The page did not answer. Load the Teams tab again, then try again.', response ? 'good' : 'error');
}

async function takeScreenshot(): Promise<void> {
  if (state.tabId === null) return;
  screenshotButton.disabled = true;
  const response = await send<ScreenshotResponse>({ type: 'screenshot', tabId: state.tabId });
  screenshotButton.disabled = false;
  if (response?.ok) {
    setStatus(`Screenshot ${response.count ?? ''} is saved. It goes into the Word and Web page exports at its time.`.replace('  ', ' '), 'good');
    openShots();
  } else {
    setStatus(response?.error ?? 'No shared content is on the screen of this tab. When someone shares, select Screenshot again.', 'error');
  }
}

/** A WebVTT file or a transcript JSON file (ours, or the JSON of Stream). */
export function parseTranscriptFile(text: string, name: string): Transcript | null {
  if (/^\uFEFF?WEBVTT/.test(text)) {
    const rows = parseVtt(text);
    return rows.length > 0 ? buildTranscript(rows, { meeting: { title: name, host: 'file' }, method: 'import', adapter: 'vtt-file' }) : null;
  }
  const parsed: unknown = JSON.parse(text);
  if (isTranscript(parsed)) return parsed;
  const rows = parseStreamJson(parsed);
  return rows ? buildTranscript(rows, { meeting: { title: name, host: 'file' }, method: 'import', adapter: 'json-file' }) : null;
}

async function importFile(file: File): Promise<void> {
  try {
    const next = parseTranscriptFile(await file.text(), file.name.replace(/\.[^.]+$/, ''));
    if (!next) throw new Error('not a transcript');
    state.viewingSaved = null;
    setModel(next);
    if (state.tabId !== null) void send({ type: 'set-model', tabId: state.tabId, model: next });
    setStatus(`Imported ${next.segments.length} lines from ${file.name}.`, 'good');
  } catch {
    setStatus('The file is not a WebVTT transcript or a transcript JSON file.', 'error');
  }
}

captureButton.addEventListener('click', () => void runCapture(false));
searchPageButton.addEventListener('click', () => void runCapture(true));
stopButton.addEventListener('click', () => state.tabId !== null && void send({ type: 'cancel', tabId: state.tabId }));
importButton.addEventListener('click', () => fileInput.click());
newMeetingButton.addEventListener('click', () => void startNewMeeting());
screenshotButton.addEventListener('click', () => void takeScreenshot());
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void importFile(file);
  fileInput.value = '';
});

on('settings', renderButtons);
on('model', renderHeader);
on('lines', renderHeader);
onRender(({ view }) => renderWarnings(view?.invalidPatterns ?? []));
