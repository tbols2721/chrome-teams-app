// The saved-meeting library, bookmarks, notes, and keyword alerts.
// Pure functions: the storage code is in shared/library.ts.

import { sanitizeMeetingNotes, type MeetingNotes } from './notes';
import { sanitizeQuestions, type CustomQuestion } from './questions';
import { speakerName, type CaptureMethod, type Segment, type Transcript } from './model';
import { formatShort } from './time';

/** "important" is a bookmark. "action" is an action item. */
export type MarkKind = 'important' | 'action';

export interface Note {
  id: string;
  /** Milliseconds from the meeting start, or null when the time is not known. */
  atMs: number | null;
  text: string;
}

export interface Annotations {
  /** Segment key to mark. */
  marks: Record<string, MarkKind>;
  notes: Note[];
  /** The meeting notes that Ask AI wrote from a template. */
  summary?: MeetingNotes;
}

export const NO_ANNOTATIONS: Annotations = { marks: {}, notes: [] };

/** One meeting in the library index. The transcript is stored under its own key. */
export interface LibraryEntry {
  id: string;
  title: string;
  /** ISO date-time of the meeting start, or null. */
  start: string | null;
  /** Epoch milliseconds of the last save. The retention period counts from here. */
  savedAt: number;
  lines: number;
  speakers: number;
  durationSec: number | null;
  method: CaptureMethod;
  /** True after the meeting ended. A recording that is still growing is false. */
  ended: boolean;
  /** The project of the meeting, or null for no project. */
  projectId?: string | null;
  /**
   * The ids of the screenshots of the meeting, so that the clean-up of the
   * images reads the index and not every transcript. Missing in entries saved
   * before version 0.5.1: then the transcript tells.
   */
  shots?: string[];
}

/**
 * The screenshot ids that the kept meetings use. The entries with no shots
 * field are returned apart: only their transcripts must be read.
 */
export function shotsInUse(entries: LibraryEntry[]): { used: Set<string>; unknown: string[] } {
  const used = new Set<string>();
  const unknown: string[] = [];
  for (const entry of entries) {
    if (Array.isArray(entry.shots)) for (const id of entry.shots) used.add(id);
    else unknown.push(entry.id);
  }
  return { used, unknown };
}

/** A group of meetings, for example one client. */
export interface Project {
  id: string;
  name: string;
  /** Background that Ask Claude gets with each question about a meeting of this project. */
  context: string;
  createdAt: number;
  /** Quick questions for the meetings of this project. */
  questions?: CustomQuestion[];
}

export const PROJECTS_KEY = 'library:projects';
export const chatKey = (id: string): string => `chat:${id}`;
export const MAX_PROJECTS = 200;
export const MAX_PROJECT_CONTEXT = 4000;

