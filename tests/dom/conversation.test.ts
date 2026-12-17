// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { buildTranscript } from '../../src/core/model';
import { ConversationView, conversationRows, filterRows, RowCache, WINDOW_LINES } from '../../src/sidepanel/conversation';

function captions(lines: Array<[string, number | null, string]>) {
  return buildTranscript(
    lines.map(([speaker, startMs, text], index) => ({ key: `c${index}`, index, speaker, timestamp: null, startMs, text })),
    { meeting: { title: 'Weekly sync', start: '2026-12-16T23:14:00-06:00', host: 'test' }, method: 'captions', adapter: 'live-captions' },
  );
}

describe('conversation view', () => {
  it('gives each line a clock time and a speaker', () => {
    const rows = conversationRows(
      captions([
        ['Ana Ruiz', null, 'Already on the screen.'],
        ['Ana Ruiz', 0, 'Good evening.'],
        ['Sam Lee', 65_000, 'Evening.'],
      ]),
      'clock',
      'en-US',
    );
    expect(rows.map((row) => row.speaker)).toEqual(['Ana Ruiz', 'Ana Ruiz', 'Sam Lee']);
    expect(rows.map((row) => row.speakerIndex)).toEqual([0, 0, 1]);
    // A line from before the recording: "before" the start time.
    expect(rows[0]!.early).toBe(true);
    expect(rows[0]!.time).toMatch(/^before \d{1,2}:\d{2}\s?[AP]M$/);
    // The clock time is in the time zone of this computer, so compare the two times.
    const first = Date.parse('2026-12-16T23:14:00-06:00');
    const format = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
    expect(rows[1]!.time).toBe(format.format(new Date(first)));
    expect(rows[2]!.time).toBe(format.format(new Date(first + 65_000)));
  });

  it('shows the time from the start when the user selects it', () => {
    const rows = conversationRows(captions([['Ana Ruiz', null, 'Old.'], ['Sam Lee', 65_000, 'Evening.']]), 'offset');
    expect(rows.map((row) => row.time)).toEqual(['before 0:00', '1:05']);
  });

  it('filters by text and by speaker', () => {
    const rows = conversationRows(
      captions([
        ['Ana Ruiz', 0, 'The budget is ready.'],
        ['Sam Lee', 1000, 'Send me the BUDGET.'],
        ['Ana Ruiz', 2000, 'Done.'],
      ]),
    );
    expect(filterRows(rows, { query: 'budget', speaker: '' }).map((row) => row.text)).toEqual([
      'The budget is ready.',
      'Send me the BUDGET.',
    ]);
    expect(filterRows(rows, { query: 'budget', speaker: 'Ana Ruiz' })).toHaveLength(1);
    // The search also finds the speaker name.
    expect(filterRows(rows, { query: 'sam', speaker: '' })).toHaveLength(1);
  });

  it('marks the matches and counts the lines that the search keeps', () => {
    const view = new ConversationView();
    document.body.append(view.element);
    view.update(captions([['Ana Ruiz', 0, 'Budget, then budget.'], ['Sam Lee', 1000, 'Lunch.']]));
    const search = view.element.querySelector<HTMLInputElement>('input[type=search]')!;
    search.value = 'budget';
    search.dispatchEvent(new Event('input'));
    const lines = view.element.querySelectorAll('.line');
    expect(lines).toHaveLength(1);
    expect([...lines[0]!.querySelectorAll('mark')].map((mark) => mark.textContent)).toEqual(['Budget', 'budget']);
    expect(lines[0]!.querySelector('.text')!.textContent).toBe('Budget, then budget.');
    expect(view.element.textContent).toContain('1 of 2 lines');
    const speaker = view.element.querySelector<HTMLSelectElement>('select[aria-label="Show the lines of"]')!;
    search.value = '';
    search.dispatchEvent(new Event('input'));
    speaker.value = 'Sam Lee';
    speaker.dispatchEvent(new Event('change'));
    expect([...view.element.querySelectorAll('.line .text')].map((text) => text.textContent)).toEqual(['Lunch.']);
  });

  it('updates the changed rows and adds new rows in place', () => {
    const view = new ConversationView();
    document.body.append(view.element);
    view.update(captions([['Ana Ruiz', 0, 'Hello']]));
    const firstRow = view.element.querySelector('.line');
    view.update(captions([['Ana Ruiz', 0, 'Hello there.'], ['Sam Lee', 2000, 'Hi.']]));
    const lines = [...view.element.querySelectorAll('.line')];
    expect(lines).toHaveLength(2);
    // The first row is the same element, with the new text.
    expect(lines[0]).toBe(firstRow);
    expect(lines[0]!.querySelector('.text')!.textContent).toBe('Hello there.');
    expect(lines[1]!.querySelector('.who')!.textContent).toBe('Sam Lee');
    view.update(null);
    expect(view.element.querySelectorAll('.line')).toHaveLength(0);
  });
});

