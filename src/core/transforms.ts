// Pure functions that take a transcript and return a new transcript.
// They run after capture and before export.

import { shotsInRange } from './screenshots';
import type { Segment, Transcript } from './model';
import { speakerName } from './model';

export const REDACTED = '[REDACTED]';

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?<![\w.])\+?\d[\d\s().-]{5,18}\d(?![\w])/g;

export interface RedactionRules {
  email: boolean;
  phone: boolean;
  /** Regular expression sources. Invalid sources are reported, not used. */
  custom: string[];
}

export interface RedactionResult {
  transcript: Transcript;
  count: number;
  invalid: string[];
}

// The transforms copy only what they change and share the rest with their
// input (segments, speakers, ...). Nothing changes a transcript in place, so
// this is safe, and a live recording of thousands of lines is not copied
// several times a second (tests/unit/transforms.test.ts checks both).

export function ownAlias(aliases: Record<string, string>, name: string): string | undefined {
  const value = Object.hasOwn(aliases, name) ? aliases[name] : undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/** Renames speakers. With anonymize, each speaker becomes "Speaker N". */
export function applyAliases(
  transcript: Transcript,
  aliases: Record<string, string>,
  anonymize: boolean,
): Transcript {
  const result = { ...transcript };
  const renamed = new Map<string, string>();
  result.speakers = result.speakers.map((speaker, index) => {
    const name = anonymize ? `Speaker ${index + 1}` : ownAlias(aliases, speaker.name) || speaker.name;
    renamed.set(speaker.name.toLowerCase(), name);
    return { ...speaker, name };
  });
  if (result.participants) {
    let others = 0;
    result.participants = result.participants.map((participant) => {
      const spoken = renamed.get(participant.name.toLowerCase());
      if (anonymize) {
        // A hidden name hides the email address and the details too: they name the person.
        others += spoken ? 0 : 1;
        const { email: _email, details: _details, ...rest } = participant;
        return { ...rest, name: spoken ?? `Participant ${others}` };
      }
      return { ...participant, name: spoken ?? (ownAlias(aliases, participant.name) || participant.name) };
    });
  }
  if (result.screenshots) {
    result.screenshots = result.screenshots.map((shot) => {
      if (!shot.sharer) return shot;
      const { sharer, ...rest } = shot;
      const name = renamed.get(sharer.toLowerCase()) ?? (anonymize ? undefined : ownAlias(aliases, sharer) || sharer);
      return name ? { ...rest, sharer: name } : rest;
    });
  }
  return result;
}

/** Replaces email addresses, phone numbers, and custom patterns in the text. */
export function textRedactor(rules: RedactionRules) {
  const invalid: string[] = [];
  const patterns: RegExp[] = [];
  if (rules.email) patterns.push(EMAIL_RE);
  for (const source of rules.custom) {
    const trimmed = source.trim();
    if (!trimmed) continue;
    try {
      patterns.push(new RegExp(trimmed, 'giu'));
    } catch {
      invalid.push(trimmed);
    }
  }

  let count = 0;
  const redact = (text: string): string => {
    let output = text;
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      output = output.replace(pattern, (match) => {
        if (match.length === 0) return match;
        count += 1;
        return REDACTED;
      });
    }
    if (rules.phone) {
      output = output.replace(PHONE_RE, (match) => {
        const digits = match.replace(/\D/g, '').length;
        if (digits < 7 || digits > 15) return match;
        count += 1;
        return REDACTED;
      });
    }
    return output;
  };

  return { redact, invalid, enabled: patterns.length > 0 || rules.phone, count: () => count };
}

export function applyRedaction(transcript: Transcript, rules: RedactionRules): RedactionResult {
  const result = { ...transcript };
  const redactor = textRedactor(rules);
  const { redact, invalid } = redactor;
  if (!redactor.enabled) return { transcript: result, count: 0, invalid };
  result.meeting = { ...result.meeting, title: redact(result.meeting.title), host: redact(result.meeting.host) };
  result.speakers = result.speakers.map((speaker) => ({ ...speaker, name: redact(speaker.name) }));
  result.capture = { ...result.capture, adapter: redact(result.capture.adapter), warnings: result.capture.warnings.map(redact) };
  let removedEmails = 0;
  result.segments = result.segments.map((segment) => {
    const text = redact(segment.text);
    return text === segment.text ? segment : { ...segment, text };
  });
  result.notes = result.notes.map(redact);
  result.tasks = result.tasks.map(redact);
  if (result.meetingNotes) result.meetingNotes = redact(result.meetingNotes);
  if (result.participants) {
    result.participants = result.participants.map((participant) => {
      const next = { ...participant, name: redact(participant.name) };
      if (next.role) next.role = redact(next.role);
      if (next.details) next.details = next.details.map(redact);
      if (next.firstJoin) next.firstJoin = redact(next.firstJoin);
      if (next.lastLeave) next.lastLeave = redact(next.lastLeave);
      if (next.duration) next.duration = redact(next.duration);
      if (next.email) {
        if (rules.email) {
          delete next.email;
          removedEmails += 1;
        } else {
          next.email = redact(next.email);
        }
      }
      return next;
    });
  }
  if (result.screenshots) {
    result.screenshots = result.screenshots.map((shot) => (shot.sharer ? { ...shot, sharer: redact(shot.sharer) } : shot));
  }
  return { transcript: result, count: redactor.count() + removedEmails, invalid };
}

