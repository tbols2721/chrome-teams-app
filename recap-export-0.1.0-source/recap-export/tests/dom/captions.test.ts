// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { CaptionRecorder, captionSpeaker, isCaptionSnapshot } from '../../src/content/captions';
import { renderExport } from '../../src/core/pipeline';
import { buildTranscript } from '../../src/core/model';
import { DEFAULT_SETTINGS } from '../../src/core/settings';

// The structure that Teams used for live captions in December 2026, with the
// generated class names left out.
function captionRegion(): { region: HTMLElement; list: HTMLElement } {
  const region = document.createElement('div');
  region.setAttribute('data-tid', 'closed-caption-renderer-wrapper');
  region.setAttribute('aria-label', 'Live Captions');
  const window = document.createElement('div');
  window.setAttribute('data-tid', 'closed-caption-v2-window-wrapper');
  const list = document.createElement('div');
  list.setAttribute('data-tid', 'closed-caption-v2-virtual-list-content');
  window.append(list);
  region.append(window);
  return { region, list };
}

function captionItem(speaker: string, text: string): { item: HTMLElement; span: HTMLElement } {
  const item = document.createElement('div');
  item.innerHTML = `
    <div class="fui-ChatMessageCompact">
      <div><div data-tid="closed-captions-v2-items-renderer"><span role="presentation"><img alt=""></span></div></div>
      <div data-is-focusable="false" tabindex="0">
        <div>
          <div><span><span dir="auto" data-tid="author"></span></span></div>
          <div><span dir="auto" data-tid="closed-caption-text"></span></div>
        </div>
      </div>
    </div>`;
  item.querySelector('[data-tid="author"]')!.textContent = speaker;
  const span = item.querySelector<HTMLElement>('[data-tid="closed-caption-text"]')!;
  span.textContent = text;
  return { item, span };
}

function eventMessage(text: string): HTMLElement {
  const element = document.createElement('div');
  element.setAttribute('data-tid', 'closed-captions-v2-event-message');
  element.textContent = text;
  return element;
}

function clock(): { now: () => number; advance: (ms: number) => void } {
  let time = 1_800_000_000_000;
  return { now: () => time, advance: (ms) => (time += ms) };
}

function texts(recorder: CaptionRecorder): string[] {
  return recorder.rows().map((row) => row.text);
}

beforeEach(() => {
  document.body.replaceChildren();
});

