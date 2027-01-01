// The small control that the extension shows on the Teams page when a
// transcript panel is open. It lives in a closed shadow root, so page styles
// and extension styles do not affect each other.

import { el } from '../shared/dom';

const CSS = `
:host { all: initial; }
.box {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483000;
  width: 264px; box-sizing: border-box; padding: 10px 12px;
  font: 13px/1.4 "Segoe UI", system-ui, sans-serif;
  color: #1f1f1f; background: #ffffff;
  border: 1px solid #c8c8c8; border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
}
.head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.name { font-weight: 600; }
.row { display: flex; gap: 6px; }
button {
  font: inherit; color: inherit; cursor: pointer;
  padding: 5px 10px; border-radius: 4px;
  border: 1px solid #b4b4b4; background: #f5f5f5;
}
button:hover:not(:disabled) { background: #e8e8e8; }
button:disabled { opacity: 0.5; cursor: default; }
button.primary { color: #ffffff; background: #4f52b2; border-color: #4f52b2; }
button.primary:hover:not(:disabled) { background: #444791; }
button.plain { border: none; background: none; padding: 0 4px; font-size: 16px; line-height: 1; }
.row button { flex: 1; }
.status { margin-top: 8px; min-height: 18px; overflow-wrap: anywhere; }
.status.error { color: #b10e1c; }
.status.good { color: #0e700e; }
.bar { height: 4px; margin-top: 6px; border-radius: 2px; background: #e0e0e0; overflow: hidden; }
.fill { height: 100%; width: 0; background: #4f52b2; transition: width 120ms linear; }
.notice { margin: 0 0 8px; }
.captions { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
.captions .label { flex: 1; }
.captions button { padding: 2px 8px; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #c50f1f; flex: none; }
.dot.off { background: #8a8a8a; }
.alert { margin-bottom: 8px; padding: 6px 8px; border-radius: 6px; background: #fff4ce; border: 1px solid #e0c060; }
.alert p { margin: 0 0 6px; }
.alert .row button { flex: none; }
[hidden] { display: none !important; }
@media (prefers-color-scheme: dark) {
  .box { color: #f0f0f0; background: #292929; border-color: #555555; }
  button { background: #3d3d3d; border-color: #666666; }
  button:hover:not(:disabled) { background: #4a4a4a; }
  .bar { background: #4a4a4a; }
  .fill, button.primary { background: #7f85f5; border-color: #7f85f5; color: #111111; }
  button.primary:hover:not(:disabled) { background: #9299f7; }
  .status.error { color: #ff8a8a; }
  .status.good { color: #7fd97f; }
  .alert { background: #4a3f12; border-color: #8a7a30; }
}
`;

export interface WidgetHandlers {
  onCopy(): void;
  onDownload(): void;
  onPreview(): void;
  onCancel(): void;
  onCaptionsPause(): void;
  onCaptionsClear(): void;
  onNewMeeting(): void;
  onScreenshot(): void;
  onPreviousDownload(): void;
  onPreviousDelete(): void;
  onTurnOnCaptions(): void;
  onDismissCaptionsOff(): void;
}

export type StatusKind = 'info' | 'good' | 'error';

export class Widget {
  private readonly host: HTMLElement;
  private readonly actions: HTMLElement;
  private readonly status: HTMLElement;
  private readonly bar: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly cancel: HTMLButtonElement;
  private readonly notice: HTMLElement;
  private readonly noticeText: HTMLElement;
  private readonly noticeAccept: HTMLButtonElement;
  private readonly noticeDecline: HTMLButtonElement;
  private readonly retry: HTMLButtonElement;
  private readonly captions: HTMLElement;
  private readonly captionsDot: HTMLElement;
  private readonly captionsLabel: HTMLElement;
  private readonly captionsPause: HTMLButtonElement;
  private readonly previous: HTMLElement;
  private readonly previousLabel: HTMLElement;
  private readonly captionsOff: HTMLElement;
  private readonly turnOn: HTMLButtonElement;
  private readonly buttons: HTMLButtonElement[];
  private dismissed = false;
  private retryAction: (() => void) | null = null;

