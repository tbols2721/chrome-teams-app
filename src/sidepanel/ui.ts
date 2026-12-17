// Small parts of the side panel that several sections use: the status line,
// a labeled check box, a delete button that asks for a second click, and the
// text of a saved meeting.

import type { LibraryEntry } from '../core/library';
import { formatDuration } from '../core/time';
import { clear, el } from '../shared/dom';

export const statusLine = el('div', { class: 'status', attrs: { role: 'status', 'aria-live': 'polite' } });

export type StatusKind = 'info' | 'good' | 'error';

export function setStatus(text: string, kind: StatusKind = 'info'): void {
  statusLine.textContent = text;
  statusLine.className = kind === 'info' ? 'status' : `status ${kind}`;
}

/** Copies, then says so (or that the browser refused). */
export async function reportCopy(copied: Promise<boolean>, what: string): Promise<void> {
  const ok = await copied;
  setStatus(ok ? `Copied ${what}.` : 'The browser refused the copy.', ok ? 'good' : 'error');
}

export function check(input: HTMLInputElement, label: string): HTMLElement {
  return el('label', { class: 'check' }, [input, label]);
}

/** A delete button that asks for a second click. */
export function confirmButton(label: string, confirmLabel: string, action: () => void): HTMLButtonElement {
  let armed: ReturnType<typeof setTimeout> | undefined;
  const button = el('button', { text: label });
  button.addEventListener('click', () => {
    if (armed === undefined) {
      button.textContent = confirmLabel;
      button.classList.add('danger');
      armed = setTimeout(() => {
        armed = undefined;
        button.textContent = label;
        button.classList.remove('danger');
      }, 4000);
      return;
    }
    clearTimeout(armed);
    armed = undefined;
    action();
  });
  return button;
}

export function fillSelect(select: HTMLSelectElement, options: Array<{ value: string; text: string }>, value: string): void {
  clear(select);
  for (const option of options) select.append(el('option', { value: option.value, text: option.text }));
  select.value = options.some((option) => option.value === value) ? value : (options[0]?.value ?? '');
}

/** A date and time in the format of this computer, for example "Dec 17, 2026, 3:05 PM". */
export function formatWhen(when: Date | number): string {
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(when);
}

/** The second line of a saved meeting: when, how long, and whether it still records. */
export function entryLabel(entry: LibraryEntry): string {
  const parts = [formatWhen(new Date(entry.start ? entry.start : entry.savedAt)), `${entry.lines} lines`];
  const duration = formatDuration(entry.durationSec);
  if (duration) parts.push(duration);
  if (!entry.ended && entry.method === 'captions') parts.push('recording');
  return parts.join(' \u00b7 ');
}