describe('bookmarks, notes, and alerts in the conversation', () => {
  const transcript = () =>
    captions([
      ['Ana Ruiz', 0, 'Welcome.'],
      ['Sam Lee', 60_000, 'Joe owns the budget.'],
      ['Ana Ruiz', 120_000, 'Thanks.'],
    ]);

  it('puts each note after the last line before it', () => {
    const rows = conversationRows(transcript(), 'offset', undefined, {
      annotations: {
        marks: { c1: 'important' },
        notes: [
          { id: 'late', atMs: null, text: 'No time.' },
          { id: 'mid', atMs: 90_000, text: 'Between.' },
        ],
      },
      keywords: ['joe'],
    });
    expect(rows.map((row) => `${row.kind}:${row.time}:${row.text}`)).toEqual([
      'line:0:00:Welcome.',
      'line:1:00:Joe owns the budget.',
      'note:1:30:Between.',
      'line:2:00:Thanks.',
      'note:Note:No time.',
    ]);
    expect(rows[1]!.mark).toBe('important');
    expect(rows[1]!.alert).toBe(true);
    expect(rows[0]!.alert).toBe(false);
    expect(filterRows(rows, { query: '', speaker: '', marked: true }).map((row) => row.text)).toEqual([
      'Joe owns the budget.',
      'Between.',
      'No time.',
    ]);
  });

  it('sends the bookmark and note actions, and shows the marks', () => {
    const calls: string[] = [];
    const view = new ConversationView({
      onMark: (key, kind) => calls.push(`mark ${key} ${kind}`),
      onAddNote: (text) => calls.push(`note ${text}`),
      onDeleteNote: (id) => calls.push(`delete ${id}`),
    });
    document.body.append(view.element);
    view.update(transcript(), { annotations: { marks: {}, notes: [] } });
    const star = view.element.querySelectorAll<HTMLButtonElement>('button[aria-label="Bookmark"]')[1]!;
    star.click();
    view.update(transcript(), { annotations: { marks: { c1: 'important' }, notes: [{ id: 'n1', atMs: 70_000, text: 'Mine.' }] } });
    expect(star.getAttribute('aria-pressed')).toBe('true');
    expect(view.element.querySelectorAll('.line.marked-important')).toHaveLength(1);
    // A second click takes the bookmark away.
    star.click();
    view.element.querySelector<HTMLButtonElement>('button[aria-label="Action item"]')!.click();
    const note = view.element.querySelector<HTMLInputElement>('input[aria-label="New note"]')!;
    note.value = '  Call Joe  ';
    note.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    view.element.querySelector<HTMLButtonElement>('button[aria-label="Delete this note"]')!.click();
    expect(calls).toEqual(['mark c1 important', 'mark c1 null', 'mark c0 action', 'note Call Joe', 'delete n1']);
    expect(note.value).toBe('');
    expect(view.element.querySelector('.line.note .text')!.textContent).toBe('Mine.');
  });
});

