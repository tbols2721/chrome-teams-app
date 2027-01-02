// The options page.

import { MAX_QUESTION_LABEL, MAX_QUESTION_PROMPT, MAX_QUESTIONS, moveQuestion, newQuestionId, type CustomQuestion } from '../core/questions';
import { EXPORTERS, type FormatId } from '../core/exporters';
import { MAX_PROJECT_CONTEXT, PROJECTS_KEY, type Project } from '../core/library';
import { AI_EFFORTS, allowedFormats, DEFAULT_SETTINGS, providerAllowed, type Policy, type Settings } from '../core/settings';
import { AI_PROVIDERS, CATALOG_UPDATED, modelChoices, modelLabel, PROVIDERS, refreshedModelsKey, type AiProvider, type ModelInfo } from '../core/models';
import { askErrorText, listProviderModels, testProviderKey } from '../shared/ask';
import { forgetKey, hasApiAccess, KEY_NAMES, loadKey, moveKeys, removeApiAccess, requestApiAccess, saveKey } from '../shared/keys';
import { clear, el } from '../shared/dom';
import { loadProjects } from '../shared/library';
import { send } from '../shared/messages';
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

// --- Quick questions ----------------------------------------------------------------

/**
 * An editor of quick questions: a label and a question for each button, with
 * Up, Down, and Remove. onChange gets the whole list after each change.
 */
function questionsEditor(initial: CustomQuestion[], onChange: (list: CustomQuestion[]) => void, name: string): HTMLElement {
  let list = [...initial];
  const box = el('div', { class: 'stack questions' });
  const commit = (next: CustomQuestion[], redraw: boolean): void => {
    list = next;
    onChange(list);
    if (redraw) render();
  };
  const render = (): void => {
    clear(box);
    list.forEach((question, index) => {
      const label = el('input', {
        type: 'text',
        value: question.label,
        placeholder: 'Button text',
        attrs: { maxlength: String(MAX_QUESTION_LABEL), 'aria-label': `Button text of question ${index + 1} (${name})` },
      });
      const prompt = el('textarea', {
        value: question.prompt,
        placeholder: 'The question',
        attrs: { maxlength: String(MAX_QUESTION_PROMPT), rows: '2', 'aria-label': `Question ${index + 1} (${name})` },
      });
      const update = (): void => {
        const text = prompt.value.trim();
        if (!text) return;
        commit(list.map((item, at) => (at === index ? { ...item, label: label.value.trim() || text.slice(0, MAX_QUESTION_LABEL), prompt: text } : item)), false);
      };
      label.addEventListener('change', update);
      prompt.addEventListener('change', update);
      const button = (text: string, aria: string, run: () => void, disabled = false): HTMLButtonElement =>
        el('button', { text, disabled, attrs: { 'aria-label': aria }, on: { click: run } });
      box.append(
        el('div', { class: 'box stack question' }, [
          label,
          prompt,
          el('div', { class: 'row' }, [
            button('Up', `Move question ${index + 1} up`, () => commit(moveQuestion(list, index, -1), true), index === 0),
            button('Down', `Move question ${index + 1} down`, () => commit(moveQuestion(list, index, 1), true), index === list.length - 1),
            button('Remove', `Remove question ${index + 1}`, () => commit(list.filter((_, at) => at !== index), true)),
          ]),
        ]),
      );
    });
    if (list.length >= MAX_QUESTIONS) {
      box.append(el('p', { class: 'quiet small', text: `${MAX_QUESTIONS} questions is the most.` }));
      return;
    }
    const newLabel = el('input', {
      type: 'text',
      placeholder: 'Button text, for example "Risks"',
      attrs: { maxlength: String(MAX_QUESTION_LABEL), 'aria-label': `New button text (${name})` },
    });
    const newPrompt = el('textarea', {
      placeholder: 'The question, for example "What risks did the client raise, and who owns each one?"',
      attrs: { maxlength: String(MAX_QUESTION_PROMPT), rows: '2', 'aria-label': `New question (${name})` },
    });
    const add = (): void => {
      const text = newPrompt.value.trim();
      if (!text) {
        newPrompt.focus();
        return;
      }
      commit([...list, { id: newQuestionId(), label: newLabel.value.trim() || text.slice(0, MAX_QUESTION_LABEL), prompt: text }], true);
    };
    box.append(el('div', { class: 'stack' }, [newLabel, newPrompt, el('div', { class: 'row' }, [el('button', { text: 'Add question', on: { click: add } })])]));
  };
  render();
  return box;
}

