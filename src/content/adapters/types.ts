import type { RawRow } from '../../core/model';

/**
 * An adapter knows how one version of the Teams page shows a transcript.
 * When Teams changes its page, add or change an adapter. No other code changes.
 */
export interface Adapter {
  id: string;
  /**
   * Finds the element that holds the transcript rows. Returns null when the
   * document has no transcript panel. With force, the adapter does not require
   * a "transcript" marker in the page.
   */
  find(doc: Document, force?: boolean): Element | null;
  /** Reads the rows that are in the DOM now. A virtual list shows only some rows. */
  read(root: Element): RawRow[];
  /** The element that scrolls the list, or null when the list does not scroll. */
  scroller(root: Element): HTMLElement | null;
  /** The total row count, when the page shows it. */
  expectedCount(root: Element): number | null;
}

export interface FoundPanel {
  adapter: Adapter;
  root: Element;
}
