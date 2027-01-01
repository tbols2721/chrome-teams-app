// The conversation view of the side panel: each line with its time and
// speaker. In a meeting it gets new caption lines about one time a second and
// follows the newest line, unless the user scrolls up to read. A search box
// and a speaker menu filter the lines; the matches are marked. The user can
// bookmark a line, mark it as an action item, and add notes with the time.
// With Ask AI on, a click on the time or the text of a line (or on a
// selected part of it) opens a menu of questions about that line.

import { keywordMatcher, segmentKey, type Annotations, type MarkKind } from '../core/library';
import { speakerName, type Transcript } from '../core/model';
import { formatShort } from '../core/time';
import { clear, el } from '../shared/dom';
import { LINE_ACTIONS, type LineAction, type LineRef } from '../core/ai';

export type TimeMode = 'clock' | 'offset';

export interface ConversationRow {
  key: string;
  /** "11:14:31 PM", "12:05" from the start, or "before 11:14 PM" for a line with no time. */
  time: string;
  /** The line was on the screen before the recording started, so its exact time is not known. */
  early: boolean;
  speaker: string;
  /** The position of the speaker in the speaker list, for the color. */
  speakerIndex: number;
  text: string;
  /** "note" is a note of the user, not a spoken line. */
  kind?: 'line' | 'note';
  mark?: MarkKind | null;
  /** The line has an alert keyword. */
  alert?: boolean;
}

export interface ConversationFilter {
  query: string;
  /** A speaker name, or empty for all speakers. */
  speaker: string;
  /** Only bookmarks, action items, and notes. */
  marked?: boolean;
}

export interface ConversationExtras {
  annotations?: Annotations;
  keywords?: string[];
}

export interface ConversationHandlers {
  onMark(key: string, kind: MarkKind | null): void;
  onAddNote(text: string): void;
  onDeleteNote(id: string): void;
  /** A question about a line. "ask" has the question of the user. */
  onAsk?(action: LineAction, line: LineRef, question?: string): void;
  /** Copy a quotation of the line. */
  onQuote?(line: LineRef): void;
}

const FOLLOW_SLACK_PX = 48;
/**
 * The list has the newest WINDOW_LINES lines of the view (more when the user
 * selects "Show earlier lines"). A meeting can have 20,000 lines: all of them
 * in the page would make each update slow. The search, the count, and the
 * speaker menu use all the lines.
 */
export const WINDOW_LINES = 300;
/** While the list follows the newest line, it drops its oldest lines when it has this many. */
const TRIM_LINES = 600;
const SPEAKER_COLORS = 8;
const EARLY_TITLE = 'This line was on the screen before the recording started. Its exact time is not known.';
const NOTE_PREFIX = 'note:';

function timeFormatter(transcript: Transcript, mode: TimeMode, locale?: string): { early: string; at: (ms: number) => string } {
  const start = transcript.meeting.start ? Date.parse(transcript.meeting.start) : Number.NaN;
  if (mode === 'clock' && !Number.isNaN(start)) {
    const clock = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    const shortClock = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
    return { early: `before ${shortClock.format(new Date(start))}`, at: (ms) => clock.format(new Date(start + ms)) };
  }
  return { early: 'before 0:00', at: (ms) => formatShort(ms) };
}

/**
 * Results that do not change from one live update to the next: the text of
 * each time and the alert check of each line. A view keeps one, so an update
 * of a long meeting formats only its new lines.
 */
export class RowCache {
  private timesKey = '';
  private times = new Map<number, string>();
  private alertsKey = '';
  private alerts = new Map<string, boolean>();

  time(key: string, ms: number, format: (ms: number) => string): string {
    if (key !== this.timesKey) {
      this.timesKey = key;
      this.times = new Map();
    }
    let text = this.times.get(ms);
    if (text === undefined) {
      text = format(ms);
      this.times.set(ms, text);
    }
    return text;
  }

  alert(key: string, text: string, match: (text: string) => string[]): boolean {
    if (key !== this.alertsKey) {
      this.alertsKey = key;
      this.alerts = new Map();
    }
    let found = this.alerts.get(text);
    if (found === undefined) {
      found = match(text).length > 0;
      this.alerts.set(text, found);
    }
    return found;
  }
}

