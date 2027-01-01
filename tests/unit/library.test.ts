import { describe, expect, it } from 'vitest';
import { renderMarkdown, renderText } from '../../src/core/exporters/text';
import {
  entryFor,
  expiredIds,
  keywordMatcher,
  recapToReplace,
  retentionDays,
  sanitizeAnnotations,
  shotsInUse,
  transcriptId,
  withAnnotations,
  type SavedRecap,
} from '../../src/core/library';
import { buildTranscript } from '../../src/core/model';
import { prepare } from '../../src/core/pipeline';
import { DEFAULT_POLICY, DEFAULT_SETTINGS, sanitizePolicy, sanitizeSettings } from '../../src/core/settings';

const OPTIONS = { timestamps: true, header: true, participants: true, merge: false, chunkTokens: 6000, chunkOverlapTokens: 200 };

function meeting(recordingId?: string) {
  return buildTranscript(
    [
      { key: 'c1', index: 0, speaker: 'Ana Ruiz', timestamp: null, startMs: 0, text: 'Welcome.' },
      { key: 'c2', index: 1, speaker: 'Sam Lee', timestamp: null, startMs: 65_000, text: 'Mail me at sam@example.com.' },
      { key: 'c3', index: 2, speaker: 'Ana Ruiz', timestamp: null, startMs: 125_000, text: 'Sam will send the budget.' },
    ],
    {
      meeting: { title: 'Weekly sync', start: '2026-12-16T15:00:00-06:00', host: 'test' },
      method: 'captions',
      adapter: 'live-captions',
      ...(recordingId ? { recordingId } : {}),
    },
  );
}

describe('library ids', () => {
  it('uses the recording id of a caption recording', () => {
    expect(transcriptId(meeting('rec-123'))).toBe('rec-123');
  });

  it('gives a second capture of the same transcript the same id', () => {
    const first = meeting();
    const second = { ...meeting(), capture: { ...meeting().capture, capturedAt: '2030-01-01T00:00:00Z' } };
    expect(transcriptId(first)).toBe(transcriptId(second));
    expect(transcriptId(first)).not.toBe(transcriptId({ ...first, meeting: { ...first.meeting, title: 'Other' } }));
  });

  it('keeps the source key of each line', () => {
    expect(meeting().segments.map((segment) => segment.key)).toEqual(['c1', 'c2', 'c3']);
  });
});

describe('bookmarks and notes', () => {
  const annotations = {
    marks: { c3: 'action' as const, c2: 'important' as const },
    notes: [
      { id: 'n2', atMs: null, text: 'Ask about the date.' },
      { id: 'n1', atMs: 70_000, text: 'Budget is late.' },
    ],
  };

  it('puts bookmarks and notes in time order, and action items in tasks', () => {
    const result = withAnnotations(meeting(), annotations);
    expect(result.notes).toEqual(['[1:05] Sam Lee: Mail me at sam@example.com.', '[1:10] Note: Budget is late.', 'Note: Ask about the date.']);
    expect(result.tasks).toEqual(['[2:05] Ana Ruiz: Sam will send the budget.']);
  });

  it('uses the aliases and the redaction in the notes', () => {
    const settings = { ...DEFAULT_SETTINGS, aliases: { 'Sam Lee': 'Samuel' }, redactEmail: true };
    const prepared = prepare(meeting(), settings, DEFAULT_POLICY, undefined, annotations);
    expect(prepared.transcript.notes[0]).toBe('[1:05] Samuel: Mail me at [REDACTED].');
    expect(prepared.transcript.tasks[0]).toContain('Ana Ruiz:');
  });

  it('drops the bookmark of a line that the export filter removes', () => {
    const filter = { speakers: ['s1'], fromMs: null, toMs: null, query: '' };
    const prepared = prepare(meeting(), DEFAULT_SETTINGS, DEFAULT_POLICY, filter, annotations);
    expect(prepared.transcript.notes.some((note) => note.includes('Sam Lee'))).toBe(false);
    expect(prepared.transcript.tasks).toHaveLength(1);
  });

  it('writes the sections before the transcript', () => {
    const transcript = withAnnotations(meeting(), annotations);
    const markdown = renderMarkdown(transcript, OPTIONS);
    expect(markdown).toContain('## Notes and bookmarks');
    expect(markdown).toContain('## Action items\n\n- \\[2:05\\] Ana Ruiz: Sam will send the budget.');
    expect(markdown.indexOf('## Action items')).toBeLessThan(markdown.indexOf('## Transcript'));
    const text = renderText(transcript, OPTIONS);
    expect(text).toContain('Action items\n- [2:05] Ana Ruiz: Sam will send the budget.');
    // No annotations: the file is as before.
    expect(renderText(meeting(), OPTIONS)).not.toContain('Notes and bookmarks');
  });

  it('checks stored annotations', () => {
    expect(sanitizeAnnotations(null)).toEqual({ marks: {}, notes: [] });
    expect(
      sanitizeAnnotations({
        marks: { a: 'important', b: 'other', c: 'action' },
        notes: [{ id: 'x', atMs: 'no', text: 'Kept' }, { id: 'y', text: '  ' }, 5],
      }),
    ).toEqual({ marks: { a: 'important', c: 'action' }, notes: [{ id: 'x', atMs: null, text: 'Kept' }] });
  });
});

