// DOM helpers that the adapters share.

const HIDDEN_CLASS_RE = /(^|[\s_-])(sr-only|visually-?hidden|screen-?reader(-?only)?|offscreen)([\s_-]|$)/i;
const INDEX_ATTRIBUTES = ['data-list-index', 'aria-posinset', 'data-index', 'data-item-index'];

export function textOf(element: Element | null | undefined): string {
  return (element?.textContent ?? '').replace(/[\u00a0\s]+/g, ' ').trim();
}

/** True for text that only a screen reader gets (a visible copy is somewhere else). */
export function isVisuallyHidden(element: Element): boolean {
  const className = typeof element.className === 'string' ? element.className : '';
  if (className && HIDDEN_CLASS_RE.test(className)) return true;
  const view = element.ownerDocument.defaultView;
  if (!view) return false;
  try {
    const style = view.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
    if (style.position === 'absolute' || style.position === 'fixed') {
      const clipped = style.clip === 'rect(0px, 0px, 0px, 0px)' || style.clipPath === 'inset(50%)';
      const tiny = parseFloat(style.width) <= 1 && parseFloat(style.height) <= 1;
      if (clipped || tiny) return true;
    }
  } catch {
    // getComputedStyle can fail on detached nodes. Treat the node as visible.
  }
  return false;
}

export function isScrollable(element: Element): element is HTMLElement {
  if (!(element instanceof element.ownerDocument.defaultView!.HTMLElement)) return false;
  if (element.getAttribute('data-is-scrollable') === 'true') return true;
  if (element.scrollHeight <= element.clientHeight + 4) return false;
  try {
    const overflow = element.ownerDocument.defaultView!.getComputedStyle(element).overflowY;
    return overflow === 'auto' || overflow === 'scroll' || overflow === 'overlay';
  } catch {
    return false;
  }
}

/** The nearest ancestor (or the element) that scrolls. */
export function scrollableAncestor(element: Element): HTMLElement | null {
  let current: Element | null = element;
  while (current && current !== current.ownerDocument.documentElement) {
    if (isScrollable(current)) return current;
    current = current.parentElement;
  }
  return null;
}

export function findScroller(root: Element, selector?: string): HTMLElement | null {
  if (selector) {
    try {
      const chosen = root.closest(selector) ?? root.querySelector(selector);
      if (chosen instanceof root.ownerDocument.defaultView!.HTMLElement) return chosen;
    } catch {
      // An invalid selector from the user. Continue with the automatic search.
    }
  }
  const above = scrollableAncestor(root);
  if (above) return above;
  for (const candidate of root.querySelectorAll('[data-is-scrollable="true"], *')) {
    if (isScrollable(candidate)) return candidate;
  }
  return null;
}

/** The largest aria-setsize in the panel, which is the total row count of a virtual list. */
export function ariaSetSize(root: Element): number | null {
  let best: number | null = null;
  for (const element of root.querySelectorAll('[aria-setsize]')) {
    const value = Number(element.getAttribute('aria-setsize'));
    if (Number.isInteger(value) && value > 0 && (best === null || value > best)) best = value;
  }
  return best;
}

/** The list position of a row, from the row or from an ancestor inside the panel. */
export function listIndex(row: Element, root: Element): number | null {
  let current: Element | null = row;
  while (current) {
    for (const attribute of INDEX_ATTRIBUTES) {
      const raw = current.getAttribute(attribute);
      if (raw !== null && raw !== '') {
        const value = Number(raw);
        if (Number.isInteger(value) && value >= 0) return attribute === 'aria-posinset' ? value - 1 : value;
      }
    }
    if (current === root) break;
    current = current.parentElement;
  }
  return null;
}

export function hashText(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1) hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

/**
 * Gives each row a key that stays the same between scroll steps.
 * A list position can hold more than one row, so the key includes the
 * ordinal of the row in its position.
 */
export function assignKeys<T extends { index: number | null; speaker: string | null; timestamp: string | null; text: string }>(
  rows: Array<T & { key: string; elementId?: string }>,
): void {
  const perIndex = new Map<number, number>();
  for (const row of rows) {
    if (row.index !== null) {
      const ordinal = perIndex.get(row.index) ?? 0;
      perIndex.set(row.index, ordinal + 1);
      row.key = `i${row.index}.${ordinal}`;
    } else if (row.elementId) {
      row.key = `#${row.elementId}`;
    } else {
      row.key = `h${hashText(`${row.speaker ?? ''}|${row.timestamp ?? ''}|${row.text}`)}`;
    }
  }
}