/** The rows of the view, with the notes in time order. Pure, so a test can check it. */
export function conversationRows(
  transcript: Transcript,
  mode: TimeMode = 'clock',
  locale?: string,
  extras: ConversationExtras = {},
  cache: RowCache = new RowCache(),
): ConversationRow[] {
  const format = timeFormatter(transcript, mode, locale);
  const formatKey = `${mode}|${locale ?? ''}|${transcript.meeting.start ?? ''}`;
  const order = new Map(transcript.speakers.map((speaker, index) => [speaker.id, index]));
  const names = new Map(transcript.speakers.map((speaker) => [speaker.id, speakerName(transcript, speaker.id)]));
  const marks = extras.annotations?.marks ?? {};
  const match = extras.keywords && extras.keywords.length > 0 ? keywordMatcher(extras.keywords) : null;
  const alertsKey = JSON.stringify(extras.keywords ?? []);
  const rows: ConversationRow[] = transcript.segments.map((segment) => {
    const early = segment.startMs === null;
    const key = segmentKey(segment);
    return {
      key,
      time: early ? format.early : cache.time(formatKey, segment.startMs ?? 0, format.at),
      early,
      speaker: names.get(segment.speaker) ?? speakerName(transcript, segment.speaker),
      speakerIndex: order.get(segment.speaker) ?? 0,
      text: segment.text,
      kind: 'line',
      mark: marks[key] ?? null,
      alert: match ? cache.alert(alertsKey, segment.text, match) : false,
    };
  });

  const notes = [...(extras.annotations?.notes ?? [])].sort(
    (a, b) => (a.atMs ?? Number.MAX_SAFE_INTEGER) - (b.atMs ?? Number.MAX_SAFE_INTEGER),
  );
  if (notes.length === 0) return rows;
  // A note goes after the last line that started at or before it.
  const result: ConversationRow[] = [];
  let next = 0;
  const noteRow = (note: (typeof notes)[number]): ConversationRow => ({
    key: `${NOTE_PREFIX}${note.id}`,
    time: note.atMs === null ? 'Note' : format.at(note.atMs),
    early: false,
    speaker: 'My note',
    speakerIndex: -1,
    text: note.text,
    kind: 'note',
    mark: null,
    alert: false,
  });
  const before = (atMs: number | null, startMs: number | null): boolean => atMs !== null && startMs !== null && atMs < startMs;
  transcript.segments.forEach((segment, index) => {
    while (next < notes.length && before(notes[next]!.atMs, segment.startMs)) {
      result.push(noteRow(notes[next]!));
      next += 1;
    }
    result.push(rows[index]!);
  });
  while (next < notes.length) {
    result.push(noteRow(notes[next]!));
    next += 1;
  }
  return result;
}

/** The rows that the search, the speaker menu, and the "marked" switch keep. */
export function filterRows(rows: ConversationRow[], filter: ConversationFilter): ConversationRow[] {
  const query = filter.query.trim().toLowerCase();
  return rows.filter(
    (row) =>
      (!filter.speaker || row.speaker === filter.speaker || row.kind === 'note') &&
      (!filter.marked || row.kind === 'note' || Boolean(row.mark)) &&
      (!query || row.text.toLowerCase().includes(query) || row.speaker.toLowerCase().includes(query)),
  );
}

/** Text with each match of the query in a mark element. Builds nodes, never markup. */
function fillMarked(target: HTMLElement, text: string, query: string): void {
  clear(target);
  const needle = query.trim().toLowerCase();
  if (!needle) {
    target.textContent = text;
    return;
  }
  const lower = text.toLowerCase();
  let from = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
    if (at > from) target.append(text.slice(from, at));
    target.append(el('mark', { text: text.slice(at, at + needle.length) }));
    from = at + needle.length;
  }
  if (from < text.length) target.append(text.slice(from));
}

interface RowElements {
  root: HTMLElement;
  time: HTMLElement;
  speaker: HTMLElement;
  text: HTMLElement;
  star: HTMLButtonElement | null;
  action: HTMLButtonElement | null;
  row: ConversationRow;
  query: string;
}

const NO_HANDLERS: ConversationHandlers = { onMark: () => undefined, onAddNote: () => undefined, onDeleteNote: () => undefined };