describe('Ask Claude from a line', () => {
  // jsdom has no layout, so no scrollIntoView.
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  function view(calls: string[]) {
    const made = new ConversationView({
      onMark: () => undefined,
      onAddNote: () => undefined,
      onDeleteNote: () => undefined,
      onAsk: (action, line, question) => calls.push(`${action} ${line.key} ${line.speaker} "${line.quote}"${question ? ` ${question}` : ''}`),
      onQuote: (line) => calls.push(`quote ${line.key}`),
    });
    document.body.append(made.element);
    made.update(captions([['Ana Ruiz', 0, 'Revenue grew 40 percent.'], ['Sam Lee', 60_000, 'Let us check that.']]), {});
    return made;
  }
  const menuButton = (root: HTMLElement, label: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('.ask-menu button')].find((button) => button.textContent === label)!;

  it('does nothing on a click while Ask Claude is off', () => {
    const calls: string[] = [];
    const made = view(calls);
    made.element.querySelector<HTMLElement>('.line .time')!.click();
    expect(made.element.querySelector('.ask-menu')).toBeNull();
    made.element.remove();
  });

  it('opens the menu under the line from the time or the text, and asks', () => {
    const calls: string[] = [];
    const made = view(calls);
    made.setAsk(true);
    const lines = made.element.querySelectorAll<HTMLElement>('.line');
    lines[0]!.querySelector<HTMLElement>('.time')!.click();
    const menu = made.element.querySelector<HTMLElement>('.ask-menu')!;
    expect(menu.hidden).toBe(false);
    expect(menu.previousElementSibling).toBe(lines[0]);
    expect(menu.textContent).toContain('Ana Ruiz');
    menuButton(made.element, 'Verify this').click();
    expect(made.element.querySelector('.ask-menu')).toBeNull();

    lines[1]!.querySelector<HTMLElement>('.text')!.click();
    menuButton(made.element, 'What are they talking about?').click();

    lines[1]!.querySelector<HTMLElement>('.text')!.click();
    const input = made.element.querySelector<HTMLInputElement>('.ask-menu input')!;
    input.value = 'Who checks it?';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));

    lines[0]!.querySelector<HTMLElement>('.time')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    menuButton(made.element, 'Copy quote').click();

    expect(calls).toEqual([
      'verify c0 Ana Ruiz "Revenue grew 40 percent."',
      'explain c1 Sam Lee "Let us check that."',
      'ask c1 Sam Lee "Let us check that." Who checks it?',
      'quote c0',
    ]);
    made.element.remove();
  });

  it('asks about the selected part of a line', () => {
    const calls: string[] = [];
    const made = view(calls);
    made.setAsk(true);
    const text = made.element.querySelector<HTMLElement>('.line .text')!;
    const range = document.createRange();
    range.setStart(text.firstChild!, 0);
    range.setEnd(text.firstChild!, 'Revenue grew'.length);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    text.click();
    menuButton(made.element, 'Research this').click();
    window.getSelection()!.removeAllRanges();
    expect(calls).toEqual(['research c0 Ana Ruiz "Revenue grew"']);
    made.element.remove();
  });

  it('shows why a question cannot go, and closes the menu when turned off', () => {
    const made = view([]);
    made.setAsk(true, 'Add your Claude API key in Options.');
    made.element.querySelector<HTMLElement>('.line .time')!.click();
    expect(made.element.querySelector('.ask-menu')!.textContent).toContain('Add your Claude API key');
    made.setAsk(false);
    expect(made.element.querySelector('.ask-menu')).toBeNull();
    made.element.remove();
  });

  it('reveals a cited line, and clears a filter that hides it', () => {
    const made = view([]);
    const search = made.element.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'check';
    search.dispatchEvent(new Event('input'));
    expect(made.element.querySelectorAll('.line')).toHaveLength(1);
    expect(made.reveal('c0')).toBe(true);
    expect(search.value).toBe('');
    const lines = made.element.querySelectorAll('.line');
    expect(lines).toHaveLength(2);
    expect(lines[0]!.classList.contains('flash')).toBe(true);
    expect(made.reveal('missing')).toBe(false);
    made.element.remove();
  });
});

