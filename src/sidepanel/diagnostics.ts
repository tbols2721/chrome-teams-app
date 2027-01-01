// Diagnostics: a report for a problem report. It has no transcript text and
// no names: the capture method and numbers, the settings that change the
// capture, the policy, and how long the panel took to start.

import { copyText } from '../shared/actions';
import { el } from '../shared/dom';
import { state } from './state';
import { reportCopy } from './ui';
import { onRender } from './view';

const report = el('pre', { class: 'preview' });

const copyButton = el('button', { text: 'Copy diagnostics', on: { click: () => void reportCopy(copyText(report.textContent ?? ''), 'the diagnostics') } });

export const diagnosticsSection = el('details', {}, [
  el('summary', { text: 'Diagnostics' }),
  el('p', { class: 'quiet small', text: 'This report has no transcript text and no names. Send it when you report a problem.' }),
  report,
  el('div', { class: 'row' }, [
    copyButton,
    el('button', { text: 'Options', on: { click: () => void chrome.runtime.openOptionsPage() } }),
  ]),
]);

/** The time from the start of the panel to its first full view (see panel.ts). */
function startupMs(): number | null {
  const mark = performance.getEntriesByName('recap:ready')[0];
  return mark ? Math.round(mark.startTime) : null;
}

function render(): void {
  copyButton.disabled = state.policy.clipboardDisabled || state.policy.exportDisabled;
  // Only while it is open: the report is not needed otherwise.
  if (!diagnosticsSection.open) return;
  const { model, settings, policy } = state;
  const data = {
    extensionVersion: chrome.runtime.getManifest().version,
    browser: navigator.userAgent,
    startupMs: startupMs(),
    tab: state.tabStatus?.state ?? null,
    capture: model
      ? {
          host: model.meeting.host,
          method: model.capture.method,
          adapter: model.capture.adapter,
          capturedAt: model.capture.capturedAt,
          complete: model.capture.complete,
          lines: model.segments.length,
          speakers: model.speakers.length,
          durationSec: model.meeting.durationSec,
          linesWithoutTime: model.segments.filter((segment) => segment.startMs === null).length,
          warnings: model.capture.warnings,
        }
      : null,
    settings: {
      networkCapture: settings.networkCapture,
      captureCaptions: settings.captureCaptions,
      customSelectors: settings.customSelectors !== null,
    },
    policy: { ...policy, redactionPatterns: policy.redactionPatterns.length, noticeText: policy.noticeText.length > 0 },
  };
  report.textContent = JSON.stringify(data, null, 2);
}

diagnosticsSection.addEventListener('toggle', render);
onRender(render);
