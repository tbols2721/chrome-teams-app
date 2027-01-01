// Parsers for transcript payloads: WebVTT text and the Stream JSON payload.
// File import and network capture use them.

import type { RawRow } from './model';
import { parseTimestamp } from './time';

const CUE_TIME_RE = /^\s*((?:\d+:)?\d+:\d+[.,]\d+)\s+-->\s+((?:\d+:)?\d+:\d+[.,]\d+)/;

function decodeEntities(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/**
 * Extract cue text by consuming each complete bracketed token once, from left
 * to right. Do not rescan concatenated fragments as markup. An incomplete
 * trailing token is literal text. This returns plain text, not sanitized HTML:
 * decoded angle brackets must be escaped at markup output sinks.
 */
function cueText(payload: string): string {
  const chunks: string[] = [];
  let cursor = 0;
  while (cursor < payload.length) {
    const open = payload.indexOf('<', cursor);
    if (open < 0) {
      chunks.push(payload.slice(cursor));
      break;
    }
    const close = payload.indexOf('>', open + 1);
    if (close < 0) {
      chunks.push(payload.slice(cursor));
      break;
    }
    chunks.push(payload.slice(cursor, open));
    cursor = close + 1;
  }
  return decodeEntities(chunks.join('')).trim();
}

/** Parses WebVTT text. Reads the speaker from a <v Name> voice tag. */
export function parseVtt(source: string): RawRow[] {
  const rows: RawRow[] = [];
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (!/^WEBVTT/.test(text)) return rows;

  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split('\n').filter((line) => line.trim().length > 0);
    const timeIndex = lines.findIndex((line) => CUE_TIME_RE.test(line));
    if (timeIndex < 0) continue;
    const match = CUE_TIME_RE.exec(lines[timeIndex] ?? '');
    if (!match) continue;
    const start = parseTimestamp(match[1] ?? '');
    const end = parseTimestamp(match[2] ?? '');
    if (!start) continue;

    const payload = lines.slice(timeIndex + 1).join(' ');
    const voice = /<v(?:\.[^\s>]*)?\s+([^>]+)>/.exec(payload);
    const speaker = voice ? decodeEntities(voice[1] ?? '').trim() : null;
    const spoken = cueText(payload);
    if (!spoken) continue;

    rows.push({
      key: `vtt-${rows.length}`,
      index: rows.length,
      speaker,
      timestamp: null,
      startMs: start.ms,
      endMs: end ? end.ms : null,
      text: spoken,
    });
  }
  return rows;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function offsetMs(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  if (typeof value === 'string') return parseTimestamp(value)?.ms ?? null;
  return null;
}

/**
 * Parses the JSON transcript payload that Stream on SharePoint serves.
 * The shape is not a documented API, so each field is checked.
 * Returns null when the value does not look like a transcript.
 */
export function parseStreamJson(value: unknown): RawRow[] | null {
  if (!isRecord(value) || !Array.isArray(value.entries)) return null;
  const rows: RawRow[] = [];
  for (const entry of value.entries) {
    if (!isRecord(entry) || typeof entry.text !== 'string') return null;
    const speaker =
      typeof entry.speakerDisplayName === 'string' && entry.speakerDisplayName.trim()
        ? entry.speakerDisplayName
        : null;
    rows.push({
      key: typeof entry.id === 'string' ? entry.id : `net-${rows.length}`,
      index: rows.length,
      speaker,
      timestamp: null,
      startMs: offsetMs(entry.startOffset),
      endMs: offsetMs(entry.endOffset),
      text: entry.text,
    });
  }
  if (rows.length === 0) return null;
  // The payload must have times, or it is not a transcript.
  const withTime = rows.filter((row) => row.startMs !== null).length;
  return withTime >= rows.length / 2 ? rows : null;
}

/** Parses a network response body: Stream JSON or WebVTT. */
export function parseTranscriptPayload(body: string): RawRow[] | null {
  const trimmed = body.trimStart();
  if (trimmed.startsWith('WEBVTT') || trimmed.startsWith('\uFEFFWEBVTT')) {
    const rows = parseVtt(trimmed);
    return rows.length > 0 ? rows : null;
  }
  if (trimmed.startsWith('{')) {
    try {
      return parseStreamJson(JSON.parse(trimmed));
    } catch {
      return null;
    }
  }
  return null;
}
