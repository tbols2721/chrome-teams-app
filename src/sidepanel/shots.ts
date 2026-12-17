// The Screenshots section: the gallery of the screenshots of shared content
// (screenshots.ts draws it), wired to the transcript and the settings.

import { segmentKey } from '../core/library';
import { send } from '../shared/messages';
import { ScreenshotsView } from './screenshots';
import { on, state } from './state';
import { setStatus } from './ui';
import { persist, revealLine } from './view';

const gallery = new ScreenshotsView({
  revealAt: (offsetMs) => {
    // The first line at or after the screenshot.
    const model = state.model;
    const segment = model?.segments.find((item) => item.startMs !== null && item.startMs >= offsetMs) ?? model?.segments.at(-1);
    if (segment) revealLine(segmentKey(segment));
  },
  remove: async (id) => {
    await send({ type: 'screenshot-delete', ids: [id] });
    setStatus('The screenshot is deleted.', 'good');
  },
  setAuto: (auto) => {
    void persist({ autoScreenshots: auto });
    setStatus(
      auto ? 'Automatic screenshots are on: a screenshot when someone starts to share, and each time the content changes.' : 'Automatic screenshots are off.',
      'good',
    );
  },
});

export const shotsSection = gallery.element;

export function openShots(): void {
  gallery.element.open = true;
}

function render(): void {
  const { model, policy } = state;
  gallery.element.hidden = policy.screenshotsDisabled || (!model?.screenshots?.length && state.tabId === null);
  void gallery.update(policy.screenshotsDisabled ? null : model);
}

on('settings', () => {
  gallery.setAuto(state.settings.autoScreenshots, state.policy.screenshotsDisabled);
  render();
});
on('model', render);
on('lines', render);
