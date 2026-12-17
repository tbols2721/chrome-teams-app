// The options page.

import { EXPORTERS, type FormatId } from '../core/exporters';
import { allowedFormats, DEFAULT_SETTINGS, type Policy, type Settings } from '../core/settings';
import { el } from '../shared/dom';
import { loadPolicy, loadSettings, saveSettings } from '../shared/store';

const OPTIONAL_HOSTS: Array<{ label: string; origins: string[] }> = [
  { label: 'Teams for GCC High (gov.teams.microsoft.us)', origins: ['https://gov.teams.microsoft.us/*'] },
  { label: 'Teams for DoD (dod.teams.microsoft.us)', origins: ['https://dod.teams.microsoft.us/*'] },
  {
    label: 'SharePoint frames (only if the transcript panel is in a SharePoint frame)',
    origins: ['https://*.sharepoint.com/*', 'https://*.sharepoint.us/*', 'https://*.sharepoint-mil.us/*'],
  },
];

let settings: Settings = DEFAULT_SETTINGS;
const saved = el('span', { class: 'status good', attrs: { role: 'status', 'aria-live': 'polite' } });
let savedTimer: ReturnType<typeof setTimeout> | undefined;

async function save(patch: Partial<Settings>): Promise<void> {
  settings = await saveSettings(patch);
  saved.textContent = 'Saved.';
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => (saved.textContent = ''), 1500);
}

