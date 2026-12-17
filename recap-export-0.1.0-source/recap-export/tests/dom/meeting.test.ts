// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { inCall, turnOnCaptions } from '../../src/content/meeting';

function showCaptions(): void {
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div data-tid="closed-caption-renderer-wrapper"><span data-tid="author">A</span><span data-tid="closed-caption-text">Hi</span></div>',
  );
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('meeting state', () => {
  it('finds the call controls', () => {
    expect(inCall(document)).toBe(false);
    document.body.innerHTML = '<button id="hangup-button">Leave</button>';
    expect(inCall(document)).toBe(true);
  });

  it('turns on the captions with the Teams shortcut', async () => {
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.altKey && event.shiftKey && event.code === 'KeyC') showCaptions();
      },
      { once: true },
    );
    expect(await turnOnCaptions(document)).toBe(true);
  });

  it('turns on the captions with the menu when the shortcut does nothing', async () => {
    document.body.innerHTML = '<button id="callingButtons-showMoreBtn">More</button>';
    document.getElementById('callingButtons-showMoreBtn')!.addEventListener('click', () => {
      document.body.insertAdjacentHTML('beforeend', '<div role="menuitem" id="lang">Language and speech</div>');
      document.getElementById('lang')!.addEventListener('click', () => {
        document.body.insertAdjacentHTML('beforeend', '<div role="menuitem" id="cc">Show live captions</div>');
        document.getElementById('cc')!.addEventListener('click', showCaptions);
      });
    });
    expect(await turnOnCaptions(document)).toBe(true);
  }, 10_000);

  it('reports a failure when no control is found', async () => {
    expect(await turnOnCaptions(document)).toBe(false);
  }, 10_000);
});

describe('caption area that the recorder cannot read', () => {
  it('does not send the toggle when a caption area is on the page', async () => {
    let toggled = false;
    document.addEventListener('keydown', () => (toggled = true), { once: true });
    document.body.innerHTML = '<div aria-label="Live Captions"><p>new markup</p></div>';
    expect(await turnOnCaptions(document)).toBe(false);
    expect(toggled).toBe(false);
  });

  it('does not count a captions button as the caption area', async () => {
    const { captionAreaPresent } = await import('../../src/content/meeting');
    document.body.innerHTML = '<button data-tid="closed-caption-v2-toggle">Captions</button>';
    expect(captionAreaPresent(document)).toBe(false);
    document.body.innerHTML = '<div data-tid="closed-caption-v2-window-wrapper"></div>';
    expect(captionAreaPresent(document)).toBe(true);
  });
});
