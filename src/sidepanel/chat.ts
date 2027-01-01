// Ask AI in the side panel (Claude or ChatGPT): a chat about the meeting that shows, with
// quick questions, streamed answers, and sources. A line source jumps to the
// line in the conversation; a web source opens the page in a new tab. Each
// meeting has its own chat, kept in chrome.storage.local next to its notes.

import type { QuickQuestion } from '../core/questions';
import {
  answerText,
  costText,
  formatCost,
  QUICK_ACTIONS,
  quickPrompt,
  stopNote,
  type Answer,
  type ChatTurn,
  type QuickAction,
} from '../core/ai';
import { PROVIDERS, type AiProvider } from '../core/models';
import { chatKey, type Project } from '../core/library';
import type { Transcript } from '../core/model';
import type { AiEffort } from '../core/settings';
import { askErrorText, askProvider } from '../shared/ask';
import { clear, el } from '../shared/dom';

/** The earlier turns that go with a new question. The first one always goes: it has the transcript. */
const HISTORY_TURNS = 12;
const MAX_STORED_TURNS = 100;

export type StoredTurn = ({ role: 'user'; text: string; label: string; at: number } | { role: 'assistant'; answer: Answer; at: number }) & { scope?: string };

interface StoredChat {
  updatedAt: number;
  turns: StoredTurn[];
}

/** What a question needs from the side panel, read when the user asks. */
export interface AskContext {
  /** The library id of the meeting, for the chat history. */
  id: string;
  /** From prepare(): aliases, notes, and redaction applied. */
  transcript: Transcript;
  project: Project | null;
  provider: AiProvider;
  model: string;
  effort: AiEffort;
  webSearch: boolean;
  /** Keep the chat on this computer. False when Saved meetings is off: the chat stays only in this panel. */
  keep: boolean;
  scope: string;
  noticeAccepted: boolean;
  redact(text: string): string;
}

export interface ChatDeps {
  /** Null when no question can go now; the reason is in the availability. */
  context(): AskContext | null;
  freshContext(): Promise<AskContext | null>;
  /** The user's own quick questions for the meeting that shows (organization, all meetings, project). */
  questions(): QuickQuestion[];
  /** Asks the user to accept the notice the first time. */
  confirmSend(provider: AiProvider): Promise<boolean>;
  revealLine(key: string): void;
  copy(text: string, scope?: string): Promise<boolean>;
}

function isStoredTurn(value: unknown): value is StoredTurn {
  if (typeof value !== 'object' || value === null) return false;
  const turn = value as Record<string, unknown>;
  if (turn.role === 'user') return typeof turn.text === 'string' && typeof turn.label === 'string';
  if (turn.role === 'assistant') {
    const answer = turn.answer as Record<string, unknown> | undefined;
    return typeof answer === 'object' && answer !== null && Array.isArray(answer.parts);
  }
  return false;
}

export async function loadChat(id: string): Promise<StoredTurn[]> {
  const stored = (await chrome.storage.local.get(chatKey(id)))[chatKey(id)] as Partial<StoredChat> | undefined;
  return Array.isArray(stored?.turns) ? stored.turns.filter(isStoredTurn) : [];
}

async function saveChat(id: string, turns: StoredTurn[]): Promise<void> {
  if (turns.length === 0) {
    await chrome.storage.local.remove(chatKey(id));
    return;
  }
  const chat: StoredChat = { updatedAt: Date.now(), turns: turns.slice(-MAX_STORED_TURNS) };
  await chrome.storage.local.set({ [chatKey(id)]: chat });
}

/** The turns for the request: the first exchange, then the newest turns, then the new question. */
export function requestTurns(stored: StoredTurn[], question: string): ChatTurn[] {
  const all: ChatTurn[] = stored.map((turn) => (turn.role === 'user' ? { role: 'user', text: turn.text } : { role: 'assistant', text: answerText(turn.answer) || '(no answer)' }));
  all.push({ role: 'user', text: question });
  if (all.length <= HISTORY_TURNS + 1) return all;
  // Keep the order user, assistant, user... : the tail starts on a user turn.
  let tail = all.slice(-HISTORY_TURNS);
  if (tail[0]?.role !== 'user') tail = tail.slice(1);
  const head = all.slice(0, 2);
  return [...head, ...tail];
}

export async function scopeDigest(scope: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(scope));
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('');
}

