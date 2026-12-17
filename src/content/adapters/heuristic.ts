// An adapter that uses no class names. It finds the timestamps in the page,
// then reads the speaker and the text around each timestamp. It continues to
// work when Teams renames its classes.

import type { RawRow } from '../../core/model';
import { ariaSetSize, assignKeys, findScroller, isVisuallyHidden, listIndex, scrollableAncestor } from './dom';
import type { Adapter } from './types';

// Stricter than the parser: a row timestamp is "M:SS", "H:MM:SS", or "H:MM AM".
const ROW_TIMESTAMP_RE = /^(?:\d{1,2}:)?\d{1,2}:\d{2}(?:\s?[AaPp]\.?\s?[Mm]\.?)?$/;
const HINT_RE = /transcript/i;
const HINT_SELECTOR =
  '[class*="transcript" i], [id*="transcript" i], [data-tid*="transcript" i], [data-testid*="transcript" i], [data-automationid*="transcript" i]';
const MIN_TIMESTAMPS = 3;
const MAX_TEXT_NODES = 60_000;
const MAX_SPEAKER_LENGTH = 80;

interface Chunk {
  text: string;
  node: Text;
}

function clean(text: string | null): string {
  return (text ?? '').replace(/[\u00a0\s]+/g, ' ').trim();
}

/** The visible text nodes below an element, in document order. */
function textChunks(scope: Element, limit = MAX_TEXT_NODES): Chunk[] {
  const chunks: Chunk[] = [];
  const hiddenCache = new Map<Element, boolean>();
  const hidden = (element: Element | null): boolean => {
    let current = element;
    while (current && current !== scope.parentElement) {
      let value = hiddenCache.get(current);
      if (value === undefined) {
        value = isVisuallyHidden(current);
        hiddenCache.set(current, value);
      }
      if (value) return true;
      if (current === scope) break;
      current = current.parentElement;
    }
    return false;
  };
  const walker = scope.ownerDocument.createTreeWalker(scope, 4 /* NodeFilter.SHOW_TEXT */);
  let visited = 0;
  for (let node = walker.nextNode(); node && visited < limit; node = walker.nextNode()) {
    visited += 1;
    const text = clean(node.nodeValue);
    if (!text) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest('script, style, noscript, template')) continue;
    if (hidden(parent)) continue;
    chunks.push({ text, node: node as Text });
  }
  return chunks;
}

/**
 * The elements that show a row timestamp. This scan runs on the full page, so
 * it does the cheap text test first and the style test only on the matches.
 */
function timestampElements(scope: Element): Element[] {
  const elements: Element[] = [];
  const walker = scope.ownerDocument.createTreeWalker(scope, 4 /* NodeFilter.SHOW_TEXT */);
  let visited = 0;
  for (let node = walker.nextNode(); node && visited < MAX_TEXT_NODES; node = walker.nextNode()) {
    visited += 1;
    const raw = node.nodeValue ?? '';
    if (raw.length > 40) continue;
    const text = clean(raw);
    if (text.length < 4 || text.length > 14 || !ROW_TIMESTAMP_RE.test(text)) continue;
    const parent = node.parentElement;
    if (!parent || parent.closest('script, style, noscript, template')) continue;
    let hidden = false;
    for (let current: Element | null = parent; current && !hidden; current = current === scope ? null : current.parentElement) {
      hidden = isVisuallyHidden(current);
    }
    if (!hidden) elements.push(parent);
  }
  return elements;
}

function hasTranscriptHint(element: Element): boolean {
  for (let current: Element | null = element; current; current = current.parentElement) {
    const marker = `${current.id} ${typeof current.className === 'string' ? current.className : ''} ${
      current.getAttribute('data-tid') ?? ''
    } ${current.getAttribute('data-testid') ?? ''} ${current.getAttribute('data-automationid') ?? ''}`;
    if (HINT_RE.test(marker)) return true;
  }
  return element.querySelector(HINT_SELECTOR) !== null;
}

function commonAncestor(elements: Element[]): Element | null {
  const first = elements[0];
  if (!first) return null;
  let ancestor: Element | null = first.parentElement;
  while (ancestor && !elements.every((element) => ancestor!.contains(element))) {
    ancestor = ancestor.parentElement;
  }
  return ancestor;
}

