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
  | { type: 'rx-cancel' }
  | { type: 'rx-new-meeting' }
  | { type: 'rx-screenshot' };

/** The answer to rx-screenshot and screenshot. */
export interface ScreenshotResponse {
  ok: boolean;
  /** The screenshots of the recording, after this one. */
  count?: number;
  error?: string;
}

/** The message after New meeting, for the page control and the side panel. */
export function newMeetingText(result: NewMeetingResponse): string {
  if (result.lines === 0) return 'New meeting: nothing was recorded yet. The next captions start the recording.';
  const what = `The last meeting (${result.lines} lines)`;
  return result.saved
    ? `New meeting. ${what} is in Saved meetings. The next captions start a new recording.`
    : `New meeting. ${what} is kept as the earlier recording in the page control: select Save to download it.`;
}

/** The answer of a frame to rx-new-meeting, and of the worker to new-meeting. */
export interface NewMeetingResponse {
  ok: boolean;
  /** The caption lines of the recording that ended. 0: there was none. */
  lines: number;
  /** True when that recording is in Saved meetings. False: it is the earlier recording of the page control. */
  saved: boolean;
}

export type CaptureResponse = { ok: true; model: Transcript } | { ok: false; error: string };

/** Content script or extension page to service worker. */
export type WorkerRequest =
  | { type: 'panel-state'; state: FrameState }
  /** With base, model has only the lines after the first base.keep lines of revision base.rev (core/sync.ts). */
  | { type: 'model-captured'; model: Transcript; live?: boolean; base?: { rev: number; keep: number } }
  | { type: 'open-panel' }
  | { type: 'progress'; progress: CaptureProgress }
  | { type: 'tab-status'; tabId: number }
  | { type: 'capture'; tabId: number; force?: boolean }
  | { type: 'cancel'; tabId: number }
  | { type: 'quick'; tabId: number; action: QuickAction }
  /** since: the revision that the side panel has; the reply then has only the lines after the part it keeps. */
  | { type: 'get-model'; tabId: number; since?: number }
  | { type: 'set-model'; tabId: number; model: Transcript }
  | { type: 'captions-save'; snapshot: CaptionSnapshot | null; previous?: boolean }
  | { type: 'captions-load' }
  | { type: 'captions-clear' }
  /** Ends the recording of the tab and starts a new one. tabId: from the side panel; the page control uses its own tab. */
  | { type: 'new-meeting'; tabId?: number }
  /** Takes a screenshot of the shared content of the tab (from the side panel). */
  | { type: 'screenshot'; tabId?: number }
  /** Content script: stores the image of a new screenshot. */
  | { type: 'screenshot-save'; id: string; image: string; takenAt: number; meeting: string }
  | { type: 'screenshot-delete'; id: string; receipt: string; meeting: string }
  /** Saves a meeting to the library. "ended" is true when the meeting is over. */
  /** replaces: the id of an earlier capture of the same recap (see recapToReplace). */
  | { type: 'library-save'; model: Transcript; ended?: boolean; replaces?: string }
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

/** The answer to model-captured. ok false: the worker does not have the base revision; send all of the transcript. */
export interface ModelStored {
  ok: boolean;
  rev: number | null;
}

/** The answer to get-model: model has only the lines after the first keep lines of revision since. */
export interface ModelReply {
  rev: number;
  keep: number;
  model: Transcript;
}

export const NO_FRAME_STATE: FrameState = { found: false, adapter: null, network: false, captions: 0 };

export function send<T = unknown>(message: WorkerRequest): Promise<T | undefined> {
  try {
    return (chrome.runtime.sendMessage(message) as Promise<T | undefined>).catch(() => undefined);
  } catch {
    // The extension was reloaded and this context is no longer valid.
    return Promise.resolve(undefined);
  }
}