function field(label: string, control: HTMLElement, help?: string): HTMLElement {
  const id = `f-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
  control.id = id;
  return el('div', { class: 'field' }, [
    el('label', { for: id, text: label }),
    el('div', { class: 'stack' }, [control, help ? el('span', { class: 'quiet small', text: help }) : null]),
  ]);
}

function toggle(label: string, key: keyof Settings, disabled = false, help?: string): HTMLElement {
  const input = el('input', { type: 'checkbox', checked: Boolean(settings[key]), disabled });
  input.addEventListener('change', () => void save({ [key]: input.checked } as Partial<Settings>));
  return el('div', { class: 'stack' }, [
    el('label', { class: 'check' }, [input, label]),
    help ? el('span', { class: 'quiet small', text: help }) : null,
  ]);
}

function textInput(key: 'filenameTemplate', placeholder: string): HTMLInputElement {
  const input = el('input', { type: 'text', value: settings[key], placeholder });
  input.addEventListener('change', () => void save({ [key]: input.value }));
  return input;
}

function numberInput(key: 'chunkTokens' | 'chunkOverlapTokens' | 'libraryDays'): HTMLInputElement {
  const input = el('input', { type: 'number', value: String(settings[key]) });
  input.addEventListener('change', () => void save({ [key]: Number(input.value) }).then(() => (input.value = String(settings[key]))));
  return input;
}

async function hostRow(entry: { label: string; origins: string[] }): Promise<HTMLElement> {
  const state = el('span', { class: 'quiet' });
  const button = el('button');
  const refresh = async (): Promise<void> => {
    const granted = await chrome.permissions.contains({ origins: entry.origins });
    state.textContent = granted ? 'Access granted.' : 'No access.';
    button.textContent = granted ? 'Remove access' : 'Grant access';
    button.onclick = () => {
      // The request must start in the click handler (user gesture).
      const change = granted
        ? chrome.permissions.remove({ origins: entry.origins })
        : chrome.permissions.request({ origins: entry.origins });
      void change.then(refresh, refresh);
    };
  };
  await refresh();
  return el('div', { class: 'row' }, [el('span', { text: entry.label }), state, button]);
}

/** Desktop alerts need the optional notifications permission. The request must start in a click. */
async function notificationRow(): Promise<HTMLElement> {
  const state = el('span', { class: 'quiet' });
  const button = el('button');
  const refresh = async (): Promise<void> => {
    const granted = await chrome.permissions.contains({ permissions: ['notifications'] });
    state.textContent = granted ? 'Desktop alerts are on.' : 'Desktop alerts are off. The side panel and the page still show the alert.';
    button.textContent = granted ? 'Turn off desktop alerts' : 'Turn on desktop alerts';
    button.onclick = () => {
      const change = granted
        ? chrome.permissions.remove({ permissions: ['notifications'] })
        : chrome.permissions.request({ permissions: ['notifications'] });
      void change.then(refresh, refresh);
    };
  };
  await refresh();
  return el('div', { class: 'row' }, [button, state]);
}

function selectorsEditor(): HTMLElement {
  const keys = ['row', 'speaker', 'timestamp', 'text', 'scroller'] as const;
  const inputs = new Map<string, HTMLInputElement>();
  const read = (): void => {
    const value = Object.fromEntries(keys.map((key) => [key, inputs.get(key)?.value.trim() ?? '']));
    void save({ customSelectors: value.row ? (value as unknown as Settings['customSelectors']) : null });
  };
  const hints: Record<(typeof keys)[number], string> = {
    row: 'One transcript line, for example [id^="sub-entry-"]. Empty turns the custom adapter off.',
    speaker: 'The speaker name in a line',
    timestamp: 'The timestamp in a line',
    text: 'The spoken text in a line',
    scroller: 'The element that scrolls the list (optional)',
  };
  return el(
    'div',
    {},
    keys.map((key) => {
      const input = el('input', { type: 'text', value: settings.customSelectors?.[key] ?? '', placeholder: 'CSS selector' });
      input.addEventListener('change', read);
      inputs.set(key, input);
      return field(`Selector: ${key}`, input, hints[key]);
    }),
  );
}

function policySummary(policy: Policy): HTMLElement | null {
  const lines: string[] = [];
  if (policy.exportDisabled) lines.push('Export is disabled.');
  if (policy.clipboardDisabled) lines.push('Copy is disabled.');
  if (policy.allowedFormats) lines.push(`Permitted formats: ${policy.allowedFormats.join(', ') || 'none'}.`);
  if (policy.forceRedaction) lines.push('Email addresses and phone numbers are always removed.');
  if (policy.redactionPatterns.length > 0) lines.push(`${policy.redactionPatterns.length} redaction patterns always apply.`);
  if (policy.networkCaptureDisabled) lines.push('Network capture is disabled.');
  if (policy.captionCaptureDisabled) lines.push('Live caption capture is disabled.');
  if (policy.libraryDisabled) lines.push('Saved meetings are disabled.');
  if (policy.libraryMaxDays > 0) lines.push(`Saved meetings are deleted after ${policy.libraryMaxDays} days at the latest.`);
  if (lines.length === 0) return null;
  return el('div', { class: 'warn' }, [
    el('p', { text: 'Your organization manages these settings:' }),
    el('ul', {}, lines.map((line) => el('li', { text: line }))),
  ]);
}

async function main(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) return;
  const policy = await loadPolicy();
  settings = await loadSettings();

  const format = el('select');
  for (const exporter of EXPORTERS) {
    if (allowedFormats(policy).includes(exporter.id)) format.append(el('option', { value: exporter.id, text: exporter.label }));
  }
  format.value = settings.defaultFormat;
  format.addEventListener('change', () => void save({ defaultFormat: format.value as FormatId }));

  const patterns = el('textarea', { value: settings.redactCustom.join('\n'), placeholder: 'One regular expression on each line' });
  patterns.addEventListener('change', () => void save({ redactCustom: patterns.value.split('\n').map((line) => line.trim()).filter((line) => line) }));

  const keywords = el('textarea', { value: settings.alertKeywords.join('\n'), placeholder: 'One word or name on each line, for example your name' });
  keywords.addEventListener('change', () =>
    void save({ alertKeywords: keywords.value.split('\n').map((line) => line.trim()).filter((line) => line) }),
  );

  const resetNotice = el('button', { text: 'Show the export notice again' });
  resetNotice.addEventListener('click', () => void save({ noticeAccepted: false }));

  app.append(
    el('h1', { text: 'Recap Export options' }),
    el('p', { class: 'quiet', text: 'Settings stay on this device. The extension sends no data to a server.' }),
    saved,
    policySummary(policy) ?? '',

    el('h2', { text: 'Export' }),
    field('Default format', format),
    field('File name template', textInput('filenameTemplate', '{title}_{date}'), 'Tokens: {title}, {date}, {time}, {format}'),
    toggle('Include timestamps', 'timestamps'),
    toggle('Include the header (title, date, duration, speakers)', 'header'),
    toggle('Join consecutive lines of one speaker', 'merge'),
    field('Chunk size (tokens)', numberInput('chunkTokens'), 'For "Chunked AI text". One token is approximately 4 characters.'),
    field('Chunk overlap (tokens)', numberInput('chunkOverlapTokens')),

    el('h2', { text: 'Privacy' }),
    toggle('Remove email addresses', 'redactEmail', policy.forceRedaction),
    toggle('Remove phone numbers', 'redactPhone', policy.forceRedaction),
    toggle('Hide speaker names (Speaker 1, Speaker 2, …)', 'anonymize'),
    field('Custom redaction patterns', patterns, 'Each match becomes [REDACTED]. The match ignores letter case.'),
    resetNotice,

    el('h2', { text: 'Page' }),
    toggle('Show the Copy and Download control on the Teams page', 'showWidget'),

    el('h2', { text: 'Live captions' }),
    toggle(
      'Record the live captions of a meeting',
      'captureCaptions',
      policy.captionCaptureDisabled,
      'When you turn on live captions in a Teams meeting, the extension keeps each caption line in this tab, so you can export the ' +
        'captions when transcription is off. It saves only what the captions show while this tab is open. The lines stay in the ' +
        'browser until you export them, select Clear, or close the browser. With Saved meetings on, they also stay on this computer.',
    ),
    toggle(
      'Warn me in a meeting when the live captions are off',
      'warnCaptionsOff',
      policy.captionCaptureDisabled,
      'The control on the Teams page shows the warning and a button that turns the captions on.',
    ),

    el('h2', { text: 'Saved meetings' }),
    toggle(
      'Save caption recordings on this computer',
      'saveToLibrary',
      policy.libraryDisabled || policy.exportDisabled,
      'Each recording is saved as the meeting goes, so closing the browser or the tab loses nothing. The side panel lists the ' +
        'saved meetings. They stay in this browser profile and are never sent anywhere.',
    ),
    field(
      'Delete saved meetings after (days)',
      numberInput('libraryDays'),
      policy.libraryMaxDays > 0
        ? `0 keeps them. Your organization deletes them after ${policy.libraryMaxDays} days at the latest.`
        : '0 keeps them until you delete them.',
    ),
    toggle(
      'Download the transcript when a meeting ends',
      'downloadOnEnd',
      policy.exportDisabled,
      'In the default format, to your Downloads folder. You accept the export notice one time first.',
    ),

    el('h2', { text: 'Alerts' }),
    field(
      'Alert me when someone says',
      keywords,
      'Whole words or phrases, letter case does not matter. The page control, the side panel, and a desktop alert show it.',
    ),
    await notificationRow(),

    el('h2', { text: 'More sites' }),
    el('p', { class: 'quiet', text: 'The extension always runs on teams.microsoft.com and teams.cloud.microsoft. Grant access to more sites only if you use them.' }),
    ...(await Promise.all(OPTIONAL_HOSTS.map(hostRow))),

    el('h2', { text: 'Experimental: network capture' }),
    toggle(
      'Read the transcript data that the page loads',
      'networkCapture',
      policy.networkCaptureDisabled,
      'Faster and more exact for long meetings. It adds a script to the page that reads the body of transcript responses. ' +
        'It does not read access tokens. The request pattern is not verified on all Teams versions. ' +
        'When no data is found, the extension reads the page as usual. Load the Teams tab again after you change this setting.',
    ),

    el('h2', { text: 'Advanced: custom selectors' }),
    el('p', {
      class: 'quiet',
      text: 'Use these when Teams changes its page and the built-in adapters find no transcript. You do not need a new version of the extension.',
    }),
    selectorsEditor(),
  );
}

void main();
