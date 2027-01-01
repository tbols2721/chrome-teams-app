// Records the live captions of a Teams meeting while the meeting runs.
//
// What the live page does (checked on teams.cloud.microsoft, December 2026):
// - Each caption line is a span[data-tid="closed-caption-text"]. The speaker
//   name is in [data-tid="author"] in the same item.
// - Teams changes the text of a line in place while the person speaks. The
//   text can also get shorter when the recognizer revises it, and a line can
//   end with a period before it is final.
// - Teams can replace the whole caption container (for example when
//   transcription starts), and in a long meeting it removes old lines from the
//   list. The elements have no stable id.
// - The lines have no timestamps, so the recorder uses the time it first sees
//   each line.
//
// The recorder keeps each line from the moment it appears, so a line that
// Teams removes later is not lost. When Teams draws lines again in new
// elements, the recorder lines up the visible lines with the recorded lines
// in order, so the lines are not recorded two times. Translated captions use
// the same elements, so the recorder saves the language that the user sees.

import { MAX_FIELD, MAX_RECORD_LINES } from '../shared/capture-boundary';
import type { Participant } from '../core/participants';
import type { Screenshot } from '../core/screenshots';
import type { RawRow } from '../core/model';

/** Selectors in order of preference. The later ones are fallbacks from other Teams versions. */
export const CAPTION_TEXT_SELECTORS = ['[data-tid="closed-caption-text"]', '[data-tid*="caption-text"]'];
export const CAPTION_AUTHOR_SELECTORS = [
  '[data-tid="author"]',
  '[data-tid="caption-author"]',
  '.ui-chat__message__author',
];
export const CAPTION_REGION_SELECTORS = [
  '[data-tid="closed-caption-renderer-wrapper"]',
  '[data-tid="closed-caption-v2-window-wrapper"]',
  '[data-tid="closed-captions-renderer"]',
];

const SPEAKER_SEARCH_DEPTH = 8;
export const MAX_CAPTION_LINES = MAX_RECORD_LINES;

export interface CaptionLine {
  id: number;
  speaker: string | null;
  text: string;
  /** Epoch milliseconds when the recorder first saw the line. */
  firstSeen: number;
  /** Epoch milliseconds of the last change to the text. */
  lastChange: number;
  /** The line was already on the screen when the recording started, so its time is not known. */
  early?: boolean;
}

export interface CaptionSnapshot {
  version: 1;
  startedAt: number;
  updatedAt: number;
  title: string;
  paused: boolean;
  /** True when the recording was paused at some time. */
  hadPause: boolean;
  lines: CaptionLine[];
  /** The content script sets it when the meeting of this recording ended. */
  ended?: boolean;
  /** The people that the page listed during this recording (the content script adds them). */
  participants?: Participant[];
  /** The screenshots of shared content of this recording (references; the images are in their own keys). */
  screenshots?: Screenshot[];
}

interface Binding {
  /** Null for an element that the recorder ignores: shown during a pause or before a Clear. */
  line: CaptionLine | null;
  /** The element text at the last scan. A line changes only when its element changes. */
  seen: string;
}

function clean(text: string | null | undefined): string {
  return (text ?? '').slice(0, MAX_FIELD).replace(/\s+/g, ' ').trim();
}

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, '')
    .split(/\s+/)
    .filter((word) => word.length > 0);
}

function normalized(text: string): string {
  const joined = words(text).join(' ');
  // A text with no letters or digits ("...") compares as itself.
  return joined || text.trim();
}

function speakersAgree(a: string | null, b: string | null): boolean {
  return !a || !b || a === b;
}

