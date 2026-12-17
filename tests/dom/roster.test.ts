// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { findRosterPanel, readAttendance, readParticipants, readRoster } from '../../src/content/roster';
import { ATTENDANCE_HTML, ROSTER_HTML } from '../fixtures/roster';

function page(html: string): Document {
  document.body.innerHTML = html;
  return document;
}

describe('the People panel', () => {
  it('finds no panel on a page without one', () => {
    expect(findRosterPanel(page('<main><button aria-label="People">People</button></main>'))).toBeNull();
    expect(readRoster(document)).toBeNull();
  });

  it('reads everyone in the meeting and the people who were invited', () => {
    const people = readRoster(page(ROSTER_HTML))!;
    expect(people).toEqual([
      { name: 'Ana Ruiz', role: 'Organizer', status: 'joined' },
      { name: 'Sam Lee', email: 'sam.lee@example.com', details: ['Project manager'], status: 'joined' },
      { name: 'Dana Park', details: ['Guest'], status: 'joined' },
      { name: 'Lee Chen', status: 'invited' },
    ]);
  });
});

describe('the attendance report', () => {
  it('reads the names, the addresses, the times, and the roles', () => {
    const people = readAttendance(page(ATTENDANCE_HTML))!;
    expect(people[0]).toEqual({
      name: 'Ana Ruiz',
      email: 'ana.ruiz@example.com',
      role: 'Organizer',
      status: 'joined',
      firstJoin: '12/16/26, 3:00:05 PM',
      lastLeave: '12/16/26, 3:58:40 PM',
      duration: '58m 35s',
    });
    expect(people[1]).toMatchObject({ name: 'Dana Park', details: ['Guest'], role: 'Attendee', duration: '20m' });
  });

  it('merges the report with the roster: one entry for each person', () => {
    const people = readParticipants(page(ROSTER_HTML + ATTENDANCE_HTML));
    expect(people.map((person) => person.name)).toEqual(['Ana Ruiz', 'Sam Lee', 'Dana Park', 'Lee Chen']);
    expect(people[0]).toMatchObject({ email: 'ana.ruiz@example.com', role: 'Organizer', duration: '58m 35s' });
  });
});
