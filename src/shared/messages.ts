// Message types between the content script, the service worker, and the extension pages.

import type { Transcript } from '../core/model';
import type { CaptionSnapshot } from '../content/captions';
import type { Project } from '../core/library';

export interface FrameState {
  /** True when a transcript panel is in the frame. */
  found: boolean;
  adapter: string | null;
  /** True when the network observer has a transcript payload. */
  network: boolean;
  /** The number of live caption lines that this frame recorded. */
  captions: number;
}

export interface CaptureProgress {
  rows: number;
  expected: number | null;
  fraction: number;
}

export type QuickAction = 'copy' | 'download';

/** Service worker to content script. */
export type ContentRequest =
  | { type: 'rx-capture'; force?: boolean }
  | { type: 'rx-quick'; action: QuickAction }
  | { type: 'rx-cancel' };

export type CaptureResponse = { ok: true; model: Transcript } | { ok: false; error: string };

/** Content script or extension page to service worker. */
export type WorkerRequest =
  | { type: 'panel-state'; state: FrameState }
  | { type: 'model-captured'; model: Transcript; live?: boolean }
  | { type: 'open-panel' }
  | { type: 'progress'; progress: CaptureProgress }
  | { type: 'tab-status'; tabId: number }
  | { type: 'capture'; tabId: number; force?: boolean }
  | { type: 'cancel'; tabId: number }
  | { type: 'quick'; tabId: number; action: QuickAction }
  | { type: 'get-model'; tabId: number }
  | { type: 'set-model'; tabId: number; model: Transcript }
  | { type: 'captions-save'; snapshot: CaptionSnapshot | null; previous?: boolean }
  | { type: 'captions-load' }
  | { type: 'captions-clear' }
  /** Saves a meeting to the library. "ended" is true when the meeting is over. */
  | { type: 'library-save'; model: Transcript; ended?: boolean }
  | { type: 'library-delete'; ids: string[] }
  | { type: 'library-move'; ids: string[]; projectId: string | null }
  | { type: 'project-save'; project: Project }
  | { type: 'project-delete'; id: string }
  /** Someone said a keyword. The worker shows a desktop notification. */
  | { type: 'keyword-alert'; keywords: string[]; speaker: string; text: string; title: string };

export interface TabStatus {
  state: FrameState;
  hasModel: boolean;
}

/** Service worker to extension pages. */
export type Broadcast = { type: 'model-updated'; tabId: number; live?: boolean };

export const NO_FRAME_STATE: FrameState = { found: false, adapter: null, network: false, captions: 0 };

export function send<T = unknown>(message: WorkerRequest): Promise<T | undefined> {
  try {
    return (chrome.runtime.sendMessage(message) as Promise<T | undefined>).catch(() => undefined);
  } catch {
    // The extension was reloaded and this context is no longer valid.
    return Promise.resolve(undefined);
  }
}