describe('retention', () => {
  const day = 86_400_000;
  const now = Date.parse('2026-12-17T12:00:00Z');
  const entries = [
    { ...entryFor(meeting('rec-1'), now - 40 * day, true) },
    { ...entryFor(meeting('rec-2'), now - 2 * day, true) },
  ];

  it('deletes the meetings older than the retention period', () => {
    expect(expiredIds(entries, 30, now)).toEqual(['rec-1']);
    expect(expiredIds(entries, 0, now)).toEqual([]);
  });

  it('lets a policy maximum win over a longer setting', () => {
    expect(retentionDays(30, 0)).toBe(30);
    expect(retentionDays(0, 0)).toBe(0);
    expect(retentionDays(0, 14)).toBe(14);
    expect(retentionDays(30, 14)).toBe(14);
    expect(retentionDays(7, 14)).toBe(7);
  });

  it('describes a meeting for the list', () => {
    expect(entries[0]).toMatchObject({ id: 'rec-1', title: 'Weekly sync', lines: 3, speakers: 2, method: 'captions', ended: true });
  });
});

describe('keyword alerts', () => {
  const match = keywordMatcher(['Joe', 'dead line', 'C++', ' ', 'joe']);

  it('matches whole words and phrases with any letter case', () => {
    expect(match('Thanks, joe.')).toEqual(['Joe']);
    expect(match('The DEAD  LINE is Friday')).toEqual(['dead line']);
    expect(match('We use C++ here')).toEqual(['C++']);
  });

  it('does not match a part of a word', () => {
    expect(match('Joey and Joel')).toEqual([]);
    expect(match('deadline')).toEqual([]);
  });

  it('matches names with accents', () => {
    expect(keywordMatcher(['Zoë'])('Hi Zoë!')).toEqual(['Zoë']);
    expect(keywordMatcher(['Zo'])('Hi Zoë!')).toEqual([]);
  });
});

describe('new settings', () => {
  it('has safe defaults and checks the values', () => {
    expect(sanitizeSettings({})).toMatchObject({ saveToLibrary: true, libraryDays: 30, downloadOnEnd: false, warnCaptionsOff: true, alertKeywords: [] });
    expect(sanitizeSettings({ libraryDays: -5, alertKeywords: [' Joe ', '', 3] })).toMatchObject({ libraryDays: 0, alertKeywords: ['Joe'] });
    expect(sanitizePolicy({ libraryDisabled: true, libraryMaxDays: 9999 })).toMatchObject({ libraryDisabled: true, libraryMaxDays: 3650 });
  });
});

