// Time parsing and formatting. No DOM calls and no chrome.* calls.

export interface ParsedTime {
  ms: number;
  /** True when the text is a wall-clock time ("10:32 AM"), not an offset. */
  clock: boolean;
}

const OFFSET_RE = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,7}))?$/;
const CLOCK_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])\.?\s?[Mm]\.?$/;

/**
 * Parses "0:03", "12:45", "1:02:03", "00:00:03.4500000" and "10:32 AM".
 * Returns null when the text is not a timestamp.
 */
export function parseTimestamp(input: string): ParsedTime | null {
  const text = input.trim();
  if (text.length === 0 || text.length > 24) return null;

  const clock = CLOCK_RE.exec(text);
  if (clock) {
    let hours = Number(clock[1]);
    const minutes = Number(clock[2]);
    const seconds = clock[3] ? Number(clock[3]) : 0;
    if (hours < 1 || hours > 12 || minutes > 59 || seconds > 59) return null;
    const pm = (clock[4] ?? '').toLowerCase() === 'p';
    if (hours === 12) hours = 0;
    if (pm) hours += 12;
    return { ms: ((hours * 60 + minutes) * 60 + seconds) * 1000, clock: true };
  }

  const offset = OFFSET_RE.exec(text);
  if (!offset) return null;
  const hours = offset[1] ? Number(offset[1]) : 0;
  const minutes = Number(offset[2]);
  const seconds = Number(offset[3]);
  if (seconds > 59) return null;
  if (offset[1] && minutes > 59) return null;
  const fraction = offset[4] ? Number((offset[4] + '000').slice(0, 3)) : 0;
  return { ms: ((hours * 60 + minutes) * 60 + seconds) * 1000 + fraction, clock: false };
}

/** True when the text looks like a timestamp that a transcript row shows. */
export function isTimestampText(text: string): boolean {
  return parseTimestamp(text) !== null;
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/** "HH:MM:SS.mmm" for WebVTT (separator ".") and SRT (separator ","). */
export function formatTimecode(ms: number, separator: '.' | ','): string {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 3_600_000);
  const minutes = Math.floor((safe % 3_600_000) / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}${separator}${pad(millis, 3)}`;
}

/** "M:SS" or "H:MM:SS" for readable output. Empty text for null. */
export function formatShort(ms: number | null): string {
  if (ms === null) return '';
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${pad(minutes, 2)}:${pad(seconds, 2)}`;
  return `${minutes}:${pad(seconds, 2)}`;
}

/** "45 s", "59 min", "1 h 02 min". */
export function formatDuration(totalSeconds: number | null): string {
  if (totalSeconds === null || !Number.isFinite(totalSeconds)) return '';
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${pad(minutes % 60, 2)} min`;
}

// A date-time with its own offset, for example "2026-12-16T23:14:31-06:00".
const OFFSET_ISO_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})[^Z]*[+-]\d{2}:\d{2}$/;

/**
 * "2026-12-01" from an ISO date-time. A value with its own offset keeps its
 * date. A UTC value gets the date of this computer's time zone, so a meeting
 * in the evening does not get the date of the next day. Empty text when the
 * input is not a date.
 */
export function isoDate(iso: string | null): string {
  if (!iso) return '';
  const own = OFFSET_ISO_RE.exec(iso);
  if (own) return own[1] ?? '';
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  const date = new Date(time);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}

/** "2330" from an ISO date-time, in the same time zone rule as isoDate. */
export function isoClock(iso: string | null): string {
  if (!iso) return '';
  const own = OFFSET_ISO_RE.exec(iso);
  if (own) return `${own[2]}${own[3]}`;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return '';
  const date = new Date(time);
  return `${pad(date.getHours(), 2)}${pad(date.getMinutes(), 2)}`;
}

/** An ISO date-time with the offset of this computer, for example "2026-12-16T23:14:31-06:00". */
export function localIso(epochMs: number): string {
  const date = new Date(epochMs);
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}` +
    `T${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}:${pad(date.getSeconds(), 2)}` +
    `${sign}${pad(Math.floor(abs / 60), 2)}:${pad(abs % 60, 2)}`
  );
}