export type Availability = { ready: true } | { ready: false; message: string; action?: { label: string; run(): void } };

export class ChatView {
  readonly element: HTMLElement;
  private readonly log: HTMLElement;
  private readonly input: HTMLTextAreaElement;
  private readonly askButton: HTMLButtonElement;
  private readonly stopButton: HTMLButtonElement;
  private readonly newButton: HTMLButtonElement;
  private readonly quick: HTMLElement;
  private readonly status: HTMLElement;
  private readonly blocked: HTMLElement;
  private readonly total: HTMLElement;
  private id: string | null = null;
  private turns: StoredTurn[] = [];
  private running: { id: string; controller: AbortController } | null = null;
  private availability: Availability = { ready: false, message: '' };
  private loadToken = 0;
  private quickKey = '';

  constructor(private readonly deps: ChatDeps) {
    this.blocked = el('div', { class: 'box', hidden: true });
    // The built-in questions; the panel adds the user's own with renderQuick() when it knows the settings.
    this.quick = el(
      'div',
      { class: 'row quick' },
      QUICK_ACTIONS.map((item) => el('button', { text: item.label, on: { click: () => void this.askQuick(item.id) } })),
    );
    this.log = el('div', { class: 'chat', attrs: { role: 'log', 'aria-label': 'Ask AI answers', 'aria-live': 'polite' } });
    this.input = el('textarea', {
      placeholder: 'Ask about this meeting',
      attrs: { 'aria-label': 'Question for the AI', rows: '2', maxlength: '4000' },
    });
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        void this.askTyped();
      }
    });
    this.askButton = el('button', { class: 'primary', text: 'Ask', on: { click: () => void this.askTyped() } });
    this.stopButton = el('button', { text: 'Stop', hidden: true, on: { click: () => this.running?.controller.abort() } });
    this.newButton = el('button', { text: 'New chat', title: 'Delete this chat and start again', on: { click: () => void this.clearChat() } });
    this.status = el('p', { class: 'quiet small', attrs: { role: 'status' } });
    this.total = el('p', { class: 'quiet small' });
    this.element = el('div', { class: 'stack' }, [
      this.blocked,
      this.quick,
      this.log,
      this.status,
      el('div', { class: 'stack' }, [this.input, el('div', { class: 'row' }, [this.askButton, this.stopButton, this.newButton])]),
      this.total,
    ]);
    this.render();
  }

  private copyAllowed = true;
  setCopyAllowed(allowed: boolean): void {
    this.copyAllowed = allowed;
    for (const button of this.log.querySelectorAll<HTMLButtonElement>('button.copy-answer')) button.disabled = !allowed;
  }

  /** Why a question cannot go now, or ready. */
  setAvailability(availability: Availability): void {
    this.availability = availability;
    this.renderControls();
  }

  /** Shows the chat of a meeting. A running answer of another meeting still finishes and is saved. */
  async setMeeting(id: string | null): Promise<void> {
    if (id === this.id) return;
    this.id = id;
    this.turns = [];
    this.render();
    if (!id) return;
    const token = ++this.loadToken;
    const turns = await loadChat(id);
    if (token !== this.loadToken || this.id !== id) return;
    this.turns = turns;
    this.render();
  }

  /** A question from the line menu or a quick action. label is what the chat shows. The answer, or null. */
  private preparing = false;
  async ask(question: string, label = question, makeQuestion?: (current: AskContext) => string): Promise<Answer | null> {
    if (this.preparing) return null;
    this.preparing = true;
    try { return await this.askReady(question, label, makeQuestion); }
    catch (error) {
      this.status.textContent = error instanceof Error ? error.message : 'Could not verify your privacy settings.';
      return null;
    } finally { this.preparing = false; }
  }
  private async askReady(question: string, label: string, makeQuestion?: (current: AskContext) => string): Promise<Answer | null> {
    if (this.running) {
      this.status.textContent = 'Wait for the answer, or select Stop.';
      return null;
    }
    if (!this.availability.ready) {
      this.status.textContent = this.availability.message;
      return null;
    }
    const selected = this.deps.context();
    const context = await this.deps.freshContext();
    if (!selected || !context || this.id !== context.id || selected.id !== context.id || selected.provider !== context.provider) {
      this.status.textContent = 'The meeting, provider, or policy changed. Review the settings and ask again.';
      return null;
    }
    if (!(await this.deps.confirmSend(context.provider))) {
      if (!this.input.value.trim() && label === question) this.input.value = question;
      return null;
    }

    const id = context.id;
    const history = id === this.id ? this.turns : context.keep ? await loadChat(id) : [];
    const userTurn: StoredTurn = { role: 'user', text: question, label, at: Date.now() };
    let keep = false;
    let scope = '';
    const authorize = async () => {
      const current = await this.deps.freshContext();
      if (!current || this.id !== id || current.id !== id || current.provider !== context.provider) {
        throw new Error('The meeting, provider, or policy changed. Review the settings and ask again.');
      }
      scope = await scopeDigest(current.scope);
      const final = await this.deps.freshContext();
      if (!final || this.id !== id || final.id !== id || final.scope !== current.scope || !final.noticeAccepted) {
        throw new Error('Privacy settings changed. Review them and ask again.');
      }
      keep = final.keep;
      userTurn.scope = scope;
      userTurn.text = final.redact(makeQuestion ? makeQuestion(final) : question);
      userTurn.label = final.redact(label);
      const boundary = history.map((turn) => turn.scope !== scope).lastIndexOf(true);
      const turns = requestTurns(history.slice(boundary + 1), userTurn.text)
        .map((turn) => ({ ...turn, text: final.redact(turn.text) }));
      return { transcript: final.transcript, project: final.project, turns, model: final.model,
        effort: final.effort, webSearch: final.webSearch };
    };

    const controller = new AbortController();
    this.running = { id, controller };
    if (id === this.id) this.turns = [...history, userTurn];
    this.render();
    const pending = el('div', { class: 'answer streaming' });
    const pendingText = el('div', { class: 'answer-text' });
    pending.append(pendingText);
    this.log.append(pending);
    const reading = `${PROVIDERS[context.provider].name} is reading the meeting...`;
    this.status.textContent = reading;
    this.scrollToEnd();
    try {
      const answer = await askProvider(
        context.provider,
        authorize,
        {
          onText: (text) => {
            if (this.id !== id) return;
            if (this.status.textContent === reading) this.status.textContent = '';
            pendingText.textContent += text;
            this.scrollToEnd(true);
          },
          onStatus: (text) => {
            if (this.id === id) this.status.textContent = text;
          },
        },
        controller.signal,
      );
      const turns: StoredTurn[] = [...history, userTurn, { role: 'assistant', answer, at: Date.now(), scope }];
      if (keep) await saveChat(id, turns);
      if (this.id === id) {
        this.turns = turns;
        this.status.textContent = '';
      }
      return answer;
    } catch (error) {
      // The question was not answered: it goes back to the box, and the chat stays as it was.
      if (this.id === id) {
        this.turns = history;
        this.status.textContent = askErrorText(context.provider, error);
        if (!this.input.value.trim() && label === question) this.input.value = question;
      }
      return null;
    } finally {
      this.running = null;
      this.render();
    }
  }

  private async askTyped(): Promise<void> {
    const question = this.input.value.trim();
    if (!question) return;
    if (this.running || !this.availability.ready) {
      await this.ask(question);
      return;
    }
    this.input.value = '';
    await this.ask(question);
  }

  /** The quick row: the built-in questions, then the user's own. Call it when the settings or the project change. */
  renderQuick(): void {
    const buttons = QUICK_ACTIONS.map((item) => el('button', { text: item.label, on: { click: () => void this.askQuick(item.id) } }));
    const scopes = { policy: 'from your organization', all: 'your question', project: 'your question for this project' };
    for (const question of this.deps.questions()) {
      buttons.push(
        el('button', {
          class: `custom ${question.scope}`,
          text: question.label,
          title: `${question.prompt}\n(${scopes[question.scope]})`,
          on: { click: () => void this.askCustom(question) },
        }),
      );
    }
    const key = buttons.map((button) => `${button.className}|${button.textContent}|${button.title}`).join('\n');
    if (key === this.quickKey) return;
    this.quickKey = key;
    clear(this.quick);
    this.quick.append(...buttons);
    this.renderControls();
  }

  private async askCustom(question: QuickQuestion): Promise<void> {
    if (!this.deps.context()) {
      if (!this.availability.ready) this.status.textContent = this.availability.message;
      return;
    }
    await this.ask(question.prompt, question.label);
  }

  private async askQuick(action: QuickAction): Promise<void> {
    const context = this.deps.context();
    if (!context) {
      if (!this.availability.ready) this.status.textContent = this.availability.message;
      return;
    }
    const label = QUICK_ACTIONS.find((item) => item.id === action)?.label ?? action;
    await this.ask(quickPrompt(action, context.transcript), label);
  }

  private async clearChat(): Promise<void> {
    if (!this.id || this.running) return;
    this.turns = [];
    await saveChat(this.id, []);
    this.status.textContent = '';
    this.render();
  }

  private renderControls(): void {
    const ready = this.availability.ready;
    clear(this.blocked);
    this.blocked.hidden = ready;
    if (!this.availability.ready) {
      this.blocked.append(el('p', { text: this.availability.message }));
      const action = this.availability.action;
      if (action) this.blocked.append(el('div', { class: 'row' }, [el('button', { text: action.label, on: { click: () => action.run() } })]));
    }
    const busy = this.running !== null;
    this.askButton.disabled = !ready || busy;
    this.input.disabled = !ready;
    for (const button of this.quick.querySelectorAll('button')) button.disabled = !ready || busy;
    this.stopButton.hidden = !busy;
    this.newButton.disabled = busy || this.turns.length === 0;
  }

  private render(): void {
    clear(this.log);
    let cost = 0;
    let unpriced = 0;
    for (const turn of this.turns) {
      if (turn.role === 'user') {
        this.log.append(el('div', { class: 'question', text: turn.label }));
      } else {
        if (turn.answer.cost === null) unpriced += turn.answer.inputTokens + turn.answer.outputTokens;
        else cost += turn.answer.cost;
        this.log.append(this.renderAnswer(turn.answer, turn.scope));
      }
    }
    if (this.turns.length === 0) {
      this.log.append(
        el('p', {
          class: 'quiet small',
          text: 'Ask a question about the meeting, use a quick question, or select a time or a line in the conversation.',
        }),
      );
    }
    const totals: string[] = [];
    if (cost > 0) totals.push(`${formatCost(cost)} (estimate)`);
    if (unpriced > 0) totals.push(`${unpriced.toLocaleString('en-US')} tokens`);
    this.total.textContent = totals.length > 0 ? `This chat: ${totals.join(' and ')}, billed to your API key.` : '';
    this.renderControls();
    this.scrollToEnd();
  }

  private renderAnswer(answer: Answer, scope?: string): HTMLElement {
    const text = el('div', { class: 'answer-text' });
    for (const part of answer.parts) {
      text.append(part.text);
      for (const source of part.sources) {
        if (source.kind === 'line') {
          text.append(
            el('button', {
              class: 'cite',
              text: source.label,
              title: source.quote,
              attrs: { 'aria-label': `Go to the line: ${source.quote}` },
              on: { click: () => this.deps.revealLine(source.key) },
            }),
          );
        } else {
          const host = (() => {
            try {
              return new URL(source.url).hostname.replace(/^www\./, '');
            } catch {
              return source.title;
            }
          })();
          text.append(
            el('a', {
              class: 'cite web',
              text: host,
              title: `${source.title}\n${source.quote}`,
              attrs: { href: source.url, target: '_blank', rel: 'noopener noreferrer' },
            }),
          );
        }
      }
    }
    const meta: string[] = [];
    if (answer.webSearches > 0) meta.push(`${answer.webSearches} web ${answer.webSearches === 1 ? 'search' : 'searches'}`);
    meta.push(answer.model);
    meta.push(costText(answer));
    const note = stopNote(answer.stopReason);
    const copy = el('button', {
      class: 'tool copy-answer',
      disabled: !this.copyAllowed,
      text: 'Copy',
      on: {
        click: () =>
          void this.deps.copy(answerText(answer), scope).then((ok) => {
            this.status.textContent = ok ? 'Copied the answer.' : 'The browser refused the copy.';
          }),
      },
    });
    return el('div', { class: 'answer' }, [
      text,
      ...(note ? [el('p', { class: 'warn small', text: note })] : []),
      el('div', { class: 'row answer-meta' }, [el('span', { class: 'quiet small', text: meta.join(' · ') }), copy]),
    ]);
  }

  private scrollToEnd(onlyIfNear = false): void {
    if (onlyIfNear && this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight > 80) return;
    this.log.scrollTop = this.log.scrollHeight;
  }
}