describe('review fixes', () => {
  it('keeps the bookmark on its line when a file with no keys is filtered', () => {
    const model = meeting();
    for (const segment of model.segments) delete segment.key;
    // "i2" is the third line (Ana Ruiz). A speaker filter keeps lines 0 and 2.
    const prepared = prepare(model, DEFAULT_SETTINGS, DEFAULT_POLICY, { speakers: ['s1'], fromMs: null, toMs: null, query: '' }, {
      marks: { i2: 'important' },
      notes: [],
    });
    expect(prepared.transcript.notes).toEqual(['[2:05] Ana Ruiz: Sam will send the budget.']);
  });

  it('gives recurring meetings with the same first line different ids', () => {
    const monday = meeting();
    const tuesday = buildTranscript(
      [
        { key: 'a', index: 0, speaker: 'Ana Ruiz', timestamp: null, startMs: 0, text: 'Welcome.' },
        { key: 'b', index: 1, speaker: 'Ana Ruiz', timestamp: null, startMs: 3000, text: 'Short one today.' },
      ],
      { meeting: { title: 'Weekly sync', start: '2026-12-16T15:00:00-06:00', host: 'test' }, method: 'captions', adapter: 'x' },
    );
    expect(transcriptId(monday)).not.toBe(transcriptId(tuesday));
  });

  it('leaves out timed notes outside the export time range', () => {
    const prepared = prepare(meeting(), DEFAULT_SETTINGS, DEFAULT_POLICY, { speakers: null, fromMs: 60_000, toMs: 100_000, query: '' }, {
      marks: {},
      notes: [
        { id: 'a', atMs: 10_000, text: 'Too early.' },
        { id: 'b', atMs: 70_000, text: 'In range.' },
        { id: 'c', atMs: null, text: 'No time.' },
      ],
    });
    expect(prepared.transcript.notes).toEqual(['[1:10] Note: In range.', 'Note: No time.']);
  });
});

describe('a new capture of the same recap', () => {
  const saved: SavedRecap = { id: 'dom-a', href: 'https://teams.microsoft.com/recap/1', title: 'Design review', first: 'Good morning.', lines: 52 };

  it('replaces the earlier capture when it is longer', () => {
    expect(recapToReplace(saved, { ...saved, id: 'dom-b', lines: 292 })).toBe('dom-a');
  });
  it('keeps the earlier capture of another page, title, or first line', () => {
    expect(recapToReplace(saved, { ...saved, id: 'dom-b', lines: 292, href: 'https://teams.microsoft.com/recap/2' })).toBeUndefined();
    expect(recapToReplace(saved, { ...saved, id: 'dom-b', lines: 292, title: 'Weekly sync' })).toBeUndefined();
    expect(recapToReplace(saved, { ...saved, id: 'dom-b', lines: 292, first: 'Hello.' })).toBeUndefined();
  });
  it('keeps a longer capture when a new one is shorter, and replaces nothing for the same id', () => {
    expect(recapToReplace(saved, { ...saved, id: 'dom-b', lines: 40 })).toBeUndefined();
    expect(recapToReplace(saved, { ...saved })).toBeUndefined();
    expect(recapToReplace(null, saved)).toBeUndefined();
  });
});

describe('screenshot ids in the library index', () => {
  const shot = (id: string) => ({ id, takenAt: 1, offsetMs: 0, width: 16, height: 9, trigger: 'manual' as const });
  it('keeps the ids of the screenshots of a meeting in its entry', () => {
    const transcript = { ...buildTranscript([], { meeting: { title: 'T', host: 'h' }, method: 'captions', adapter: 'a' }), screenshots: [shot('s1'), shot('s2')] };
    expect(entryFor(transcript, 1, false).shots).toEqual(['s1', 's2']);
    expect(entryFor(buildTranscript([], { meeting: { title: 'T', host: 'h' }, method: 'dom', adapter: 'a' }), 1, false).shots).toEqual([]);
  });
  it('collects the ids in use, and names the older entries that have none', () => {
    const base = entryFor(buildTranscript([], { meeting: { title: 'T', host: 'h' }, method: 'dom', adapter: 'a' }), 1, false);
    const { used, unknown } = shotsInUse([
      { ...base, id: 'a', shots: ['s1'] },
      { ...base, id: 'b', shots: [] },
      { ...base, id: 'old', shots: undefined },
    ]);
    expect([...used]).toEqual(['s1']);
    expect(unknown).toEqual(['old']);
  });
});
