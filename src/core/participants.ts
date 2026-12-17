// The people of a meeting: everyone that the Teams roster (the People panel of
// a meeting) or the attendance report of a recap lists, and everyone who spoke.
// The content script reads the page; these pure functions turn what it read
// into participants, merge the reads, and format the list for the exports.

export type ParticipantStatus = 'joined' | 'invited';

export interface Participant {
  name: string;
  email?: string;
  /** As the page shows it: Organizer, Co-organizer, Presenter, Attendee. */
  role?: string;
  /** Other facts that the page shows: Guest, External, Unverified, a job title, a company. */
  details?: string[];
  /** joined: was in the meeting. invited: on the invitation, not seen in the meeting. */
  status?: ParticipantStatus;
  /** As the attendance report shows them (the local format of the page). */
  firstJoin?: string;
  lastLeave?: string;
  duration?: string;
}

/** A participant of the list, and whether they said a line of the transcript. */
export interface ListedParticipant {
  participant: Participant;
  spoke: boolean;
}

export const MAX_PARTICIPANTS = 2000;
const MAX_TEXT = 200;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const ROLES: Array<[RegExp, string]> = [
  [/^co-?organi[sz]er$/i, 'Co-organizer'],
  [/^organi[sz]er$/i, 'Organizer'],
  [/^presenter$/i, 'Presenter'],
  [/^attendee$/i, 'Attendee'],
];
const DETAILS: Array<[RegExp, string]> = [
  [/^(meeting )?guest$/i, 'Guest'],
  [/^external$/i, 'External'],
  [/^unverified$/i, 'Unverified'],
  [/^(waiting )?in (the )?lobby$/i, 'In the lobby'],
  [/^(joined )?by phone$|^phone$/i, 'By phone'],
];
/** States that change during the meeting, and the labels of controls: not facts about a person. */
const TRANSIENT =
  /^(you|me|muted|unmuted|mic(rophone)? (is )?(off|on|muted)|camera (is )?(off|on)|video (is )?(off|on)|speaking|is speaking|talking|(hand )?raised( hand)?|raised|presenting|is presenting|sharing|pinned|spotlighted|more options|more actions|mute|unmute|pin|spotlight|remove|remove (from|participant).*|make (a )?(presenter|attendee)|admit|deny|view profile|chat|call|available|away|busy|do not disturb|offline|be right back|in a (call|meeting)|on the phone|out of office|presenting now|\d+)$/i;

function clean(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}

function roleOf(token: string): string | undefined {
  return ROLES.find(([pattern]) => pattern.test(token))?.[1];
}

function detailOf(token: string): string | undefined {
  return DETAILS.find(([pattern]) => pattern.test(token))?.[1];
}

/** Splits "Ana Ruiz (Guest)" into the name and the words in brackets. */
function splitName(raw: string): { name: string; tokens: string[] } {
  const tokens: string[] = [];
  let name = clean(raw);
  for (;;) {
    const match = /\s*[([]([^()[\]]{1,40})[)\]]\s*$/.exec(name);
    if (!match) break;
    tokens.push(match[1]!.trim());
    name = name.slice(0, match.index).trim();
  }
  return { name, tokens };
}

/**
 * One entry of the roster. lines: the texts of the entry in page order (no
 * button labels). labels: its aria-label, title, and alt texts, which often
 * have the name, the role, and sometimes the email address.
 */
