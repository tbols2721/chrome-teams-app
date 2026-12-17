import { describe, expect, it } from 'vitest';
import { buildTranscript, type Transcript } from '../../src/core/model';
import { addStep, applyPatch, commonPrefix, keepSince, MAX_REVISION_STEPS, nextRevision, tail, type RevisionStep } from '../../src/core/sync';

function meeting(texts: string[]): Transcript {
  return buildTranscript(
    texts.map((text, index) => ({ key: `c${index}`, index, speaker: index % 2 ? 'Sam Lee' : 'Ana Ruiz', timestamp: null, startMs: index * 1000, text })),
    { meeting: { title: 'Sync', start: '2026-12-17T15:00:00Z', host: 'test' }, method: 'captions', adapter: 'live-captions' },
  );
}

describe('live updates send only what changed', () => {
  it('finds the lines that two copies share', () => {
    const before = meeting(['One.', 'Two.', 'Thr']);
    const after = meeting(['One.', 'Two.', 'Three.', 'Four.']);
    expect(commonPrefix(before.segments, after.segments)).toBe(2);
    expect(commonPrefix(after.segments, after.segments)).toBe(4);
    // A line put in before the others changes the place of all the lines after it.
    expect(commonPrefix(before.segments, meeting(['Zero.', 'One.', 'Two.']).segments)).toBe(0);
  });

  it('rebuilds the same transcript from a patch', () => {
    const before = meeting(['One.', 'Two.', 'Thr']);
    const after = { ...meeting(['One.', 'Two.', 'Three.', 'Four.']), participants: [{ name: 'Ana Ruiz' }] };
    const keep = commonPrefix(before.segments, after.segments);
    const patch = tail(after, keep);
    expect(patch.segments.map((segment) => segment.text)).toEqual(['Three.', 'Four.']);
    expect(JSON.stringify(applyPatch(before, keep, patch))).toBe(JSON.stringify(after));
    expect(applyPatch(before, 0, after)).toBe(after);
  });

  it('gives each revision a new number, also after a restart', () => {
    expect(nextRevision(5, 0)).toBe(6);
    expect(nextRevision(0, 1_000)).toBe(1_000_000);
    expect(nextRevision(1_000_000, 1_000)).toBe(1_000_001);
  });

  it('tells a reader how many lines it can keep, or that it needs the whole transcript', () => {
    let steps: RevisionStep[] = [];
    steps = addStep(steps, { rev: 1, keep: 0 });
    steps = addStep(steps, { rev: 2, keep: 10 });
    steps = addStep(steps, { rev: 3, keep: 12 });
    steps = addStep(steps, { rev: 4, keep: 11 });
    expect(keepSince(steps, 4, { rev: 4, lines: 14 })).toBe(14);
    expect(keepSince(steps, 3, { rev: 4, lines: 14 })).toBe(11);
    expect(keepSince(steps, 1, { rev: 4, lines: 14 })).toBe(10);
    // Another transcript in between keeps nothing.
    steps = addStep(steps, { rev: 5, keep: 0 });
    expect(keepSince(steps, 3, { rev: 5, lines: 2 })).toBe(0);
    expect(keepSince(steps, 99, { rev: 5, lines: 2 })).toBeNull();
    for (let rev = 6; rev < 6 + MAX_REVISION_STEPS; rev += 1) steps = addStep(steps, { rev, keep: 1 });
    expect(steps).toHaveLength(MAX_REVISION_STEPS);
    expect(keepSince(steps, 1, { rev: 35, lines: 2 })).toBeNull();
  });
});
