import { describe, expect, it } from 'vitest';
import { buildRequest } from '../../src/core/ai';
import { buildOpenAIRequest } from '../../src/core/ai-openai';
import { EXPORTERS } from '../../src/core/exporters';
import { buildTranscript } from '../../src/core/model';
import { prepare, renderExport } from '../../src/core/pipeline';
import { DEFAULT_POLICY, sanitizeSettings } from '../../src/core/settings';
import { applyAliases } from '../../src/core/transforms';

function sample(name: string, title = 'Review') {
  return buildTranscript([{ key: 'row', index: 0, speaker: name, timestamp: '0:00', text: 'ordinary text' }],
    { meeting: { title, host: 'test' }, method: 'dom', adapter: 'fixture' });
}

describe('outbound fields', () => {
  it.each(['custom', 'managed'])('protects names and titles in every file, filename and both request bodies: %s', (kind) => {
    const secret = kind === 'managed' ? 'private@example.invalid' : 'PROTECTED';
    const settings = sanitizeSettings({ redactCustom: kind === 'custom' ? [secret] : [] });
    const transcript = prepare(sample(secret, secret), settings, { ...DEFAULT_POLICY, forceRedaction: kind === 'managed' }).transcript;
    expect(transcript.speakers[0]).toEqual({ id: 's1', name: '[REDACTED]' });
    expect(transcript.meeting.title).toBe('[REDACTED]');
    for (const { id } of EXPORTERS) {
      const file = renderExport(transcript, id, settings);
      expect(file.filename).not.toContain(secret);
      expect(typeof file.data === 'string' ? file.data : new TextDecoder().decode(file.data)).not.toContain(secret);
    }
    const input = { transcript, project: null, turns: [{ role: 'user' as const, text: 'Summary' }], model: 'test', effort: 'low' as const, webSearch: false };
    for (const body of [buildRequest(input), buildOpenAIRequest(input)]) {
      expect(JSON.stringify(body)).not.toContain(secret);
      expect(JSON.stringify(body)).toContain('ordinary text');
    }
  });

  it('uses only own string aliases for speakers, participants and presenters', () => {
    for (const name of Object.getOwnPropertyNames(Object.prototype)) {
      const model = sample(name);
      model.participants = [{ name: name.toUpperCase() }, { name }];
      model.screenshots = [{ id: 'shot', takenAt: 0, offsetMs: 0, width: 1, height: 1, trigger: 'manual', sharer: name }];
      expect(applyAliases(model, {}, false).speakers[0]?.name).toBe(name);
      const settings = sanitizeSettings({ aliases: { [name]: 'Reader' } });
      const prepared = prepare(model, settings, DEFAULT_POLICY).transcript;
      expect(prepared.speakers[0]?.name).toBe('Reader');
      expect(prepared.participants?.[1]?.name).toBe('Reader');
      expect(prepared.screenshots?.[0]?.sharer).toBe('Reader');
      const onlyGuest = sample('Lecturer');
      onlyGuest.participants = [{ name }];
      onlyGuest.screenshots = model.screenshots;
      expect(applyAliases(onlyGuest, {}, false).participants?.[0]?.name).toBe(name);
      expect(applyAliases(onlyGuest, {}, false).screenshots?.[0]?.sharer).toBe(name);
    }
  });

  it('keeps meeting-provided Markdown literal in each field and keeps the document headings', () => {
    const field = '![figure](local.png) [appendix](notes) <b>Example</b> docs.example.org';
    const data = sample(field, field);
    data.segments[0]!.text = field + '\n# Extra heading';
    data.notes = [field]; data.tasks = [field]; data.meetingNotes = '## Terms\n- ' + field;
    data.participants = [{ name: field }];
    data.screenshots = [{ id: 's', width: 2, height: 1, offsetMs: 0, takenAt: 0, sharer: field, trigger: 'manual' }];
    const md = renderExport(data, 'md', sanitizeSettings({})).data as string;
    const literal = '\\!\\[figure\\]\\(local\\.png\\) \\[appendix\\]\\(notes\\) \\<b\\>Example\\</b\\> docs\\.example\\.org';
    expect(md.split(literal).length - 1).toBeGreaterThanOrEqual(9);
    expect(md).not.toContain(field);
    expect(md).not.toContain('\n# Extra heading');
    expect(md).toContain('## Action items');
    expect(md).toContain('### Terms');
  });
});