/** The same text, or one text continues the other. */
function continues(a: string, b: string): boolean {
  const x = normalized(a);
  const y = normalized(b);
  return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `) || x.startsWith(y) || y.startsWith(x);
}

/** The same line at another stage of recognition: it continues, or the start is the same. */
function revision(a: string, b: string): boolean {
  if (continues(a, b)) return true;
  const x = words(a);
  const y = words(b);
  const length = Math.min(3, x.length, y.length);
  if (length === 0) return false;
  for (let index = 0; index < length; index += 1) if (x[index] !== y[index]) return false;
  return true;
}

/**
 * The element shows a recorded line again: the same text, more text, or a
 * revision of similar length. A short start of the line ("I" for "I think we
 * can") is a new line, not the old one.
 */
function drawnAgain(recorded: string, shown: string): boolean {
  const before = normalized(recorded);
  const after = normalized(shown);
  if (after.startsWith(before)) return true;
  return revision(recorded, shown) && after.length >= before.length * 0.6;
}

/** Text in a reused element that has nothing to do with the line before. */
function unrelated(before: string, after: string): boolean {
  const x = words(before);
  const y = words(after);
  if (x.length < 4 || y.length === 0) return false;
  return x[0] !== y[0] && !continues(before, after);
}

function queryFirst(scope: ParentNode, selectors: string[]): Element | null {
  for (const selector of selectors) {
    const found = scope.querySelector(selector);
    if (found) return found;
  }
  return null;
}

/** The caption text elements, from the first selector that finds any. */
export function captionSpans(doc: Document): Element[] {
  for (const selector of CAPTION_TEXT_SELECTORS) {
    const matches = doc.querySelectorAll(selector);
    const found = Array.from({ length: Math.min(matches.length, 256) }, (_, i) => matches[i]!);
    // The wide fallback can match an element inside a text element. Keep the outer one.
    const outer = found.filter((element) => !found.some((other) => other !== element && other.contains(element)));
    if (outer.length > 0) return outer;
  }
  return [];
}

/** The speaker name for a caption span: the author element in the same item. */
export function captionSpeaker(span: Element): string | null {
  let current: Element | null = span.parentElement;
  for (let depth = 0; current && depth < SPEAKER_SEARCH_DEPTH; depth += 1) {
    const author = queryFirst(current, CAPTION_AUTHOR_SELECTORS);
    if (author) {
      // A container with more than one caption is above the item. Stop there.
      if (captionCount(current) > 1) break;
      return clean(author.textContent).slice(0, 256) || null;
    }
    current = current.parentElement;
  }
  // Some layouts put the author next to the item, not around it: the author
  // before the span in document order is the speaker.
  const doc = span.ownerDocument;
  let speaker: string | null = null;
  for (const selector of CAPTION_AUTHOR_SELECTORS) {
    for (const author of doc.querySelectorAll(selector)) {
      if (author.compareDocumentPosition(span) & 4 /* FOLLOWING */) speaker = clean(author.textContent).slice(0, 256) || speaker;
    }
    if (speaker) return speaker;
  }
  return null;
}

function captionCount(scope: Element): number {
  for (const selector of CAPTION_TEXT_SELECTORS) {
    const count = scope.querySelectorAll(selector).length;
    if (count > 0) return count;
  }
  return 0;
}

export class CaptionRecorder {
  private lines: CaptionLine[] = [];
  private bound = new Map<Element, Binding>();
  private nextId = 1;
  private startedAt = 0;
  private updatedAt = 0;
  private title = '';
  private paused = false;
  private hadPause = false;
  private full = false;
  private textChars = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  get count(): number {
    return this.lines.length;
  }

  get isPaused(): boolean {
    return this.paused;
  }

  get wasPaused(): boolean {
    return this.hadPause;
  }

  get hitLimit(): boolean {
    return this.full;
  }

  get lastUpdate(): number {
    return this.updatedAt;
  }

  get meetingTitle(): string {
    return this.title;
  }

  get startTime(): number {
    return this.startedAt;
  }

  get earlyCount(): number {
    return this.lines.filter((line) => line.early).length;
  }

  /** The id that the next new line gets. Lines below it exist now. */
  get nextLineId(): number {
    return this.nextId;
  }

  /** The newest lines, as copies. */
  recentLines(count: number): CaptionLine[] {
    return this.lines.slice(-count).map((line) => ({ ...line }));
  }

  setTitle(title: string): void {
    if (title && !this.title) this.title = title.slice(0, 512);
  }

  /** While paused, the recorder ignores new lines and changes, also after the pause ends. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.hadPause = true;
  }

  /** True when the document shows live captions now. */
  static present(doc: Document): boolean {
    return captionSpans(doc).length > 0 || queryFirst(doc, CAPTION_REGION_SELECTORS) !== null;
  }

  /**
   * Reads the caption lines in the document and records new lines and changes.
   * Returns true when the recorded lines changed.
   */
  scan(doc: Document): boolean {
    for (const element of [...this.bound.keys()]) {
      if (!element.isConnected) this.bound.delete(element);
    }
    const spans = captionSpans(doc);

    if (this.paused) {
      for (const span of spans) {
        const binding = this.bound.get(span);
        if (binding) binding.seen = clean(span.textContent);
        else this.bound.set(span, { line: null, seen: clean(span.textContent) });
      }
      return false;
    }

    const firstRecording = this.lines.length === 0 && this.startedAt === 0;
    let changed = this.alignNewElements(spans, firstRecording);

    // Changes in elements that the recorder knows.
    for (let index = 0; index < spans.length; index += 1) {
      const span = spans[index]!;
      const binding = this.bound.get(span);
      if (!binding) continue;
      const text = clean(span.textContent);
      if (text === binding.seen) continue;
      binding.seen = text;
      const line = binding.line;
      if (!line || !text) continue;
      const speaker = captionSpeaker(span);
      if ((speaker && line.speaker && speaker !== line.speaker) || unrelated(line.text, text)) {
        // Teams reused the element for a different line.
        const fresh = this.newLine(speaker, text, false);
        if (!fresh) continue;
        this.lines.splice(this.lines.indexOf(line) + 1, 0, fresh);
        binding.line = fresh;
      } else {
        if (!this.changeText(line, text)) continue;
        line.lastChange = this.now();
        if (!line.speaker && speaker) line.speaker = speaker;
      }
      changed = true;
    }

    if (changed) this.updatedAt = this.now();
    return changed;
  }

  /**
   * Binds the elements that the recorder does not know. Runs of new elements
   * between known elements are lined up with the recorded lines in order.
   */
  private alignNewElements(spans: Element[], firstRecording: boolean): boolean {
    if (spans.every((span) => this.bound.has(span))) return false;

    let changed = false;
    let createdInScan = 0;
    let index = 0;
    while (index < spans.length) {
      if (this.bound.has(spans[index]!)) {
        index += 1;
        continue;
      }
      const start = index;
      while (index < spans.length && !this.bound.has(spans[index]!)) index += 1;
      const run = spans.slice(start, index).filter((span) => clean(span.textContent).length > 0);
      if (run.length === 0) continue;

      const position = new Map<CaptionLine, number>();
      this.lines.forEach((line, at) => position.set(line, at));
      const boundLines = new Set<CaptionLine>();
      for (const binding of this.bound.values()) if (binding.line) boundLines.add(binding.line);

      const anchorAt = (at: number): number | null => {
        const binding = this.bound.get(spans[at]!);
        if (!binding) return null;
        // An ignored element stands after all recorded lines.
        return binding.line ? (position.get(binding.line) ?? this.lines.length - 1) : this.lines.length - 1;
      };
      const before = start > 0 ? anchorAt(start - 1) : null;
      const after = index < spans.length ? anchorAt(index) : null;

      const items = run.map((span) => ({ span, text: clean(span.textContent), speaker: captionSpeaker(span) }));
      const free = (line: CaptionLine): boolean => !boundLines.has(line);

      if (after !== null) {
        // Lines above a known line: old lines that Teams drew again. Match
        // from the bottom up against the free lines just above the anchor.
        let pointer = after - 1;
        const floor = before ?? -1;
        for (let at = items.length - 1; at >= 0; at -= 1) {
          const item = items[at]!;
          let match = -1;
          for (const exact of [true, false]) {
            for (let candidate = pointer; candidate > floor && match < 0; candidate -= 1) {
              const line = this.lines[candidate]!;
              if (!free(line) || !speakersAgree(item.speaker, line.speaker)) continue;
              if (exact ? normalized(line.text) === normalized(item.text) : continues(line.text, item.text)) match = candidate;
            }
            if (match >= 0) break;
          }
          if (match >= 0) {
            const line = this.lines[match]!;
            // An old line is final. Keep the recorded text unless the element has more.
            if (normalized(item.text).startsWith(normalized(line.text)) && item.text.length > line.text.length) {
              this.changeText(line, item.text);
              changed = true;
            }
            this.bound.set(item.span, { line, seen: item.text });
            boundLines.add(line);
            pointer = match - 1;
          } else {
            const fresh = this.newLine(item.speaker, item.text, false);
            if (!fresh) continue;
            this.lines.splice(pointer + 1, 0, fresh);
            this.bound.set(item.span, { line: fresh, seen: item.text });
            changed = true;
            createdInScan += 1;
          }
        }
        continue;
      }

      // Lines at the end. They are either lines that Teams drew again (after
      // a new container, a scroll, a page load, or a restore) or new lines.
      // The recorded lines after the last known line are the candidates; the
      // longest run start that equals their end is the drawn-again part.
      const candidates = this.lines.slice((before ?? -1) + 1).filter(free);
      const fitsAt = (offset: number, size: number): boolean => {
        for (let at = 0; at < size; at += 1) {
          const line = candidates[offset + at]!;
          const item = items[at]!;
          if (!speakersAgree(item.speaker, line.speaker)) return false;
          // The last line can have changed since the last scan. A new line
          // starts as a short fragment, so the text must not get much shorter.
          const ok =
            at === size - 1 && offset + size === candidates.length
              ? drawnAgain(line.text, item.text)
              : continues(line.text, item.text);
          if (!ok) return false;
        }
        return true;
      };
      let offset = -1;
      let overlap = 0;
      // All visible lines are recorded lines: a scroll back up in a list that Teams drew again.
      if (items.length > 1) {
        for (let at = candidates.length - items.length; at >= 0 && offset < 0; at -= 1) {
          if (fitsAt(at, items.length)) offset = at;
        }
        if (offset >= 0) overlap = items.length;
      }
      // The first visible lines are the last recorded lines, and the rest are new.
      for (let size = Math.min(items.length, candidates.length); offset < 0 && size > 0; size -= 1) {
        if (fitsAt(candidates.length - size, size)) {
          offset = candidates.length - size;
          overlap = size;
        }
      }
      const tail = offset < 0 ? [] : candidates.slice(offset, offset + overlap);
      const atEnd = offset + overlap === candidates.length;
      tail.forEach((line, at) => {
        const item = items[at]!;
        // Only the newest recorded line can still change. Older lines take only more text.
        const grows = normalized(item.text).startsWith(normalized(line.text)) && item.text.length > line.text.length;
        if (item.text !== line.text && ((atEnd && at === overlap - 1) || grows)) {
          this.changeText(line, item.text);
          line.lastChange = this.now();
          changed = true;
        }
        this.bound.set(item.span, { line, seen: item.text });
      });
      for (const item of items.slice(overlap)) {
        const fresh = this.newLine(item.speaker, item.text, false);
        if (!fresh) break;
        this.lines.push(fresh);
        this.bound.set(item.span, { line: fresh, seen: item.text });
        changed = true;
        createdInScan += 1;
      }
    }

    // The first scan of a recording found lines that were already on the
    // screen. Their real time is not known.
    if (firstRecording && createdInScan > 1) {
      for (const line of this.lines) line.early = true;
    }
    return changed;
  }

  private changeText(line: CaptionLine, text: string): boolean {
    const chars = this.textChars - line.text.length + text.length;
    if (chars > 1_000_000) { this.full = true; return false; }
    this.textChars = chars;
    line.text = text;
    return true;
  }

  private newLine(speaker: string | null, text: string, early: boolean): CaptionLine | null {
    if (this.lines.length >= MAX_CAPTION_LINES || this.textChars + text.length > 1_000_000) {
      this.full = true;
      return null;
    }
    this.textChars += text.length;
    const time = this.now();
    if (this.startedAt === 0) this.startedAt = time;
    return { id: this.nextId++, speaker, text, firstSeen: time, lastChange: time, ...(early ? { early } : {}) };
  }

  /** The recorded lines as raw rows, with times from the start of the recording. */
  rows(): RawRow[] {
    const base = this.startedAt;
    return this.lines.map((line, index) => ({
      key: `c${line.id}`,
      index,
      speaker: line.speaker,
      timestamp: null,
      startMs: line.early ? null : line.firstSeen - base,
      endMs: line.early ? null : Math.max(line.lastChange, line.firstSeen + 1000) - base,
      text: line.text,
    }));
  }

  /** Deletes the recorded lines. The lines on the screen now are not recorded again. */
  clear(): void {
    this.lines = [];
    this.textChars = 0;
    for (const binding of this.bound.values()) binding.line = null;
    this.startedAt = 0;
    this.updatedAt = 0;
    this.title = '';
    this.hadPause = this.paused;
    this.full = false;
  }

  snapshot(): CaptionSnapshot {
    return {
      version: 1,
      startedAt: this.startedAt,
      updatedAt: this.updatedAt,
      title: this.title,
      paused: this.paused,
      hadPause: this.hadPause,
      lines: this.lines.map((line) => ({ ...line })),
    };
  }

  /**
   * Restores the lines that an earlier copy of this page recorded. The next
   * scan lines up the visible captions with the end of the restored lines.
   */
  restore(snapshot: CaptionSnapshot): void {
    this.bound.clear();
    this.lines = snapshot.lines.map((line) => ({ ...line }));
    this.textChars = this.lines.reduce((total, line) => total + line.text.length, 0);
    this.nextId = this.lines.reduce((max, line) => Math.max(max, line.id), 0) + 1;
    this.startedAt = snapshot.startedAt;
    this.updatedAt = snapshot.updatedAt;
    this.title = snapshot.title;
    this.paused = snapshot.paused;
    this.hadPause = snapshot.hadPause;
    this.full = this.lines.length >= MAX_CAPTION_LINES;
  }
}

export function isCaptionSnapshot(value: unknown): value is CaptionSnapshot {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    record.version === 1 &&
    typeof record.startedAt === 'number' &&
    typeof record.updatedAt === 'number' &&
    typeof record.title === 'string' &&
    typeof record.paused === 'boolean' &&
    typeof record.hadPause === 'boolean' &&
    Array.isArray(record.lines) &&
    record.lines.every(
      (line: unknown) =>
        typeof line === 'object' &&
        line !== null &&
        typeof (line as CaptionLine).id === 'number' &&
        typeof (line as CaptionLine).text === 'string' &&
        typeof (line as CaptionLine).firstSeen === 'number' &&
        typeof (line as CaptionLine).lastChange === 'number',
    )
  );
}