export class ConversationView {
  readonly element: HTMLElement;
  private readonly list: HTMLElement;
  private readonly jump: HTMLButtonElement;
  /** The list shows the newest line: new lines keep it there. Updated by the scroll events. */
  private following = true;
  private readonly cache = new RowCache();
  private scrollFrame = 0;
  private readonly empty: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly speakerSelect: HTMLSelectElement;
  private readonly timeSelect: HTMLSelectElement;
  private readonly markedCheck: HTMLInputElement;
  private readonly count: HTMLElement;
  private readonly noteInput: HTMLInputElement;
  private rows: RowElements[] = [];
  /** The index, in the filtered rows, of the first row in the list. */
  private start = 0;
  /** The filtered rows of the last render. */
  private shownRows: ConversationRow[] = [];
  private readonly earlier: HTMLButtonElement;
  private transcript: Transcript | null = null;
  private extras: ConversationExtras = {};
  private filter: ConversationFilter = { query: '', speaker: '', marked: false };
  private mode: TimeMode = 'clock';
  private speakerNames = '';
  private askEnabled = false;
  private askHint = '';
  /** The menu of questions, under the line it is for. */
  private readonly menu: HTMLElement;
  private copyAllowed = true;
  setCopyAllowed(allowed: boolean): void {
    this.copyAllowed = allowed;
    const button = this.menu.querySelector<HTMLButtonElement>('.copy-quote');
    if (button) button.disabled = !allowed;
  }

  private menuLine: LineRef | null = null;

