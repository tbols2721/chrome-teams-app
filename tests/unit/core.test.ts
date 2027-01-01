import { describe, expect, it } from 'vitest';
import { checkCompleteness } from '../../src/core/completeness';
import { buildTranscript, isTranscript, type RawRow } from '../../src/core/model';
import { parseStreamJson, parseTranscriptPayload, parseVtt } from '../../src/core/parsers';
import { buildFilename, prepare, renderExport } from '../../src/core/pipeline';
import {
  allowedFormats,
  DEFAULT_POLICY,
  DEFAULT_SETTINGS,
  networkCaptureOn,
  resolveFormat,
  sanitizePolicy,
  sanitizeSettings,
} from '../../src/core/settings';
import { formatDuration, formatShort, formatTimecode, isoClock, isoDate, localIso, parseTimestamp } from '../../src/core/time';
import {
  applyAliases,
  applyRedaction,
  filterTranscript,
  mergeConsecutive,
  NO_FILTER,
  speakerStats,
} from '../../src/core/transforms';

function row(index: number, speaker: string | null, timestamp: string | null, text: string): RawRow {
  return { key: `k${index}`, index, speaker, timestamp, text };
}

const ROWS: RawRow[] = [
  row(0, 'Avery Stone', '0:01', 'Good morning.'),
  row(1, null, '0:04', 'Mail me at avery@example.com or call +1 (555) 010-9999.'),
  row(2, 'Blake Rivers', '0:10', 'The budget is 2026 and the code is Falcon.'),
  row(3, 'Avery Stone', '1:02:03', 'Thank you.'),
];

function sample() {
  return buildTranscript(ROWS, { meeting: { title: 'Design review', start: '2026-12-01T15:00:00-06:00', host: 'teams.microsoft.com' }, method: 'dom', adapter: 'test' });
}

describe('time', () => {
  it('parses offsets', () => {
    expect(parseTimestamp('0:03')).toEqual({ ms: 3000, clock: false });
    expect(parseTimestamp('12:45')).toEqual({ ms: 765_000, clock: false });
    expect(parseTimestamp('1:02:03')).toEqual({ ms: 3_723_000, clock: false });
    expect(parseTimestamp('00:00:03.4500000')).toEqual({ ms: 3450, clock: false });
    expect(parseTimestamp('00:00:16,246')).toEqual({ ms: 16_246, clock: false });
  });
  it('parses clock times', () => {
    expect(parseTimestamp('10:32 AM')).toEqual({ ms: (10 * 60 + 32) * 60_000, clock: true });
    expect(parseTimestamp('12:05 am')?.ms).toBe(5 * 60_000);
    expect(parseTimestamp('1:00 PM')?.ms).toBe(13 * 3_600_000);
  });
  it('rejects text that is not a time', () => {
    for (const text of ['', 'hello', '1:75', '12', '1:2:3:4', '25:61:00', 'Line 3:']) expect(parseTimestamp(text)).toBeNull();
  });
  it('keeps the date and time of a value with its own offset', () => {
    // A meeting at 23:14 in Chicago is on the 16th, not on the 17th in UTC.
    expect(isoDate('2026-12-16T23:14:31-06:00')).toBe('2026-12-16');
    expect(isoClock('2026-12-16T23:14:31-06:00')).toBe('2314');
    // A time with no zone is used as written.
    expect(isoDate('2026-12-01T15:00:00')).toBe('2026-12-01');
    expect(isoClock('2026-12-01T15:00:00')).toBe('1500');
    const now = Date.UTC(2026, 11, 17, 5, 14, 31);
    expect(Date.parse(localIso(now))).toBe(now);
    expect(isoDate('not a date')).toBe('');
  });

  it('formats', () => {
    expect(formatTimecode(3_723_456, '.')).toBe('01:02:03.456');
    expect(formatTimecode(3_723_456, ',')).toBe('01:02:03,456');
    expect(formatShort(65_000)).toBe('1:05');
    expect(formatShort(3_723_000)).toBe('1:02:03');
    expect(formatShort(null)).toBe('');
    expect(formatDuration(45)).toBe('45 s');
    expect(formatDuration(3540)).toBe('59 min');
    expect(formatDuration(3723)).toBe('1 h 02 min');
  });
});

