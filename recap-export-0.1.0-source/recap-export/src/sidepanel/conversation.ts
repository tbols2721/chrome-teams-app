// The conversation view of the side panel: each line with its time and
// speaker. In a meeting it gets new caption lines about one time a second and
// follows the newest line, unless the user scrolls up to read. A search box
// and a speaker menu filter the lines; the matches are marked. The user can
// bookmark a line, mark it as an action item, and add notes with the time.

import { keywordMatcher, segmentKey, type Annotations, type MarkKind } from '../core/library';
import { speakerName, type Transcript } from '../core/model';
import { formatShort } from '../core/time';
import { clear, el } from '../shared/dom';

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
}

const FOLLOW_SLACK_PX = 48;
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

/** The rows of the view, with the notes in time order. Pure, so a test can check it. */
export function conversationRows(
  transcript: Transcript,
  mode: TimeMode = 'clock',
  locale?: string,
  extras: ConversationExtras = {},
): ConversationRow[] {
  const format = timeFormatter(transcript, mode, locale);
  const order = new Map(transcript.speakers.map((speaker, index) => [speaker.id, index]));
  const marks = extras.annotations?.marks ?? {};
  const match = extras.keywords && extras.keywords.length > 0 ? keywordMatcher(extras.keywords) : null;
  const rows: ConversationRow[] = transcript.segments.map((segment) => {
    const early = segment.startMs === null;
    const key = segmentKey(segment);
    return {
      key,
      time: early ? format.early : format.at(segment.startMs ?? 0),
      early,
      speaker: speakerName(transcript, segment.speaker),
      speakerIndex: order.get(segment.speaker) ?? 0,
      text: segment.text,
      kind: 'line',
      mark: marks[key] ?? null,
      alert: match ? match(segment.text).length > 0 : false,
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
  private readonly empty: HTMLElement;
  private readonly search: HTMLInputElement;
  private readonly speakerSelect: HTMLSelectElement;
  private readonly timeSelect: HTMLSelectElement;
  private readonly markedCheck: HTMLInputElement;
  private readonly count: HTMLElement;
  private readonly noteInput: HTMLInputElement;
  private rows: RowElements[] = [];
  private transcript: Transcript | null = null;
  private extras: ConversationExtras = {};
  private filter: ConversationFilter = { query: '', speaker: '', marked: false };
  private mode: TimeMode = 'clock';
  private speakerNames = '';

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
    this.count = el('span', { class: 'quiet small', attrs: { 'aria-live': 'polite' } });

    this.empty = el('p', { class: 'quiet small', text: 'No lines yet.' });
    this.list = el('div', {
      class: 'conversation',
      attrs: { role: 'log', 'aria-label': 'Conversation', tabindex: '0' },
    });
    this.jump = el('button', { class: 'jump', text: 'New lines: go to the newest', hidden: true });
    this.jump.addEventListener('click', () => this.scrollToEnd());
    this.list.addEventListener('scroll', () => {
      if (this.atEnd()) this.jump.hidden = true;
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
    this.renderSpeakerMenu();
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
  private render(filterChanged: boolean): void {
    const all = this.transcript ? conversationRows(this.transcript, this.mode, undefined, this.extras) : [];
    const next = filterRows(all, this.filter);
    const follow = filterChanged || this.atEnd();
    const before = this.rows.length;
    const query = this.filter.query;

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

    const lines = all.filter((row) => row.kind !== 'note').length;
    const filtered = this.filter.query.trim() !== '' || this.filter.speaker !== '' || this.filter.marked === true;
    const shown = next.filter((row) => row.kind !== 'note').length;
    this.count.textContent = lines === 0 ? '' : filtered ? `${shown} of ${lines} lines` : `${lines} lines`;
    this.empty.textContent = all.length === 0 ? 'No lines yet.' : 'No line matches.';
    this.empty.hidden = next.length > 0;
    this.list.hidden = next.length === 0;
    if (follow) {
      this.scrollToEnd();
    } else if (next.length > before) {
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
    existing.root.className = lineClass(row);
    existing.row = row;
    existing.query = query;
    this.setMarkButtons(existing);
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
    return elements;
  }

  private atEnd(): boolean {
    return this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < FOLLOW_SLACK_PX;
  }

  private scrollToEnd(): void {
    this.list.scrollTop = this.list.scrollHeight;
    this.jump.hidden = true;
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
