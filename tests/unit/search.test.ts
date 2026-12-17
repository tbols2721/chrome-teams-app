import { describe, expect, it } from 'vitest';
import { entryFor, sanitizeAnnotations } from '../../src/core/library';
import { buildTranscript } from '../../src/core/model';
import { markedParts, matchRanges, parseQuery, searchLibrary, type SearchSource } from '../../src/core/search';

function source(title: string, lines: Array<[string, string]>, notes?: unknown): SearchSource {
  const transcript = buildTranscript(
    lines.map(([speaker, text], index) => ({ key: `${title}-${index}`, index, speaker, timestamp: null, startMs: index * 60_000, text })),
    { meeting: { title, host: 'test' }, method: 'dom', adapter: 'test' },
  );
  return { entry: entryFor(transcript, 1, true), transcript, ...(notes ? { annotations: sanitizeAnnotations(notes) } : {}) };
}

const library = [
  source('Northwind weekly', [
    ['Ana Ruiz', 'The invented budget is approved.'],
    ['Sam Lee', 'I will send the budget on Friday.'],
    ['Sam Lee', 'The pilot starts in March.'],
  ], { marks: {}, notes: [{ id: 'n1', atMs: 60_000, text: 'Budget owner is Sam.' }], summary: { text: '## Decisions\n- Budget approved. [0:00]', template: 'standard', model: 'm', createdAt: 1 } }),
  source('Contoso kickoff', [['Dana Park', 'No budget talk today, only the scope.']]),
  source('Internal sync', [['Lee Chen', 'Lunch is at noon.']]),
];

describe('search across saved meetings', () => {
  it('reads words and "phrases in quotes"', () => {
    expect(parseQuery('  Budget  "send the"  budget ')).toEqual(['budget', 'send the']);
    expect(parseQuery('   ')).toEqual([]);
  });
  it('finds the meetings with all the words, notes first, then the lines in time order', () => {
    const results = searchLibrary(library, 'budget');
    expect(results.map((result) => result.entry.title)).toEqual(['Northwind weekly', 'Contoso kickoff']);
    expect(results[0]!.hits.map((hit) => hit.kind)).toEqual(['meeting-notes', 'note', 'line', 'line']);
    expect(results[0]!.hits[2]).toMatchObject({ kind: 'line', key: 'Northwind weekly-0', startMs: 0, speaker: 'Ana Ruiz' });
  });
  it('matches the speaker name too, and phrases as a whole', () => {
    expect(searchLibrary(library, 'sam budget').flatMap((result) => result.hits.filter((hit) => hit.kind === 'line').map((hit) => hit.text))).toEqual([
      'I will send the budget on Friday.',
    ]);
    expect(searchLibrary(library, '"budget talk"').map((result) => result.entry.title)).toEqual(['Contoso kickoff']);
    expect(searchLibrary(library, 'nothing-like-this')).toEqual([]);
    expect(searchLibrary(library, '')).toEqual([]);
  });
  it('keeps the first hits of a meeting and counts all', () => {
    const [result] = searchLibrary(library, 'the', { hits: 2, meetings: 1 });
    expect(result!.hits).toHaveLength(2);
    expect(result!.total).toBeGreaterThan(2);
  });
  it('marks the matching parts, and shortens a long line around the first match', () => {
    expect(matchRanges('Budget and budgets', ['budget'])).toEqual([[0, 6], [11, 17]]);
    expect(markedParts('The budget is set.', [[4, 10]])).toEqual([
      { text: 'The ', mark: false },
      { text: 'budget', mark: true },
      { text: ' is set.', mark: false },
    ]);
    const long = `${'a'.repeat(300)} budget ${'b'.repeat(300)}`;
    const parts = markedParts(long, matchRanges(long, ['budget']));
    expect(parts[0]!.text).toBe('…');
    expect(parts.at(-1)!.text).toBe('…');
    expect(parts.some((part) => part.mark && part.text === 'budget')).toBe(true);
  });
});