describe('model', () => {
  it('assigns speakers and carries the speaker to lines with no name', () => {
    const model = sample();
    expect(model.speakers.map((speaker) => speaker.name)).toEqual(['Avery Stone', 'Blake Rivers']);
    expect(model.segments.map((segment) => segment.speaker)).toEqual(['s1', 's1', 's2', 's1']);
    expect(model.segments.map((segment) => segment.startMs)).toEqual([1000, 4000, 10_000, 3_723_000]);
  });
  it('calculates end times that do not pass the next start', () => {
    const model = sample();
    expect(model.segments[0]?.endMs).toBe(2000);
    expect(model.segments[1]?.endMs).toBeLessThanOrEqual(10_000);
    expect(model.segments.every((segment) => segment.endMs !== null && segment.endMs > (segment.startMs ?? 0))).toBe(true);
    expect(model.meeting.durationSec).toBeGreaterThanOrEqual(3723);
  });
  it('turns clock times into offsets, also across midnight', () => {
    const model = buildTranscript(
      [row(0, 'A', '11:59 PM', 'one'), row(1, 'A', '12:01 AM', 'two')],
      { meeting: { host: 'x' }, method: 'dom', adapter: 'test' },
    );
    expect(model.segments.map((segment) => segment.startMs)).toEqual([0, 120_000]);
  });
  it('skips empty lines and marks an empty capture as not complete', () => {
    const model = buildTranscript([row(0, 'A', '0:01', '   ')], { meeting: { host: 'x' }, method: 'dom', adapter: 'test' });
    expect(model.segments).toHaveLength(0);
    expect(model.capture.complete).toBe(false);
  });
  it('validates an imported model', () => {
    expect(isTranscript(JSON.parse(JSON.stringify(sample())))).toBe(true);
    expect(isTranscript({ schema: 1 })).toBe(false);
    expect(isTranscript({ ...sample(), schema: 2 })).toBe(false);
    expect(isTranscript({ ...sample(), segments: [{ text: 5 }] })).toBe(false);
  });
});

describe('transforms', () => {
  it('renames and anonymizes speakers', () => {
    expect(applyAliases(sample(), { 'Avery Stone': 'Chair' }, false).speakers[0]?.name).toBe('Chair');
    expect(applyAliases(sample(), {}, true).speakers.map((speaker) => speaker.name)).toEqual(['Speaker 1', 'Speaker 2']);
  });
  it('removes email addresses, phone numbers, and custom patterns', () => {
    const result = applyRedaction(sample(), { email: true, phone: true, custom: ['falcon', '(bad'] });
    expect(result.transcript.segments[1]?.text).toBe('Mail me at [REDACTED] or call [REDACTED].');
    expect(result.transcript.segments[2]?.text).toBe('The budget is 2026 and the code is [REDACTED].');
    expect(result.count).toBe(3);
    expect(result.invalid).toEqual(['(bad']);
  });
  it('does not change the input', () => {
    const model = sample();
    applyRedaction(model, { email: true, phone: true, custom: [] });
    expect(model.segments[1]?.text).toContain('avery@example.com');
  });
  it('filters by speaker, time, and text', () => {
    const model = sample();
    expect(filterTranscript(model, { ...NO_FILTER, speakers: ['s2'] }).segments.map((segment) => segment.text)).toEqual([ROWS[2]?.text]);
    expect(filterTranscript(model, { ...NO_FILTER, fromMs: 4000, toMs: 10_000 }).segments).toHaveLength(2);
    const found = filterTranscript(model, { ...NO_FILTER, query: 'BUDGET' });
    expect(found.segments).toHaveLength(1);
    expect(found.segments[0]?.i).toBe(0);
    expect(found.speakers.map((speaker) => speaker.id)).toEqual(['s2']);
  });
  it('joins consecutive lines and counts talk time', () => {
    expect(mergeConsecutive(sample()).map((block) => block.speaker)).toEqual(['Avery Stone', 'Blake Rivers', 'Avery Stone']);
    const stats = speakerStats(sample());
    expect(stats[0]?.segments).toBe(3);
    expect(stats[0]?.talkMs).toBeGreaterThan(0);
  });
});

describe('completeness', () => {
  const base = { cancelled: false, hitLimit: false };
  it('accepts a full capture', () => {
    expect(checkCompleteness({ ...base, rows: ROWS, expectedCount: 4 })).toEqual({ complete: true, warnings: [] });
  });
  it('reports missing rows and gaps', () => {
    const rows = [ROWS[0], ROWS[3]].filter((item): item is RawRow => item !== undefined);
    const result = checkCompleteness({ ...base, rows, expectedCount: 4 });
    expect(result.complete).toBe(false);
    expect(result.warnings.join(' ')).toMatch(/shows 4/);
    expect(result.warnings.join(' ')).toMatch(/2 line positions are missing/);
  });
  it('reports a cancelled or empty capture', () => {
    expect(checkCompleteness({ rows: ROWS, expectedCount: null, cancelled: true, hitLimit: false }).complete).toBe(false);
    expect(checkCompleteness({ ...base, rows: [], expectedCount: null }).complete).toBe(false);
  });
});