  constructor(handlers: WidgetHandlers, copyAllowed: boolean) {
    this.host = el('div', { attrs: { 'data-recap-export': 'widget' } });
    const root = this.host.attachShadow({ mode: 'closed' });
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      root.adoptedStyleSheets = [sheet];
    } catch {
      root.append(el('style', { text: CSS }));
    }

    const copy = el('button', { text: 'Copy', title: 'Copy the transcript in the default format', on: { click: handlers.onCopy } });
    copy.disabled = !copyAllowed;
    const download = el('button', { class: 'primary', text: 'Download', on: { click: handlers.onDownload } });
    const preview = el('button', { text: 'Preview', title: 'Open the side panel', on: { click: handlers.onPreview } });
    this.buttons = [copy, download, preview];
    this.actions = el('div', { class: 'row' }, this.buttons);

    this.noticeText = el('p', { class: 'notice' });
    this.noticeAccept = el('button', { class: 'primary', text: 'I understand' });
    this.noticeDecline = el('button', { text: 'Cancel' });
    this.notice = el('div', { hidden: true }, [
      this.noticeText,
      el('div', { class: 'row' }, [this.noticeAccept, this.noticeDecline]),
    ]);

    this.status = el('div', { class: 'status', attrs: { role: 'status', 'aria-live': 'polite' } });
    this.fill = el('div', { class: 'fill' });
    this.bar = el('div', { class: 'bar', hidden: true }, [this.fill]);
    this.cancel = el('button', { text: 'Stop', hidden: true, on: { click: handlers.onCancel } });
    this.retry = el('button', {
      class: 'primary',
      text: 'Copy now',
      hidden: true,
      on: { click: () => this.retryAction?.() },
    });

    this.captionsDot = el('span', { class: 'dot', attrs: { 'aria-hidden': 'true' } });
    this.captionsLabel = el('span', { class: 'label' });
    this.captionsPause = el('button', { text: 'Pause', on: { click: handlers.onCaptionsPause } });
    const captionsClear = el('button', {
      text: 'Clear',
      title: 'Clear this tab’s live buffer (keeps saved meetings)',
      on: { click: handlers.onCaptionsClear },
    });
    const screenshot = el('button', {
      text: 'Screenshot',
      title: 'Take a screenshot of the shared content (Alt+Shift+S)',
      on: { click: handlers.onScreenshot },
    });
    const newMeeting = el('button', {
      text: 'New meeting',
      title: 'End this recording (it is saved) and start a new one with the next captions',
      on: { click: handlers.onNewMeeting },
    });
    this.captions = el('div', { class: 'captions', hidden: true }, [
      this.captionsDot,
      this.captionsLabel,
      this.captionsPause,
      screenshot,
      newMeeting,
      captionsClear,
    ]);

    this.previousLabel = el('span', { class: 'label' });
    this.previous = el('div', { class: 'captions', hidden: true }, [
      this.previousLabel,
      el('button', { text: 'Save', title: 'Download the earlier meeting in the default format', on: { click: handlers.onPreviousDownload } }),
      el('button', { text: 'Clear tab copy', on: { click: handlers.onPreviousDelete } }),
    ]);

    this.turnOn = el('button', { class: 'primary', text: 'Turn on captions', on: { click: handlers.onTurnOnCaptions } });
    this.captionsOff = el('div', { class: 'alert', hidden: true, attrs: { role: 'alert' } }, [
      el('p', { text: 'Live captions are off, so nothing is recorded.' }),
      el('div', { class: 'row' }, [
        this.turnOn,
        el('button', { text: 'Not now', title: 'Hide this warning until the next meeting', on: { click: handlers.onDismissCaptionsOff } }),
      ]),
    ]);

    const close = el('button', {
      class: 'plain',
      text: '×',
      title: 'Hide until you load the page again',
      attrs: { 'aria-label': 'Hide' },
      on: {
        click: () => {
          this.dismissed = true;
          this.hide();
        },
      },
    });