export interface ViewFilter {
  /** Speaker ids to keep. Null keeps all speakers. */
  speakers: string[] | null;
  fromMs: number | null;
  toMs: number | null;
  /** Case-insensitive text search. Empty text keeps all segments. */
  query: string;
}

export const NO_FILTER: ViewFilter = { speakers: null, fromMs: null, toMs: null, query: '' };

/** Keeps the segments that agree with the filter, and renumbers them. */
export function filterTranscript(transcript: Transcript, filter: ViewFilter): Transcript {
  const result = { ...transcript };
  const allowed = filter.speakers ? new Set(filter.speakers) : null;
  const query = filter.query.trim().toLowerCase();
  const kept: Segment[] = [];
  for (const segment of result.segments) {
    if (allowed && !allowed.has(segment.speaker)) continue;
    if (filter.fromMs !== null && (segment.startMs === null || segment.startMs < filter.fromMs)) continue;
    if (filter.toMs !== null && (segment.startMs === null || segment.startMs > filter.toMs)) continue;
    if (query && !segment.text.toLowerCase().includes(query)) continue;
    // The key keeps the identity of the line (for bookmarks) when "i" changes.
    kept.push({ ...segment, key: segment.key ?? `i${segment.i}`, i: kept.length });
  }
  result.segments = kept;
  const used = new Set(kept.map((segment) => segment.speaker));
  result.speakers = result.speakers.filter((speaker) => used.has(speaker.id));
  if (result.screenshots) result.screenshots = shotsInRange(result.screenshots, filter.fromMs, filter.toMs);
  return result;
}

export interface Block {
  speaker: string;
  startMs: number | null;
  endMs: number | null;
  text: string;
}

/** Joins consecutive segments from the same speaker name into one block. */
/** A block of one speaker starts a new paragraph after this much time or text. */
const MERGE_MAX_MS = 60_000;
const MERGE_MAX_CHARS = 1200;

export function mergeConsecutive(transcript: Transcript): Block[] {
  const blocks: Block[] = [];
  for (const segment of transcript.segments) {
    const name = speakerName(transcript, segment.speaker);
    const last = blocks[blocks.length - 1];
    const long =
      last !== undefined &&
      (last.text.length + segment.text.length > MERGE_MAX_CHARS ||
        (last.startMs !== null && segment.startMs !== null && segment.startMs - last.startMs > MERGE_MAX_MS));
    if (last && last.speaker === name && !long) {
      last.text = `${last.text} ${segment.text}`;
      last.endMs = segment.endMs ?? last.endMs;
    } else {
      blocks.push({ speaker: name, startMs: segment.startMs, endMs: segment.endMs, text: segment.text });
    }
  }
  return blocks;
}

/** One block for each segment, with no merge. */
export function toBlocks(transcript: Transcript): Block[] {
  return transcript.segments.map((segment) => ({
    speaker: speakerName(transcript, segment.speaker),
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.text,
  }));
}

export interface SpeakerStats {
  id: string;
  name: string;
  segments: number;
  words: number;
  talkMs: number;
}

/** Segment count, word count, and talk time for each speaker. */
export function speakerStats(transcript: Transcript): SpeakerStats[] {
  const stats = new Map<string, SpeakerStats>();
  for (const speaker of transcript.speakers) {
    stats.set(speaker.id, { id: speaker.id, name: speaker.name, segments: 0, words: 0, talkMs: 0 });
  }
  for (const segment of transcript.segments) {
    const entry = stats.get(segment.speaker);
    if (!entry) continue;
    entry.segments += 1;
    entry.words += segment.text.split(' ').filter((word) => word.length > 0).length;
    if (segment.startMs !== null && segment.endMs !== null && segment.endMs > segment.startMs) {
      entry.talkMs += segment.endMs - segment.startMs;
    }
  }
  return [...stats.values()];
}
