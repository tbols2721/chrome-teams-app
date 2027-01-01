import { describe, expect, it } from 'vitest';
import { EXPORTERS, getExporter, type ExportOptions } from '../../src/core/exporters';
import { chunkCompact, estimateTokens } from '../../src/core/exporters/text';
import { buildTranscript, type RawRow } from '../../src/core/model';
import { parseVtt } from '../../src/core/parsers';
import { crc32, zipStore } from '../../src/core/zip';

const OPTIONS: ExportOptions = { timestamps: true, header: true, participants: true, merge: false, chunkTokens: 6000, chunkOverlapTokens: 200 };

const ROWS: RawRow[] = [
  { key: 'a', index: 0, speaker: 'Avery Stone', timestamp: '0:01', text: 'Good morning, team.' },
  { key: 'b', index: 1, speaker: 'Avery Stone', timestamp: '0:04', text: 'We have <two> items & "one" risk.' },
  { key: 'c', index: 2, speaker: 'Blake Rivers', timestamp: '0:10', text: '=SUM(A1:A2) is not a formula here.' },
];

const model = buildTranscript(ROWS, {
  meeting: { title: 'Design review', start: '2026-12-01T15:00:00-06:00', host: 'teams.microsoft.com' },
  method: 'dom',
  adapter: 'test',
  capturedAt: '2026-12-01T16:00:00Z',
});

function text(id: Parameters<typeof getExporter>[0], options: Partial<ExportOptions> = {}): string {
  return getExporter(id).render(model, { ...OPTIONS, ...options }) as string;
}

describe('text exporters', () => {
  it('writes plain text with a header and timestamps', () => {
    expect(text('txt')).toBe(
      [
        'Design review',
        'Date: 2026-12-01',
        'Duration: 13 s',
        'Speakers: Avery Stone, Blake Rivers',
        'Lines: 3',
        '',
        '[0:01] Avery Stone: Good morning, team.',
        '[0:04] Avery Stone: We have <two> items & "one" risk.',
        '[0:10] Blake Rivers: =SUM(A1:A2) is not a formula here.',
        '',
      ].join('\n'),
    );
  });
  it('joins lines of one speaker and can drop the header and the timestamps', () => {
    expect(text('txt', { merge: true, header: false, timestamps: false })).toBe(
      'Avery Stone: Good morning, team. We have <two> items & "one" risk.\nBlake Rivers: =SUM(A1:A2) is not a formula here.\n',
    );
  });
  it('writes Markdown', () => {
    const output = text('md');
    expect(output.startsWith('# Design review\n\n- **Date:** 2026-12-01\n')).toBe(true);
    expect(output).toContain('**Avery Stone** `0:01`  \nGood morning, team.\n');
  });
  it('writes compact text with no timestamps', () => {
    const output = text('compact');
    expect(output.split('\n')[0]).toBe('Meeting: Design review | 2026-12-01 | 13 s | Speakers: Avery Stone, Blake Rivers');
    expect(output).not.toMatch(/\[0:/);
    expect(output.trim().split('\n')).toHaveLength(4);
  });
});

describe('caption exporters', () => {
  it('writes WebVTT that the parser reads back with the same content', () => {
    const output = text('vtt');
    expect(output.startsWith('WEBVTT\n\nNOTE Design review\n\n1\n00:00:01.000 --> 00:00:')).toBe(true);
    expect(output).toContain('<v Avery Stone>We have &lt;two&gt; items &amp; "one" risk.</v>');
    const rows = parseVtt(output);
    expect(rows.map((row) => row.text)).toEqual(ROWS.map((row) => row.text));
    expect(rows.map((row) => row.speaker)).toEqual(ROWS.map((row) => row.speaker));
    expect(rows.map((row) => row.startMs)).toEqual([1000, 4000, 10_000]);
  });
  it('preserves reserved characters in WebVTT voice annotations on a round trip', () => {
    const row: RawRow = { key: 'test', index: 0, speaker: 'Alias & <Lab>', timestamp: '0:01', text: 'Synthetic & <cue>' };
    const sample = buildTranscript([row], {
      meeting: { title: 'Synthetic fixture', host: 'example.invalid' }, method: 'import', adapter: 'test',
    });
    const output = getExporter('vtt').render(sample, OPTIONS) as string;
    expect(output).toContain('<v Alias &amp; &lt;Lab&gt;>Synthetic &amp; &lt;cue&gt;</v>');
    expect(parseVtt(output)[0]?.speaker).toBe(row.speaker);
    expect(parseVtt(output)[0]?.text).toBe(row.text);
  });
  it('encodes every forbidden NOTE arrow and literal CR/LF without creating another cue', () => {
    const row: RawRow = { key: 'test', index: 0, speaker: 'Alias & <Lab>', timestamp: '0:01', text: 'One\rTwo & <cue>' };
    const sample = buildTranscript([row], {
      meeting: { title: 'Title ---> -->> & <x>\r\n\r00:00:04.000 --> 00:00:05.000', host: 'example.invalid' }, method: 'import', adapter: 'test',
    });
    const output = getExporter('vtt').render(sample, OPTIONS) as string;
    const note = output.split('\n')[2]!;
    expect(note).toContain('---&gt; --&gt;&gt; &amp; &lt;x&gt;');
    expect(note).not.toContain('-->');
    expect(output).not.toContain('\r');
    expect(parseVtt(output)).toHaveLength(1);
    expect(parseVtt(output)[0]?.text).toBe('One Two & <cue>');
  });
  it('keeps decoded cue markup harmless in rendered HTML', () => {
    const [row] = parseVtt('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v &lt;Alias&gt;>&lt;script&gt;synthetic&lt;/script&gt;</v>');
    const sample = buildTranscript([row!], {
      meeting: { title: 'Fixture', host: 'example.invalid' }, method: 'import', adapter: 'test',
    });
    const output = getExporter('html').render(sample, OPTIONS) as string;
    expect(output).toContain('&lt;Alias&gt;');
    expect(output).toContain('&lt;script&gt;synthetic&lt;/script&gt;');
    expect(output).not.toContain('<script>');
  });
  it('writes SRT with comma decimals and cue numbers from 1', () => {
    const blocks = text('srt').trim().split('\n\n');
    expect(blocks).toHaveLength(3);
    expect(blocks[0]?.split('\n')[0]).toBe('1');
    expect(blocks[0]?.split('\n')[1]).toMatch(/^00:00:01,000 --> 00:00:0\d,\d{3}$/);
    expect(blocks[2]?.split('\n')[2]).toBe('Blake Rivers: =SUM(A1:A2) is not a formula here.');
  });
  it('gives each cue an end time after its start time', () => {
    for (const row of parseVtt(text('vtt'))) expect(row.endMs ?? 0).toBeGreaterThan(row.startMs ?? 0);
  });
});

describe('data exporters', () => {
  it('writes JSON that is the model', () => {
    expect(JSON.parse(text('json'))).toEqual(model);
  });
  it('writes CSV with quotes, and stops formula injection', () => {
    const lines = text('csv').replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines[0]).toBe('index,start,end,start_ms,end_ms,speaker,text');
    expect(lines).toHaveLength(4);
    expect(lines[2]).toContain('"We have <two> items & ""one"" risk."');
    expect(lines[3]).toContain(`"'=SUM(A1:A2) is not a formula here."`);
  });
  it('writes a DOCX file that is a valid ZIP with the three parts', () => {
    const bytes = getExporter('docx').render(model, OPTIONS) as Uint8Array;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(3);
    const body = new TextDecoder().decode(bytes);
    expect(body).toContain('word/document.xml');
    expect(body).toContain('We have &lt;two&gt; items &amp; &quot;one&quot; risk.');
  });
  it('calculates the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    expect(zipStore([]).length).toBe(22);
  });
});

