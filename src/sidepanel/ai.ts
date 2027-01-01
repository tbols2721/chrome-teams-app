// The Ask AI section: the chat (chat.ts draws it), whether a question can go
// now, the notice before the first question, and the questions about a line
// of the conversation.

import { formatQuote, LINE_ACTIONS, linePrompt, type LineAction, type LineRef } from '../core/ai';
import { segmentKey, transcriptId, type Project } from '../core/library';
import { PROVIDERS } from '../core/models';
import { NO_FILTER, textRedactor } from '../core/transforms';
import { prepare, redactionRules } from '../core/pipeline';
import { quickQuestions } from '../core/questions';
import { aiModelOf, aiOn, aiWebSearchOn, libraryOn, providerAllowed } from '../core/settings';
import { copyText } from '../shared/actions';
import { preloadProvider } from '../shared/ask';
import { clear, el } from '../shared/dom';
import { loadKey } from '../shared/keys';
import { speakerName, type Transcript } from '../core/model';
import { annotationsReadyFor, currentAnnotations } from './annotations';
import { ChatView, scopeDigest, type AskContext, type Availability } from './chat';
import { emit, on, state } from './state';
import { setStatus } from './ui';
import { conversation, freshPrivacy, lineActions, persist, revealLine } from './view';

const aiTitle = el('strong', { text: 'Ask AI' });
const aiNotice = el('div', { class: 'warn', hidden: true });

/** The project of the meeting that shows: its saved project, or the active project for a new recording. */
export function currentProject(settings = state.settings): Project | null {
  const model = state.model;
  if (!model) return null;
  const id = transcriptId(model);
  const entry = state.libraryIndex.find((item) => item.id === id);
  const projectId = entry ? entry.projectId : state.viewingSaved ? null : settings.activeProjectId;
  return state.projects.find((project) => project.id === projectId) ?? null;
}

function askContext({ settings, policy }: Pick<typeof state, 'settings' | 'policy'> = state): AskContext | null {
  const { model } = state;
  if (!model || !aiOn(settings, policy)) return null;
  const id = transcriptId(model);
  const prepared = prepare(model, settings, policy, NO_FILTER, annotationsReadyFor(id) ? currentAnnotations() : undefined);
  const rules = redactionRules(settings, policy);
  const { redact } = textRedactor(rules);
  const project = currentProject(settings);
  return {
    id,
    transcript: prepared.transcript,
    project: project ? { ...project, name: redact(project.name), context: redact(project.context) } : null,
    redact,
    noticeAccepted: settings.aiNoticeAccepted,
    // Used only locally, as a digest on stored turns. Legacy or differently
    // scoped history remains visible but is not sent to another provider.
    scope: JSON.stringify([settings.aiProvider, rules, settings.anonymize, Object.entries(settings.aliases).sort(),
      policy.participantsDisabled, policy.screenshotsDisabled, project?.id]),
    provider: settings.aiProvider,
    model: aiModelOf(settings),
    effort: settings.aiEffort,
    webSearch: aiWebSearchOn(settings, policy),
    keep: libraryOn(settings, policy),
  };
}

export const chat = new ChatView({
  context: () => askContext(),
  freshContext: async () => askContext(await freshPrivacy()),
  questions: () =>
    state.policy.aiDisabled ? [] : quickQuestions(state.policy.quickQuestions, state.settings.quickQuestions, currentProject()?.questions),
  confirmSend: (provider) => confirmAiNotice(provider),
  revealLine: (key) => void revealLine(key),
  copy: async (text, scope) => {
    try {
      const snapshot = await freshPrivacy();
      if (snapshot.policy.clipboardDisabled || snapshot.policy.exportDisabled) return false;
      const current = askContext(snapshot);
      if (!current || (snapshot.settings.anonymize && (!scope || await scopeDigest(current.scope) !== scope))) return false;
      return copyText(current.redact(text));
    } catch { return false; }
  },
});

export const aiSection = el('details', { class: 'ai', attrs: { open: '' } }, [el('summary', {}, [aiTitle]), aiNotice, chat.element]);

const openOptions = { label: 'Open Options', run: () => void chrome.runtime.openOptionsPage() };

async function aiAvailability(): Promise<Availability> {
  const { settings, policy } = state;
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
  if (!state.model) return { ready: false, message: 'Open a meeting, a saved meeting, or a transcript to ask about it.' };
  return { ready: true };
}