export function participantFromRoster(lines: string[], labels: string[] = []): Participant | null {
  const texts = lines.map(clean).filter((text) => text.length > 0);
  const tokens = [...texts, ...labels.flatMap((label) => clean(label).split(/\s*[,;|\u00b7]\s*/))].filter((text) => text.length > 0);
  const email = tokens.map((token) => EMAIL.exec(token)?.[0]).find((value) => value !== undefined);
  let name = '';
  const found: string[] = [];
  for (const text of texts.length > 0 ? texts : tokens) {
    if (EMAIL.test(text) && text.replace(EMAIL, '').trim() === '') continue;
    const split = splitName(text);
    if (!split.name || roleOf(split.name) || detailOf(split.name) || TRANSIENT.test(split.name)) continue;
    name = split.name;
    found.push(...split.tokens);
    break;
  }
  if (!name) return null;
  let role: string | undefined;
  const details: string[] = [];
  for (const token of [...found, ...tokens]) {
    const split = splitName(token);
    for (const part of [split.name, ...split.tokens]) {
      if (!part || part === name || EMAIL.test(part) || TRANSIENT.test(part)) continue;
      const asRole = roleOf(part);
      if (asRole) {
        role ??= asRole;
        continue;
      }
      const detail = detailOf(part);
      if (detail && !details.includes(detail)) details.push(detail);
    }
  }
  // Other short lines of the entry (a job title or a company), not the labels: those repeat the states.
  for (const text of texts) {
    const split = splitName(text);
    if (split.name === name || roleOf(split.name) || detailOf(split.name) || TRANSIENT.test(split.name)) continue;
    if (EMAIL.test(text) || text.length > 60 || details.includes(split.name)) continue;
    details.push(split.name);
  }
  return {
    name,
    ...(email ? { email } : {}),
    ...(role ? { role } : {}),
    ...(details.length > 0 ? { details: details.slice(0, 6) } : {}),
    status: 'joined',
  };
}

type Column = 'name' | 'email' | 'upn' | 'firstJoin' | 'lastLeave' | 'duration' | 'role';

const COLUMNS: Array<[RegExp, Column]> = [
  [/^(full )?name$|^participant$|^attendee$|^display name$/i, 'name'],
  [/e-?mail/i, 'email'],
  [/participant id|upn|user principal/i, 'upn'],
  [/first join|join time|^joined$|^join$/i, 'firstJoin'],
  [/last leave|leave time|^left$|^leave$/i, 'lastLeave'],
  [/duration|time in meeting/i, 'duration'],
  [/^role$/i, 'role'],
];

/**
 * The rows of an attendance report (the Attendance tab of a recap, or the
 * table of the attendance file). Null when the headers are not those of an
 * attendance report.
 */
export function attendanceParticipants(headers: string[], rows: string[][]): Participant[] | null {
  const columns = headers.map((header) => COLUMNS.find(([pattern]) => pattern.test(clean(header)))?.[1] ?? null);
  const nameAt = columns.indexOf('name');
  if (nameAt < 0) return null;
  const facts: Column[] = ['email', 'upn', 'firstJoin', 'lastLeave', 'duration'];
  if (!facts.some((column) => columns.includes(column))) return null;
  const result: Participant[] = [];
  for (const row of rows) {
    const value = (column: Column): string => {
      const at = columns.indexOf(column);
      return at < 0 ? '' : clean(row[at]);
    };
    const { name, tokens } = splitName(value('name'));
    if (!name || name === clean(headers[nameAt])) continue;
    const email = EMAIL.exec(value('email'))?.[0] ?? EMAIL.exec(value('upn'))?.[0];
    const role = roleOf(value('role')) ?? (value('role') || undefined);
    const details = tokens.map((token) => detailOf(token) ?? token).filter((token) => !roleOf(token));
    const participant: Participant = { name, status: 'joined' };
    if (email) participant.email = email;
    if (role) participant.role = role;
    if (details.length > 0) participant.details = details;
    for (const column of ['firstJoin', 'lastLeave', 'duration'] as const) {
      const text = value(column);
      if (text) participant[column] = text;
    }
    result.push(participant);
  }
  return result;
}

