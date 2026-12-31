// Storage access. Settings stay in chrome.storage.local, so they do not leave the device.

import {
  DEFAULT_POLICY,
  sanitizePolicy,
  sanitizeSettings,
  type Policy,
  type Settings,
} from '../core/settings';

const SETTINGS_KEY = 'settings';

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return sanitizeSettings(stored[SETTINGS_KEY]);
}

export async function saveSettings(patch: Partial<Settings> | ((current: Settings) => Partial<Settings>)): Promise<Settings> {
  const current = await loadSettings();
  const next = sanitizeSettings({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) });
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

/** The policy that a tenant admin sets for managed browsers. */
export async function loadPolicy(): Promise<Policy> {
  try {
    return sanitizePolicy(await chrome.storage.managed.get(null));
  } catch {
    return DEFAULT_POLICY;
  }
}

export function onStoreChanged(callback: () => void): void {
  chrome.storage.onChanged.addListener((changes, area) => {
    if ((area === 'local' && SETTINGS_KEY in changes) || area === 'managed') callback();
  });
}
