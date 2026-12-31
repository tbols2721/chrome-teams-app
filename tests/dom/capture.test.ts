// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { checkCompleteness } from '../../src/core/completeness';
import { buildTranscript } from '../../src/core/model';
import { findPanel } from '../../src/content/adapters';
import { heuristicAdapter } from '../../src/content/adapters/heuristic';
import { captureRows } from '../../src/content/capture';
import { parseTitle } from '../../src/content/meta';
import '../fixtures/mock-list.js';

interface MockOptions {
  count: number;
  layout: 'stream' | 'generic';
  simulateLayout: boolean;
  asyncMs?: number;
}
interface MockLine {
  speaker: string;
  timestamp: string;
  text: string;
}
const mock = globalThis as unknown as {
  buildMockTranscript(doc: Document, options: MockOptions): { pane: HTMLElement; scroller: HTMLElement };
  mockLineData(index: number): MockLine;
};

const FAST = { quietMs: 5, maxWaitMs: 60 };

function mount(options: MockOptions): { pane: HTMLElement; scroller: HTMLElement } {
  const built = mock.buildMockTranscript(document, options);
  document.body.append(built.pane);
  return built;
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe('capture of a virtual list', () => {
  it('reads each row one time with the Stream adapter', async () => {
    const { scroller } = mount({ count: 300, layout: 'stream', simulateLayout: true });
    scroller.scrollTop = 5000;
    const panel = findPanel(document, null);
    expect(panel?.adapter.id).toBe('stream-2026');
    if (!panel) return;

    const result = await captureRows(panel.adapter, panel.root, FAST);
    expect(result.rows).toHaveLength(300);
    expect(result.expectedCount).toBe(300);
    expect(result.rows.map((row) => row.index)).toEqual(Array.from({ length: 300 }, (_, index) => index));
    for (const index of [0, 137, 299]) {
      const line = mock.mockLineData(index);
      expect(result.rows[index]).toMatchObject({ speaker: line.speaker, timestamp: line.timestamp, text: line.text });
    }
    // The capture puts the scroll position back.
    expect(scroller.scrollTop).toBe(5000);
    expect(checkCompleteness({ ...result, expectedCount: result.expectedCount }).complete).toBe(true);
  });

  it('reads a page with no useful class names with the heuristic adapter', async () => {
    mount({ count: 120, layout: 'generic', simulateLayout: true });
    const panel = findPanel(document, null);
    expect(panel?.adapter.id).toBe('heuristic');
    if (!panel) return;

    const result = await captureRows(panel.adapter, panel.root, FAST);
    expect(result.rows).toHaveLength(120);
    const model = buildTranscript(result.rows, { meeting: { host: 'test' }, method: 'dom', adapter: panel.adapter.id });
    expect(model.segments.map((segment) => segment.text)).toEqual(
      Array.from({ length: 120 }, (_, index) => mock.mockLineData(index).text),
    );
    // Lines with no name get the speaker of the line before them. Initials are not a name.
    const names = model.segments.map((segment) => model.speakers.find((speaker) => speaker.id === segment.speaker)?.name);
    expect(names).toEqual(Array.from({ length: 120 }, (_, index) => mock.mockLineData(index).speaker));
    expect(model.segments[119]?.startMs).toBe(119 * 7000);
  });

  it('waits for rows that the page adds after the scroll', async () => {
    mount({ count: 80, layout: 'stream', simulateLayout: true, asyncMs: 15 });
    const panel = findPanel(document, null);
    if (!panel) throw new Error('no panel');
    const result = await captureRows(panel.adapter, panel.root, { quietMs: 30, maxWaitMs: 300 });
    expect(result.rows).toHaveLength(80);
  });

  it('waits for a known virtual row window even when rendering starts after the quiet interval', async () => {
    const { scroller } = mount({ count: 80, layout: 'stream', simulateLayout: true, asyncMs: 70 });
    // Start with a different window on screen; jumping to the top is also asynchronous.
    scroller.scrollTop = 2500;
    await new Promise((resolve) => setTimeout(resolve, 90));
    const panel = findPanel(document, null);
    if (!panel) throw new Error('no panel');
    const result = await captureRows(panel.adapter, panel.root, { quietMs: 5, maxWaitMs: 200 });
    expect(result.rows.map((row) => row.index)).toEqual(Array.from({ length: 80 }, (_, index) => index));
    expect(checkCompleteness(result).complete).toBe(true);
    expect(scroller.scrollTop).toBe(2500);
  });

  it('reports incomplete when an unknown-count scroll stops before the end', async () => {
    const { scroller } = mount({ count: 120, layout: 'generic', simulateLayout: true });
    Object.defineProperty(scroller, 'scrollTop', { configurable: true, get: () => 0, set: () => {} });
    const panel = findPanel(document, null);
    if (!panel) throw new Error('no panel');
    const result = await captureRows(panel.adapter, panel.root, FAST);
    expect(result.expectedCount).toBeNull();
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.rows.length).toBeLessThan(120);
    expect(result.interrupted).toBe(true);
    const check = checkCompleteness(result);
    expect(check.complete).toBe(false);
    expect(check.warnings[0]).toContain('stopped scrolling or updating');
  });

  it('returns a partial capture when a known virtual window does not update before its deadline', async () => {
    const { scroller } = mount({ count: 120, layout: 'stream', simulateLayout: true, asyncMs: 70 });
    scroller.scrollTop = 2000;
    await new Promise((resolve) => setTimeout(resolve, 90));
    const panel = findPanel(document, null);
    if (!panel) throw new Error('no panel');
    const result = await captureRows(panel.adapter, panel.root, { quietMs: 5, maxWaitMs: 20 });
    expect(result.interrupted).toBe(true);
    expect(result.cancelled).toBe(false);
    expect(result.rows.length).toBeGreaterThan(0);
    expect(result.rows.length).toBeLessThan(120);
    expect(checkCompleteness(result).complete).toBe(false);
    expect(scroller.scrollTop).toBe(2000);
  });

  it('restores the original scroll position after a capture error', async () => {
    const { scroller } = mount({ count: 120, layout: 'stream', simulateLayout: true });
    scroller.scrollTop = 2000;
    const panel = findPanel(document, null);
    if (!panel) throw new Error('no panel');
    await expect(captureRows(panel.adapter, panel.root, {
      ...FAST,
      onProgress: () => { throw new Error('synthetic interruption'); },
    })).rejects.toThrow('synthetic interruption');
    expect(scroller.scrollTop).toBe(2000);
  });

  it('uses custom selectors before the built-in adapters', async () => {
    mount({ count: 40, layout: 'generic', simulateLayout: true });
    const panel = findPanel(document, { row: '.r', speaker: 'b', timestamp: 'i', text: 'p', scroller: '.box' });
    expect(panel?.adapter.id).toBe('custom');
    if (!panel) return;
    const result = await captureRows(panel.adapter, panel.root, FAST);
    expect(result.rows).toHaveLength(40);
    expect(result.rows[0]).toMatchObject({ speaker: 'Avery Stone', timestamp: '0:00' });
  });

  it('stops when the user cancels, and reports it', async () => {
    mount({ count: 400, layout: 'stream', simulateLayout: true });
    const panel = findPanel(document, null);
    if (!panel) throw new Error('no panel');
    const controller = new AbortController();
    const result = await captureRows(panel.adapter, panel.root, {
      ...FAST,
      signal: controller.signal,
      onProgress: (progress) => {
        if (progress.rows > 60) controller.abort();
      },
    });
    expect(result.cancelled).toBe(true);
    expect(result.rows.length).toBeLessThan(400);
    const check = checkCompleteness({ ...result, expectedCount: result.expectedCount });
    expect(check.complete).toBe(false);
  });
});

