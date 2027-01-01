// Text exporters: plain text, Markdown, compact AI text, and chunked AI text.

import { notesBlocks, notesPlainText } from '../notes';
import type { Transcript } from '../model';
import { participantSection } from '../participants';
import { placeScreenshots, shotCaption } from '../screenshots';
import { formatDuration, formatShort, isoDate } from '../time';
import { mergeConsecutive, toBlocks, type Block } from '../transforms';
import type { ExportOptions } from './types';

function headerFields(transcript: Transcript): Array<[string, string]> {
  const fields: Array<[string, string]> = [];
  const date = isoDate(transcript.meeting.start);
  if (date) fields.push(['Date', date]);
  const duration = formatDuration(transcript.meeting.durationSec);
  if (duration) fields.push(['Duration', duration]);
  if (transcript.speakers.length > 0) {
    fields.push(['Speakers', transcript.speakers.map((speaker) => speaker.name).join(', ')]);
  }
  fields.push(['Lines', String(transcript.segments.length)]);
  if (!transcript.capture.complete) fields.push(['Warning', 'The capture is not complete.']);
  return fields;
}

/** The participant list of the header: everyone the page listed, with what it showed. */
export function participantsOf(transcript: Transcript, options: ExportOptions): string[] {
  if (!options.header || !options.participants) return [];
  return participantSection(
    transcript.participants,
    transcript.speakers.map((speaker) => speaker.name),
  );
}

/** The bookmarks, notes, and action items, as sections before the transcript. */
function noteSections(transcript: Transcript, heading: (title: string) => string, item: (text: string) => string): string[] {
  const lines: string[] = [];
  const add = (title: string, items: string[]): void => {
    if (items.length === 0) return;
    lines.push(heading(title), ...items.map(item), '');
  };
  // The meeting notes of Ask AI come first: they are the short version of the meeting.
  if (transcript.meetingNotes) lines.push(heading('Meeting notes'), ...notesPlainText(transcript.meetingNotes), '');
  add('Notes and bookmarks', transcript.notes);
  add('Action items', transcript.tasks);
  return lines;
}

function blocksFor(transcript: Transcript, options: ExportOptions): Block[] {
  return options.merge ? mergeConsecutive(transcript) : toBlocks(transcript);
}

export function renderText(transcript: Transcript, options: ExportOptions): string {
  const lines: string[] = [];
  if (options.header) {
    lines.push(transcript.meeting.title);
    for (const [label, value] of headerFields(transcript)) lines.push(`${label}: ${value}`);
    lines.push('');
    const people = participantsOf(transcript, options);
    if (people.length > 0) lines.push(`Participants (${people.length})`, ...people.map((line) => `- ${line}`), '');
  }
  const notes = noteSections(transcript, (title) => title, (text) => `- ${text}`);
  if (notes.length > 0) lines.push(...notes, 'Transcript');
  for (const item of placeScreenshots(blocksFor(transcript, options), transcript.screenshots)) {
    if (item.kind === 'shot') {
      // Text has no images: the line marks the place. Word and Web page show the image.
      lines.push(`[${shotCaption(item.shot, formatShort)}]`);
      continue;
    }
    const { block } = item;
    const time = options.timestamps && block.startMs !== null ? `[${formatShort(block.startMs)}] ` : '';
    lines.push(`${time}${block.speaker}: ${block.text}`);
  }
  return `${lines.join('\n')}\n`;
}

