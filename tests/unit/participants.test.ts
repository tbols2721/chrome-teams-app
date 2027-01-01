import { describe, expect, it } from 'vitest';
import { renderDocx } from '../../src/core/exporters/data';
import { renderMarkdown, renderText } from '../../src/core/exporters/text';
import { buildTranscript, isTranscript, type Transcript } from '../../src/core/model';
import {
  attendanceParticipants,
  listParticipants,
  mergeParticipants,
  participantFromRoster,
  participantLine,
  sanitizeParticipants,
} from '../../src/core/participants';
import { exportOptions, prepare, renderExport } from '../../src/core/pipeline';
import { DEFAULT_POLICY, sanitizePolicy, sanitizeSettings } from '../../src/core/settings';
import { aboutMeeting } from '../../src/core/ai';

function meeting(): Transcript {
  const model = buildTranscript(
    [
      { key: 'a', index: 0, speaker: 'Ana Ruiz', timestamp: '0:01', text: 'Welcome.' },
      { key: 'b', index: 1, speaker: 'Sam Lee', timestamp: '0:05', text: 'Thanks.' },
    ],
    { meeting: { title: 'Client review', start: '2026-12-16T15:00:00Z', host: 'test' }, method: 'dom', adapter: 'test' },
  );
  return {
    ...model,
    participants: [
      { name: 'Ana Ruiz', email: 'ana@example.com', role: 'Organizer', status: 'joined' },
      { name: 'Dana Park', email: 'dana@example.org', details: ['Guest'], status: 'joined', duration: '20m' },
      { name: 'Lee Chen', status: 'invited' },
    ],
  };
}

describe('participants', () => {
  it('reads a roster entry: the name, the role, the facts, no states or buttons', () => {
    expect(participantFromRoster(['Dana Park (Guest)', 'Muted'], ['Dana Park (Guest), Muted, Hand raised'])).toEqual({
      name: 'Dana Park',
      details: ['Guest'],
      status: 'joined',
    });
    expect(participantFromRoster([], ['Ana Ruiz, Organizer, Unmuted'])).toEqual({ name: 'Ana Ruiz', role: 'Organizer', status: 'joined' });
    expect(participantFromRoster(['Muted'], [])).toBeNull();
    expect(participantFromRoster(['Sam Lee', 'External'], ['sam@example.com'])).toMatchObject({ email: 'sam@example.com', details: ['External'] });
  });

  it('reads an attendance report, and refuses a table that is not one', () => {
    const people = attendanceParticipants(['Name', 'Email', 'Role'], [['Ana Ruiz', 'ana@example.com', 'Organizer']]);
    expect(people).toEqual([{ name: 'Ana Ruiz', email: 'ana@example.com', role: 'Organizer', status: 'joined' }]);
    expect(attendanceParticipants(['Name', 'Score'], [['Ana', '3']])).toBeNull();
    // The Participant ID column (the sign-in name) is the address when there is no Email column.
    expect(attendanceParticipants(['Full Name', 'Participant ID (UPN)'], [['Sam Lee', 'sam@example.com']])![0]!.email).toBe('sam@example.com');
  });

  it('merges reads: an invited person who joins later joined, and the report adds the times', () => {
    const merged = mergeParticipants(
      [{ name: 'Lee Chen', status: 'invited' }, { name: 'Ana Ruiz', status: 'joined' }],
      [{ name: 'lee chen', status: 'joined' }, { name: 'Ana Ruiz', email: 'ana@example.com', duration: '58m' }],
    );
    expect(merged).toEqual([
      { name: 'Lee Chen', status: 'joined' },
      { name: 'Ana Ruiz', status: 'joined', email: 'ana@example.com', duration: '58m' },
    ]);
  });

  it('lists everyone with the speakers who were not listed, and says who did not speak', () => {
    const listed = listParticipants(meeting().participants, ['Ana Ruiz', 'Sam Lee']);
    expect(listed.map(participantLine)).toEqual([
      'Ana Ruiz <ana@example.com> - Organizer',
      'Dana Park <dana@example.org> - Guest - in the meeting 20m - did not speak',
      'Lee Chen - invited, did not join',
      'Sam Lee',
    ]);
  });

  it('checks stored participants', () => {
    expect(sanitizeParticipants([{ name: ' Ana ', email: 3, status: 'boss' }, { email: 'x@example.com' }, 'x'])).toEqual([{ name: 'Ana' }]);
    expect(isTranscript({ ...meeting(), participants: [{ email: 'x' }] })).toBe(false);
    expect(isTranscript(meeting())).toBe(true);
  });
});

