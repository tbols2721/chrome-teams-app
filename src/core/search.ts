// Search across saved meetings: the lines, the meeting notes, and the user's
// notes. Runs on this computer only. Pure.

import { segmentKey, type Annotations, type LibraryEntry } from './library';
import { speakerName, type Transcript } from './model';
import { notesBlocks } from './notes';

export interface SearchSource {
  entry: LibraryEntry;
  transcript: Transcript;
  annotations?: Annotations;
}

export interface SearchHit {
  kind: 'line' | 'meeting-notes' | 'note';
  /** The segment key of a line, to show it in the conversation. */
  key?: string;
  startMs: number | null;
  speaker?: string;
  text: string;
  /** The parts of text that match, as [start, end) character ranges. */
  ranges: Array<[number, number]>;
}

export interface SearchResult {
  entry: LibraryEntry;
  hits: SearchHit[];
  /** All the hits of the meeting; hits has only the first ones. */
  total: number;
}

export const MAX_HITS_PER_MEETING = 5;
export const MAX_MEETINGS = 50;

/** Words, and "phrases in quotes". Lower case. */
export function parseQuery(text: string): string[] {
  const terms: string[] = [];
  const pattern = /"([^"]+)"|(\S+)/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const term = (match[1] ?? match[2] ?? '').trim().toLocaleLowerCase();
    if (term && !terms.includes(term)) terms.push(term);
  }
  return terms;
}

/** Where the terms are in text, merged and in order. */
export function matchRanges(text: string, terms: string[]): Array<[number, number]> {
  const lower = text.toLocaleLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const term of terms) {
    for (let at = lower.indexOf(term); at !== -1; at = lower.indexOf(term, at + term.length)) ranges.push([at, at + term.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}

/** Each term is in the text or in the speaker's name: "Sam budget" finds the lines of Sam about the budget. */
function matches(text: string, speaker: string, terms: string[]): boolean {
  const haystack = `${text}\n${speaker}`.toLocaleLowerCase();
  return terms.every((term) => haystack.includes(term));
}

/**
 * The meetings that match, in the order of the sources (the library index:
 * newest first), with their first hits in time order.
 */
export function searchLibrary(sources: SearchSource[], query: string, limits = { hits: MAX_HITS_PER_MEETING, meetings: MAX_MEETINGS }): SearchResult[] {
  const terms = parseQuery(query);
  if (terms.length === 0) return [];
  const results: SearchResult[] = [];
  for (const { entry, transcript, annotations } of sources) {
    const hits: SearchHit[] = [];
    // The meeting notes and the user's notes first: they are the short version of the meeting.
    if (annotations?.summary) {
      for (const block of notesBlocks(annotations.summary.text)) {
        if (block.kind !== 'heading' && matches(block.text, '', terms)) {
          hits.push({ kind: 'meeting-notes', startMs: null, text: block.text, ranges: matchRanges(block.text, terms) });
        }
      }
    }
    for (const note of annotations?.notes ?? []) {
      if (matches(note.text, '', terms)) hits.push({ kind: 'note', startMs: note.atMs, text: note.text, ranges: matchRanges(note.text, terms) });
    }
    for (const segment of transcript.segments) {
      const speaker = speakerName(transcript, segment.speaker);
      if (!matches(segment.text, speaker, terms)) continue;
      hits.push({ kind: 'line', key: segmentKey(segment), startMs: segment.startMs, speaker, text: segment.text, ranges: matchRanges(segment.text, terms) });
    }
    if (hits.length === 0) continue;
    results.push({ entry, hits: hits.slice(0, limits.hits), total: hits.length });
    if (results.length >= limits.meetings) break;
  }
  return results;
}

/** Text in parts, with the matching parts marked, for the side panel (no markup). */
export function markedParts(text: string, ranges: Array<[number, number]>, around = 80): Array<{ text: string; mark: boolean }> {
  const parts: Array<{ text: string; mark: boolean }> = [];
  // A long line shows the part around the first match.
  const first = ranges[0]?.[0] ?? 0;
  const from = text.length > around * 2 && first > around ? first - around : 0;
  const to = Math.min(text.length, Math.max(from + around * 3, (ranges[ranges.length - 1]?.[1] ?? 0) + around));
  let at = from;
  for (const [start, end] of ranges) {
    if (end <= from || start >= to) continue;
    if (start > at) parts.push({ text: text.slice(at, start), mark: false });
    parts.push({ text: text.slice(Math.max(start, at), Math.min(end, to)), mark: true });
    at = Math.min(end, to);
  }
  if (at < to) parts.push({ text: text.slice(at, to), mark: false });
  if (from > 0) parts.unshift({ text: '\u2026', mark: false });
  if (to < text.length) parts.push({ text: '\u2026', mark: false });
  return parts;
}
