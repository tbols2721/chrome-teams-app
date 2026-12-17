// The meeting around the captions: is a call in progress, and can the
// extension turn on the live captions. Teams changes its page often, so each
// lookup has a list of selectors, and a failed lookup only turns a feature off.

import { CaptionRecorder } from './captions';

/** Controls that Teams shows only while you are in a call. */
export const CALL_SELECTORS = [
  '#hangup-button',
  '[data-tid="hangup-main-btn"]',
  '[data-tid="hangup-button"]',
  '[data-tid="call-hangup"]',
  '[data-tid="calling-toolbar"]',
];
// Not "#microphone-button": the screen before you join has it too.

const MORE_SELECTORS = ['#callingButtons-showMoreBtn', '[data-tid="callingButtons-showMoreBtn"]', '[data-tid="more-button"]'];
const LANGUAGE_SELECTORS = ['#LanguageSpeechMenuControl-id', '[data-tid="LanguageSpeechMenuControl-id"]'];
const CAPTIONS_SELECTORS = ['#closed-captions-button', '[data-tid="closed-captions-button"]', '[data-tid="toggle-captions"]'];
const LANGUAGE_TEXT = /language and speech/i;
const CAPTIONS_TEXT = /(show|turn on)( live)? captions/i;

function first(doc: Document, selectors: string[]): HTMLElement | null {
  for (const selector of selectors) {
    try {
      const found = doc.querySelector<HTMLElement>(selector);
      if (found) return found;
    } catch {
      // A selector that this browser does not support.
    }
  }
  return null;
}

/**
 * True when the page has a caption area that the recorder cannot read (a
 * Teams change). The captions are then on, and the shortcut, a toggle, would
 * turn them off.
 */
export function captionAreaPresent(doc: Document): boolean {
  const candidates = doc.querySelectorAll<HTMLElement>(
    '[aria-label="Live Captions" i], [data-tid*="closed-caption-renderer" i], [data-tid*="closed-caption-v2" i], [data-tid*="closed-captions-renderer" i]',
  );
  // A button or a menu item that turns the captions on is not the caption area.
  return [...candidates].some((element) => !element.closest('button, [role^="menuitem"]'));
}

/** True while a call is in progress in this document. */
export function inCall(doc: Document): boolean {
  return first(doc, CALL_SELECTORS) !== null;
}

function byText(doc: Document, pattern: RegExp): HTMLElement | null {
  for (const item of doc.querySelectorAll<HTMLElement>('[role="menuitem"], [role="menuitemcheckbox"], button')) {
    if (pattern.test(item.getAttribute('aria-label') ?? '') || pattern.test(item.textContent ?? '')) return item;
  }
  return null;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Closes a menu that the steps opened and did not finish. */
function closeMenu(doc: Document): void {
  (doc.activeElement ?? doc.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
}

async function waitFor<T>(find: () => T | null, timeoutMs: number): Promise<T | null> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const found = find();
    if (found || Date.now() >= end) return found;
    await wait(100);
  }
}

/**
 * Turns on the live captions: first the Teams shortcut (Alt+Shift+C), then
 * the menu (More > Language and speech > Show live captions). Resolves true
 * when the captions show.
 */
export async function turnOnCaptions(doc: Document): Promise<boolean> {
  if (CaptionRecorder.present(doc)) return true;
  if (captionAreaPresent(doc)) return false;
  const target = doc.activeElement ?? doc.body;
  for (const type of ['keydown', 'keyup'] as const) {
    target.dispatchEvent(
      new KeyboardEvent(type, { key: 'C', code: 'KeyC', keyCode: 67, altKey: true, shiftKey: true, bubbles: true, cancelable: true }),
    );
  }
  if (await waitFor(() => (CaptionRecorder.present(doc) ? true : null), 2000)) return true;

  const more = first(doc, MORE_SELECTORS);
  if (!more) return false;
  more.click();
  const language = await waitFor(() => first(doc, LANGUAGE_SELECTORS) ?? byText(doc, LANGUAGE_TEXT), 1500);
  // Some Teams versions show the captions item in the first menu.
  const direct = first(doc, CAPTIONS_SELECTORS) ?? byText(doc, CAPTIONS_TEXT);
  if (direct) {
    direct.click();
  } else if (language) {
    language.click();
    const captions = await waitFor(() => first(doc, CAPTIONS_SELECTORS) ?? byText(doc, CAPTIONS_TEXT), 1500);
    if (!captions) {
      closeMenu(doc);
      return false;
    }
    captions.click();
  } else {
    closeMenu(doc);
    return false;
  }
  return (await waitFor(() => (CaptionRecorder.present(doc) ? true : null), 3000)) === true;
}
