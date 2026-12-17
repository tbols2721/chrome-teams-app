// The state that the sections of the side panel share, and the events that
// tell them to draw again. Each section module keeps its own elements and
// subscribes to the events it shows; panel.ts only puts them in the page.
//
// Events (no payload; the state is here):
//   settings  the settings or the policy changed
//   model     another transcript shows, or none (a capture, a file, a saved meeting, another tab)
//   lines     the same transcript has new lines or people (a live meeting, a fresh copy for export)
//   library   the saved meetings or the projects were loaded again
//   ai        Ask AI became ready or not ready

import type { LibraryEntry, Project } from '../core/library';
import type { Transcript } from '../core/model';
import { DEFAULT_POLICY, DEFAULT_SETTINGS, type Policy, type Settings } from '../core/settings';
import type { TabStatus } from '../shared/messages';

export interface PanelState {
  /** The tab that the panel follows: the active tab of its window. */
  tabId: number | null;
  tabStatus: TabStatus | null;
  /** The transcript on the screen. */
  model: Transcript | null;
  settings: Settings;
  policy: Policy;
  /** A meeting from the library. While it shows, the tab does not replace it. */
  viewingSaved: LibraryEntry | null;
  projects: Project[];
  libraryIndex: LibraryEntry[];
  /** Ask AI has a provider, a key, and a meeting. */
  aiReady: boolean;
}

export const state: PanelState = {
  tabId: null,
  tabStatus: null,
  model: null,
  settings: DEFAULT_SETTINGS,
  policy: DEFAULT_POLICY,
  viewingSaved: null,
  projects: [],
  libraryIndex: [],
  aiReady: false,
};

export type PanelEvent = 'settings' | 'model' | 'lines' | 'library' | 'ai';

const listeners = new Map<PanelEvent, Array<() => void>>();

/** Runs the listener at each event, in the order of subscription. */
export function on(event: PanelEvent, listener: () => void): void {
  listeners.set(event, [...(listeners.get(event) ?? []), listener]);
}

export function emit(event: PanelEvent): void {
  for (const listener of listeners.get(event) ?? []) listener();
}