describe('live caption recorder', () => {
  it('reads the speaker from the author element of the same item', () => {
    const { item, span } = captionItem('Joseph Brennan', 'Hello.');
    document.body.append(item);
    expect(captionSpeaker(span)).toBe('Joseph Brennan');
  });

  it('records lines in order and keeps the latest text of a line that changes', () => {
    const time = clock();
    const recorder = new CaptionRecorder(time.now);
    const { region, list } = captionRegion();
    document.body.append(region);
    list.append(eventMessage('Transcription has started.'));

    const first = captionItem('Ana Ruiz', 'Let');
    list.append(first.item);
    expect(recorder.scan(document)).toBe(true);
    time.advance(400);
    first.span.textContent = "Let's see how this works.";
    recorder.scan(document);
    time.advance(400);
    // The recognizer revises the line, and the text gets shorter.
    first.span.textContent = "Let's see how it works.";
    recorder.scan(document);

    time.advance(2000);
    const second = captionItem('Sam Lee', 'Yes.');
    list.append(second.item);
    recorder.scan(document);

    expect(texts(recorder)).toEqual(["Let's see how it works.", 'Yes.']);
    expect(recorder.rows().map((row) => row.speaker)).toEqual(['Ana Ruiz', 'Sam Lee']);
    expect(recorder.rows()[1]?.startMs).toBe(2800);
    // A scan with no change reports no change.
    expect(recorder.scan(document)).toBe(false);
  });

  it('keeps the lines that Teams removes from the list', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    const items = Array.from({ length: 30 }, (_, index) => captionItem('Ana Ruiz', `Line number ${index}.`));
    for (const [index, { item }] of items.entries()) {
      list.append(item);
      // The list shows at most 8 lines.
      if (list.children.length > 8) list.firstElementChild?.remove();
      if (index % 3 === 0) recorder.scan(document);
    }
    recorder.scan(document);
    expect(texts(recorder)).toEqual(Array.from({ length: 30 }, (_, index) => `Line number ${index}.`));
  });

  it('does not copy the lines when Teams replaces the caption container', () => {
    const recorder = new CaptionRecorder();
    const before = captionRegion();
    document.body.append(before.region);
    for (const text of ['Hello there.', 'Hello there, friend.', 'Yes.', 'Yes.']) {
      before.list.append(captionItem('Ana Ruiz', text).item);
    }
    recorder.scan(document);

    // A new container with the same lines, as when transcription starts.
    before.region.remove();
    const after = captionRegion();
    document.body.append(after.region);
    for (const text of ['Hello there.', 'Hello there, friend.', 'Yes.', 'Yes.']) {
      after.list.append(captionItem('Ana Ruiz', text).item);
    }
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['Hello there.', 'Hello there, friend.', 'Yes.', 'Yes.']);

    after.list.append(captionItem('Sam Lee', 'New line.').item);
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['Hello there.', 'Hello there, friend.', 'Yes.', 'Yes.', 'New line.']);
  });

  it('keeps one line when the container is replaced while the last line grows', () => {
    const recorder = new CaptionRecorder();
    const before = captionRegion();
    document.body.append(before.region);
    before.list.append(captionItem('Ana Ruiz', 'First line.').item);
    before.list.append(captionItem('Sam Lee', 'Second line is still').item);
    recorder.scan(document);

    before.region.remove();
    const after = captionRegion();
    document.body.append(after.region);
    after.list.append(captionItem('Ana Ruiz', 'First line.').item);
    after.list.append(captionItem('Sam Lee', 'Second line is still going on.').item);
    recorder.scan(document);

    expect(texts(recorder)).toEqual(['First line.', 'Second line is still going on.']);
  });

  it('keeps a new line apart from an old line that it starts with when Teams drops old lines', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    const old = captionItem('Ana Ruiz', 'Yes.');
    list.append(old.item, captionItem('Sam Lee', 'Shall we start?').item);
    recorder.scan(document);

    old.item.remove();
    list.append(captionItem('Ana Ruiz', 'Yes, I').item);
    recorder.scan(document);

    expect(texts(recorder)).toEqual(['Yes.', 'Shall we start?', 'Yes, I']);
  });

  it('records a new line that starts like an old line as a new line', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    const old = captionItem('Ana Ruiz', 'I think that we can ship it.');
    list.append(old.item);
    recorder.scan(document);

    // The old line leaves the list as the new line arrives with its first word.
    old.item.remove();
    const fresh = captionItem('Ana Ruiz', 'I');
    list.append(fresh.item);
    recorder.scan(document);
    fresh.span.textContent = 'I agree.';
    recorder.scan(document);

    expect(texts(recorder)).toEqual(['I think that we can ship it.', 'I agree.']);
  });

  it('does not copy old lines that Teams draws again above the current lines', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    const items = ['One.', 'Two.', 'Three.', 'Four.'].map((text) => captionItem('Ana Ruiz', text));
    for (const { item } of items) list.append(item);
    recorder.scan(document);

    // The list drops the first two lines, then the user scrolls up and they come back.
    items[0]!.item.remove();
    items[1]!.item.remove();
    recorder.scan(document);
    list.prepend(captionItem('Ana Ruiz', 'One.').item, captionItem('Ana Ruiz', 'Two.').item);
    recorder.scan(document);

    expect(texts(recorder)).toEqual(['One.', 'Two.', 'Three.', 'Four.']);
  });

  it('ignores the lines of a pause, also after the pause, and copies nothing on resume', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    list.append(captionItem('Ana Ruiz', 'One.').item, captionItem('Ana Ruiz', 'Two.').item);
    recorder.scan(document);
    recorder.setPaused(true);
    const secret = captionItem('Ana Ruiz', 'Secret');
    list.append(secret.item);
    expect(recorder.scan(document)).toBe(false);
    recorder.setPaused(false);
    recorder.scan(document);
    secret.span.textContent = 'Secret plan.';
    recorder.scan(document);
    list.append(captionItem('Sam Lee', 'After.').item);
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['One.', 'Two.', 'After.']);
    expect(recorder.wasPaused).toBe(true);
  });

  it('restores a snapshot and lines it up with the captions that are still on the screen', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    list.append(captionItem('Ana Ruiz', 'One.').item, captionItem('Sam Lee', 'Two is').item);
    recorder.scan(document);
    const snapshot = recorder.snapshot();
    expect(isCaptionSnapshot(JSON.parse(JSON.stringify(snapshot)))).toBe(true);

    // A new copy of the script (a page load or an update) sees the same page.
    const copy = new CaptionRecorder();
    copy.restore(snapshot);
    list.querySelectorAll('[data-tid="closed-caption-text"]')[1]!.textContent = 'Two is done.';
    copy.scan(document);
    list.append(captionItem('Ana Ruiz', 'Three.').item);
    copy.scan(document);
    expect(texts(copy)).toEqual(['One.', 'Two is done.', 'Three.']);
  });

  it('does not record the lines on the screen again after Clear', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    list.append(captionItem('Ana Ruiz', 'Old.').item);
    recorder.scan(document);
    recorder.clear();
    recorder.scan(document);
    expect(recorder.count).toBe(0);
    list.append(captionItem('Ana Ruiz', 'New.').item);
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['New.']);
  });

  it('copies nothing when the replacement of the container takes two scans', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    list.append(captionItem('Ana Ruiz', 'One.').item, captionItem('Ana Ruiz', 'Two.').item);
    recorder.scan(document);
    list.replaceChildren();
    recorder.scan(document);
    list.append(captionItem('Ana Ruiz', 'One.').item, captionItem('Ana Ruiz', 'Two.').item);
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['One.', 'Two.']);
  });

  it('copies nothing when the list scrolls up and back down', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    const show = (from: number): void => {
      list.replaceChildren(...Array.from({ length: 4 }, (_, at) => captionItem('Ana Ruiz', `Line ${from + at}.`).item));
    };
    for (let from = 0; from <= 6; from += 1) {
      show(from);
      recorder.scan(document);
    }
    show(4);
    recorder.scan(document);
    show(6);
    recorder.scan(document);
    expect(texts(recorder)).toEqual(Array.from({ length: 10 }, (_, at) => `Line ${at}.`));
  });

  it('keeps one line when the container is replaced and the last line is revised', () => {
    const recorder = new CaptionRecorder();
    const before = captionRegion();
    document.body.append(before.region);
    before.list.append(captionItem('Ana Ruiz', 'Start.').item, captionItem('Ana Ruiz', "Let's see how this works").item);
    recorder.scan(document);
    before.region.remove();
    const after = captionRegion();
    document.body.append(after.region);
    after.list.append(captionItem('Ana Ruiz', 'Start.').item, captionItem('Ana Ruiz', "Let's see how it works.").item);
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['Start.', "Let's see how it works."]);
  });

  it('keeps one line when only the last element is replaced while it grows', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    const last = captionItem('Sam Lee', 'Hello');
    list.append(captionItem('Ana Ruiz', 'First.').item, last.item);
    recorder.scan(document);
    last.item.remove();
    list.append(captionItem('Sam Lee', 'Hello there.').item);
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['First.', 'Hello there.']);
  });

  it('does not overwrite a long line with an old short line that Teams draws again', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    const short = captionItem('Ana Ruiz', 'Yes.');
    const long = captionItem('Ana Ruiz', 'Yes, I agree with the whole plan.');
    const last = captionItem('Sam Lee', 'Good.');
    list.append(short.item, long.item, last.item);
    recorder.scan(document);
    short.item.remove();
    long.item.remove();
    recorder.scan(document);
    // Only the old short line comes back above the last line.
    list.prepend(captionItem('Ana Ruiz', 'Yes.').item);
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['Yes.', 'Yes, I agree with the whole plan.', 'Good.']);
  });

  it('starts a new line when Teams reuses an element for another speaker', () => {
    const recorder = new CaptionRecorder();
    const { region, list } = captionRegion();
    document.body.append(region);
    const reused = captionItem('Ana Ruiz', 'First line here.');
    list.append(reused.item);
    recorder.scan(document);
    reused.item.querySelector('[data-tid="author"]')!.textContent = 'Sam Lee';
    reused.span.textContent = 'Totally different.';
    recorder.scan(document);
    expect(texts(recorder)).toEqual(['First line here.', 'Totally different.']);
    expect(recorder.rows().map((row) => row.speaker)).toEqual(['Ana Ruiz', 'Sam Lee']);
  });

  it('gives no time to the lines that were on the screen before the recording started', () => {
    const time = clock();
    const recorder = new CaptionRecorder(time.now);
    const { region, list } = captionRegion();
    document.body.append(region);
    list.append(captionItem('Ana Ruiz', 'Old one.').item, captionItem('Ana Ruiz', 'Old two.').item);
    recorder.scan(document);
    time.advance(3000);
    list.append(captionItem('Ana Ruiz', 'New.').item);
    recorder.scan(document);
    expect(recorder.rows().map((row) => row.startMs)).toEqual([null, null, 3000]);
    expect(recorder.earlyCount).toBe(2);
  });

  it('finds the speaker by document order when the author is not around the text', () => {
    document.body.innerHTML =
      '<div><span data-tid="author">Ana Ruiz</span></div><div><span data-tid="closed-caption-text">Hi.</span></div>' +
      '<div><span data-tid="author">Sam Lee</span></div><div><span data-tid="closed-caption-text">Hello.</span></div>';
    const recorder = new CaptionRecorder();
    recorder.scan(document);
    expect(recorder.rows().map((row) => row.speaker)).toEqual(['Ana Ruiz', 'Sam Lee']);
  });

  it('builds a transcript that the exporters can write', () => {
    const time = clock();
    const recorder = new CaptionRecorder(time.now);
    const { region, list } = captionRegion();
    document.body.append(region);
    list.append(captionItem('Ana Ruiz', 'Good morning.').item);
    recorder.scan(document);
    time.advance(5000);
    list.append(captionItem('Sam Lee', 'Morning, Ana.').item);
    recorder.scan(document);

    const model = buildTranscript(recorder.rows(), {
      meeting: { title: 'Weekly sync', host: 'teams.cloud.microsoft' },
      method: 'captions',
      adapter: 'live-captions',
    });
    expect(model.capture.method).toBe('captions');
    expect(model.segments.map((segment) => segment.startMs)).toEqual([0, 5000]);
    const rendered = renderExport(model, 'txt', { ...DEFAULT_SETTINGS, merge: false });
    expect(rendered.data).toContain('Ana Ruiz');
    expect(rendered.data).toContain('Morning, Ana.');
  });
});
