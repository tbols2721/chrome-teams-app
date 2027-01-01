// The export: the format and its options, the filter, the speakers (include,
// rename), the privacy settings, the preview, and Copy and Download.
//
// Speed: the export is prepared only when it is needed. A render for new
// caption lines skips the preview while it is out of sight and draws it when
// it comes into view; Word (a ZIP) is made only for Download.

import { EXPORTERS, getExporter, type FormatId } from '../core/exporters';
import { renderText } from '../core/exporters/text';
import { buildFilename, exportOptions, prepare, renderExport, type Prepared, type Rendered } from '../core/pipeline';
import { allowedFormats, DEFAULT_NOTICE, resolveFormat } from '../core/settings';
import { formatShort, parseTimestamp } from '../core/time';
import { NO_FILTER, ownAlias, speakerStats, type ViewFilter } from '../core/transforms';
import { copyText, downloadRendered } from '../shared/actions';
import { clear, el } from '../shared/dom';
import { send, type CaptureResponse } from '../shared/messages';
import { imageFormat, SHOT_NOTICE, withShotImages } from '../shared/screenshots';
import { currentAnnotations } from './annotations';
import { setBusy } from './capture';
import { adoptFresh } from './source';
import { on, state } from './state';
import { check, setStatus } from './ui';
import { freshPrivacy, onRender, persist, scheduleRender, settingsSaved } from './view';

/** The preview shows at most this much text; the export has all of it. */
const PREVIEW_LIMIT = 150_000;

const formatSelect = el('select', { attrs: { 'aria-label': 'Export format' } });
const timestampsCheck = el('input', { type: 'checkbox' });
const headerCheck = el('input', { type: 'checkbox' });
const participantsCheck = el('input', { type: 'checkbox' });
const meetingNotesCheck = el('input', { type: 'checkbox' });
const screenshotsCheck = el('input', { type: 'checkbox' });
const mergeCheck = el('input', { type: 'checkbox' });
const emailCheck = el('input', { type: 'checkbox' });
const phoneCheck = el('input', { type: 'checkbox' });
const anonymizeCheck = el('input', { type: 'checkbox' });
const speakersBody = el('tbody');
const fromInput = el('input', { type: 'text', placeholder: 'From 0:00', attrs: { 'aria-label': 'From time' } });
const toInput = el('input', { type: 'text', placeholder: 'To 1:00:00', attrs: { 'aria-label': 'To time' } });
const searchInput = el('input', { type: 'text', placeholder: 'Show only lines that contain\u2026', attrs: { 'aria-label': 'Search' } });
const preview = el('pre', { class: 'preview', attrs: { tabindex: '0', 'aria-label': 'Preview' } });
const counts = el('p', { class: 'quiet small' });
const copyButton = el('button', { text: 'Copy' });
const downloadButton = el('button', { class: 'primary', text: 'Download' });
const notice = el('div', { class: 'warn', hidden: true });

/** Copy and Download. panel.ts adds Save to library to this row. */
export const exportActions = el('div', { class: 'row' }, [copyButton, downloadButton]);

