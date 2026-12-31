// The capture loop. A virtual list keeps only the visible rows in the DOM,
// so the loop scrolls in steps and collects the rows at each step.

import type { RawRow } from '../core/model';
import type { Adapter } from './adapters';

export interface CaptureProgress {
  rows: number;
  expected: number | null;
  /** Scroll position from 0 to 1. */
  fraction: number;
}

export interface CaptureOptions {
  signal?: AbortSignal;
  onProgress?: (progress: CaptureProgress) => void;
  /** Time with no DOM change that ends a wait. */
  quietMs?: number;
  /** Longest wait after one scroll step. */
  maxWaitMs?: number;
  maxSteps?: number;
  /** Part of the visible height that one step scrolls. */
  stepRatio?: number;
}

export interface CaptureResult {
  rows: RawRow[];
  expectedCount: number | null;
  cancelled: boolean;
  hitLimit: boolean;
  /** True when the transcript stops scrolling or updating before the end. */
  interrupted: boolean;
  steps: number;
}

// A virtual list may start rendering *after* the usual quiet interval. When
// its row count proves that only one window is present, wait for that window
// to change as well as for quiet, with the same bounded deadline.
function settle(
  target: Element,
  quietMs: number,
  maxWaitMs: number,
  signal?: AbortSignal,
  ready?: () => boolean,
): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const Observer = target.ownerDocument.defaultView?.MutationObserver;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let maxTimer: ReturnType<typeof setTimeout> | undefined;
    let observer: MutationObserver | undefined;
    const cleanup = (): void => {
      clearTimeout(quietTimer);
      clearTimeout(maxTimer);
      observer?.disconnect();
      signal?.removeEventListener('abort', abort);
    };
    const finish = (ok: boolean): void => {
      cleanup();
      resolve(ok);
    };
    const abort = (): void => finish(false);
    const check = (deadline: boolean): void => {
      try {
        if (signal?.aborted) finish(false);
        else if (!ready || ready()) finish(true);
        else if (deadline) finish(false);
      } catch (error) {
        cleanup();
        reject(error);
      }
    };
    const restart = (): void => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(() => check(false), quietMs);
    };
    maxTimer = setTimeout(() => check(true), maxWaitMs);
    if (Observer) {
      observer = new Observer(restart);
      observer.observe(target, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-list-index', 'aria-posinset', 'data-index', 'data-item-index'] });
    }
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    else restart();
  });
}

/** aria-setsize counts list positions; one position may hold several lines. */
function positions(rows: RawRow[]): number {
  return rows.every((row) => row.index !== null) ? new Set(rows.map((row) => row.index)).size : rows.length;
}

/** Scrolls through the transcript panel and returns each row one time. */
export async function captureRows(adapter: Adapter, root: Element, options: CaptureOptions = {}): Promise<CaptureResult> {
  const quietMs = options.quietMs ?? 150;
  const maxWaitMs = options.maxWaitMs ?? 2500;
  const maxSteps = options.maxSteps ?? 20_000;
  const stepRatio = options.stepRatio ?? 0.75;

  const seen = new Map<string, RawRow>();
  const seenPositions = new Set<number>();
  let allSeenIndexed = true;
  let expected: number | null = null;
  const collect = (rows: RawRow[]): number => {
    let added = 0;
    for (const row of rows) {
      if (!seen.has(row.key)) {
        seen.set(row.key, row);
        if (row.index === null) allSeenIndexed = false;
        else seenPositions.add(row.index);
        added += 1;
      }
    }
    expected = adapter.expectedCount(root) ?? expected;
    return added;
  };

  const scroller = adapter.scroller(root);
  let cancelled = Boolean(options.signal?.aborted);
  let hitLimit = false;
  let interrupted = false;
  let steps = 0;

  if (!scroller) {
    if (!cancelled) collect(adapter.read(root));
    options.onProgress?.({ rows: seen.size, expected, fraction: 1 });
  } else if (!cancelled) {
    const original = scroller.scrollTop;
    const wait = async (before: RawRow[], target: number): Promise<boolean> => {
      const capturedPositions = allSeenIndexed ? seenPositions.size : seen.size;
      const virtual = expected !== null && expected > positions(before) && expected > capturedPositions;
      const moved = Math.abs(scroller.scrollTop - target) > 2;
      const changed = virtual && moved ? (): boolean => {
        const current = adapter.read(root);
        return current.length > 0 && (current.length !== before.length || current.some((row, index) => row.key !== before[index]?.key));
      } : undefined;
      scroller.scrollTop = target;
      const ok = await settle(root, quietMs, maxWaitMs, options.signal, changed);
      if (!ok) {
        cancelled = Boolean(options.signal?.aborted);
        interrupted = !cancelled;
      }
      return ok;
    };
    try {
      expected = adapter.expectedCount(root);
      const starting = adapter.read(root);
      let ready = await wait(starting, 0);
      if (interrupted) collect(starting); // Keep the last observed window, but report an incomplete capture.
      let idleAtEnd = 0;
      let stuck = 0;
      while (ready) {
        if (options.signal?.aborted) {
          cancelled = true;
          break;
        }
        if (!root.isConnected || !scroller.isConnected) {
          interrupted = true;
          break;
        }
        steps += 1;
        if (steps > maxSteps) {
          hitLimit = true;
          break;
        }

        const rows = adapter.read(root);
        const added = collect(rows);
        const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
        const position = scroller.scrollTop;
        options.onProgress?.({ rows: seen.size, expected, fraction: max > 0 ? Math.min(1, position / max) : 1 });
        if (options.signal?.aborted) {
          cancelled = true;
          break;
        }

        if (position >= max - 2) {
          // At the end. Wait, because the page can load more rows.
          idleAtEnd = added === 0 ? idleAtEnd + 1 : 0;
          if (idleAtEnd >= 2) break;
          if (!(await settle(root, quietMs, maxWaitMs, options.signal))) {
            cancelled = true;
            break;
          }
          continue;
        }

        idleAtEnd = 0;
        ready = await wait(rows, Math.min(max, position + Math.max(40, scroller.clientHeight * stepRatio)));
        if (scroller.scrollTop === position) {
          stuck += 1;
          if (stuck >= 3) {
            if (!cancelled) interrupted = true;
            break;
          }
        } else {
          stuck = 0;
        }
      }
    } finally {
      scroller.scrollTop = original;
    }
  }

  let rows = [...seen.values()];
  if (rows.length > 0 && rows.every((row) => row.index !== null)) {
    // Array.prototype.sort is stable, so rows in one list position keep their sequence.
    rows = rows.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  }
  return { rows, expectedCount: expected, cancelled, hitLimit, interrupted, steps };
}
