import { describe, expect, it } from 'vitest';
import { getExporter, type ExportOptions } from '../../src/core/exporters';
import { buildTranscript, isTranscript, type RawRow, type Transcript } from '../../src/core/model';
import { prepare, renderExport } from '../../src/core/pipeline';
import {
  dataUrlBytes,
  fitSize,
  imageDifference,
  isBlank,
  newShotId,
  placeScreenshots,
  sanitizeScreenshots,
  shotCaption,
  shotsInRange,
  withOffsets,
  type Screenshot,
} from '../../src/core/screenshots';
import { DEFAULT_POLICY, sanitizeSettings } from '../../src/core/settings';
import { toBlocks } from '../../src/core/transforms';
import { formatShort } from '../../src/core/time';

const OPTIONS: ExportOptions = { timestamps: true, header: true, participants: true, merge: false, chunkTokens: 6000, chunkOverlapTokens: 200 };
// A 1x1 JPEG is not needed: the exporters copy the bytes as they are.
const IMAGE = `data:image/jpeg;base64,${btoa('\xff\xd8\xff\xe0 invented image bytes \xff\xd9')}`;

const ROWS: RawRow[] = [
  { key: 'a', index: 0, speaker: 'Avery Stone', timestamp: '0:01', text: 'Here is the plan.' },
  { key: 'b', index: 1, speaker: 'Blake Rivers', timestamp: '0:30', text: 'The second slide <b>shows</b> the costs.' },
  { key: 'c', index: 2, speaker: 'Avery Stone', timestamp: '1:10', text: 'Questions?' },
];

function shot(id: string, offsetMs: number | null, extra: Partial<Screenshot> = {}): Screenshot {
  return { id, takenAt: 1_800_000_000_000 + (offsetMs ?? 0), offsetMs, width: 1600, height: 900, trigger: 'manual', ...extra };
}

function meeting(shots: Screenshot[]): Transcript {
  const model = buildTranscript(ROWS, {
    meeting: { title: 'Budget <review>', start: '2026-12-01T15:00:00-06:00', host: 'teams.microsoft.com' },
    method: 'captions',
    adapter: 'test',
    capturedAt: '2026-12-01T16:00:00Z',
  });
  return { ...model, screenshots: shots };
}

describe('screenshot references', () => {
  it('makes ids that storage keys accept', () => {
    const id = newShotId(1_800_000_000_000, () => 0.5);
    expect(id).toMatch(/^s[0-9a-z]{9,12}$/);
    expect(newShotId(1_800_000_000_000, () => 0.25)).not.toBe(id);
  });
  it('keeps valid references and drops the others', () => {
    const clean = sanitizeScreenshots([
      shot('s1', 1000, { sharer: '  Ana Ruiz ', data: 'javascript:alert(1)' }),
      { id: '../etc', takenAt: 1, width: 1, height: 1 },
      { id: 's2', takenAt: 'x' },
      null,
      { ...shot('s3', null), trigger: 'other' },
    ]);
    expect(clean.map((item) => item.id)).toEqual(['s1', 's3']);
    expect(clean[0]!.sharer).toBe('Ana Ruiz');
    expect(clean[0]!.data).toBeUndefined();
    expect(clean[1]!.trigger).toBe('manual');
    expect(sanitizeScreenshots('nothing')).toEqual([]);
  });
  it('sets the time in the meeting from the start of the recording', () => {
    const [item] = withOffsets([shot('s1', null, { takenAt: 10_500 })], 10_000);
    expect(item!.offsetMs).toBe(500);
    expect(withOffsets([shot('s1', 5)], 0)[0]!.offsetMs).toBeNull();
  });
  it('accepts a transcript with screenshots and refuses a bad list', () => {
    expect(isTranscript(meeting([shot('s1', 1000)]))).toBe(true);
    expect(isTranscript({ ...meeting([]), screenshots: [{ id: 3 }] })).toBe(false);
  });
});