/** The Format, Filter, Speakers, Privacy, and Preview parts, in the order of the page. */
export const exportParts: HTMLElement[] = [
  el('h2', { text: 'Format' }),
  el('div', { class: 'stack' }, [
    formatSelect,
    el('div', { class: 'row' }, [
      check(timestampsCheck, 'Timestamps'),
      check(headerCheck, 'Header'),
      check(participantsCheck, 'Participants'),
      check(meetingNotesCheck, 'Meeting notes'),
      check(screenshotsCheck, 'Screenshots'),
      check(mergeCheck, 'Join lines of one speaker'),
    ]),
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
  exportActions,
];

let filter: ViewFilter = { ...NO_FILTER };
let format: FormatId | null = null;
/** The export of the view: prepared when the preview shows or an action needs it; the file only for an action. */
let current: { prepared: Prepared; rendered: Rendered | null } | null = null;
/** The preview is on the screen (or near it). */
let previewShown = false;
/** A render for new lines skipped the preview: it draws when it comes into view. */
let previewStale = false;

// --- Controls ---------------------------------------------------------------------

function renderControls(): void {
  const { settings, policy } = state;
  const allowed = allowedFormats(policy);
  clear(formatSelect);
  for (const exporter of EXPORTERS) {
    if (allowed.includes(exporter.id)) formatSelect.append(el('option', { value: exporter.id, text: exporter.label }));
  }
  format = resolveFormat(format ?? settings.defaultFormat, policy);
  if (format) formatSelect.value = format;
  timestampsCheck.checked = settings.timestamps;
  headerCheck.checked = settings.header;
  participantsCheck.checked = settings.participants;
  participantsCheck.disabled = policy.participantsDisabled;
  meetingNotesCheck.checked = settings.meetingNotes;
  screenshotsCheck.checked = settings.screenshots;
  screenshotsCheck.disabled = policy.screenshotsDisabled;
  mergeCheck.checked = settings.merge;
  emailCheck.checked = settings.redactEmail || policy.forceRedaction;
  phoneCheck.checked = settings.redactPhone || policy.forceRedaction;
  emailCheck.disabled = policy.forceRedaction;
  phoneCheck.disabled = policy.forceRedaction;
  anonymizeCheck.checked = settings.anonymize;
  copyButton.hidden = policy.clipboardDisabled;
  for (const button of [copyButton, downloadButton]) button.disabled = policy.exportDisabled;
}

let speakersShown = '';

function renderSpeakers(): void {
  const model = state.model;
  speakersShown = JSON.stringify(model?.speakers ?? []);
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
          const all = (state.model?.speakers ?? []).map((speaker) => speaker.id);
          const selected = new Set(filter.speakers ?? all);
          if (include.checked) selected.add(entry.id);
          else selected.delete(entry.id);
          filter = { ...filter, speakers: selected.size === all.length ? null : [...selected] };
          scheduleRender();
        },
      },
    });
    const alias = el('input', {
      type: 'text',
      value: ownAlias(state.settings.aliases, entry.name) ?? '',
      placeholder: 'Rename',
      attrs: { 'aria-label': `New name for ${entry.name}` },
      on: {
        change: () => {
          const value = alias.value.trim();
          void persist((settings) => {
            const aliases: Record<string, string> = Object.assign(Object.create(null), settings.aliases);
            if (value) aliases[entry.name] = value;
            else delete aliases[entry.name];
            return { aliases };
          });
        },
      },
    });
    speakersBody.append(
      el('tr', {}, [
        el('td', {}, [include]),
        el('td', { text: entry.name }),
        el('td', { class: 'num', text: `${entry.segments} \u00b7 ${formatShort(entry.talkMs)}` }),
        el('td', {}, [alias]),
      ]),
    );
  }
}

/** Another transcript: the filter starts over. */
function resetFilter(): void {
  filter = { ...NO_FILTER };
  fromInput.value = '';
  toInput.value = '';
  searchInput.value = '';
  renderSpeakers();
}

// --- The export and its preview -----------------------------------------------------

/** The prepared export of the view (with the filter and the bookmarks), made when it is needed. */
function exportNow(): { prepared: Prepared; rendered: Rendered | null } | null {
  if (!state.model || !format) return null;
  current ??= { prepared: prepare(state.model, state.settings, state.policy, filter, currentAnnotations()), rendered: null };
  return current;
}

/** The file of the export. Word is made only here, for Download and Copy, not for the preview. */
function renderedNow(): { prepared: Prepared; rendered: Rendered } | null {
  const now = exportNow();
  if (!now || !format) return null;
  now.rendered ??= renderExport(now.prepared.transcript, format, state.settings);
  return { prepared: now.prepared, rendered: now.rendered };
}

