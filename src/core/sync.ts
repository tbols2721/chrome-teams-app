// Live updates send only what changed. In a meeting, the content script sends
// the transcript each second, the service worker keeps it, and the side panel
// reads it. A three-hour meeting is about 450 KB, and each copy between the
// processes costs time on the Teams page, in the worker, and in the panel.
// Only the last lines change (a caption grows, a new line comes), so each side
// sends the lines after the part that the other side already has.
//
// Each stored transcript has a revision. A patch names the revision it builds
// on and how many leading lines of it to keep; when the other side does not
// have that revision (a restart, another transcript in between), it asks for
// the whole transcript. Pure.

import type { Segment, Transcript } from './model';

/** The same line: same place, key, speaker, times, and text. */
function sameSegment(a: Segment, b: Segment): boolean {
  return (
    a === b ||
    (a.i === b.i &&
      a.key === b.key &&
      a.speaker === b.speaker &&
      a.startMs === b.startMs &&
      a.endMs === b.endMs &&
      a.endEstimated === b.endEstimated &&
      a.text === b.text)
  );
}

/** The number of leading lines that two lists share. */
export function commonPrefix(a: readonly Segment[], b: readonly Segment[]): number {
  const length = Math.min(a.length, b.length);
  let index = 0;
  while (index < length && sameSegment(a[index]!, b[index]!)) index += 1;
  return index;
}

/** The transcript with only the lines after the first keep lines. */
export function tail(transcript: Transcript, keep: number): Transcript {
  return keep > 0 ? { ...transcript, segments: transcript.segments.slice(keep) } : transcript;
}

/** The base with its first keep lines, then the lines (and the rest) of the patch. */
export function applyPatch(base: Transcript, keep: number, patch: Transcript): Transcript {
  return keep > 0 ? { ...patch, segments: [...base.segments.slice(0, keep), ...patch.segments] } : patch;
}

/**
 * A new revision number, larger than the last one and than any number given
 * before a restart of the worker (time goes forward), so that two different
 * transcripts never have the same revision.
 */
export function nextRevision(last: number, now = Date.now()): number {
  return Math.max(last + 1, now * 1000);
}

/** How each revision came from the one before: the lines it kept. */
export interface RevisionStep {
  rev: number;
  keep: number;
}

/** The steps kept for readers that are a few revisions behind. */
export const MAX_REVISION_STEPS = 30;

export function addStep(steps: readonly RevisionStep[], step: RevisionStep): RevisionStep[] {
  return [...steps, step].slice(-MAX_REVISION_STEPS);
}

/**
 * The lines that a reader with revision since can keep, to get to the last
 * step: the fewest lines that a step after since kept. Null when since is not
 * a known revision (the reader then gets the whole transcript).
 */
export function keepSince(steps: readonly RevisionStep[], since: number, current: { rev: number; lines: number }): number | null {
  if (since === current.rev) return current.lines;
  const at = steps.findIndex((step) => step.rev === since);
  if (at < 0) return null;
  let keep = Number.POSITIVE_INFINITY;
  for (const step of steps.slice(at + 1)) keep = Math.min(keep, step.keep);
  return Number.isFinite(keep) ? keep : null;
}