describe('parsers', () => {
  const VTT = `WEBVTT

NOTE a comment

1
00:00:01.200 --> 00:00:05.400
<v Avery Stone>Good &amp; clear.</v>

a1b2/3-0
00:00:06.000 --> 00:00:08.000
<v Blake Rivers>Second line
continues here.</v>
`;
  it('parses WebVTT with voice tags', () => {
    const rows = parseVtt(VTT);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ speaker: 'Avery Stone', startMs: 1200, endMs: 5400, text: 'Good & clear.' });
    expect(rows[1]?.text).toBe('Second line continues here.');
  });
  it('extracts nested cue tags once and retains literal escaped text and incomplete tails', () => {
    const source = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Alias &amp; &lt;Lab&gt;><b>Bold <i>words</i></b> &lt;script&gt; &amp;lt;escaped&amp;gt; <unfinished';
    const rows = parseVtt(source);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.speaker).toBe('Alias & <Lab>');
    expect(rows[0]?.text).toBe('Bold words <script> &lt;escaped&gt; <unfinished');
    const malformed = parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nA <scr<script>ipt> B')[0];
    expect(malformed?.text).toBe('A ipt> B');
  });
  it('parses the Stream JSON payload and rejects other JSON', () => {
    const payload = {
      entries: [
        { id: 'e1', text: 'Hello.', speakerDisplayName: 'Avery Stone', startOffset: '00:00:03.4500000', endOffset: '00:00:05.0000000' },
        { id: 'e2', text: 'Hi.', speakerDisplayName: '', startOffset: '00:00:06.0000000', endOffset: '00:00:07.0000000' },
      ],
    };
    const rows = parseStreamJson(payload);
    expect(rows?.[0]).toMatchObject({ key: 'e1', speaker: 'Avery Stone', startMs: 3450, endMs: 5000 });
    expect(rows?.[1]?.speaker).toBeNull();
    expect(parseStreamJson({ entries: [{ text: 5 }] })).toBeNull();
    expect(parseStreamJson({ entries: [{ text: 'no times' }] })).toBeNull();
    expect(parseStreamJson({ value: [] })).toBeNull();
    expect(parseTranscriptPayload(JSON.stringify(payload))).toHaveLength(2);
    expect(parseTranscriptPayload(VTT)).toHaveLength(2);
    expect(parseTranscriptPayload('<html>')).toBeNull();
  });
});

describe('settings and policy', () => {
  it('repairs invalid stored settings', () => {
    const settings = sanitizeSettings({ defaultFormat: 'exe', chunkTokens: 1, aliases: { A: ' B ', C: 5 }, redactCustom: ['x', 7], customSelectors: { row: '' } });
    expect(settings.defaultFormat).toBe(DEFAULT_SETTINGS.defaultFormat);
    expect(settings.chunkTokens).toBe(200);
    expect(settings.aliases).toEqual({ A: 'B' });
    expect(settings.redactCustom).toEqual(['x']);
    expect(settings.customSelectors).toBeNull();
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });
  it('applies the policy', () => {
    const policy = sanitizePolicy({ allowedFormats: ['json', 'nope'], networkCaptureDisabled: true });
    expect(allowedFormats(policy)).toEqual(['json']);
    expect(resolveFormat('md', policy)).toBe('json');
    expect(networkCaptureOn({ ...DEFAULT_SETTINGS, networkCapture: true }, policy)).toBe(false);
    expect(sanitizePolicy({ allowedFormats: [] }).exportDisabled).toBe(true);
    expect(resolveFormat('md', sanitizePolicy({ exportDisabled: true }))).toBeNull();
    expect(sanitizePolicy(undefined)).toEqual(DEFAULT_POLICY);
  });
  it('forces redaction from the policy', () => {
    const prepared = prepare(sample(), DEFAULT_SETTINGS, sanitizePolicy({ forceRedaction: true, redactionPatterns: ['Falcon'] }));
    expect(prepared.redactions).toBe(3);
    expect(JSON.stringify(prepared.transcript)).not.toContain('example.com');
  });
});

describe('file names', () => {
  it('fills the template and removes characters that a file system refuses', () => {
    const model = sample();
    model.meeting.title = 'Q4: plan / review?';
    expect(buildFilename('{title}_{date}', model, 'md')).toBe('Q4_plan_review_2026-12-01.md');
    expect(buildFilename('{date}-{time}-{format}', model, 'vtt')).toBe('2026-12-01-1500-vtt.vtt');
    expect(buildFilename('///', model, 'txt')).toBe('transcript.txt');
    expect(renderExport(model, 'docx', DEFAULT_SETTINGS).filename.endsWith('.docx')).toBe(true);
  });
});