function renderPreview(): void {
  const now = exportNow();
  const model = state.model;
  if (!now || !format || !model) return;
  const exporter = getExporter(format);
  // A text format shows the export itself (Copy takes the same text); Word and Web page show plain text.
  const textual = !exporter.binary && format !== 'html';
  const text = textual ? (renderedNow()!.rendered.data as string) : renderText(now.prepared.transcript, exportOptions(state.settings));
  preview.textContent =
    text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}\n\n\u2026 The preview stops here. The export has all the text.` : text;
  const shown = now.prepared.transcript.segments.length;
  const parts = [`${shown} of ${model.segments.length} lines`, buildFilename(state.settings.filenameTemplate, now.prepared.transcript, format)];
  if (now.prepared.redactions > 0) parts.push(`${now.prepared.redactions} redactions`);
  if (exporter.binary) parts.push('the preview shows plain text');
  counts.textContent = parts.join(' \u00b7 ');
  copyButton.disabled = exporter.binary || state.policy.exportDisabled || state.policy.clipboardDisabled;
}

onRender(({ liveOnly }) => {
  current = null;
  if (!state.model || !format) {
    preview.textContent = '';
    counts.textContent = '';
    previewStale = false;
    return;
  }
  previewStale = liveOnly && !previewShown;
  if (!previewStale) renderPreview();
});

new IntersectionObserver(
  (entries) => {
    previewShown = entries.some((entry) => entry.isIntersecting);
    if (previewShown && previewStale) {
      previewStale = false;
      renderPreview();
    }
  },
  // A little before it comes into view, so that the text is there when it does.
  { rootMargin: '300px 0px' },
).observe(preview);

// --- Copy and Download -------------------------------------------------------------

/** Shows the access notice one time. Resolves true when the user accepts it. */
function confirmNotice(): Promise<boolean> {
  if (state.settings.noticeAccepted) return Promise.resolve(true);
  return new Promise((resolve) => {
    clear(notice);
    const done = (accepted: boolean): void => {
      notice.hidden = true;
      if (accepted) void persist({ noticeAccepted: true });
      resolve(accepted);
    };
    notice.append(
      el('p', { text: state.policy.noticeText || DEFAULT_NOTICE }),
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
  const model = state.model;
  if (state.viewingSaved || state.tabId === null || !model || model.capture.method === 'import') return;
  setBusy(true);
  setStatus('Reading the whole transcript from the page\u2026');
  const response = await send<CaptureResponse>({ type: 'capture', tabId: state.tabId, force: false });
  setBusy(false);
  if (!response?.ok || state.viewingSaved) {
    setStatus('The page did not give the transcript again: the export has the lines in this panel.', 'error');
    return;
  }
  adoptFresh(response.model);
}

async function runExport(action: 'copy' | 'download'): Promise<void> {
  if (!state.model || !format || state.policy.exportDisabled) return;
  if (!(await settingsSaved())) {
    setStatus('A setting could not be saved. Reload the side panel and check the privacy settings before exporting.', 'error');
    return;
  }
  if (!(await confirmNotice())) return;
  await refreshForExport();
  if (!(await settingsSaved())) {
    setStatus('A setting could not be saved. Reload the side panel and check the privacy settings before exporting.', 'error');
    return;
  }
  // The panel's storage-change event can still be waiting for a redraw. Read
  // the persisted settings and policy before preparing the actual file.
  try {
    ({ settings: state.settings, policy: state.policy } = await freshPrivacy());
  } catch {
    setStatus('Could not read the settings. Check the privacy settings and try again.', 'error');
    return;
  }
  if (state.policy.exportDisabled) return;
  // The preview render is deliberately delayed. Do not reuse its old format
  // or privacy settings when the user exports immediately after an edit.
  current = null;
  const now = renderedNow();
  if (!now) return;
  const { rendered, prepared } = now;
  if (prepared.transcript.segments.length === 0) {
    setStatus('The filter leaves no lines to export.', 'error');
    return;
  }
  if (action === 'download') {
    // Word and Web page show the screenshots: their images load only for the file.
    const images = state.settings.screenshots && imageFormat(rendered.format) && prepared.transcript.screenshots?.length
      ? await withShotImages(prepared.transcript) : null;
    const file = images ? renderExport(images, rendered.format, state.settings) : rendered;
    const omitted = images && (images.screenshots?.length ?? 0) < (prepared.transcript.screenshots?.length ?? 0);
    downloadRendered(file);
    setStatus(`Saved ${file.filename}.${omitted ? ' ' + SHOT_NOTICE : ''}`, 'good');
    return;
  }
  if (state.policy.clipboardDisabled || rendered.binary) return;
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

// --- Wiring --------------------------------------------------------------------------

formatSelect.addEventListener('change', () => {
  format = formatSelect.value as FormatId;
  void persist({ defaultFormat: format });
});
const toggles: Array<[HTMLInputElement, (checked: boolean) => Partial<typeof state.settings>]> = [
  [timestampsCheck, (checked) => ({ timestamps: checked })],
  [headerCheck, (checked) => ({ header: checked })],
  [participantsCheck, (checked) => ({ participants: checked })],
  [meetingNotesCheck, (checked) => ({ meetingNotes: checked })],
  [screenshotsCheck, (checked) => ({ screenshots: checked })],
  [mergeCheck, (checked) => ({ merge: checked })],
  [emailCheck, (checked) => ({ redactEmail: checked })],
  [phoneCheck, (checked) => ({ redactPhone: checked })],
  [anonymizeCheck, (checked) => ({ anonymize: checked })],
];
for (const [input, patch] of toggles) input.addEventListener('change', () => void persist(patch(input.checked)));
for (const input of [fromInput, toInput, searchInput]) {
  input.addEventListener('input', () => {
    filter = { ...filter, fromMs: timeFilter(fromInput), toMs: timeFilter(toInput), query: searchInput.value };
    scheduleRender();
  });
}
copyButton.addEventListener('click', () => void runExport('copy'));
downloadButton.addEventListener('click', () => void runExport('download'));

on('settings', renderControls);
on('model', resetFilter);
// New lines of a live meeting: the speaker table stays (a user can type a name), unless the speakers changed.
on('lines', () => {
  if (JSON.stringify(state.model?.speakers ?? []) !== speakersShown) renderSpeakers();
});