    root.append(
      el('div', { class: 'box', attrs: { role: 'region', 'aria-label': 'Recap Export' } }, [
        el('div', { class: 'head' }, [el('span', { class: 'name', text: 'Recap Export' }), close]),
        this.notice,
        this.captionsOff,
        this.previous,
        this.captions,
        this.actions,
        this.status,
        this.bar,
        el('div', { class: 'row' }, [this.cancel, this.retry]),
      ]),
    );
  }

  show(): void {
    if (this.dismissed || this.host.isConnected) return;
    document.documentElement.append(this.host);
  }

  hide(): void {
    this.host.remove();
  }

  /** Shows the widget again for an action that the user started from the popup. */
  reveal(): void {
    this.dismissed = false;
    this.show();
  }

  setStatus(text: string, kind: StatusKind = 'info'): void {
    this.status.textContent = text;
    this.status.className = kind === 'info' ? 'status' : `status ${kind}`;
  }

  setBusy(busy: boolean): void {
    for (const button of this.buttons.slice(0, 2)) button.disabled = busy || button.dataset.locked === '1';
    this.bar.hidden = !busy;
    this.cancel.hidden = !busy;
    if (busy) {
      this.retry.hidden = true;
      this.fill.style.width = '0';
    }
  }

  setProgress(fraction: number, rows: number, expected: number | null): void {
    this.fill.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
    const total = expected ? ` of ${expected}` : '';
    this.setStatus(`Reading the transcript: ${rows}${total} lines`);
  }

  /** Shows the live caption recorder state. A count of 0 with no live captions hides it. */
  setCaptions(count: number, paused: boolean, live: boolean, people = 0, screenshots = 0): void {
    this.captions.hidden = count === 0 && !live;
    this.captionsDot.className = paused || !live ? 'dot off' : 'dot';
    const state = paused ? 'Paused' : live ? 'Recording captions' : 'Captions saved';
    const who =
      (people > 0 ? `, ${people} ${people === 1 ? 'person' : 'people'}` : '') +
      (screenshots > 0 ? `, ${screenshots} ${screenshots === 1 ? 'screenshot' : 'screenshots'}` : '');
    this.captionsLabel.textContent = `${state}: ${count} ${count === 1 ? 'line' : 'lines'}${who}`;
    this.captionsPause.textContent = paused ? 'Resume' : 'Pause';
  }

  /** The warning that the captions are off in a meeting. */
  setCaptionsOff(visible: boolean, busy = false): void {
    this.captionsOff.hidden = !visible;
    this.turnOn.disabled = busy;
    this.turnOn.textContent = busy ? 'Turning on...' : 'Turn on captions';
  }

  /** Shows the recording of an earlier meeting in this tab. A count of 0 hides it. */
  setPrevious(count: number): void {
    this.previous.hidden = count === 0;
    this.previousLabel.textContent = `Earlier meeting: ${count} ${count === 1 ? 'line' : 'lines'}`;
  }

  /** Shows the access notice. Resolves true when the user accepts it. */
  askNotice(text: string): Promise<boolean> {
    this.noticeText.textContent = text;
    this.notice.hidden = false;
    this.actions.hidden = true;
    return new Promise((resolve) => {
      const done = (accepted: boolean): void => {
        this.notice.hidden = true;
        this.actions.hidden = false;
        this.noticeAccept.onclick = null;
        this.noticeDecline.onclick = null;
        resolve(accepted);
      };
      this.noticeAccept.onclick = () => done(true);
      this.noticeDecline.onclick = () => done(false);
    });
  }

  /** The browser refused a copy with no recent click. One more click completes it. */
  offerRetry(action: () => void): void {
    this.retryAction = () => {
      this.retry.hidden = true;
      action();
    };
    this.retry.hidden = false;
  }

  lockCopy(locked: boolean): void {
    const copy = this.buttons[0];
    if (!copy) return;
    copy.dataset.locked = locked ? '1' : '';
    copy.disabled = locked;
    this.retry.disabled = locked;
    if (locked) { this.retryAction = null; this.retry.hidden = true; }
  }
}
