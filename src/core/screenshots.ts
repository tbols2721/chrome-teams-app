// Screenshots of the content that someone shares in a meeting. The transcript
// keeps a light reference for each one (time, size, who shared); the image is
// in its own storage key, "shot:<id>", and joins the transcript only for an
// export that shows images (Word and Web page). Pure functions.

import type { Block } from './transforms';

export interface Screenshot {
  id: string;
  /** Local-only receipt minted by the worker when it stores a new image; never exported. */
  receipt?: string;
  /** When the screenshot was taken (ms since 1970). */
  takenAt: number;
  /** The time in the meeting, on the same clock as the line times. Null when unknown. */
  offsetMs: number | null;
  width: number;
  height: number;
  /** The person who shared, when the page names them. */
  sharer?: string;
  /** manual: the user selected Screenshot. auto: the share started or changed. */
  trigger: 'manual' | 'auto';
  /** The image as a data URL (image/jpeg). Only during an export. */
  data?: string;
}

export const SHOT_PREFIX = 'shot:';
export const shotKey = (id: string): string => `${SHOT_PREFIX}${id}`;
export const MAX_SCREENSHOTS = 300;
/** The longest side of a stored screenshot: sharp on a page and on a screen, and a few hundred KB. */
export const MAX_SHOT_SIDE = 1920;
export const SHOT_QUALITY = 0.85;

export function newShotId(now: number, random: () => number = Math.random): string {
  return `s${now.toString(36)}${Math.floor(random() * 0x100000).toString(36)}`;
}

/** A shot can precede the first caption. Keep that capture's identity when captions start. */
export function shotMeeting(start: number, shots: Screenshot[], now = 0): string | undefined {
  const first = shots.find(s => s.receipt)?.takenAt;
  const when = first && (!start || first < start) ? first : start || now;
  return when ? `rec-${when}` : undefined;
}

/** Checks stored or imported references. */
export function sanitizeScreenshots(value: unknown): Screenshot[] {
  if (!Array.isArray(value)) return [];
  const result: Screenshot[] = [];
  for (const item of value.slice(0, MAX_SCREENSHOTS)) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(record.id)) continue;
    if (typeof record.takenAt !== 'number' || typeof record.width !== 'number' || typeof record.height !== 'number') continue;
    const shot: Screenshot = {
      id: record.id,
      takenAt: record.takenAt,
      offsetMs: typeof record.offsetMs === 'number' ? record.offsetMs : null,
      width: record.width,
      height: record.height,
      trigger: record.trigger === 'auto' ? 'auto' : 'manual',
    };
    if (typeof record.receipt === 'string' && record.receipt.length === 36) shot.receipt = record.receipt;
    if (typeof record.sharer === 'string' && record.sharer.trim()) shot.sharer = record.sharer.trim().slice(0, 120);
    if (typeof record.data === 'string' && /^data:image\/(jpeg|png|webp);base64,/.test(record.data)) shot.data = record.data;
    result.push(shot);
  }
  return result;
}

/** The screenshots with the times of a recording that started at startedAt. */
export function withOffsets(shots: Screenshot[], startedAt: number): Screenshot[] {
  return shots.map((shot) => ({ ...shot, offsetMs: startedAt > 0 ? Math.max(0, shot.takenAt - startedAt) : null }));
}

/** Keeps the screenshots of a time range (the export filter). Null ends are open. */
export function shotsInRange(shots: Screenshot[], fromMs: number | null, toMs: number | null): Screenshot[] {
  return shots.filter((shot) => {
    if (shot.offsetMs === null) return fromMs === null && toMs === null;
    return (fromMs === null || shot.offsetMs >= fromMs) && (toMs === null || shot.offsetMs <= toMs);
  });
}

export type Placed = { kind: 'block'; block: Block } | { kind: 'shot'; shot: Screenshot };

/**
 * Puts each screenshot at its time in the transcript: before the first block
 * that starts after it. Screenshots with no time go at the end, in order.
 */
export function placeScreenshots(blocks: Block[], shots: Screenshot[] | undefined): Placed[] {
  const sorted = [...(shots ?? [])].sort((a, b) => (a.offsetMs ?? Infinity) - (b.offsetMs ?? Infinity) || a.takenAt - b.takenAt);
  const result: Placed[] = [];
  let next = 0;
  for (const block of blocks) {
    while (next < sorted.length && sorted[next]!.offsetMs !== null && block.startMs !== null && sorted[next]!.offsetMs! < block.startMs) {
      result.push({ kind: 'shot', shot: sorted[next]! });
      next += 1;
    }
    result.push({ kind: 'block', block });
  }
  for (; next < sorted.length; next += 1) result.push({ kind: 'shot', shot: sorted[next]! });
  return result;
}

/** "Screenshot at 12:05, shared by Ana Ruiz" */
export function shotCaption(shot: Screenshot, time: (ms: number) => string): string {
  const at = shot.offsetMs === null ? '' : ` at ${time(shot.offsetMs)}`;
  return `Screenshot${at}${shot.sharer ? `, shared by ${shot.sharer}` : ''}`;
}

/**
 * How different two small grayscale images are, from 0 to 1: the share of
 * pixels that changed by more than a little. Video noise changes many pixels
 * a little; a new slide or page changes many pixels a lot.
 */
export function imageDifference(a: Uint8Array | number[], b: Uint8Array | number[], tolerance = 24): number {
  if (a.length === 0 || a.length !== b.length) return 1;
  let changed = 0;
  for (let index = 0; index < a.length; index += 1) {
    if (Math.abs((a[index] ?? 0) - (b[index] ?? 0)) > tolerance) changed += 1;
  }
  return changed / a.length;
}

/** The share of pixels that must change for a new automatic screenshot. */
export const AUTO_CHANGE = 0.08;
/** An image that is all one color is a frame that the page did not draw yet. */
export function isBlank(gray: Uint8Array | number[]): boolean {
  if (gray.length === 0) return true;
  let min = 255;
  let max = 0;
  for (const value of gray) {
    if (value < min) min = value;
    if (value > max) max = value;
  }
  return max - min < 8;
}

/** The size of an image with its longest side at most max. */
export function fitSize(width: number, height: number, max = MAX_SHOT_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The bytes of a base64 data URL. */
export function dataUrlBytes(url: string): Uint8Array | null {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(url);
  if (!match) return null;
  const binary = atob(match[2]!);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}