export function renderMarkdown(transcript: Transcript, options: ExportOptions): string {
  const lines: string[] = [];
  if (options.header) {
    lines.push(`# ${mdEscape(transcript.meeting.title)}`, '');
    for (const [label, value] of headerFields(transcript)) lines.push(`- **${label}:** ${mdEscape(value)}`);
    lines.push('');
    const people = participantsOf(transcript, options);
    if (people.length > 0) lines.push(`## Participants (${people.length})`, '', ...people.map((line) => `- ${mdEscape(line)}`), '');
  }
  const notes = noteSections({ ...transcript, meetingNotes: undefined }, (title) => `## ${title}\n`, (text) => `- ${mdEscape(text)}`);
  if (transcript.meetingNotes) {
    // Markdown keeps the headings of the notes, one level down.
    const body = notesBlocks(transcript.meetingNotes).map((block) =>
      block.kind === 'heading' ? `\n### ${mdEscape(block.text)}\n` : block.kind === 'item' ? `- ${mdEscape(block.text)}` : mdEscape(block.text),
    );
    notes.unshift('## Meeting notes', ...body, '');
  }
  if (notes.length > 0) lines.push(...notes, '## Transcript', '');
  for (const item of placeScreenshots(blocksFor(transcript, options), transcript.screenshots)) {
    if (item.kind === 'shot') {
      lines.push(`*${mdEscape(shotCaption(item.shot, formatShort))} (the image is in the Word and Web page exports)*`, '');
      continue;
    }
    const { block } = item;
    const time = options.timestamps && block.startMs !== null ? ` \`${formatShort(block.startMs)}\`` : '';
    lines.push(`**${mdEscape(block.speaker)}**${time}  `, mdEscape(block.text), '');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** Text of a list item: a name or an address must not become Markdown. */
function mdEscape(text: string): string {
  // Keep each field inline. CommonMark and GFM may interpret block starts,
  // HTML, links, strikethrough, tables, or bare URL/email auto-links.
  return text.replace(/\s+/gu, ' ').trim()
    .replace(/[\\\x60*_[\]<>#|!()~&@=]/g, '\\$&')
    .replace(/^(?:[+-]|\d{1,9}[.)])(?=\s|$)|^(?:-{3,}|\+{3,})$/u, (mark) => mark.replace(/[.+-]/, '\\$&'))
    .replace(/:(?=\/\/)/g, '\\:')
    .replace(/(?<=[\p{L}\p{N}])\.(?=[\p{L}\p{N}])/gu, '\\.');
}

function compactHeader(transcript: Transcript, options?: ExportOptions): string {
  const parts = [`Meeting: ${transcript.meeting.title}`];
  const date = isoDate(transcript.meeting.start);
  if (date) parts.push(date);
  const duration = formatDuration(transcript.meeting.durationSec);
  if (duration) parts.push(duration);
  if (transcript.speakers.length > 0) {
    parts.push(`Speakers: ${transcript.speakers.map((speaker) => speaker.name).join(', ')}`);
  }
  const people = options ? participantsOf(transcript, options) : [];
  if (people.length > 0) return `${parts.join(' | ')}\nParticipants: ${people.join('; ')}`;
  return parts.join(' | ');
}

function compactLines(transcript: Transcript): string[] {
  return mergeConsecutive(transcript).map((block) => `${block.speaker}: ${block.text}`);
}

/** Lines from the same speaker are one line. No timestamps. */
export function renderCompact(transcript: Transcript, options: ExportOptions): string {
  const lines = compactLines(transcript);
  lines.unshift(...noteSections(transcript, (title) => `${title}:`, (text) => `- ${text}`));
  if (options.header) lines.unshift(compactHeader(transcript, options), '');
  return `${lines.join('\n')}\n`;
}

/** An approximate token count: 4 characters for each token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function splitLongLine(line: string, maxTokens: number): string[] {
  const maxChars = Math.max(40, maxTokens * 4);
  if (line.length <= maxChars) return [line];
  const parts: string[] = [];
  let rest = line;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf('. ', maxChars);
    if (cut < maxChars * 0.5) cut = rest.lastIndexOf(' ', maxChars);
    if (cut <= 0) cut = maxChars;
    else cut += 1;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Splits the compact text into parts that stay below a token budget. */
export function chunkCompact(transcript: Transcript, options: ExportOptions): string[] {
  const budget = Math.max(50, options.chunkTokens);
  const overlap = Math.max(0, Math.min(options.chunkOverlapTokens, Math.floor(budget / 2)));
  const lines = compactLines(transcript).flatMap((line) => splitLongLine(line, budget));

  const chunks: string[][] = [];
  let current: string[] = [];
  let currentTokens = 0;
  let freshLines = 0;
  for (const line of lines) {
    const tokens = estimateTokens(line) + 1;
    if (freshLines > 0 && currentTokens + tokens > budget) {
      chunks.push(current);
      // Repeat the last lines of this part at the start of the next part.
      const carried: string[] = [];
      let carriedTokens = 0;
      for (let index = current.length - 1; index >= 0 && overlap > 0; index -= 1) {
        const candidate = current[index] ?? '';
        const size = estimateTokens(candidate) + 1;
        if (carriedTokens + size > overlap) break;
        carried.unshift(candidate);
        carriedTokens += size;
      }
      current = carried;
      currentTokens = carriedTokens;
      freshLines = 0;
    }
    current.push(line);
    currentTokens += tokens;
    freshLines += 1;
  }
  if (freshLines > 0) chunks.push(current);

  const title = transcript.meeting.title;
  return chunks.map(
    (chunk, index) => `=== Part ${index + 1} of ${chunks.length} | ${title} ===\n${chunk.join('\n')}`,
  );
}

export function renderChunks(transcript: Transcript, options: ExportOptions): string {
  const parts = chunkCompact(transcript, options);
  const notes = noteSections(transcript, (title) => `${title}:`, (text) => `- ${text}`).join('\n');
  const head = `${options.header ? `${compactHeader(transcript, options)}\n\n` : ''}${notes ? `${notes}\n` : ''}`;
  return `${head}${parts.join('\n\n')}\n`;
}
