// The transcript model. Each capture source writes this model.
// Each exporter reads only this model.

import type { Participant } from './participants';
import type { Screenshot } from './screenshots';
import { parseTimestamp } from './time';

export const SCHEMA_VERSION = 1 as const;

export type CaptureMethod = 'dom' | 'network' | 'import' | 'captions';

export interface Speaker {
  id: string;
  name: string;
}

export interface Segment {
  i: number;
  speaker: string;
  startMs: number | null;
  endMs: number | null;
  text: string;
  /** True when the source gave no end time and the extension calculated one. */
  endEstimated?: boolean;
  /** The identity of the line in its source. Bookmarks use it, because a live recording can insert lines. */
  key?: string;
}

export interface MeetingInfo {
  title: string;
  /** ISO 8601 date-time of the meeting start, when the source gives it. */
  start: string | null;
  durationSec: number | null;
  host: string;
}

export interface CaptureInfo {
  method: CaptureMethod;
  adapter: string;
  capturedAt: string;
  complete: boolean;
  warnings: string[];
  /** The identity of a caption recording. It stays the same while the recording grows. */
  recordingId?: string;
}

export interface Transcript {
  schema: typeof SCHEMA_VERSION;
  meeting: MeetingInfo;
  speakers: Speaker[];
  segments: Segment[];
  notes: string[];
  tasks: string[];
  capture: CaptureInfo;
  /** Everyone that the page listed in the meeting (People panel or attendance report), speakers or not. */
  participants?: Participant[];
  /** Screenshots of shared content, by time. The images are in their own storage keys. */
  screenshots?: Screenshot[];
  /** Meeting notes that Ask AI wrote (and the user may have edited), from the annotations. */
  meetingNotes?: string;
}

/** One row as a capture source reads it, before the model is built. */
export interface RawRow {
  /** Stable identity of the row. Removes duplicates between scroll steps. */
  key: string;
  /** Position in the full list, when the page shows it. */
  index: number | null;
  speaker: string | null;
  /** Timestamp text as shown, for example "1:02:03". */
  timestamp: string | null;
  /** Exact times, when the source has them (network and file import). */
  startMs?: number | null;
  endMs?: number | null;
  text: string;
}

export const UNKNOWN_SPEAKER = 'Unknown speaker';

const WORD_MS = 400;
const MIN_SEGMENT_MS = 1000;
const MAX_ESTIMATE_MS = 30_000;

export function normalizeText(text: string): string {
  return text.replace(/[\u00a0\s]+/g, ' ').trim();
}

function estimateDurationMs(text: string): number {
  const words = text.split(' ').filter((word) => word.length > 0).length;
  return Math.min(MAX_ESTIMATE_MS, Math.max(MIN_SEGMENT_MS, words * WORD_MS));
}

export interface BuildInput {
  meeting: Partial<MeetingInfo> & { host: string };
  method: CaptureMethod;
  adapter: string;
  warnings?: string[];
  complete?: boolean;
  capturedAt?: string;
  recordingId?: string;
}