  constructor(private readonly handlers: ConversationHandlers = NO_HANDLERS) {
    this.search = el('input', {
      type: 'search',
      placeholder: 'Search the conversation',
      attrs: { 'aria-label': 'Search the conversation' },
    });
    this.search.addEventListener('input', () => {
      this.filter = { ...this.filter, query: this.search.value };
      this.render(true);
    });
    this.speakerSelect = el('select', { attrs: { 'aria-label': 'Show the lines of' } });
    this.speakerSelect.addEventListener('change', () => {
      this.filter = { ...this.filter, speaker: this.speakerSelect.value };
      this.render(true);
    });
    this.timeSelect = el('select', { attrs: { 'aria-label': 'Time' } }, [
      el('option', { value: 'clock', text: 'Clock time' }),
      el('option', { value: 'offset', text: 'Time from start' }),
    ]);
    this.timeSelect.addEventListener('change', () => {
      this.mode = this.timeSelect.value === 'offset' ? 'offset' : 'clock';
      this.render(false);
    });
    this.markedCheck = el('input', { type: 'checkbox', attrs: { 'aria-label': 'Only bookmarks, action items, and notes' } });
    this.markedCheck.addEventListener('change', () => {
      this.filter = { ...this.filter, marked: this.markedCheck.checked };
      this.render(true);
    });
    this.count = el('span', { class: 'quiet small line-count', attrs: { 'aria-live': 'polite' } });

    this.empty = el('p', { class: 'quiet small', text: 'No lines yet.' });
    this.list = el('div', {
      class: 'conversation',
      attrs: { role: 'log', 'aria-label': 'Conversation', tabindex: '0' },
    });
    this.earlier = el('button', { class: 'earlier', hidden: true });
    this.earlier.addEventListener('click', () => this.showFrom(this.start - WINDOW_LINES));
    this.list.append(this.earlier);
    this.jump = el('button', { class: 'jump', text: 'New lines: go to the newest', hidden: true });
    this.jump.addEventListener('click', () => this.scrollToEnd());
    this.list.addEventListener('scroll', () => {
      // The place is read here, where the layout is fresh, not in render(): a read
      // after a change of the page makes the browser lay out all the lines again.
      this.following = this.atEnd();
      if (this.following) this.jump.hidden = true;
    });

    this.noteInput = el('input', {
      type: 'text',
      placeholder: 'Add a note at this time',
      attrs: { 'aria-label': 'New note', maxlength: '2000' },
    });
    const addNote = (): void => {
      const text = this.noteInput.value.trim();
      if (!text) return;
      this.noteInput.value = '';
      this.handlers.onAddNote(text);
    };
    this.noteInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        addNote();
      }
    });
    const noteButton = el('button', { text: 'Add note', on: { click: addNote } });

    this.element = el('div', { class: 'stack' }, [
      this.search,
      el('div', { class: 'row spread' }, [this.speakerSelect, this.timeSelect]),
      el('label', { class: 'check small' }, [this.markedCheck, 'Only bookmarks, action items, and notes']),
      this.count,
      this.empty,
      this.list,
      this.jump,
      el('div', { class: 'row note-row' }, [this.noteInput, noteButton]),
    ]);
    this.menu = el('div', { class: 'ask-menu', hidden: true, attrs: { role: 'group', 'aria-label': 'Ask AI about this line' } });
    this.list.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.menu.hidden) this.closeMenu();
    });
    this.renderSpeakerMenu();
  }

  /**
   * Turns the line menu on or off. Off, a click on a line does nothing.
   * The hint tells why a question cannot go now, for example no key.
   */
  setAsk(enabled: boolean, hint = ''): void {
    this.askEnabled = enabled;
    this.askHint = hint;
    this.list.classList.toggle('askable', enabled);
    if (!enabled) this.closeMenu();
  }

  /** Shows a line, for example a line that an answer cites. Clears a filter that hides it. */
  reveal(key: string): boolean {
    let target = this.findRow(key);
    if (!target && this.transcript && !this.shownRows.some((row) => row.key === key)) {
      this.search.value = '';
      this.speakerSelect.value = '';
      this.markedCheck.checked = false;
      this.filter = { query: '', speaker: '', marked: false };
      this.render(false);
      target = this.findRow(key);
    }
    if (!target) return false;
    target.root.scrollIntoView({ block: 'center' });
    target.root.classList.remove('flash');
    // Restart the animation.
    void target.root.offsetWidth;
    target.root.classList.add('flash');
    this.jump.hidden = this.atEnd() || this.jump.hidden;
    return true;
  }

  /** The elements of a line; a line before the window comes into the list first. */
  private findRow(key: string): RowElements | undefined {
    const found = this.rows.find((row) => row.row.key === key);
    if (found) return found;
    const index = this.shownRows.findIndex((row) => row.key === key);
    if (index < 0 || index >= this.start) return undefined;
    // Some lines before it too, so that it is not at the top edge.
    this.showFrom(index - 20);
    return this.rows.find((row) => row.row.key === key);
  }

  /** Puts the lines from this index on in the list, and keeps the place of the lines that were there. */
  private showFrom(index: number): void {
    const first = this.rows[0]?.root;
    const top = first ? first.getBoundingClientRect().top : 0;
    this.following = false;
    this.render(false, Math.max(0, Math.min(index, this.start)));
    if (first?.isConnected) this.list.scrollTop += first.getBoundingClientRect().top - top;
  }

  private lineRef(elements: RowElements): LineRef {
    const row = elements.row;
    // A selected part of the line is the quote; else the whole line.
    const selection = window.getSelection();
    let quote = row.text;
    if (selection && !selection.isCollapsed && elements.text.contains(selection.anchorNode) && elements.text.contains(selection.focusNode)) {
      const picked = selection.toString().trim();
      if (picked) quote = picked;
    }
    return { key: row.key, quote, speaker: row.speaker, time: row.time };
  }

  private openMenu(elements: RowElements): void {
    if (!this.askEnabled || elements.row.kind === 'note') return;
    const line = this.lineRef(elements);
    if (!this.menu.hidden && this.menuLine?.key === line.key && this.menuLine.quote === line.quote) {
      this.closeMenu();
      return;
    }
    this.menuLine = line;
    clear(this.menu);
    const shown = line.quote.length > 160 ? `${line.quote.slice(0, 157)}...` : line.quote;
    const question = el('input', {
      type: 'text',
      placeholder: 'Ask about this line',
      attrs: { 'aria-label': 'Question about this line', maxlength: '2000' },
    });
    const ask = (action: LineAction, text?: string): void => {
      const current = this.menuLine;
      if (!current) return;
      this.closeMenu();
      this.handlers.onAsk?.(action, current, text);
    };
    const askOwn = (): void => {
      const text = question.value.trim();
      if (text) ask('ask', text);
    };
    question.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        askOwn();
      }
      if (event.key === 'Escape') this.closeMenu();
    });
    this.menu.append(
      el('div', { class: 'quiet small ask-quote', text: `${line.time} ${line.speaker}: \u201c${shown}\u201d` }),
      el(
        'div',
        { class: 'row' },
        LINE_ACTIONS.filter((item) => item.id !== 'ask').map((item) =>
          el('button', { text: item.label, on: { click: () => ask(item.id) } }),
        ),
      ),
      el('div', { class: 'row note-row' }, [question, el('button', { text: 'Ask', on: { click: askOwn } })]),
      el('div', { class: 'row' }, [
        el('button', { text: 'Copy quote', class: 'copy-quote', disabled: !this.copyAllowed, on: { click: () => this.menuLine && this.handlers.onQuote?.(this.menuLine) } }),
        el('button', { text: 'Close', on: { click: () => this.closeMenu() } }),
      ]),
    );
    if (this.askHint) this.menu.append(el('p', { class: 'quiet small', text: this.askHint }));
    this.menu.hidden = false;
    elements.root.after(this.menu);
    this.menu.scrollIntoView({ block: 'nearest' });
    question.focus({ preventScroll: true });
  }

  private closeMenu(): void {
    this.menu.hidden = true;
    this.menuLine = null;
    this.menu.remove();
  }

  /** The hint in the note box: a live meeting gives a note the current time. */
  setNoteHint(text: string): void {
    this.noteInput.placeholder = text;
  }

  /** Shows the transcript. Only the rows that changed are drawn again. */
  update(transcript: Transcript | null, extras: ConversationExtras = {}): void {
    this.transcript = transcript;
    this.extras = extras;
    this.renderSpeakerMenu();
    this.render(false);
  }

  private renderSpeakerMenu(): void {
    const names = this.transcript ? this.transcript.speakers.map((speaker) => speakerName(this.transcript!, speaker.id)) : [];
    const key = JSON.stringify(names);
    if (key === this.speakerNames) return;
    this.speakerNames = key;
    const selected = this.filter.speaker;
    clear(this.speakerSelect);
    this.speakerSelect.append(el('option', { value: '', text: 'All speakers' }));
    for (const name of names) this.speakerSelect.append(el('option', { value: name, text: name }));
    // A renamed or removed speaker: show all lines again.
    this.speakerSelect.value = names.includes(selected) ? selected : '';
    if (this.speakerSelect.value !== selected) this.filter = { ...this.filter, speaker: '' };
  }

  /** A filter change shows the newest matches; a new line keeps the place of a user who reads. */
  private render(filterChanged: boolean, from?: number): void {
    const all = this.transcript ? conversationRows(this.transcript, this.mode, undefined, this.extras, this.cache) : [];
    const filtered = filterRows(all, this.filter);
    const follow = filterChanged || this.following;
    const before = this.shownRows.length;
    const query = this.filter.query;

    // The window: the newest lines, or from where the user went with "Show earlier lines".
    // From "Show earlier lines" or a revealed line, the list starts there.
    let start = from ?? this.start;
    if (from === undefined) {
      if (filterChanged || this.rows.length === 0 || start > filtered.length) start = Math.max(0, filtered.length - WINDOW_LINES);
      else if (follow && filtered.length - start > TRIM_LINES) start = filtered.length - WINDOW_LINES;
    }
    if (start > this.start) {
      for (const gone of this.rows.splice(0, start - this.start)) gone.root.remove();
    } else if (start < this.start) {
      const made = filtered.slice(start, this.start).map((row) => this.make(row, query));
      this.earlier.after(...made.map((item) => item.root));
      this.rows.unshift(...made);
    }
    this.start = start;
    this.shownRows = filtered;
    const next = filtered.slice(start);
    this.earlier.hidden = start === 0;
    this.earlier.textContent = `Show earlier lines (${start} more)`;

    for (let index = 0; index < next.length; index += 1) {
      const row = next[index]!;
      const existing = this.rows[index];
      if (!existing) {
        const made = this.make(row, query);
        this.list.append(made.root);
        this.rows.push(made);
        continue;
      }
      if (existing.row.kind !== row.kind || (row.kind === 'note' && existing.row.key !== row.key)) {
        // A note moved in or out at this place: draw this row again.
        const made = this.make(row, query);
        existing.root.replaceWith(made.root);
        this.rows[index] = made;
        continue;
      }
      this.refresh(existing, row, query);
    }
    for (const extra of this.rows.splice(next.length)) extra.root.remove();
    // The menu stays under its line, or closes when the line is gone.
    if (this.menuLine) {
      const owner = this.rows.find((row) => row.row.key === this.menuLine?.key);
      if (owner) owner.root.after(this.menu);
      else this.closeMenu();
    }

    let lines = 0;
    for (const row of all) if (row.kind !== 'note') lines += 1;
    const narrowed = this.filter.query.trim() !== '' || this.filter.speaker !== '' || this.filter.marked === true;
    let shown = 0;
    for (const row of filtered) if (row.kind !== 'note') shown += 1;
    this.count.textContent = lines === 0 ? '' : narrowed ? `${shown} of ${lines} lines` : `${lines} lines`;
    this.empty.textContent = all.length === 0 ? 'No lines yet.' : 'No line matches.';
    this.empty.hidden = filtered.length > 0;
    this.list.hidden = filtered.length === 0;
    if (follow) {
      this.scrollToEnd();
    } else if (filtered.length > before) {
      this.jump.hidden = false;
    }
  }

  private refresh(existing: RowElements, row: ConversationRow, query: string): void {
    const old = existing.row;
    if (old.time !== row.time) existing.time.textContent = row.time;
    if (old.early !== row.early) {
      existing.time.className = row.early ? 'time early' : 'time';
      existing.time.title = row.early ? EARLY_TITLE : '';
    }
    if (old.speaker !== row.speaker) existing.speaker.textContent = row.speaker;
    if (old.speakerIndex !== row.speakerIndex) existing.speaker.className = speakerClass(row.speakerIndex);
    if (old.text !== row.text || existing.query !== query) fillMarked(existing.text, row.text, query);
    // Only a real change is written: a write, even of the same value, makes the browser check the style of the row again.
    if (old.mark !== row.mark || old.alert !== row.alert || old.kind !== row.kind) existing.root.className = lineClass(row);
    const markChanged = old.mark !== row.mark;
    existing.row = row;
    existing.query = query;
    if (markChanged) this.setMarkButtons(existing);
  }

  private setMarkButtons(elements: RowElements): void {
    elements.star?.setAttribute('aria-pressed', String(elements.row.mark === 'important'));
    elements.action?.setAttribute('aria-pressed', String(elements.row.mark === 'action'));
  }

  private make(row: ConversationRow, query: string): RowElements {
    const time = el('span', { class: row.early ? 'time early' : 'time', text: row.time });
    if (row.early) time.title = EARLY_TITLE;
    const speaker = el('span', { class: speakerClass(row.speakerIndex), text: row.speaker });
    const text = el('div', { class: 'text' });
    fillMarked(text, row.text, query);
    const tools = el('span', { class: 'tools' });
    const elements: RowElements = { root: tools, time, speaker, text, star: null, action: null, row, query };
    if (row.kind === 'note') {
      tools.append(
        el('button', {
          class: 'tool',
          text: '×',
          title: 'Delete this note',
          attrs: { 'aria-label': 'Delete this note' },
          on: { click: () => this.handlers.onDeleteNote(elements.row.key.slice(NOTE_PREFIX.length)) },
        }),
      );
    } else {
      // The handlers read the current row of the element: a refresh can change it.
      const toggle = (kind: MarkKind): void => this.handlers.onMark(elements.row.key, elements.row.mark === kind ? null : kind);
      elements.star = el('button', {
        class: 'tool star',
        text: '★',
        title: 'Bookmark: an important line',
        attrs: { 'aria-label': 'Bookmark' },
        on: { click: () => toggle('important') },
      });
      elements.action = el('button', {
        class: 'tool action',
        text: '✓',
        title: 'Action item',
        attrs: { 'aria-label': 'Action item' },
        on: { click: () => toggle('action') },
      });
      tools.append(elements.star, elements.action);
      this.setMarkButtons(elements);
    }
    elements.root = el('div', { class: lineClass(row) }, [el('div', { class: 'meta' }, [time, speaker, tools]), text]);
    if (row.kind !== 'note') {
      // The time works as a button; the text opens the menu on a click, and keeps text selection.
      time.setAttribute('role', 'button');
      time.setAttribute('tabindex', '0');
      time.setAttribute('aria-label', `Ask AI about the line at ${row.time}`);
      time.addEventListener('click', () => this.openMenu(elements));
      time.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          this.openMenu(elements);
        }
      });
      text.addEventListener('click', () => this.openMenu(elements));
    }
    return elements;
  }

  private atEnd(): boolean {
    return this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < FOLLOW_SLACK_PX;
  }

  /** Goes to the newest line at the next frame, after the changes of this update. */
  private scrollToEnd(): void {
    this.following = true;
    this.jump.hidden = true;
    if (this.scrollFrame) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0;
      if (this.following) this.list.scrollTop = this.list.scrollHeight;
    });
  }
}

function lineClass(row: ConversationRow): string {
  const parts = ['line'];
  if (row.kind === 'note') parts.push('note');
  if (row.mark) parts.push(`marked-${row.mark}`);
  if (row.alert) parts.push('alert');
  return parts.join(' ');
}

function speakerClass(index: number): string {
  return index < 0 ? 'who who-note' : `who who-${index % SPEAKER_COLORS}`;
}