/** For each timestamp, the largest ancestor below the root that holds only that timestamp. */
function rowElements(root: Element, stamps: Element[]): Element[] {
  const counts = new Map<Element, number>();
  for (const stamp of stamps) {
    for (let current: Element | null = stamp; current && current !== root; current = current.parentElement) {
      counts.set(current, (counts.get(current) ?? 0) + 1);
    }
  }
  return stamps.map((stamp) => {
    let row = stamp;
    for (let parent = stamp.parentElement; parent && parent !== root; parent = parent.parentElement) {
      if ((counts.get(parent) ?? 0) !== 1) break;
      row = parent;
    }
    return row;
  });
}

function isInitials(text: string): boolean {
  return text.length <= 3 && text === text.toUpperCase() && /^\p{L}+$/u.test(text);
}

function readRow(row: Element, stamp: Element, stampSet: Set<Element>, root: Element): RawRow & { elementId?: string } | null {
  const before: string[] = [];
  const after: string[] = [];
  let timestamp: string | null = null;
  for (const chunk of textChunks(row, 2000)) {
    if (chunk.node.parentElement === stamp && timestamp === null) {
      timestamp = chunk.text;
    } else if (timestamp === null) {
      before.push(chunk.text);
    } else {
      after.push(chunk.text);
    }
  }

  // A flat layout has the text in the siblings that follow the timestamp.
  if (after.length === 0 && before.length === 0) {
    for (let sibling = row.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
      if (stampSet.has(sibling) || [...stampSet].some((other) => sibling!.contains(other))) break;
      after.push(...textChunks(sibling, 500).map((chunk) => chunk.text));
    }
  }

  let names = before.filter((part) => !(isInitials(part) && before.length > 1));
  let text = after.join(' ');
  if (!text && names.length > 1) {
    // Layout "name, text, timestamp".
    text = names.slice(1).join(' ');
    names = names.slice(0, 1);
  } else if (!text && names.length === 1) {
    text = names[0] ?? '';
    names = [];
  }
  if (!text) return null;

  const speaker = names[0] && names[0].length <= MAX_SPEAKER_LENGTH ? names[0] : null;
  return {
    key: '',
    index: listIndex(row, root),
    speaker,
    timestamp,
    text,
    elementId: row.id || undefined,
  };
}

export const heuristicAdapter: Adapter = {
  id: 'heuristic',

  find(doc: Document, force = false): Element | null {
    if (!doc.body) return null;
    // A quick check keeps the full scan away from pages with no transcript.
    if (!force && !doc.querySelector(HINT_SELECTOR)) return null;

    const stamps = timestampElements(doc.body);
    if (stamps.length < MIN_TIMESTAMPS) return null;

    // Group the timestamps by the element that scrolls them.
    const groups = new Map<Element | null, Element[]>();
    for (const stamp of stamps) {
      const scroller = scrollableAncestor(stamp);
      const group = groups.get(scroller) ?? [];
      group.push(stamp);
      groups.set(scroller, group);
    }

    const candidates = [...groups.entries()]
      .map(([scroller, group]) => ({ root: scroller ?? commonAncestor(group), size: group.length }))
      .filter((candidate): candidate is { root: Element; size: number } => candidate.root !== null)
      .filter((candidate) => candidate.size >= MIN_TIMESTAMPS)
      .sort((a, b) => b.size - a.size);

    for (const candidate of candidates) {
      if (force || hasTranscriptHint(candidate.root)) return candidate.root;
    }
    return null;
  },

  read(root: Element): RawRow[] {
    const stamps = timestampElements(root);
    const stampSet = new Set(stamps);
    const rowsByElement = rowElements(root, stamps);
    const rows: Array<RawRow & { elementId?: string }> = [];
    stamps.forEach((stamp, position) => {
      const element = rowsByElement[position];
      if (!element) return;
      const row = readRow(element, stamp, stampSet, root);
      if (row) rows.push(row);
    });
    assignKeys(rows);
    return rows.map(({ elementId: _unused, ...row }) => row);
  },

  scroller(root: Element): HTMLElement | null {
    return findScroller(root);
  },

  expectedCount(root: Element): number | null {
    return ariaSetSize(root);
  },
};
