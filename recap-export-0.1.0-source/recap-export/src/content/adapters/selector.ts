// An adapter that CSS selectors drive. The built-in Stream adapter and the
// custom adapter from the options page use it.

import type { RawRow } from '../../core/model';
import { isTimestampText } from '../../core/time';
import { ariaSetSize, assignKeys, findScroller, listIndex, scrollableAncestor, textOf } from './dom';
import type { Adapter } from './types';

export interface SelectorSet {
  id: string;
  row: string;
  speaker: string;
  timestamp: string;
  text: string;
  scroller: string;
}

const CELL_SELECTOR = '[data-list-index], [role="listitem"], [role="group"]';

function queryAll(scope: ParentNode, selector: string): Element[] {
  if (!selector) return [];
  try {
    return [...scope.querySelectorAll(selector)];
  } catch {
    return [];
  }
}

function queryFirst(scope: Element, selector: string): Element | null {
  return queryAll(scope, selector)[0] ?? null;
}

export function selectorAdapter(set: SelectorSet): Adapter {
  const readRow = (row: Element, root: Element): (RawRow & { elementId?: string }) | null => {
    // The speaker name can be in a header that some rows share.
    const cell = row.closest(CELL_SELECTOR);
    const speakerElement = queryFirst(row, set.speaker) ?? (cell ? queryFirst(cell, set.speaker) : null);
    const timestampElement =
      queryAll(row, set.timestamp).find((element) => isTimestampText(textOf(element))) ??
      (cell ? queryAll(cell, set.timestamp).find((element) => isTimestampText(textOf(element))) : undefined);
    const text = queryAll(row, set.text)
      .map((element) => textOf(element))
      .filter((part) => part.length > 0)
      .join(' ');
    if (!text) return null;
    return {
      key: '',
      index: listIndex(row, root),
      speaker: textOf(speakerElement) || null,
      timestamp: textOf(timestampElement) || null,
      text,
      elementId: row.id || undefined,
    };
  };

  return {
    id: set.id,

    find(doc: Document): Element | null {
      const rows = queryAll(doc, set.row);
      const first = rows[0];
      if (!first) return null;
      const usable = rows.slice(0, 5).some((row) => queryAll(row, set.text).some((element) => textOf(element)));
      if (!usable) return null;
      const explicit = set.scroller ? first.closest(set.scroller) : null;
      return explicit ?? scrollableAncestor(first) ?? first.parentElement;
    },

    read(root: Element): RawRow[] {
      const rows: Array<RawRow & { elementId?: string }> = [];
      for (const element of queryAll(root, set.row)) {
        const row = readRow(element, root);
        if (row) rows.push(row);
      }
      assignKeys(rows);
      return rows.map(({ elementId: _unused, ...row }) => row);
    },

    scroller(root: Element): HTMLElement | null {
      return findScroller(root, set.scroller);
    },

    expectedCount(root: Element): number | null {
      return ariaSetSize(root);
    },
  };
}

/**
 * Selectors for the transcript list of Stream on SharePoint, which the Teams
 * recap also uses. These names come from public reports and are NOT verified
 * against a live Teams page. The heuristic adapter is the fallback.
 */
export const STREAM_SELECTORS: SelectorSet = {
  id: 'stream-2026',
  row: '[id^="sub-entry-"]',
  speaker: '[class*="itemDisplayName"], [class*="speakerName" i]',
  timestamp: '[id^="Header-timestamp-"], [class*="baseTimestamp"], [class*="timestamp" i]',
  text: '[class*="entryText"]',
  scroller: '[data-is-scrollable="true"]',
};
