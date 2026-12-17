// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findShare, sharerOf } from '../../src/content/share';

/** jsdom has no layout and no video: give the elements a size on the screen and a frame size. */
function video(width: number, height: number, screen = { width: 800, height: 450 }): HTMLVideoElement {
  const element = document.createElement('video');
  Object.defineProperty(element, 'videoWidth', { value: width });
  Object.defineProperty(element, 'videoHeight', { value: height });
  Object.defineProperty(element, 'readyState', { value: 4 });
  element.getBoundingClientRect = () => ({ ...screen, x: 0, y: 0, top: 0, left: 0, right: screen.width, bottom: screen.height, toJSON: () => ({}) });
  return element;
}

beforeEach(() => {
  document.body.textContent = '';
});
afterEach(() => vi.restoreAllMocks());

describe('the person who shares', () => {
  it('reads the name from the usual labels', () => {
    expect(sharerOf('Ana Ruiz is sharing')).toBe('Ana Ruiz');
    expect(sharerOf('Ana Ruiz is presenting slides')).toBe('Ana Ruiz');
    expect(sharerOf('Shared content from Ana Ruiz')).toBe('Ana Ruiz');
    expect(sharerOf("Ana Ruiz's screen")).toBe('Ana Ruiz');
    expect(sharerOf('You are sharing')).toBeUndefined();
    expect(sharerOf('Someone is sharing')).toBeUndefined();
    expect(sharerOf('Camera of Ana Ruiz')).toBeUndefined();
  });
});

describe('the shared content', () => {
  it('finds the video in an area labelled as shared content, with the name', () => {
    const camera = video(1280, 720, { width: 1200, height: 675 });
    const area = document.createElement('div');
    area.setAttribute('aria-label', 'Blake Rivers is sharing');
    const share = video(1920, 1080);
    area.append(share);
    document.body.append(camera, area);
    const found = findShare(document);
    expect(found?.source).toBe(share);
    expect(found?.sharer).toBe('Blake Rivers');
    expect(found?.labelled).toBe(true);
  });
  it('finds a Teams hint and the name on a parent', () => {
    const outer = document.createElement('div');
    outer.setAttribute('title', 'Content from Avery Stone');
    const inner = document.createElement('div');
    inner.setAttribute('data-tid', 'screen-share-content');
    const share = video(1600, 900);
    inner.append(share);
    outer.append(inner);
    document.body.append(outer);
    expect(findShare(document)).toMatchObject({ source: share, sharer: 'Avery Stone' });
  });
  it('does not take a button that names the share', () => {
    const button = document.createElement('button');
    button.setAttribute('aria-label', 'Stop sharing your screen');
    button.append(video(1280, 720));
    document.body.append(button);
    expect(findShare(document)).toBeNull();
  });
  it('takes the largest video only for a screenshot by hand', () => {
    const small = video(640, 360, { width: 200, height: 112 });
    const large = video(1920, 1080, { width: 1000, height: 562 });
    document.body.append(small, large);
    expect(findShare(document, false)).toBeNull();
    expect(findShare(document, true)).toEqual({ source: large, labelled: false });
  });
  it('skips a video that has no frame yet or is hidden', () => {
    const area = document.createElement('div');
    area.setAttribute('aria-label', 'Shared screen');
    area.append(video(0, 0), video(1920, 1080, { width: 0, height: 0 }));
    document.body.append(area);
    expect(findShare(document, true)).toBeNull();
  });
});
