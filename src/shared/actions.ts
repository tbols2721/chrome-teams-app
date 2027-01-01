// Clipboard and download actions. The content script and the extension pages use them.

import type { Rendered } from '../core/pipeline';

/** Copies text to the clipboard. Returns false when the browser refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Continue with the older method. It works in some frames where the new API does not.
  }
  // The legacy fallback must never put export text into a website document.
  if (location.protocol !== 'chrome-extension:') return false;
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  } catch {
    return false;
  }
}

/** Saves the export as a file. Needs no permission. */
export function downloadRendered(rendered: Rendered): void {
  const type = rendered.binary ? rendered.mime : `${rendered.mime};charset=utf-8`;
  const blob = new Blob([rendered.data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = rendered.filename;
  link.style.display = 'none';
  // Chromium supports activation of a detached anchor. Keep the private URL out of the page.
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