describe('a long meeting in the conversation', () => {
  Element.prototype.scrollIntoView ??= function scrollIntoView() {};
  const long = (count: number) =>
    captions(Array.from({ length: count }, (_, index): [string, number | null, string] => [index % 2 ? 'Sam Lee' : 'Ana Ruiz', index * 1000, `Line ${index + 1}.`]));
  const texts = (view: ConversationView) => [...view.element.querySelectorAll('.line .text')].map((item) => item.textContent);

  it('puts only the newest lines in the page, and counts them all', () => {
    const view = new ConversationView();
    document.body.append(view.element);
    view.update(long(1000));
    expect(view.element.querySelectorAll('.line')).toHaveLength(WINDOW_LINES);
    expect(texts(view).at(-1)).toBe('Line 1000.');
    expect(view.element.querySelector('.line-count')!.textContent).toBe('1000 lines');
    const earlier = view.element.querySelector<HTMLButtonElement>('button.earlier')!;
    expect(earlier.hidden).toBe(false);
    expect(earlier.textContent).toBe('Show earlier lines (700 more)');
    // Earlier lines go in front of the others; the rows that were there stay the same elements.
    const kept = view.element.querySelectorAll('.line')[0];
    earlier.click();
    expect(view.element.querySelectorAll('.line')).toHaveLength(2 * WINDOW_LINES);
    expect(view.element.querySelectorAll('.line')[WINDOW_LINES]).toBe(kept);
    expect(texts(view)[0]).toBe('Line 401.');
    view.element.remove();
  });

  it('brings an early line into the page to reveal it, and keeps the search over all lines', () => {
    const view = new ConversationView();
    document.body.append(view.element);
    view.update(long(1000));
    expect(view.reveal('c4')).toBe(true);
    expect(texts(view)[0]).toBe('Line 1.');
    const line5 = [...view.element.querySelectorAll('.line')].find((row) => row.textContent?.includes('Line 5.'));
    expect(line5?.classList.contains('flash')).toBe(true);
    const search = view.element.querySelector<HTMLInputElement>('input[type="search"]')!;
    search.value = 'Line 12';
    search.dispatchEvent(new Event('input'));
    // Line 12, 120-129, and 1200+ (none): all from the whole meeting.
    expect(texts(view)).toEqual(['Line 12.', ...Array.from({ length: 10 }, (_, index) => `Line ${120 + index}.`)]);
    view.element.remove();
  });

  it('drops its oldest lines while it follows a live meeting', () => {
    const view = new ConversationView();
    document.body.append(view.element);
    view.update(long(250));
    expect(view.element.querySelectorAll('.line')).toHaveLength(250);
    view.update(long(700));
    // It follows the newest line: past TRIM_LINES rows, it goes back to the newest WINDOW_LINES.
    expect(view.element.querySelectorAll('.line')).toHaveLength(WINDOW_LINES);
    expect(texts(view).at(-1)).toBe('Line 700.');
    view.update(long(701));
    expect(view.element.querySelectorAll('.line')).toHaveLength(WINDOW_LINES + 1);
    view.element.remove();
  });

  it('formats each time once for a view', () => {
    const cache = new RowCache();
    let calls = 0;
    const format = (ms: number) => {
      calls += 1;
      return String(ms);
    };
    expect(cache.time('a', 5, format)).toBe('5');
    expect(cache.time('a', 5, format)).toBe('5');
    expect(calls).toBe(1);
    expect(cache.time('b', 5, format)).toBe('5');
    expect(calls).toBe(2);
  });
});
