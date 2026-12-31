// Checks that a DOM capture has all the rows.

import type { RawRow } from './model';
import { parseTimestamp } from './time';

export interface CompletenessInput {
  rows: RawRow[];
  /** Row count that the page shows (for example aria-setsize), when it shows one. */
  expectedCount: number | null;
  /** True when the user stopped the capture. */
  cancelled: boolean;
  /** True when the loop stopped at its safety limit. */
  hitLimit: boolean;
  /** The panel stopped scrolling or updating before the end. */
  interrupted?: boolean;
}

export interface CompletenessResult {
  complete: boolean;
  warnings: string[];
}

export function checkCompleteness(input: CompletenessInput): CompletenessResult {
  const { rows, expectedCount, cancelled, hitLimit, interrupted } = input;
  const warnings: string[] = [];
  let complete = true;

  if (cancelled) {
    warnings.push('You stopped the capture. The transcript is not complete.');
    complete = false;
  }
  if (hitLimit) {
    warnings.push('The capture stopped at its step limit. Lines at the end can be missing.');
    complete = false;
  }
  if (interrupted) {
    warnings.push('The transcript panel stopped scrolling or updating before the end. Lines may be missing.');
    complete = false;
  }
  if (rows.length === 0) {
    warnings.push('The capture found no transcript lines.');
    return { complete: false, warnings };
  }

  const indexes = rows.map((row) => row.index).filter((index): index is number => index !== null);
  const allIndexed = indexes.length === rows.length;
  // One list position can hold more than one line, so count positions when the page gives them.
  const captured = allIndexed ? new Set(indexes).size : rows.length;
  if (expectedCount !== null && expectedCount > 0 && captured < expectedCount) {
    warnings.push(`The page shows ${expectedCount} list items. The capture has ${captured}.`);
    complete = false;
  }

  if (allIndexed && indexes.length > 1) {
    const sorted = [...indexes].sort((a, b) => a - b);
    let gaps = 0;
    for (let position = 1; position < sorted.length; position += 1) {
      const previous = sorted[position - 1] ?? 0;
      const current = sorted[position] ?? 0;
      if (current - previous > 1) gaps += current - previous - 1;
    }
    if (gaps > 0) {
      warnings.push(`${gaps} line positions are missing between the first line and the last line.`);
      complete = false;
    }
  }

  let backward = 0;
  let previousMs: number | null = null;
  let clock = false;
  for (const row of rows) {
    const parsed = row.timestamp ? parseTimestamp(row.timestamp) : null;
    if (!parsed) continue;
    if (parsed.clock) clock = true;
    if (previousMs !== null && parsed.ms < previousMs) backward += 1;
    previousMs = parsed.ms;
  }
  if (backward > 0 && !clock) {
    warnings.push(`${backward} timestamps are earlier than the line before them. Check the line order.`);
  }

  const withoutTime = rows.filter((row) => !row.timestamp && (row.startMs ?? null) === null).length;
  if (withoutTime > 0) {
    warnings.push(`${withoutTime} lines have no timestamp.`);
  }

  return { complete, warnings };
}
