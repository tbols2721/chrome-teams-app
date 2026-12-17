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
  steps: number;
}

function settle(target: Element, quietMs: number, maxWaitMs: number): Promise<void> {
  return new Promise((resolve) => {
    const view = target.ownerDocument.defaultView;
    const Observer = view?.MutationObserver;
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    let observer: MutationObserver | undefined;
    const finish = (): void => {
      clearTimeout(quietTimer);
      clearTimeout(maxTimer);
      observer?.disconnect();
      resolve();
    };
    const maxTimer = setTimeout(finish, maxWaitMs);
    const restart = (): void => {
      clearTimeout(quietTimer);
      quietTimer = setTimeout(finish, quietMs);
    };
    if (Observer) {
      observer = new Observer(restart);
      observer.observe(target, { childList: true, subtree: true, characterData: true });
    }
    restart();
  });
}

/** Scrolls through the transcript panel and returns each row one time. */
export async function captureRows(adapter: Adapter, root: Element, options: CaptureOptions = {}): Promise<CaptureResult> {
  const quietMs = options.quietMs ?? 150;
  const maxWaitMs = options.maxWaitMs ?? 2500;
  const maxSteps = options.maxSteps ?? 20_000;
  const stepRatio = options.stepRatio ?? 0.75;

  const seen = new Map<string, RawRow>();
  let expected: number | null = null;
  const collect = (): number => {
    let added = 0;
    for (const row of adapter.read(root)) {
      if (!seen.has(row.key)) {
        seen.set(row.key, row);
        added += 1;
      }
    }
    expected = adapter.expectedCount(root) ?? expected;
    return added;
  };

  const scroller = adapter.scroller(root);
  let cancelled = false;
  let hitLimit = false;
  let steps = 0;

  if (!scroller) {
    collect();
    options.onProgress?.({ rows: seen.size, expected, fraction: 1 });
  } else {
    const original = scroller.scrollTop;
    scroller.scrollTop = 0;
    await settle(root, quietMs, maxWaitMs);

    let idleAtEnd = 0;
    let stuck = 0;
    for (;;) {
      if (options.signal?.aborted) {
        cancelled = true;
        break;
      }
      steps += 1;
      if (steps > maxSteps) {
        hitLimit = true;
        break;
      }

      const added = collect();
      const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      const position = scroller.scrollTop;
      options.onProgress?.({ rows: seen.size, expected, fraction: max > 0 ? Math.min(1, position / max) : 1 });

      if (position >= max - 2) {
        // At the end. Wait, because the page can load more rows.
        idleAtEnd = added === 0 ? idleAtEnd + 1 : 0;
        if (idleAtEnd >= 2) break;
        await settle(root, quietMs, maxWaitMs);
        continue;
      }

      idleAtEnd = 0;
      scroller.scrollTop = Math.min(max, position + Math.max(40, scroller.clientHeight * stepRatio));
      await settle(root, quietMs, maxWaitMs);
      if (scroller.scrollTop === position) {
        stuck += 1;
        if (stuck >= 3) break;
      } else {
        stuck = 0;
      }
    }

    scroller.scrollTop = original;
  }

  let rows = [...seen.values()];
  if (rows.length > 0 && rows.every((row) => row.index !== null)) {
    // Array.prototype.sort is stable, so rows in one list position keep their sequence.
    rows = rows.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  }
  return { rows, expectedCount: expected, cancelled, hitLimit, steps };
}