describe('chunked AI text', () => {
  const many: RawRow[] = Array.from({ length: 200 }, (_, index) => ({
    key: `r${index}`,
    index,
    speaker: index % 2 === 0 ? 'Avery Stone' : 'Blake Rivers',
    timestamp: null,
    text: `Sentence ${index} has some words to fill the line for the token count.`,
  }));
  const long = buildTranscript(many, { meeting: { title: 'Long', host: 'x' }, method: 'dom', adapter: 'test' });

  it('keeps each part below the budget and keeps all lines', () => {
    const parts = chunkCompact(long, { ...OPTIONS, chunkTokens: 400, chunkOverlapTokens: 0 });
    expect(parts.length).toBeGreaterThan(5);
    for (const part of parts) expect(estimateTokens(part.split('\n').slice(1).join('\n'))).toBeLessThanOrEqual(400);
    const body = parts.flatMap((part) => part.split('\n').slice(1));
    expect(body).toHaveLength(200);
    expect(parts[0]?.split('\n')[0]).toBe(`=== Part 1 of ${parts.length} | Long ===`);
  });
  it('repeats lines between parts when overlap is set', () => {
    const parts = chunkCompact(long, { ...OPTIONS, chunkTokens: 400, chunkOverlapTokens: 60 });
    const firstLines = parts[1]?.split('\n') ?? [];
    const previous = parts[0]?.split('\n') ?? [];
    expect(previous).toContain(firstLines[1]);
  });
  it('splits one very long line', () => {
    const one = buildTranscript(
      [{ key: 'x', index: 0, speaker: 'A', timestamp: null, text: 'word '.repeat(2000) }],
      { meeting: { title: 'One', host: 'x' }, method: 'dom', adapter: 'test' },
    );
    expect(chunkCompact(one, { ...OPTIONS, chunkTokens: 300, chunkOverlapTokens: 0 }).length).toBeGreaterThan(5);
  });
});

describe('exporter list', () => {
  it('has ten formats with different identifiers', () => {
    expect(new Set(EXPORTERS.map((exporter) => exporter.id)).size).toBe(10);
    for (const exporter of EXPORTERS) expect(exporter.render(model, OPTIONS).length).toBeGreaterThan(0);
  });
});