/** The user's quick questions for all meetings, and the organization's (read only). */
function quickQuestionsSection(policy: Policy): HTMLElement {
  const parts: Array<HTMLElement | null> = [
    el('h3', { text: 'Your quick questions' }),
    el('p', {
      class: 'quiet',
      text: 'Buttons next to Summarize and Action items in the side panel. Each sends its question about the meeting. Each project can add its own, under Projects.',
    }),
  ];
  if (policy.quickQuestions.length > 0) {
    parts.push(
      el('div', { class: 'box stack' }, [
        el('p', { class: 'quiet small', text: 'From your organization:' }),
        el('ul', {}, policy.quickQuestions.map((question) => el('li', { text: `${question.label}: ${question.prompt}` }))),
      ]),
    );
  }
  parts.push(questionsEditor(settings.quickQuestions, (list) => void save({ quickQuestions: list }), 'all meetings'));
  return el('div', { class: 'stack' }, parts);
}

// --- Projects ---------------------------------------------------------------------

function newProjectId(): string {
  return `p-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** The projects of this browser profile, the active project, and the background for Ask AI. */
async function projectsEditor(): Promise<HTMLElement> {
  const box = el('div', { class: 'stack' });
  // The list draws again after each save: the open question lists stay open.
  const openQuestions = new Set<string>();
  const render = async (): Promise<void> => {
    const projects = await loadProjects();
    clear(box);
    const active = el('select');
    active.append(el('option', { value: '', text: 'No project' }));
    for (const project of projects) active.append(el('option', { value: project.id, text: project.name }));
    active.value = projects.some((project) => project.id === settings.activeProjectId) ? settings.activeProjectId : '';
    active.addEventListener('change', () => void save({ activeProjectId: active.value }));
    box.append(field('New meetings go to', active, 'The side panel can move a saved meeting to another project.'));

    for (const project of projects) {
      const name = el('input', { type: 'text', value: project.name, attrs: { maxlength: '100', 'aria-label': `Name of ${project.name}` } });
      // The newest questions: the name, the background, and the questions save together.
      let questionsNow = project.questions ?? [];
      const context = el('textarea', {
        value: project.context,
        placeholder: 'Optional background for Ask AI: the client, the people and their roles, terms and abbreviations.',
        attrs: { maxlength: String(MAX_PROJECT_CONTEXT), 'aria-label': `Background for ${project.name}` },
      });
      const store = (): void => {
        const next: Project = { ...project, name: name.value.trim() || project.name, context: context.value, questions: questionsNow };
        void send({ type: 'project-save', project: next }).then(() => (saved.textContent = 'Saved.'));
      };
      name.addEventListener('change', store);
      context.addEventListener('change', store);
      let armed = false;
      const remove = el('button', { text: 'Delete project' });
      remove.addEventListener('click', () => {
        if (!armed) {
          armed = true;
          remove.textContent = 'Select again: the meetings stay, with no project';
          remove.classList.add('danger');
          return;
        }
        void send({ type: 'project-delete', id: project.id });
      });
      const questions = questionsEditor(
        questionsNow,
        (list) => {
          questionsNow = list;
          store();
        },
        project.name,
      );
      box.append(
        el('div', { class: 'box stack project' }, [
          name,
          context,
          (() => {
            const details = el('details', {}, [el('summary', { text: `Quick questions for ${project.name} (${project.questions?.length ?? 0})` }), questions]);
            details.open = openQuestions.has(project.id);
            details.addEventListener('toggle', () => (details.open ? openQuestions.add(project.id) : openQuestions.delete(project.id)));
            return details;
          })(),
          el('div', { class: 'row' }, [remove]),
        ]),
      );
    }

    const newName = el('input', { type: 'text', placeholder: 'Project or client name', attrs: { maxlength: '100', 'aria-label': 'New project name' } });
    const add = (): void => {
      const value = newName.value.trim();
      if (!value) return;
      const project: Project = { id: newProjectId(), name: value, context: '', createdAt: Date.now() };
      void send({ type: 'project-save', project }).then(() => {
        // The first project becomes the active one: new meetings go there.
        if (projects.length === 0) void save({ activeProjectId: project.id });
      });
    };
    newName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') add();
    });
    box.append(el('div', { class: 'row' }, [newName, el('button', { text: 'Add project', on: { click: add } })]));
  };
  await render();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && PROJECTS_KEY in changes) void render();
  });
  return box;
}

// --- Ask AI --------------------------------------------------------------------

async function loadRefreshed(provider: AiProvider): Promise<ModelInfo[]> {
  const name = refreshedModelsKey(provider);
  const stored = (await chrome.storage.local.get(name))[name] as { models?: unknown } | undefined;
  return Array.isArray(stored?.models) ? (stored.models as ModelInfo[]) : [];
}

/** The key, the model, and the access of one provider. Built again when the provider changes. */
async function providerEditor(provider: AiProvider): Promise<HTMLElement> {
  const info = PROVIDERS[provider];
  const keyState = el('span', { class: 'quiet', attrs: { role: 'status' } });
  const accessState = el('span', { class: 'quiet' });
  const keyInput = el('input', {
    type: 'password',
    placeholder: info.keyHint,
    attrs: { autocomplete: 'off', spellcheck: 'false', 'aria-label': `${info.company} API key` },
  });
  const testState = el('span', { class: 'quiet', attrs: { role: 'status' } });
  const modelKey = provider === 'openai' ? 'openaiModel' : 'aiModel';
  const selectedModel = (): string => settings[modelKey];

  const refresh = async (): Promise<void> => {
    const key = await loadKey(provider);
    keyState.textContent = key ? `A key is saved (ends in ${key.slice(-4)}).` : 'No key is saved.';
    accessState.textContent = (await hasApiAccess(provider))
      ? `Direct access to ${info.host} is on.`
      : `Direct access to ${info.host} is off. Ask AI works without it; the extension asks for it when you save or test a key, because it makes the connection more reliable.`;
  };

  const runTest = async (): Promise<void> => {
    const key = await loadKey(provider);
    if (!key) {
      testState.textContent = 'Save a key first.';
      return;
    }
    testState.textContent = 'Testing the key...';
    try {
      const name = await testProviderKey(provider, key, selectedModel());
      testState.textContent = `The key works with ${name}.`;
    } catch (error) {
      testState.textContent = askErrorText(provider, error);
    }
  };

  const saveButton = el('button', { class: 'primary', text: 'Save key' });
  saveButton.addEventListener('click', () => {
    const value = keyInput.value.trim();
    if (!value) return;
    // In the click: the browser asks for the access only in a user action.
    const access = requestApiAccess(provider);
    void (async () => {
      await saveKey(provider, value, settings.aiRememberKey);
      keyInput.value = '';
      await access.catch(() => false);
      await refresh();
      await runTest();
    })();
  });
  const testButton = el('button', { text: 'Test key' });
  testButton.addEventListener('click', () => {
    const access = requestApiAccess(provider);
    void access
      .catch(() => false)
      .then(runTest)
      .then(refresh);
  });
  const removeButton = el('button', { text: 'Remove key' });
  removeButton.addEventListener('click', () => void forgetKey(provider).then(refresh).then(() => (testState.textContent = 'The key is removed.')));
  const revokeButton = el('button', { text: 'Turn off direct access' });
  revokeButton.addEventListener('click', () => void removeApiAccess(provider).then(refresh));

  const modelSelect = el('select', { attrs: { 'aria-label': 'Model' } });
  const fillModels = async (): Promise<void> => {
    const choices = modelChoices(provider, await loadRefreshed(provider), selectedModel());
    modelSelect.replaceChildren(...choices.map((model) => el('option', { value: model.id, text: modelLabel(model) })));
    modelSelect.value = selectedModel();
  };
  modelSelect.addEventListener('change', () => void save({ [modelKey]: modelSelect.value }));
  const modelState = el('span', { class: 'quiet', attrs: { role: 'status' } });
  const refreshModels = el('button', { text: 'Refresh the model list' });
  refreshModels.addEventListener('click', () => {
    void (async () => {
      const key = await loadKey(provider);
      if (!key) {
        modelState.textContent = 'Save a key first: the list comes from your account.';
        return;
      }
      modelState.textContent = 'Getting the models of your account...';
      try {
        const models = await listProviderModels(provider, key);
        await chrome.storage.local.set({ [refreshedModelsKey(provider)]: { models, updatedAt: new Date().toISOString() } });
        await fillModels();
        modelState.textContent = models.length === 1 ? '1 model is available to your key.' : `${models.length} models are available to your key.`;
      } catch (error) {
        modelState.textContent = askErrorText(provider, error);
      }
    })();
  });

  await refresh();
  await fillModels();
  const listDate = CATALOG_UPDATED ? ` The built-in list was updated on ${CATALOG_UPDATED}.` : '';
  return el('div', { class: 'stack' }, [
    el('p', {
      class: 'quiet small',
      text: `Get a key in ${info.console}. The key stays in this browser profile. The Teams page never gets it.`,
    }),
    el('div', { class: 'row' }, [keyInput, saveButton]),
    el('div', { class: 'row' }, [keyState, testButton, removeButton]),
    testState,
    field(
      'Model',
      modelSelect,
      `Each question sends the meeting so far: one hour of talk is about 15,000 to 20,000 tokens.${listDate} ` +
        'Refresh the model list to see the models that your key can use, new ones included.',
    ),
    el('div', { class: 'row' }, [refreshModels, modelState]),
    el('div', { class: 'row' }, [accessState, revokeButton]),
  ]);
}

async function aiEditor(policy: Policy): Promise<HTMLElement> {
  const blocked = policy.aiDisabled || policy.exportDisabled;
  const providerSelect = el('select', { attrs: { 'aria-label': 'Provider' } });
  for (const provider of AI_PROVIDERS) {
    const info = PROVIDERS[provider];
    const option = el('option', { value: provider, text: `${info.name} (${info.company})` });
    if (!providerAllowed(policy, provider)) option.disabled = true;
    providerSelect.append(option);
  }
  providerSelect.value = settings.aiProvider;
  const providerPart = el('div', { class: 'stack' });
  const showProvider = async (): Promise<void> => {
    providerPart.replaceChildren(await providerEditor(settings.aiProvider));
  };
  providerSelect.addEventListener('change', () => {
    // The notice names the provider, so it shows again for a new one.
    void save({ aiProvider: providerSelect.value as AiProvider, aiNoticeAccepted: false }).then(showProvider);
  });

  const remember = el('input', { type: 'checkbox', checked: settings.aiRememberKey });
  remember.addEventListener('change', () => void save({ aiRememberKey: remember.checked }).then(() => moveKeys(remember.checked)).then(showProvider));

  const effortSelect = el('select');
  const effortLabels: Record<(typeof AI_EFFORTS)[number], string> = {
    low: 'Low: fast answers (recommended in a meeting)',
    medium: 'Medium',
    high: 'High: more careful, slower, costs more',
  };
  for (const effort of AI_EFFORTS) effortSelect.append(el('option', { value: effort, text: effortLabels[effort] }));
  effortSelect.value = settings.aiEffort;
  effortSelect.addEventListener('change', () => void save({ aiEffort: effortSelect.value as Settings['aiEffort'] }));

  const resetNotice = el('button', { text: 'Show the Ask AI notice again' });
  resetNotice.addEventListener('click', () => void save({ aiNoticeAccepted: false }));

  await showProvider();
  chrome.storage.onChanged.addListener((changes) => {
    if (KEY_NAMES.some((name) => name in changes)) void showProvider();
  });
  return el('div', { class: 'stack' }, [
    toggle(
      'Turn on Ask AI',
      'aiEnabled',
      blocked,
      'Ask questions about a meeting in the side panel, or select a line in the conversation to ask what it means, to find ' +
        'sources, or to check it. The meeting text, your notes, and your question go to the provider that you select (Claude of ' +
        'Anthropic or ChatGPT of OpenAI) with your own API key, and the use is billed to that key. Nothing goes until you ask. ' +
        'Your privacy settings apply first.',
    ),
    field('Provider', providerSelect, 'Each provider has its own key. You can save both and switch.'),
    providerPart,
    el('label', { class: 'check' }, [remember, 'Keep the keys after the browser closes']),
    el('span', { class: 'quiet small', text: 'Off: the keys are kept only until the browser closes, and you add them again each time.' }),
    field('Effort', effortSelect),
    toggle(
      'Let the AI search the web for "research", "verify", and "cite"',
      'aiWebSearch',
      policy.aiWebSearchDisabled,
      'The search terms come from the meeting. The provider bills each web search to your key, on top of the tokens.',
    ),
    resetNotice,
  ]);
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
  if (policy.aiDisabled) lines.push('Ask AI is disabled.');
  if (policy.aiWebSearchDisabled) lines.push('Web search in Ask AI is disabled.');
  if (policy.participantsDisabled) lines.push('The participant list is disabled.');
  if (policy.screenshotsDisabled) lines.push('Screenshots of shared content are disabled.');
  if (policy.aiProviders.length > 0) lines.push(`Permitted Ask AI providers: ${policy.aiProviders.map((provider) => PROVIDERS[provider].name).join(', ')}.`);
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
    el('a', { class: 'history-link', text: "What's new", attrs: { href: '../changelog/index.html' } }),
    el('p', {
      class: 'quiet',
      text: 'Settings stay on this device. The extension sends no data to a server, except your questions to the AI provider that you select when you turn on Ask AI.',
    }),
    saved,
    policySummary(policy) ?? '',

    el('h2', { text: 'Export' }),
    field('Default format', format),
    field('File name template', textInput('filenameTemplate', '{title}_{date}'), 'Tokens: {title}, {date}, {time}, {format}'),
    toggle('Include timestamps', 'timestamps'),
    toggle('Include the header (title, date, duration, speakers)', 'header'),
    toggle(
      'Include the participant list (everyone on the call, at the top)',
      'participants',
      policy.participantsDisabled,
      'With the header. The list comes from the People panel of a meeting and the attendance report of a recap.',
    ),
    toggle(
      'Include the meeting notes of Ask AI (at the top)',
      'meetingNotes',
      false,
      'The notes that Ask AI writes from a template in the side panel. Hide speaker names leaves them out, because they name people.',
    ),
    toggle(
      'Include screenshots of shared content',
      'screenshots',
      policy.screenshotsDisabled,
      'Word and Web page show each image at its time; the text formats mark the place.',
    ),
    toggle(
      'Take screenshots automatically when someone shares',
      'autoScreenshots',
      policy.screenshotsDisabled,
      'One when a share starts, and one each time the shared content changes and then stays still. Only the shared content, not the Teams window. The images stay in this browser.',
    ),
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
      'Save meetings on this computer',
      'saveToLibrary',
      policy.libraryDisabled || policy.exportDisabled,
      'Caption recordings are saved as the meeting goes, so closing the browser or the tab loses nothing. Recap transcripts ' +
        'are saved when a capture is complete. The side panel lists the saved meetings. They stay in this browser profile ' +
        'and are never sent anywhere.',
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

    el('h2', { text: 'Projects' }),
    el('p', {
      class: 'quiet',
      text: 'Put saved meetings in projects, for example one for each client. Each Chrome profile has its own projects, saved meetings, and settings, so you can use one profile for each client.',
    }),
    await projectsEditor(),

    el('h2', { text: 'Ask AI' }),
    await aiEditor(policy),
    ...(policy.aiDisabled ? [] : [quickQuestionsSection(policy)]),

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