let aiCheck = 0;

/** Checks whether a question can go now, and shows it. Others follow with the "ai" event. */
export async function refreshAi(): Promise<void> {
  const token = ++aiCheck;
  const availability = await aiAvailability();
  if (token !== aiCheck) return;
  const { settings, policy } = state;
  state.aiReady = availability.ready;
  if (state.aiReady) preloadProvider(settings.aiProvider);
  aiTitle.textContent = settings.aiEnabled ? `Ask ${PROVIDERS[settings.aiProvider].name}` : 'Ask AI';
  chat.setAvailability(availability);
  chat.renderQuick();
  aiSection.hidden = policy.aiDisabled;
  conversation.setAsk(aiOn(settings, policy), availability.ready ? '' : availability.message);
  emit('ai');
}

/** Shows the Ask AI notice one time (again after a change of provider). Resolves true when the user accepts it. */
async function confirmAiNotice(provider: AskContext['provider']): Promise<boolean> {
  const { settings } = await freshPrivacy();
  if (settings.aiProvider !== provider) return false;
  if (settings.aiNoticeAccepted) return true;
  aiSection.open = true;
  return new Promise((resolve) => {
    clear(aiNotice);
    const done = (accepted: boolean): void => {
      aiNotice.hidden = true;
      if (!accepted) { resolve(false); return; }
      void persist((current) => current.aiProvider === provider ? { aiNoticeAccepted: true } : {})
        .then(() => freshPrivacy())
        .then(({ settings }) => resolve(settings.aiProvider === provider && settings.aiNoticeAccepted), () => resolve(false));
    };
    const info = PROVIDERS[provider];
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

function freshLine(line: LineRef, transcript: Transcript): LineRef | null {
  const segment = transcript.segments.find((item) => segmentKey(item) === line.key);
  if (!segment) return null;
  return { ...line, speaker: speakerName(transcript, segment.speaker),
    quote: segment.text.includes(line.quote) ? line.quote : segment.text };
}

async function askAboutLine(action: LineAction, line: LineRef, question?: string): Promise<void> {
  const short = line.quote.length > 80 ? `${line.quote.slice(0, 77)}...` : line.quote;
  const label = LINE_ACTIONS.find((item) => item.id === action)?.label ?? 'Ask';
  const prompt = action === 'ask' ? `${linePrompt('ask', line)}${question ?? ''}` : linePrompt(action, line);
  const shown = action === 'ask' ? `${question ?? ''} (about ${line.time}: \u201c${short}\u201d)` : `${label} ${line.time}: \u201c${short}\u201d`;
  aiSection.open = true;
  aiSection.scrollIntoView({ block: 'start' });
  await chat.ask(prompt, shown, (context) => {
    const current = freshLine(line, context.transcript);
    if (!current) throw new Error('The selected line has changed. Select it again.');
    return linePrompt(action, current) + (action === 'ask' ? question ?? '' : '');
  });
}

async function quoteLine(line: LineRef): Promise<void> {
  if (!state.model) return;
  const original = transcriptId(state.model);
  let ok = false;
  try {
    const { settings, policy } = await freshPrivacy();
    if (state.model && original === transcriptId(state.model) && !policy.clipboardDisabled && !policy.exportDisabled) {
      const { transcript } = prepare(state.model, settings, policy);
      const current = freshLine(line, transcript);
      if (current) ok = await copyText(formatQuote(current, transcript));
    }
  } catch { /* A failed settings read is not permission to copy. */ }
  setStatus(ok ? 'Copied the quote.' : 'The browser refused the copy.', ok ? 'good' : 'error');
}

lineActions.ask = (action, line, question) => void askAboutLine(action, line, question);
lineActions.quote = (line) => void quoteLine(line);

on('settings', () => {
  const allowed = !state.policy.clipboardDisabled && !state.policy.exportDisabled;
  conversation.setCopyAllowed(allowed);
  chat.setCopyAllowed(allowed);
  void refreshAi();
});
on('model', () => {
  void chat.setMeeting(state.model ? transcriptId(state.model) : null);
  void refreshAi();
});
// The project's quick questions follow its edits in Options and a move to another project.
on('library', () => {
  chat.renderQuick();
  void refreshAi();
});