describe('panel detection', () => {
  it('finds nothing on a page with no transcript', () => {
    document.body.append(Object.assign(document.createElement('p'), { textContent: 'Chat at 10:32 AM, 10:33 AM, 10:34 AM' }));
    expect(findPanel(document, null)).toBeNull();
  });

  it('does not take a chat list for a transcript, unless the user forces the search', () => {
    const chat = document.createElement('div');
    for (let index = 0; index < 6; index += 1) {
      const message = document.createElement('div');
      message.append(
        Object.assign(document.createElement('b'), { textContent: 'Avery Stone' }),
        Object.assign(document.createElement('i'), { textContent: `10:3${index} AM` }),
        Object.assign(document.createElement('p'), { textContent: `Chat message ${index}` }),
      );
      chat.append(message);
    }
    document.body.append(chat);
    expect(findPanel(document, null)).toBeNull();
    expect(heuristicAdapter.find(document, true)).toBe(chat);
    expect(findPanel(document, null, true)?.adapter.read(chat)).toHaveLength(6);
  });
});

describe('meeting title', () => {
  it('reads the title and the date from a recording file name', () => {
    expect(parseTitle('Design review-20261201_150000-Meeting Recording.mp4')).toEqual({
      title: 'Design review',
      start: '2026-12-01T15:00:00',
    });
    expect(parseTitle('Design review | Microsoft Teams')).toEqual({ title: 'Design review', start: null });
    expect(parseTitle('Microsoft Teams')).toEqual({ title: 'Meeting transcript', start: null });
    // In a meeting, Teams puts the open app and an unread count before the name.
    expect(parseTitle('Chat | Test | Microsoft Teams').title).toBe('Test');
    expect(parseTitle('(1) Calendar | Weekly sync | Microsoft Teams').title).toBe('Weekly sync');
    expect(parseTitle('Chat | Microsoft Teams').title).toBe('Meeting transcript');
  });
});
