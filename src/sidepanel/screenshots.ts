// The Screenshots section of the side panel: a gallery of the screenshots of
// shared content of the meeting, each with its time and who shared, a larger
// view, "Go to line", and Delete. The images come from chrome.storage.local.

import type { Transcript } from '../core/model';
import { shotCaption, type Screenshot } from '../core/screenshots';
import { transcriptId } from '../core/library';
import { SHOT_NOTICE, withShotImages } from '../shared/screenshots';
import { formatShort } from '../core/time';
import { clear, el } from '../shared/dom';

export interface ScreenshotDeps {
  /** Shows the line of the conversation at this time. */
  revealAt(offsetMs: number): void;
  /** Deletes the image of a screenshot. */
  remove(id: string, receipt: string, meeting: string): Promise<void>;
  /** Turns automatic screenshots on or off. */
  setAuto(on: boolean): void;
}

export class ScreenshotsView {
  readonly element: HTMLDetailsElement;
  private readonly title: HTMLElement;
  private readonly grid: HTMLElement;
  private readonly empty: HTMLElement;
  private readonly auto: HTMLInputElement;
  private readonly dialog: HTMLDialogElement;
  private readonly large: HTMLImageElement;
  private readonly largeCaption: HTMLElement;
  private shown = '';
  private load = 0;

  constructor(private readonly deps: ScreenshotDeps) {
    this.title = el('strong', { text: 'Screenshots' });
    this.grid = el('div', { class: 'shots', attrs: { role: 'list' } });
    this.empty = el('p', {
      class: 'quiet small',
      text: 'No screenshots yet. When someone shares, select Screenshot (Alt+Shift+S), or turn on automatic screenshots.',
    });
    this.auto = el('input', { type: 'checkbox' });
    this.auto.addEventListener('change', () => this.deps.setAuto(this.auto.checked));
    this.large = el('img', { attrs: { alt: '' } });
    this.largeCaption = el('p', { class: 'quiet small' });
    this.dialog = el('dialog', { class: 'shot-dialog', attrs: { 'aria-label': 'Screenshot' } }, [
      this.large,
      el('div', { class: 'row spread' }, [this.largeCaption, el('button', { text: 'Close', on: { click: () => this.dialog.close() } })]),
    ]);
    this.dialog.addEventListener('click', (event) => {
      if (event.target === this.dialog) this.dialog.close();
    });
    this.element = el('details', { class: 'shots-section' }, [
      el('summary', {}, [this.title]),
      el('label', { class: 'check' }, [
        this.auto,
        'Take screenshots automatically when someone shares (a new one each time the content changes)',
      ]),
      this.empty,
      this.grid,
      this.dialog,
    ]);
  }

  setAuto(on: boolean, disabled: boolean): void {
    this.auto.checked = on;
    this.auto.disabled = disabled;
  }

  /** Shows the screenshots of a transcript. Only the ones with an image (not deleted). */
  async update(model: Transcript | null): Promise<void> {
    const shots = model?.screenshots ?? [];
    const key = JSON.stringify([model?.capture.method, model?.capture.recordingId, model && transcriptId(model), shots.map(shot => [shot.id, shot.receipt, shot.offsetMs, shot.sharer])]);
    if (key === this.shown) return;
    this.shown = key;
    const token = ++this.load;
    // Clear the previous selection (including the large view) before any async storage read.
    clear(this.grid);
    if (this.dialog.open) this.dialog.close();
    this.large.removeAttribute('src');
    this.large.alt = '';
    this.largeCaption.textContent = '';
    this.title.textContent = 'Screenshots';
    this.empty.hidden = true;
    const verified = model && shots.length ? (await withShotImages(model)).screenshots ?? [] : [];
    if (token !== this.load) return;
    for (const [i, shot] of verified.entries()) this.grid.append(this.card(shot, shot.data!, i + 1, model!));
    if (verified.length) this.title.textContent = `Screenshots (${verified.length})`;
    this.empty.textContent = verified.length < shots.length ? SHOT_NOTICE :
      'No screenshots yet. When someone shares, select Screenshot (Alt+Shift+S), or turn on automatic screenshots.';
    this.empty.hidden = verified.length > 0 && verified.length === shots.length;
  }

  private card(shot: Screenshot, image: string, n: number, model: Transcript): HTMLElement {
    const caption = shotCaption(shot, formatShort);
    const clock = clockTime(shot);
    const label = `${n}. ${caption}${clock ? ` (${clock})` : ''}`;
    const thumb = el('button', {
      class: 'shot-thumb',
      title: 'Show larger',
      attrs: { 'aria-label': `Show screenshot ${n} larger` },
      on: {
        click: () => {
          this.large.src = image;
          this.large.alt = caption;
          this.largeCaption.textContent = label;
          this.dialog.showModal();
        },
      },
    }, [el('img', { attrs: { src: image, alt: caption, loading: 'lazy' } })]);
    const actions: HTMLElement[] = [];
    if (shot.offsetMs !== null) {
      const offset = shot.offsetMs;
      actions.push(el('button', { text: 'Go to line', on: { click: () => this.deps.revealAt(offset) } }));
    }
    const remove = el('button', { text: 'Delete' });
    remove.addEventListener('click', () => {
      // Two steps: the image cannot come back.
      if (remove.dataset.armed !== '1') {
        remove.dataset.armed = '1';
        remove.textContent = 'Delete now';
        setTimeout(() => {
          remove.dataset.armed = '';
          remove.textContent = 'Delete';
        }, 4000);
        return;
      }
      this.shown = '';
      void this.deps.remove(shot.id, shot.receipt!, transcriptId(model)).then(() => {
        if (this.shown === '') void this.update(model);
      });
    });
    actions.push(remove);
    return el('div', { class: 'shot', attrs: { role: 'listitem' } }, [
      thumb,
      el('div', { class: 'shot-meta' }, [
        el('span', { class: 'shot-label', text: [shot.offsetMs === null ? `Screenshot ${n}` : formatShort(shot.offsetMs), clock].filter(Boolean).join(' \u00b7 ') }),
        el('span', { class: 'quiet', text: [shot.sharer ? `Shared by ${shot.sharer}` : '', shot.trigger === 'auto' ? 'automatic' : 'by hand'].filter(Boolean).join(' \u00b7 ') }),
      ]),
      el('div', { class: 'row' }, actions),
    ]);
  }
}

function clockTime(shot: Screenshot): string {
  const date = new Date(shot.takenAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' });
}