describe('participants in the exports', () => {
  const settings = sanitizeSettings({});

  it('puts the list at the top of the text, Markdown, and Word exports', () => {
    const prepared = prepare(meeting(), settings, DEFAULT_POLICY).transcript;
    const text = renderText(prepared, exportOptions(settings));
    const top = text.slice(0, text.indexOf('Ana Ruiz: Welcome.'));
    expect(top).toContain('Participants (4)\n- Ana Ruiz <ana@example.com> - Organizer\n');
    expect(top).toContain('- Lee Chen - invited, did not join');
    expect(renderMarkdown(prepared, exportOptions(settings))).toContain('## Participants (4)\n\n- Ana Ruiz \\<ana\\@example\\.com\\> - Organizer');
    const docx = new TextDecoder().decode(renderDocx(prepared, exportOptions(settings)));
    expect(docx).toContain('Participants (4)');
    expect(docx).toContain('Dana Park &lt;dana@example.org&gt;');
  });

  it('leaves the list out with the option off, and the JSON follows the option', () => {
    const off = sanitizeSettings({ participants: false });
    const prepared = prepare(meeting(), off, DEFAULT_POLICY).transcript;
    expect(renderText(prepared, exportOptions(off))).not.toContain('Participants');
    expect(String(renderExport(prepared, 'json', off).data)).not.toContain('Dana Park');
    expect(String(renderExport(prepare(meeting(), settings, DEFAULT_POLICY).transcript, 'json', settings).data)).toContain('Dana Park');
  });

  it('applies the privacy settings to the list', () => {
    const redacted = prepare(meeting(), sanitizeSettings({ redactEmail: true }), DEFAULT_POLICY).transcript;
    expect(JSON.stringify(redacted.participants)).not.toContain('@');
    const hidden = prepare(meeting(), sanitizeSettings({ anonymize: true }), DEFAULT_POLICY).transcript;
    expect(hidden.participants!.map((person) => person.name)).toEqual(['Speaker 1', 'Participant 1', 'Participant 2']);
    expect(JSON.stringify(hidden.participants)).not.toMatch(/@|Guest|Dana/);
    const renamed = prepare(meeting(), sanitizeSettings({ aliases: { 'Dana Park': 'Client lead' } }), DEFAULT_POLICY).transcript;
    expect(renamed.participants![1]!.name).toBe('Client lead');
    const custom = prepare(meeting(), sanitizeSettings({ redactCustom: ['Lee Chen'] }), DEFAULT_POLICY).transcript;
    expect(custom.participants![2]!.name).toBe('[REDACTED]');
  });

  it('removes the list when the policy disables it', () => {
    const prepared = prepare(meeting(), settings, sanitizePolicy({ participantsDisabled: true })).transcript;
    expect(prepared.participants).toBeUndefined();
  });

  it('tells Ask AI who was in the meeting, without the addresses', () => {
    const about = aboutMeeting(prepare(meeting(), settings, DEFAULT_POLICY).transcript);
    expect(about).toContain('Participants (4):');
    expect(about).toContain('- Dana Park - Guest - in the meeting 20m - did not speak');
    expect(about).not.toContain('@');
  });
});
