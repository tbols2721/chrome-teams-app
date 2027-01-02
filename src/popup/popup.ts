// The toolbar popup: status of the tab and the quick actions.

import { getExporter } from '../core/exporters';
import { resolveFormat } from '../core/settings';
import { el } from '../shared/dom';
import { send, type QuickAction, type TabStatus } from '../shared/messages';
import { loadPolicy, loadSettings } from '../shared/store';

async function main(): Promise<void> {
  const app = document.getElementById('app');
  if (!app) return;
  const [settings, policy, tabs] = await Promise.all([
    loadSettings(),
    loadPolicy(),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  const tabId = tabs[0]?.id;
  const status = tabId === undefined ? undefined : await send<TabStatus>({ type: 'tab-status', tabId });
  const captions = status?.state.captions ?? 0;
  const ready = Boolean(status?.state.found || status?.state.network || captions > 0);
  const format = resolveFormat(settings.defaultFormat, policy);

  const message = el('p');
  if (policy.exportDisabled) {
    message.textContent = 'Your organization has disabled transcript export.';
  } else if (ready) {
    if (status?.state.found || status?.state.network) {
      const source = status?.state.found ? `adapter "${status.state.adapter ?? 'unknown'}"` : 'network capture';
      message.textContent = `A transcript is available on this tab (${source}).`;
    } else {
      message.textContent = `Live captions recorded on this tab: ${captions} lines.`;
    }
  } else {
    message.textContent =
      'No transcript is on this tab. Open a meeting recap in Teams and select Transcript, or turn on live captions in a meeting.';
  }

  const quick = (action: QuickAction): void => {
    if (tabId === undefined) return;
    // The page shows the progress and the result, so the popup can close.
    void send({ type: 'quick', tabId, action }).then(() => window.close());
  };
  const canQuick = ready && !policy.exportDisabled && format !== null;
  const label = format ? getExporter(format).label : '';

  const openPanel = el('button', {
    class: 'primary',
    text: 'Open the side panel',
    on: {
      click: () => {
        if (tabId === undefined) return;
        // sidePanel.open must run in the click handler (user gesture).
        void chrome.sidePanel.open({ tabId }).then(() => window.close());
      },
    },
  });

  app.append(
    el('h1', { text: 'Recap Export' }),
    message,
    el('div', { class: 'stack' }, [
      openPanel,
      el('div', { class: 'row spread' }, [
        el('button', { text: 'Copy', disabled: !canQuick || policy.clipboardDisabled, on: { click: () => quick('copy') } }),
        el('button', { text: 'Download', disabled: !canQuick, on: { click: () => quick('download') } }),
      ]),
      el('p', { class: 'quiet small', text: label ? `Default format: ${label}. The side panel has all formats, filters, and file import.` : '' }),
      el('button', { text: 'Options', on: { click: () => void chrome.runtime.openOptionsPage() } }),
      el('a', { class: 'history-link', text: "What's new", attrs: { href: '../changelog/index.html', target: '_blank', rel: 'noopener' } }),
    ]),
  );
}

void main();
