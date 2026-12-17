import { describe, expect, it } from 'vitest';
import { getExporter, type ExportOptions } from '../../src/core/exporters';
import { sanitizeAnnotations, withAnnotations } from '../../src/core/library';
import { buildTranscript, isTranscript } from '../../src/core/model';
import { NOTES_TEMPLATES, notesBlocks, notesPlainText, notesPrompt, notesTemplate, sanitizeMeetingNotes } from '../../src/core/notes';
import { prepare, renderExport } from '../../src/core/pipeline';
import { DEFAULT_POLICY, sanitizeSettings } from '../../src/core/settings';

const OPTIONS: ExportOptions = { timestamps: true, header: true, participants: true, merge: false, chunkTokens: 6000, chunkOverlapTokens: 200 };
const NOTES = [
  '## Summary',
  'The team reviewed the invented <budget> & agreed on a plan. [0:10]',
  '## Decisions',
  '- Ship the pilot in March. [0:30]',
  '## Action items',
  '- Sam Lee: send the budget (Friday) [1:05]',
  '* Ana Ruiz: book the room [1:20]',
].join('\n');

function meeting() {
  return buildTranscript(
    [
      { key: 'a', index: 0, speaker: 'Ana Ruiz', timestamp: '0:10', text: 'Welcome.' },
      { key: 'b', index: 1, speaker: 'Sam Lee', timestamp: '1:05', text: 'I will send the budget, sam@example.com.' },
    ],
    { meeting: { title: 'Pilot review', start: '2026-12-01T15:00:00Z', host: 'test' }, method: 'dom', adapter: 'test' },
  );
}
const annotations = sanitizeAnnotations({ marks: {}, notes: [], summary: { text: NOTES, template: 'client', model: 'claude-opus-5-5', createdAt: 5 } });

describe('meeting notes', () => {
  it('has templates with their sections, and a prompt that asks for them in order', () => {
    expect(NOTES_TEMPLATES.map((template) => template.id)).toEqual(['standard', 'client', 'discovery', 'internal']);
    expect(notesTemplate('nothing').id).toBe('standard');
    const prompt = notesPrompt(notesTemplate('client'));
    expect(prompt.indexOf('"Action items: our side"')).toBeLessThan(prompt.indexOf('"Risks"'));
    expect(prompt).toContain('[12:05]');
  });
  it('reads headings, items, and text', () => {
    expect(notesBlocks(NOTES).map((block) => block.kind)).toEqual(['heading', 'text', 'heading', 'item', 'heading', 'item', 'item']);
    expect(notesBlocks('### **Risks**')[0]).toEqual({ kind: 'heading', text: 'Risks' });
    expect(notesPlainText(NOTES).slice(0, 4)).toEqual(['Summary', 'The team reviewed the invented <budget> & agreed on a plan. [0:10]', '', 'Decisions']);
  });
  it('keeps stored notes valid', () => {
    expect(sanitizeMeetingNotes({ text: '  ', template: 'client' })).toBeUndefined();
    expect(sanitizeMeetingNotes({ text: 'x', template: 'odd' })).toMatchObject({ text: 'x', template: 'standard', model: '', createdAt: 0 });
    expect(annotations.summary?.template).toBe('client');
    expect(sanitizeAnnotations({ marks: {}, notes: [] }).summary).toBeUndefined();
  });
  it('goes into the transcript with the bookmarks', () => {
    const transcript = withAnnotations(meeting(), annotations);
    expect(transcript.meetingNotes).toBe(NOTES);
    expect(isTranscript(transcript)).toBe(true);
    expect(isTranscript({ ...transcript, meetingNotes: 3 })).toBe(false);
  });
});

describe('meeting notes in the exports', () => {
  const transcript = withAnnotations(meeting(), annotations);
  it('puts them at the top of plain text and Markdown', () => {
    const txt = getExporter('txt').render(transcript, OPTIONS) as string;
    expect(txt.indexOf('Meeting notes\nSummary\n')).toBeGreaterThan(0);
    expect(txt.indexOf('Meeting notes')).toBeLessThan(txt.indexOf('Ana Ruiz: Welcome.'));
    expect(txt).toContain('- Sam Lee: send the budget (Friday) [1:05]');
    const md = getExporter('md').render(transcript, OPTIONS) as string;
    expect(md).toContain('## Meeting notes');
    expect(md).toContain('### Decisions');
    expect(md).toContain('- Ana Ruiz: book the room \\[1:20\\]');
  });
  it('writes headings and bullets in Word and an escaped section in the web page', () => {
    const docx = new TextDecoder('latin1').decode(getExporter('docx').render(transcript, OPTIONS) as Uint8Array);
    expect(docx).toContain('Meeting notes');
    expect(docx).toContain('invented &lt;budget&gt; &amp; agreed');
    const html = getExporter('html').render(transcript, OPTIONS) as string;
    expect(html).toContain('<section class="meeting-notes"><h2>Meeting notes</h2><h3>Summary</h3><p>The team reviewed the invented &lt;budget&gt; &amp; agreed');
    expect(html).toContain('<h3>Action items</h3><ul class="notes"><li>Sam Lee: send the budget (Friday) [1:05]</li><li>Ana Ruiz: book the room [1:20]</li></ul>');
  });
  it('follows the privacy settings and the format option', () => {
    const redacted = prepare(meeting(), sanitizeSettings({ redactCustom: ['Sam Lee'] }), DEFAULT_POLICY, undefined, annotations);
    expect(redacted.transcript.meetingNotes).toContain('[REDACTED]: send the budget');
    // Hide speaker names cannot rename the people in free text: the notes stay out.
    expect(prepare(meeting(), sanitizeSettings({ anonymize: true }), DEFAULT_POLICY, undefined, annotations).transcript.meetingNotes).toBeUndefined();
    const prepared = prepare(meeting(), sanitizeSettings({}), DEFAULT_POLICY, undefined, annotations).transcript;
    expect(renderExport(prepared, 'txt', sanitizeSettings({ meetingNotes: false })).data as string).not.toContain('Meeting notes');
    expect(sanitizeSettings({}).meetingNotes).toBe(true);
    expect(sanitizeSettings({ notesTemplate: 'discovery' }).notesTemplate).toBe('discovery');
    expect(sanitizeSettings({ notesTemplate: 'odd' }).notesTemplate).toBe('standard');
  });
});