describe('placement', () => {
  const blocks = toBlocks(meeting([]));
  it('puts each screenshot before the first line that starts after it', () => {
    const placed = placeScreenshots(blocks, [shot('late', 40_000), shot('early', 0), shot('none', null), shot('mid', 1_000)]);
    expect(placed.map((item) => (item.kind === 'shot' ? item.shot.id : item.block.startMs))).toEqual([
      'early',
      1000,
      'mid',
      30000,
      'late',
      70000,
      'none',
    ]);
  });
  it('keeps the screenshots of a time range', () => {
    const shots = [shot('a', 1000), shot('b', 50_000), shot('c', null)];
    expect(shotsInRange(shots, 10_000, null).map((item) => item.id)).toEqual(['b']);
    expect(shotsInRange(shots, null, null)).toHaveLength(3);
  });
  it('writes a caption with the time and the person who shared', () => {
    expect(shotCaption(shot('a', 65_000, { sharer: 'Ana Ruiz' }), formatShort)).toBe('Screenshot at 1:05, shared by Ana Ruiz');
    expect(shotCaption(shot('a', null), formatShort)).toBe('Screenshot');
  });
});

describe('change detection', () => {
  it('measures the share of changed pixels', () => {
    const a = new Uint8Array(100).fill(100);
    const noise = a.map((value, index) => value + (index % 2 ? 10 : -10));
    const slide = a.map((value, index) => (index < 30 ? 250 : value));
    expect(imageDifference(a, noise)).toBe(0);
    expect(imageDifference(a, slide)).toBeCloseTo(0.3);
    expect(imageDifference(a, new Uint8Array(5))).toBe(1);
  });
  it('sees a frame that the page did not draw yet', () => {
    expect(isBlank(new Uint8Array(50))).toBe(true);
    expect(isBlank(Uint8Array.from([0, 200, 30]))).toBe(false);
  });
  it('scales a large frame down and keeps a small one', () => {
    expect(fitSize(3840, 2160)).toEqual({ width: 1920, height: 1080 });
    expect(fitSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
  it('reads the bytes of a data URL', () => {
    expect(dataUrlBytes('data:image/jpeg;base64,AAEC')).toEqual(Uint8Array.from([0, 1, 2]));
    expect(dataUrlBytes('data:text/html;base64,AAEC')).toBeNull();
  });
});

describe('screenshots in the exports', () => {
  const withImage = meeting([shot('s1', 20_000, { sharer: 'Ana Ruiz', data: IMAGE }), shot('s2', 60_000)]);

  it('marks the place in plain text and Markdown', () => {
    const txt = getExporter('txt').render(withImage, OPTIONS) as string;
    expect(txt).toContain('[0:01] Avery Stone: Here is the plan.\n[Screenshot at 0:20, shared by Ana Ruiz]\n[0:30] Blake Rivers');
    const md = getExporter('md').render(withImage, OPTIONS) as string;
    expect(md).toContain('*Screenshot at 0:20, shared by Ana Ruiz (the image is in the Word and Web page exports)*');
  });
  it('embeds the images in Word, at their place', () => {
    const bytes = getExporter('docx').render(withImage, OPTIONS) as Uint8Array;
    const body = new TextDecoder('latin1').decode(bytes);
    expect(body).toContain('word/media/shot1.jpeg');
    expect(body).toContain('word/_rels/document.xml.rels');
    expect(body).toContain('Target="media/shot1.jpeg"');
    expect(body).toContain('<Default Extension="jpeg" ContentType="image/jpeg"/>');
    expect(body).toContain('invented image bytes');
    // The screenshot without an image (deleted) is left out.
    expect(body).not.toContain('shot2.jpeg');
    const document = body.slice(body.indexOf('<w:document'), body.indexOf('</w:document>'));
    expect(document.indexOf('r:embed="rIdShot1"')).toBeGreaterThan(document.indexOf('Here is the plan.'));
    expect(document.indexOf('r:embed="rIdShot1"')).toBeLessThan(document.indexOf('The second slide'));
    // 6.5 inches wide, 16:9.
    expect(document).toContain('<wp:extent cx="5943600" cy="3343275"/>');
  });
  it('writes a Word file with no image parts when there are no screenshots', () => {
    const body = new TextDecoder('latin1').decode(getExporter('docx').render(meeting([]), OPTIONS) as Uint8Array);
    expect(body).not.toContain('word/media/');
  });
  it('writes a self-contained web page with escaped text and the images', () => {
    const html = getExporter('html').render(withImage, OPTIONS) as string;
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Budget &lt;review&gt;</title>');
    expect(html).toContain('The second slide &lt;b&gt;shows&lt;/b&gt; the costs.');
    expect(html).not.toContain('<b>shows</b>');
    expect(html).toContain(`<img src="${IMAGE}"`);
    expect(html).toContain('<figcaption>Screenshot at 0:20, shared by Ana Ruiz</figcaption>');
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script/i);
    expect(html.indexOf('<figure>')).toBeLessThan(html.indexOf('The second slide'));
  });
  it('drops an image that is not a data URL of a picture', () => {
    const html = getExporter('html').render(meeting([shot('s1', 20_000, { data: 'javascript:alert(1)' })]), OPTIONS) as string;
    expect(html).not.toContain('<figure>');
    expect(html).not.toContain('javascript:');
  });
  it('keeps JSON small: references without images', () => {
    const json = JSON.parse(getExporter('json').render(withImage, OPTIONS) as string) as Transcript;
    expect(json.screenshots).toHaveLength(2);
    expect(json.screenshots![0]!.data).toBeUndefined();
  });
});

describe('screenshots and the privacy settings', () => {
  const base = meeting([shot('s1', 20_000, { sharer: 'Avery Stone' }), shot('s2', 60_000, { sharer: 'Quinn Silent' })]);

  it('hides the name of the person who shared when names are hidden', () => {
    const shots = prepare(base, sanitizeSettings({ anonymize: true }), DEFAULT_POLICY).transcript.screenshots!;
    expect(shots[0]!.sharer).toBe('Speaker 1');
    expect(shots[1]!.sharer).toBeUndefined();
  });
  it('applies aliases and redaction to the name', () => {
    const aliased = prepare(base, sanitizeSettings({ aliases: { 'Avery Stone': 'A. Stone' } }), DEFAULT_POLICY).transcript.screenshots!;
    expect(aliased[0]!.sharer).toBe('A. Stone');
    const redacted = prepare(base, sanitizeSettings({ redactCustom: ['Quinn'] }), DEFAULT_POLICY).transcript.screenshots!;
    expect(redacted[1]!.sharer).toBe('[REDACTED] Silent');
  });
  it('keeps the screenshots of the export time range', () => {
    const prepared = prepare(base, sanitizeSettings({}), DEFAULT_POLICY, { query: '', speakers: null, fromMs: 30_000, toMs: null });
    expect(prepared.transcript.screenshots!.map((item) => item.id)).toEqual(['s2']);
  });
  it('drops them for the policy and for the setting', () => {
    expect(prepare(base, sanitizeSettings({}), { ...DEFAULT_POLICY, screenshotsDisabled: true }).transcript.screenshots).toBeUndefined();
    const rendered = renderExport(base, 'txt', sanitizeSettings({ screenshots: false }));
    expect(rendered.data as string).not.toContain('Screenshot');
  });
  it('has the settings, off for automatic screenshots', () => {
    const settings = sanitizeSettings({});
    expect(settings.screenshots).toBe(true);
    expect(settings.autoScreenshots).toBe(false);
    expect(sanitizeSettings({ autoScreenshots: 'yes' }).autoScreenshots).toBe(false);
  });
});