function nameKey(name: string): string {
  return name.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Adds the participants of a new read to the list. A person keeps one entry: by email, else by name. */
export function mergeParticipants(base: Participant[], incoming: Participant[]): Participant[] {
  const result = base.map((participant) => ({ ...participant, ...(participant.details ? { details: [...participant.details] } : {}) }));
  for (const next of incoming) {
    const email = next.email?.toLowerCase();
    let match = email ? result.find((item) => item.email?.toLowerCase() === email) : undefined;
    match ??= result.find((item) => nameKey(item.name) === nameKey(next.name) && (!item.email || !email || item.email.toLowerCase() === email));
    if (!match) {
      if (result.length < MAX_PARTICIPANTS) result.push({ ...next, ...(next.details ? { details: [...next.details] } : {}) });
      continue;
    }
    match.email ??= next.email;
    match.role ??= next.role;
    // Joined wins: an invited person who comes in later joined.
    if (next.status === 'joined' || !match.status) match.status = next.status ?? match.status;
    for (const detail of next.details ?? []) {
      match.details ??= [];
      if (!match.details.includes(detail)) match.details.push(detail);
    }
    match.firstJoin ??= next.firstJoin;
    // The attendance report has the last state.
    if (next.lastLeave) match.lastLeave = next.lastLeave;
    if (next.duration) match.duration = next.duration;
  }
  return result;
}

/** Checks stored or imported participants. */
export function sanitizeParticipants(value: unknown): Participant[] {
  if (!Array.isArray(value)) return [];
  const result: Participant[] = [];
  for (const item of value.slice(0, MAX_PARTICIPANTS)) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const name = typeof record.name === 'string' ? clean(record.name) : '';
    if (!name) continue;
    const participant: Participant = { name };
    for (const key of ['email', 'role', 'firstJoin', 'lastLeave', 'duration'] as const) {
      const text = typeof record[key] === 'string' ? clean(record[key] as string) : '';
      if (text) participant[key] = text;
    }
    if (record.status === 'joined' || record.status === 'invited') participant.status = record.status;
    if (Array.isArray(record.details)) {
      const details = record.details.filter((detail): detail is string => typeof detail === 'string').map(clean).filter(Boolean);
      if (details.length > 0) participant.details = details.slice(0, 6);
    }
    result.push(participant);
  }
  return result;
}

/**
 * Everyone of the meeting: the participants that the page listed, then the
 * speakers that it did not list. Each with whether they spoke.
 */
export function listParticipants(participants: Participant[] | undefined, speakerNames: string[]): ListedParticipant[] {
  const spoken = new Set(speakerNames.map(nameKey));
  const listed = (participants ?? []).map((participant) => ({ participant, spoke: spoken.has(nameKey(participant.name)) }));
  const known = new Set(listed.map((item) => nameKey(item.participant.name)));
  for (const name of speakerNames) {
    if (known.has(nameKey(name))) continue;
    known.add(nameKey(name));
    listed.push({ participant: { name, status: 'joined' }, spoke: true });
  }
  return listed;
}

/** "Ana Ruiz <ana@example.com> - Organizer, External - joined 3:01 PM, left 3:59 PM, 58m - did not speak" */
export function participantLine(item: ListedParticipant): string {
  const { participant: person, spoke } = item;
  const parts = [person.email ? `${person.name} <${person.email}>` : person.name];
  const about = [person.role, ...(person.details ?? [])].filter((text): text is string => Boolean(text));
  if (about.length > 0) parts.push(about.join(', '));
  const times = [
    person.firstJoin ? `joined ${person.firstJoin}` : '',
    person.lastLeave ? `left ${person.lastLeave}` : '',
    person.duration ? `in the meeting ${person.duration}` : '',
  ].filter(Boolean);
  if (times.length > 0) parts.push(times.join(', '));
  if (person.status === 'invited') parts.push('invited, did not join');
  else if (!spoke) parts.push('did not speak');
  return parts.join(' - ');
}

/** The participant list of an export, or none when the page listed nobody who did not speak. */
export function participantSection(participants: Participant[] | undefined, speakerNames: string[]): string[] {
  if (!participants || participants.length === 0) return [];
  return listParticipants(participants, speakerNames).map(participantLine);
}