/** Checks the stored project list, which can be old or invalid. */
export function sanitizeProjects(value: unknown): Project[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const projects: Project[] = [];
  for (const item of value.slice(0, MAX_PROJECTS) as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || !record.id || seen.has(record.id)) continue;
    const name = typeof record.name === 'string' ? record.name.trim().slice(0, 100) : '';
    if (!name) continue;
    seen.add(record.id);
    projects.push({
      id: record.id,
      name,
      context: typeof record.context === 'string' ? record.context.slice(0, MAX_PROJECT_CONTEXT) : '',
      createdAt: typeof record.createdAt === 'number' ? record.createdAt : 0,
      ...(Array.isArray(record.questions) ? { questions: sanitizeQuestions(record.questions) } : {}),
    });
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * The project of a saved meeting: a meeting that is in the library keeps its
 * project; a new one goes to the active project, if that project exists.
 */
export function projectForSave(existing: LibraryEntry | undefined, activeProjectId: string, projects: Project[]): string | null {
  if (existing) return existing.projectId ?? null;
  return projects.some((project) => project.id === activeProjectId) ? activeProjectId : null;
}

/** The meetings of a project. "all" is every meeting, "none" the meetings with no project. */
export function entriesOf(entries: LibraryEntry[], filter: string): LibraryEntry[] {
  if (filter === 'all') return entries;
  if (filter === 'none') return entries.filter((entry) => !entry.projectId);
  return entries.filter((entry) => entry.projectId === filter);
}

export const LIBRARY_INDEX_KEY = 'library:index';
export const libraryItemKey = (id: string): string => `library:t:${id}`;
export const annotationsKey = (id: string): string => `notes:${id}`;
export const MAX_NOTE_LENGTH = 2000;
export const MAX_NOTES = 500;
export const MAX_MARKS = 5000;
const DAY_MS = 86_400_000;

function hash(text: string): string {
  // FNV-1a, 32 bit. The id only has to be stable, not secret.
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(36);
}

/**
 * A stable id for a transcript. A caption recording has its own id. For other
 * sources the id comes from the title, the start, and the first line, so a
 * second capture of the same recap gets the same id (and the same bookmarks).
 */
/** A recap that the content script saved automatically, to know when a new capture is the same recap. */
export interface SavedRecap {
  id: string;
  /** The page address. */
  href: string;
  title: string;
  /** The text of the first line. */
  first: string;
  lines: number;
}

/**
 * The id of the saved recap that a new capture replaces, or undefined. The id
 * of a transcript changes with its lines, so a longer capture of the same
 * recap (the panel had loaded more lines) would be a second meeting. Only the
 * same page, title, and first line, with at least as many lines, count as the
 * same recap: a recurring meeting on another day has its own page or lines.
 */
export function recapToReplace(previous: SavedRecap | null, next: SavedRecap): string | undefined {
  if (!previous || previous.id === next.id) return undefined;
  const same = previous.href === next.href && previous.title === next.title && previous.first === next.first;
  return same && next.lines >= previous.lines ? previous.id : undefined;
}

export function transcriptId(transcript: Transcript): string {
  if (transcript.capture.recordingId) return transcript.capture.recordingId;
  const { segments, speakers, meeting } = transcript;
  // A recurring meeting can have the same title and first line each day, so more of the text counts.
  const sample = [
    meeting.title,
    meeting.start ?? '',
    segments.length,
    speakers.map((speaker) => speaker.name).join(','),
    ...segments.slice(0, 3).map((segment) => segment.text),
    ...segments.slice(-3).map((segment) => `${segment.startMs ?? ''}:${segment.text}`),
  ].join('|');
  return `${transcript.capture.method}-${hash(sample)}`;
}

/** The key of a segment for bookmarks. Old files have no key, so the position is the fallback. */
export function segmentKey(segment: Segment): string {
  return segment.key ?? `i${segment.i}`;
}

export function isAnnotations(value: unknown): value is Annotations {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.marks === 'object' && record.marks !== null && Array.isArray(record.notes);
}

/** Checks stored data, which can be old or invalid. */
export function sanitizeAnnotations(value: unknown): Annotations {
  if (!isAnnotations(value)) return { marks: {}, notes: [] };
  const marks: Record<string, MarkKind> = {};
  for (const [key, kind] of Object.entries(value.marks).slice(0, MAX_MARKS)) {
    if (kind === 'important' || kind === 'action') marks[key] = kind;
  }
  const notes: Note[] = [];
  for (const note of value.notes.slice(0, MAX_NOTES) as unknown[]) {
    if (typeof note !== 'object' || note === null) continue;
    const record = note as Record<string, unknown>;
    if (typeof record.id !== 'string' || typeof record.text !== 'string' || !record.text.trim()) continue;
    const atMs = typeof record.atMs === 'number' && Number.isFinite(record.atMs) ? record.atMs : null;
    notes.push({ id: record.id, atMs, text: record.text.slice(0, MAX_NOTE_LENGTH) });
  }
  const summary = sanitizeMeetingNotes((value as { summary?: unknown }).summary);
  return summary ? { marks, notes, summary } : { marks, notes };
}

export function hasAnnotations(annotations: Annotations): boolean {
  return annotations.notes.length > 0 || Object.keys(annotations.marks).length > 0 || annotations.summary !== undefined;
}

function stamp(ms: number | null): string {
  return ms === null ? '' : `[${formatShort(ms)}] `;
}

/**
 * Puts the bookmarks and notes into the transcript: bookmarks and notes go to
 * "notes", action items go to "tasks", in time order. Run it after the
 * aliases, so the names in the notes match the names in the lines, and before
 * the redaction, so the redaction covers the notes.
 */
export function withAnnotations(
  transcript: Transcript,
  annotations: Annotations,
  range: { fromMs: number | null; toMs: number | null } = { fromMs: null, toMs: null },
): Transcript {
  if (!hasAnnotations(annotations)) return transcript;
  type Item = { at: number; order: number; text: string };
  const notes: Item[] = [];
  const tasks: Item[] = [];
  for (const segment of transcript.segments) {
    const kind = annotations.marks[segmentKey(segment)];
    if (!kind) continue;
    const text = `${stamp(segment.startMs)}${speakerName(transcript, segment.speaker)}: ${segment.text}`;
    const item = { at: segment.startMs ?? -1, order: segment.i, text };
    (kind === 'action' ? tasks : notes).push(item);
  }
  for (const note of annotations.notes) {
    // A note with a time follows the time range of the export. A note with no time always goes.
    if (note.atMs !== null && ((range.fromMs !== null && note.atMs < range.fromMs) || (range.toMs !== null && note.atMs > range.toMs))) continue;
    notes.push({ at: note.atMs ?? Number.MAX_SAFE_INTEGER, order: Number.MAX_SAFE_INTEGER, text: `${stamp(note.atMs)}Note: ${note.text}` });
  }
  const sorted = (items: Item[]): string[] => items.sort((a, b) => a.at - b.at || a.order - b.order).map((item) => item.text);
  return {
    ...transcript,
    notes: [...transcript.notes, ...sorted(notes)],
    tasks: [...transcript.tasks, ...sorted(tasks)],
    ...(annotations.summary ? { meetingNotes: annotations.summary.text } : {}),
  };
}

export function entryFor(transcript: Transcript, savedAt: number, ended: boolean, projectId: string | null = null): LibraryEntry {
  return {
    projectId,
    id: transcriptId(transcript),
    title: transcript.meeting.title,
    start: transcript.meeting.start,
    savedAt,
    lines: transcript.segments.length,
    speakers: transcript.speakers.length,
    durationSec: transcript.meeting.durationSec,
    method: transcript.capture.method,
    ended,
    shots: (transcript.screenshots ?? []).map((shot) => shot.id),
  };
}

/** The retention in days. 0 keeps the meetings. A policy maximum wins over a longer setting. */
export function retentionDays(settingDays: number, policyMaxDays: number): number {
  if (policyMaxDays <= 0) return settingDays;
  return settingDays <= 0 ? policyMaxDays : Math.min(settingDays, policyMaxDays);
}

/** The ids of the entries that are older than the retention period. */
export function expiredIds(entries: LibraryEntry[], days: number, now: number): string[] {
  if (days <= 0) return [];
  const limit = now - days * DAY_MS;
  return entries.filter((entry) => entry.savedAt < limit).map((entry) => entry.id);
}

export function isLibraryEntry(value: unknown): value is LibraryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.id === 'string' && typeof record.title === 'string' && typeof record.savedAt === 'number';
}

// --- Keyword alerts ----------------------------------------------------------

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A matcher for whole words or phrases, with no regard to letter case.
 * "Joe" matches "Joe," and "joe" but not "Joey".
 */
export function keywordMatcher(keywords: string[]): (text: string) => string[] {
  const seen = new Set<string>();
  const list = keywords
    .map((keyword) => keyword.trim())
    .filter((keyword) => {
      const lower = keyword.toLowerCase();
      if (!keyword || seen.has(lower)) return false;
      seen.add(lower);
      return true;
    });
  const patterns = list.map((keyword) => ({
    keyword,
    pattern: new RegExp(`(?:^|[^\\p{L}\\p{N}])${escape(keyword).replace(/\s+/g, '\\s+')}(?=$|[^\\p{L}\\p{N}])`, 'iu'),
  }));
  return (text) => patterns.filter(({ pattern }) => pattern.test(text)).map(({ keyword }) => keyword);
}