/** Builds the model from raw rows: speaker ids, times in milliseconds, end times. */
export function buildTranscript(rows: RawRow[], input: BuildInput): Transcript {
  const speakers: Speaker[] = [];
  const speakerIds = new Map<string, string>();
  const segments: Segment[] = [];
  const warnings = [...(input.warnings ?? [])];

  let lastSpeaker: string | null = null;
  let clockBase: number | null = null;
  let previousStart = 0;
  let dayOffset = 0;

  for (const row of rows) {
    const text = normalizeText(row.text);
    if (text.length === 0) continue;

    const name: string = normalizeText(row.speaker ?? '') || lastSpeaker || UNKNOWN_SPEAKER;
    lastSpeaker = name;
    let id = speakerIds.get(name);
    if (!id) {
      id = `s${speakers.length + 1}`;
      speakerIds.set(name, id);
      speakers.push({ id, name });
    }

    let startMs: number | null = row.startMs ?? null;
    if (startMs === null && row.timestamp) {
      const parsed = parseTimestamp(row.timestamp);
      if (parsed && parsed.clock) {
        // Wall-clock times become offsets from the first row.
        if (clockBase === null) clockBase = parsed.ms;
        let value = parsed.ms - clockBase + dayOffset;
        if (value < previousStart - 12 * 3_600_000) {
          dayOffset += 24 * 3_600_000;
          value += 24 * 3_600_000;
        }
        startMs = value;
      } else if (parsed) {
        startMs = parsed.ms;
      }
    }
    if (startMs !== null) previousStart = startMs;

    const endMs = row.endMs ?? null;
    segments.push({ i: segments.length, speaker: id, startMs, endMs, text, key: row.key });
  }

  // Calculate the end times that the source did not give.
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (!segment || segment.endMs !== null || segment.startMs === null) continue;
    const estimate = segment.startMs + estimateDurationMs(segment.text);
    let nextStart: number | null = null;
    for (let ahead = index + 1; ahead < segments.length; ahead += 1) {
      const candidate = segments[ahead]?.startMs ?? null;
      if (candidate !== null) {
        nextStart = candidate;
        break;
      }
    }
    segment.endMs =
      nextStart !== null && nextStart > segment.startMs ? Math.min(nextStart, estimate) : estimate;
    segment.endEstimated = true;
  }

  let lastEnd = 0;
  for (const segment of segments) {
    if (segment.endMs !== null && segment.endMs > lastEnd) lastEnd = segment.endMs;
  }

  if (segments.length === 0) warnings.push('The capture found no transcript lines.');

  return {
    schema: SCHEMA_VERSION,
    meeting: {
      title: normalizeText(input.meeting.title ?? '') || 'Meeting transcript',
      start: input.meeting.start ?? null,
      durationSec: input.meeting.durationSec ?? (lastEnd > 0 ? Math.ceil(lastEnd / 1000) : null),
      host: input.meeting.host,
    },
    speakers,
    segments,
    notes: [],
    tasks: [],
    capture: {
      method: input.method,
      adapter: input.adapter,
      capturedAt: input.capturedAt ?? new Date().toISOString(),
      complete: (input.complete ?? true) && segments.length > 0,
      warnings,
      ...(input.recordingId ? { recordingId: input.recordingId } : {}),
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Checks that an unknown value (for example an imported JSON file) is a transcript. */
export function isTranscript(value: unknown): value is Transcript {
  if (!isRecord(value) || value.schema !== SCHEMA_VERSION) return false;
  const { meeting, speakers, segments, capture } = value;
  if (!isRecord(meeting) || typeof meeting.title !== 'string') return false;
  if (!isRecord(capture) || !Array.isArray(capture.warnings)) return false;
  if (!Array.isArray(speakers) || !Array.isArray(segments)) return false;
  const speakersOk = speakers.every(
    (speaker) => isRecord(speaker) && typeof speaker.id === 'string' && typeof speaker.name === 'string',
  );
  const segmentsOk = segments.every(
    (segment) =>
      isRecord(segment) &&
      typeof segment.text === 'string' &&
      typeof segment.speaker === 'string' &&
      (segment.startMs === null || typeof segment.startMs === 'number') &&
      (segment.endMs === null || typeof segment.endMs === 'number'),
  );
  const participantsOk =
    value.participants === undefined ||
    (Array.isArray(value.participants) && value.participants.every((item) => isRecord(item) && typeof item.name === 'string'));
  const screenshotsOk =
    value.screenshots === undefined ||
    (Array.isArray(value.screenshots) && value.screenshots.every((item) => isRecord(item) && typeof item.id === 'string' && typeof item.takenAt === 'number'));
  const notesOk = value.meetingNotes === undefined || typeof value.meetingNotes === 'string';
  return speakersOk && segmentsOk && participantsOk && screenshotsOk && notesOk;
}

export function speakerName(transcript: Transcript, id: string): string {
  return transcript.speakers.find((speaker) => speaker.id === id)?.name ?? UNKNOWN_SPEAKER;
}
