// Finds the content that someone shares in a Teams meeting, and copies a
// frame of it. The share comes to the browser as a video stream (WebRTC) that
// the page draws in a <video> or a <canvas>. A frame of a stream can be drawn
// on a canvas of the extension, so a screenshot has only the shared content,
// with no Teams controls, and needs no screen capture permission.

import { fitSize, isBlank } from '../core/screenshots';

/** Labels of the shared content area: "Ana Ruiz is sharing", "Shared content", "Content from Ana Ruiz". */
const SHARE_LABEL =
  /(screen ?shar|shared (screen|content|window|presentation)|content (shared|from)|is (sharing|presenting)|sharing (their |the )?(screen|content|window)|presentation from|stage.*shar)/i;
const SHARE_HINT = '[data-tid*="screen-share" i], [data-tid*="screenshare" i], [data-tid*="content-share" i], [data-tid*="sharing" i], [data-stream-type*="screen" i]';

export interface FoundShare {
  source: HTMLVideoElement | HTMLCanvasElement;
  /** The person who shares, when the label names them. */
  sharer?: string;
  /** True when a label or a Teams hint marks it as shared content; false for the largest video (manual only). */
  labelled: boolean;
}

export function sizeOf(source: HTMLVideoElement | HTMLCanvasElement): { width: number; height: number } {
  return source instanceof HTMLVideoElement ? { width: source.videoWidth, height: source.videoHeight } : { width: source.width, height: source.height };
}

function ready(source: HTMLVideoElement | HTMLCanvasElement): boolean {
  const { width, height } = sizeOf(source);
  if (width < 160 || height < 90) return false;
  return !(source instanceof HTMLVideoElement) || source.readyState >= 2;
}

function visible(element: Element): boolean {
  const rect = element.getBoundingClientRect();
  return rect.width >= 120 && rect.height >= 68;
}

function labelOf(element: Element): string {
  return [element.getAttribute('aria-label'), element.getAttribute('title'), element.getAttribute('data-tid')].filter(Boolean).join(' ');
}

/** "Ana Ruiz is sharing" -> "Ana Ruiz". */
export function sharerOf(label: string): string | undefined {
  const patterns = [/^(.+?)\s+is\s+(sharing|presenting)\b/i, /\b(?:shared by|content from|presentation from)\s+(.+?)\s*$/i, /^(.+?)'s\s+(screen|presentation|shared content)\b/i];
  for (const pattern of patterns) {
    const match = pattern.exec(label.trim());
    const name = match?.[1]?.trim();
    if (name && name.length <= 80 && !/^(someone|a participant|you)$/i.test(name)) return name;
  }
  return undefined;
}

function largest(sources: Array<HTMLVideoElement | HTMLCanvasElement>): HTMLVideoElement | HTMLCanvasElement | null {
  let best: HTMLVideoElement | HTMLCanvasElement | null = null;
  let bestArea = 0;
  for (const source of sources) {
    if (!ready(source) || !visible(source)) continue;
    const rect = source.getBoundingClientRect();
    const area = rect.width * rect.height;
    if (area > bestArea) {
      best = source;
      bestArea = area;
    }
  }
  return best;
}

/**
 * The shared content. Automatic screenshots use only an area that a label or
 * a Teams hint marks as shared content. A screenshot by hand also takes the
 * largest video on the screen, which is the share when someone shares.
 */
export function findShare(doc: Document, allowLargest = false): FoundShare | null {
  const areas = new Set<Element>(Array.from(doc.querySelectorAll(SHARE_HINT)));
  for (const element of Array.from(doc.querySelectorAll('[aria-label], [title]'))) {
    if (element.matches('button, [role="button"], [role="menuitem"], [role="tab"], a')) continue;
    if (SHARE_LABEL.test(labelOf(element))) areas.add(element);
  }
  for (const area of areas) {
    const sources = area.matches('video, canvas')
      ? [area as HTMLVideoElement | HTMLCanvasElement]
      : Array.from(area.querySelectorAll<HTMLVideoElement | HTMLCanvasElement>('video, canvas'));
    const source = largest(sources);
    if (!source) continue;
    // The name is on the area or on one of its parents.
    let sharer: string | undefined;
    for (let node: Element | null = area; node && !sharer; node = node.parentElement) sharer = sharerOf(labelOf(node));
    return { source, labelled: true, ...(sharer ? { sharer } : {}) };
  }
  if (!allowLargest) return null;
  const source = largest(Array.from(doc.querySelectorAll<HTMLVideoElement | HTMLCanvasElement>('video, canvas')));
  return source ? { source, labelled: false } : null;
}

/** A small grayscale image of the frame, to see when the shared content changes. */
export function frameSignature(source: HTMLVideoElement | HTMLCanvasElement, width = 48, height = 27): Uint8Array | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  try {
    context.drawImage(source, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    const gray = new Uint8Array(width * height);
    for (let index = 0; index < gray.length; index += 1) {
      gray[index] = Math.round(0.299 * data[index * 4]! + 0.587 * data[index * 4 + 1]! + 0.114 * data[index * 4 + 2]!);
    }
    return gray;
  } catch {
    // A frame from another origin cannot be read.
    return null;
  }
}

export interface Frame {
  image: string;
  width: number;
  height: number;
}

/** The frame as a JPEG data URL, at most 1920 pixels on its longest side. Null when the page cannot give it. */
export function grabFrame(source: HTMLVideoElement | HTMLCanvasElement, quality = 0.85): Frame | null {
  const natural = sizeOf(source);
  if (natural.width === 0 || natural.height === 0) return null;
  const { width, height } = fitSize(natural.width, natural.height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) return null;
  try {
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, width, height);
    const check = frameSignature(canvas);
    if (!check || isBlank(check)) return null;
    return { image: canvas.toDataURL('image/jpeg', quality), width, height };
  } catch {
    return null;
  }
}
