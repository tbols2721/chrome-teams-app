import { describe, expect, it } from 'vitest';
import { withAnnotations, sanitizeAnnotations } from '../../src/core/library';
import { buildTranscript, type Transcript } from '../../src/core/model';
import { prepare, renderExport } from '../../src/core/pipeline';
import { DEFAULT_POLICY, sanitizeSettings } from '../../src/core/settings';
import { applyAliases, applyRedaction, filterTranscript, NO_FILTER } from '../../src/core/transforms';
import { EXPORTERS } from '../../src/core/exporters';

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const item of Object.values(value)) deepFreeze(item);
  }
  return value;
}

function meeting(): Transcript {
  const transcript = buildTranscript(
    [
      { key: 'a', index: 0, speaker: 'Ana Ruiz', timestamp: '0:05', text: 'Mail ana@example.com or call 555 123 4567.' },
      { key: 'b', index: 1, speaker: 'Sam Lee', timestamp: '1:10', text: 'The invented budget is fine.' },
    ],
    { meeting: { title: 'Frozen sync', host: 'test' }, method: 'dom', adapter: 'test' },
  );
  return {
    ...transcript,
    participants: [{ name: 'Ana Ruiz', email: 'ana@example.com', details: ['Org'] }],
    screenshots: [{ id: 's1', takenAt: 1, offsetMs: 60_000, width: 10, height: 10, sharer: 'Sam Lee', trigger: 'manual' }],
  };
}

describe('the transforms copy only what they change', () => {
  it('never change their input, with every option on', () => {
    const input = deepFreeze(meeting());
    const annotations = deepFreeze(
      sanitizeAnnotations({ marks: { a: 'action' }, notes: [{ id: 'n', atMs: 1000, text: 'call 555 123 4567' }], summary: { text: '## Summary\n- Ana Ruiz', template: 'standard', model: 'm', createdAt: 1 } }),
    );
    const settings = sanitizeSettings({ redactEmail: true, redactPhone: true, redactCustom: ['budget', '('], aliases: { 'Sam Lee': 'Reviewer' } });
    const filter = { speakers: ['s1', 's2'], fromMs: 0, toMs: 600_000, query: 'a' };
    const prepared = prepare(input, settings, DEFAULT_POLICY, filter, annotations);
    for (const exporter of EXPORTERS) expect(() => renderExport(prepared.transcript, exporter.id, settings)).not.toThrow();
    expect(() => prepare(input, sanitizeSettings({ anonymize: true }), { ...DEFAULT_POLICY, participantsDisabled: true, screenshotsDisabled: true }, NO_FILTER, annotations)).not.toThrow();
    expect(() => withAnnotations(input, annotations)).not.toThrow();
    expect(prepared.transcript.segments[0]!.text).toBe('Mail [REDACTED] or call [REDACTED].');
    expect(input.segments[0]!.text).toBe('Mail ana@example.com or call 555 123 4567.');
  });

  it('share the parts that they do not change', () => {
    const input = meeting();
    const renamed = applyAliases(input, { 'Sam Lee': 'Reviewer' }, false);
    expect(renamed.segments).toBe(input.segments);
    expect(renamed.speakers).not.toBe(input.speakers);
    const clean = applyRedaction(input, { email: false, phone: false, custom: [] });
    expect(clean.transcript.segments).toBe(input.segments);
    const redacted = applyRedaction(input, { email: true, phone: false, custom: [] });
    expect(redacted.transcript.segments[1]).toBe(input.segments[1]);
    expect(redacted.transcript.segments[0]).not.toBe(input.segments[0]);
    expect(filterTranscript(input, NO_FILTER).segments.map((segment) => segment.text)).toEqual(input.segments.map((segment) => segment.text));
  });
});
