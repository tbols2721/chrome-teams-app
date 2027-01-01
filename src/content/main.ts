// The content script. It is the only part of the extension that reads the Teams page.

import { isTeamsOrigin } from '../shared/capture-boundary';
import { checkCompleteness } from '../core/completeness';
import { getExporter } from '../core/exporters';
import { buildTranscript, type RawRow, type Segment, type Transcript } from '../core/model';
import { commonPrefix, tail } from '../core/sync';
import { parseTranscriptPayload } from '../core/parsers';
import { prepare, renderExport } from '../core/pipeline';
import {
  allowedFormats,
  captionCaptureOn,
  DEFAULT_NOTICE,
  libraryOn,
  DEFAULT_POLICY,
  DEFAULT_SETTINGS,
  networkCaptureOn,
  resolveFormat,
  type Policy,
  type Settings,
} from '../core/settings';
import { copyText, downloadRendered } from '../shared/actions';
import {
  newMeetingText,
  send,
  type CaptureResponse,
  type ContentRequest,
  type FrameState,
  type ModelStored,
  type NewMeetingResponse,
  type QuickAction,
  type ScreenshotResponse,
} from '../shared/messages';
import { loadPolicy, loadSettings, onStoreChanged, saveSettings } from '../shared/store';
import { findPanel, type FoundPanel } from './adapters';
import { captureRows } from './capture';
import { CaptionRecorder, isCaptionSnapshot, type CaptionSnapshot } from './captions';
import { localIso } from '../core/time';
import { keywordMatcher, recapToReplace, transcriptId, type SavedRecap } from '../core/library';
import { loadAnnotations } from '../shared/library';
import { captionAreaPresent, inCall, turnOnCaptions } from './meeting';
import { readMeetingMeta } from './meta';
import { mergeParticipants, sanitizeParticipants, type Participant } from '../core/participants';
import { readParticipants } from './roster';
import { imageFormat, SHOT_NOTICE, withShotImages } from '../shared/screenshots';
import { AUTO_CHANGE, imageDifference, isBlank, MAX_SCREENSHOTS, newShotId, shotMeeting, sanitizeScreenshots, withOffsets, type Screenshot } from '../core/screenshots';
import { findShare, frameSignature, grabFrame, type FoundShare } from './share';
import { Widget } from './widget';

const PARTICIPANT_SCAN_INTERVAL_MS = 2000;
const DETECT_MIN_INTERVAL_MS = 1200;
const CAPTION_SCAN_INTERVAL_MS = 300;
const CAPTION_SAVE_INTERVAL_MS = 3000;
/** The side panel shows the captions live. It gets the lines at most one time in this interval. */
const CAPTION_LIVE_INTERVAL_MS = 1000;
/** A saved caption recording older than this is not restored after a page load. */
const CAPTION_RESTORE_MAX_AGE_MS = 12 * 3_600_000;
/** Captions that come back after this long with no captions are a new meeting. */
const NEW_MEETING_GAP_MS = 10 * 60_000;
/** The library copy is saved at most one time in this interval while the captions change. */
const LIBRARY_SAVE_INTERVAL_MS = 15_000;
const MEETING_CHECK_INTERVAL_MS = 2000;
/** In a call with no captions for this long: the warning shows. */
const CAPTIONS_OFF_GRACE_MS = 5000;
/** The call controls are gone for this long: the meeting ended. */
const CALL_END_GRACE_MS = 4000;
/** With no call controls found (a Teams change), captions gone for this long end the meeting. */
const NO_CALL_END_MS = 120_000;
const KEYWORD_LOOKBACK_LINES = 12;
const CAPTION_WARNING =
  'Recorded from live captions: the lines are what the captions showed while this tab was open, and each time is when the line first appeared.';

let settings: Settings = DEFAULT_SETTINGS;
let policy: Policy = DEFAULT_POLICY;
let panel: FoundPanel | null = null;
let networkRows: RawRow[] | null = null;
let abort: AbortController | null = null;
let widget: Widget | null = null;
let lastReport = '';
let detectTimer: ReturnType<typeof setTimeout> | undefined;
let lastDetect = 0;
const recorder = new CaptionRecorder();
let captionsLive = false;
let captionTimer: ReturnType<typeof setTimeout> | undefined;
let lastCaptionScan = 0;
let captionSaveTimer: ReturnType<typeof setTimeout> | undefined;
let captionLiveTimer: ReturnType<typeof setTimeout> | undefined;
let captionsAbsentSince = 0;
/** The recording of an earlier meeting in this tab, until the user saves or deletes it. */
let previousRecording: CaptionSnapshot | null = null;
let restoredRecording = false;
/** The people that the page listed (People panel, attendance report) since this recording started. */
let participants: Participant[] = [];
let participantTimer: ReturnType<typeof setTimeout> | undefined;
/** The screenshots of shared content since this recording started. */
let shots: Screenshot[] = [];
/** The last recap of this page that was saved automatically. */
let savedRecap: SavedRecap | null = null;
let shooting = false;
/** The small image of the last screenshot, and of the last automatic check. */
let lastShotSignature: Uint8Array | null = null;
let lastTickSignature: Uint8Array | null = null;
let lastAutoShotAt = 0;
let librarySaveTimer: ReturnType<typeof setTimeout> | undefined;
let meetingTimer: ReturnType<typeof setInterval> | undefined;
/** Call controls were in the page since the last meeting end. */
let callSeen = false;
let callGoneSince = 0;
let captionsOffSince = 0;
let captionsOffShown = false;
let captionsOffDismissed = false;
let turningOn = false;
/** The end of this recording was handled. New lines set it back. */
let endHandled = false;
/** Lines below this id were recorded before this copy started. They do not start alerts. */
let alertFloor = 0;
const alerted = new Map<number, Set<string>>();
let matcher: { key: string; match: (text: string) => string[] } | null = null;
const isTop = window === window.top;
const meetingFrame = isTeamsOrigin(location.origin) && Array.from(location.ancestorOrigins).every(isTeamsOrigin);
let recordingRoute = location.href;

// Do not carry a recording across an in-document route change either.
function checkRoute(): void {
  if (recordingRoute === location.href) return;
  recordingRoute = location.href;
  abort?.abort();
  recorder.clear();
  restoredRecording = false;
  previousRecording = null;
  participants = []; shots = []; savedRecap = null; pushed = null; networkRows = null; panel = null;
  endHandled = false; captionsAbsentSince = 0; captionsLive = false; callSeen = false; alerted.clear();
  lastReport = '';
  widget?.hide();
}
(window as Window & { navigation?: EventTarget }).navigation?.addEventListener('currententrychange', checkRoute);

function frameState(): FrameState {
  return {
    found: panel !== null,
    adapter: panel?.adapter.id ?? null,
    network: networkCaptureOn(settings, policy) && networkRows !== null,
    captions: captionCaptureOn(settings, policy) ? recorder.count : 0,
  };
}

function ensureWidget(): Widget {
  if (!widget) {
    widget = new Widget(
      {
        onCopy: () => void runQuick('copy'),
        onDownload: () => void runQuick('download'),
        onPreview: () => {
          // sidePanel.open needs the user gesture, so this message goes first.
          void send({ type: 'open-panel' });
          void capture().catch((error: unknown) => widget?.setStatus(messageOf(error), 'error'));
        },
        onCancel: () => abort?.abort(),
        onCaptionsPause: () => {
          recorder.setPaused(!recorder.isPaused);
          scanCaptions();
          saveCaptionsNow();
          report();
        },
        onCaptionsClear: () => {
          // The page can clear its live buffer, never a saved meeting or image.
          checkRoute();
          clearTimeout(librarySaveTimer);
          librarySaveTimer = undefined;
          recorder.clear();
          restoredRecording = false;
          participants = [];
          shots = [];
          clearTimeout(captionSaveTimer);
          captionSaveTimer = undefined;
          void send({ type: 'captions-clear' });
          widget?.setStatus('Live captions cleared. To delete a saved meeting, use Saved meetings in the side panel.');
          report();
        },
        onScreenshot: () => {
          // Through the worker: the share can be in another frame of the tab.
          void send<ScreenshotResponse>({ type: 'screenshot' }).then((response) => {
            if (response && !response.ok) widget?.setStatus(response.error ?? 'No screenshot.', 'error');
          });
        },
        onNewMeeting: () => {
          void send<NewMeetingResponse>({ type: 'new-meeting' }).then((response) => {
            if (response) widget?.setStatus(newMeetingText(response), 'good');
          });
        },
        onPreviousDownload: () => {
          const snapshot = previousRecording;
          if (snapshot) reviewRecording(captionModel(snapshot));
        },
        onPreviousDelete: () => {
          checkRoute();
          previousRecording = null;
          void send({ type: 'captions-save', snapshot: null, previous: true });
          widget?.setStatus('Earlier tab copy cleared. Saved meetings can only be deleted in the side panel.');
          report();
        },
        onTurnOnCaptions: () => void captionsOn(),
        onDismissCaptionsOff: () => {
          captionsOffDismissed = true;
          captionsOffShown = false;
          report();
        },
      },
      !policy.clipboardDisabled,
    );
  }
  return widget;
}

function report(): void {
  const state = frameState();
  const text = JSON.stringify(state);
  if (text !== lastReport) {
    lastReport = text;
    void send({ type: 'panel-state', state });
  }
  const captionsOn = captionCaptureOn(settings, policy);
  const visible =
    (state.found || (captionsOn && (state.captions > 0 || captionsLive || previousRecording !== null || captionsOffShown))) &&
    meetingFrame && settings.showWidget &&
    !policy.exportDisabled;
  if (visible) {
    const current = ensureWidget();
    current.lockCopy(policy.clipboardDisabled);
    current.setCaptions(captionsOn ? recorder.count : 0, recorder.isPaused, captionsOn && captionsLive, participants.length, shots.length);
    current.setPrevious(captionsOn && previousRecording ? previousRecording.lines.length : 0);
    current.setCaptionsOff(captionsOn && captionsOffShown, turningOn);
    current.show();
  } else {
    widget?.hide();
  }
}

function panelIsLive(found: FoundPanel): boolean {
  return found.root.isConnected && found.root.getClientRects().length > 0;
}

function detect(): void {
  if (abort) return;
  lastDetect = Date.now();
  if (!panel || !panelIsLive(panel)) {
    panel = findPanel(document, settings.customSelectors);
  }
  report();
}

function scheduleDetect(): void {
  if (detectTimer !== undefined) return;
  const wait = Math.max(400, DETECT_MIN_INTERVAL_MS - (Date.now() - lastDetect));
  detectTimer = setTimeout(() => {
    detectTimer = undefined;
    detect();
  }, wait);
}

/** Reads the live captions. A mutation in the page calls it, at most one time in each interval. */
function scanCaptions(): void {
  checkRoute();
  if (!meetingFrame) return;
  lastCaptionScan = Date.now();
  if (!captionCaptureOn(settings, policy)) return;
  const live = CaptionRecorder.present(document);
  if (!live) {
    if (captionsLive) captionsAbsentSince = Date.now();
  } else if (!captionsLive && endHandled && recorder.count > 0) {
    // The meeting of this recording ended: these captions are the next meeting.
    startNewMeeting();
  } else if (!captionsLive && captionsAbsentSince > 0 && Date.now() - captionsAbsentSince > NEW_MEETING_GAP_MS) {
    startNewMeeting();
  }
  // The call controls are there while captions show. The timer can miss a short call.
  if (isTop && live && !callSeen && inCall(document)) {
    callSeen = true;
    callGoneSince = 0;
  }
  const changed = live && recorder.scan(document);
  if (changed && recorder.count > 0 && !recorder.meetingTitle) recorder.setTitle(readMeetingMeta(document).title);
  if (changed || live !== captionsLive) {
    captionsLive = live;
    report();
  }
  if (changed) {
    endHandled = false;
    scheduleCaptionSave();
    scheduleLibrarySave();
    scheduleLivePush();
    checkKeywords();
  }
}

/**
 * Keeps the recording in the library, so it outlives the browser session. A
 * save after the end (the tab closes) keeps the meeting marked as ended.
 */
async function saveToLibrary(ended = endHandled): Promise<boolean> {
  clearTimeout(librarySaveTimer);
  librarySaveTimer = undefined;
  if (recorder.count === 0 || !libraryOn(settings, policy) || !contextValid()) return false;
  const response = await send<{ok: boolean; error?: string}>({ type: 'library-save', model: captionModel(), ended });
  if (!response?.ok) widget?.setStatus(response?.error || 'Meeting not saved. Export the tab copy before closing.', 'error');
  return response?.ok === true;
}

function scheduleLibrarySave(): void {
  if (librarySaveTimer !== undefined || !libraryOn(settings, policy)) return;
  librarySaveTimer = setTimeout(() => saveToLibrary(), LIBRARY_SAVE_INTERVAL_MS);
}

/** A desktop alert and a widget message when a new line has a keyword. */
function checkKeywords(): void {
  const keywords = settings.alertKeywords;
  if (keywords.length === 0) return;
  const key = JSON.stringify(keywords);
  if (matcher?.key !== key) matcher = { key, match: keywordMatcher(keywords) };
  for (const line of recorder.recentLines(KEYWORD_LOOKBACK_LINES)) {
    if (line.early || line.id < alertFloor) continue;
    const done = alerted.get(line.id) ?? new Set<string>();
    const found = matcher.match(line.text).filter((keyword) => !done.has(keyword.toLowerCase()));
    if (found.length === 0) continue;
    for (const keyword of found) done.add(keyword.toLowerCase());
    alerted.set(line.id, done);
    const speaker = line.speaker || 'Someone';
    void send({ type: 'keyword-alert', keywords: found, speaker, text: line.text, title: recorder.meetingTitle });
    widget?.setStatus(`Alert: ${speaker} said "${found.join('", "')}".`, 'good');
  }
  if (alerted.size > 500) {
    for (const id of [...alerted.keys()].slice(0, alerted.size - 500)) alerted.delete(id);
  }
}

/** The call state, the captions-off warning, and the end of the meeting. Top frame only. */
function checkMeeting(): void {
  if (!contextValid()) {
    shutDown();
    return;
  }
  const now = Date.now();
  const calling = inCall(document);
  if (calling) {
    callSeen = true;
    callGoneSince = 0;
  } else if (callSeen && callGoneSince === 0) {
    callGoneSince = now;
  }

  const captionsOnNow = captionCaptureOn(settings, policy);
  // A caption area that the recorder cannot read is not "captions off".
  if (calling && !captionsLive && captionsOnNow && !captionAreaPresent(document)) {
    if (captionsOffSince === 0) captionsOffSince = now;
  } else {
    captionsOffSince = 0;
  }
  const warn =
    settings.warnCaptionsOff && !captionsOffDismissed && captionsOffSince > 0 && now - captionsOffSince >= CAPTIONS_OFF_GRACE_MS;
  if (warn !== captionsOffShown) {
    captionsOffShown = warn;
    report();
  }

  const callEnded = callSeen && callGoneSince > 0 && now - callGoneSince >= CALL_END_GRACE_MS;
  const captionsGone = !callSeen && !captionsLive && captionsAbsentSince > 0 && now - captionsAbsentSince >= NO_CALL_END_MS;
  if (callEnded) {
    callSeen = false;
    callGoneSince = 0;
    captionsOffDismissed = false;
  }
  if ((callEnded || captionsGone) && !endHandled && recorder.count > 0 && !captionsLive) meetingEnded();
}

/** The meeting is over: save the recording, and download it when the user asked for that. */
function meetingEnded(): void {
  endHandled = true;
  saveCaptionsNow();
  const lines = recorder.count;
  const route = location.href;
  void saveToLibrary(true).then(saved => {
    if (location.href !== route || !endHandled) return;
    if (saved) ensureWidget().setStatus(`The meeting ended. ${lines} caption lines are saved in Saved meetings in the side panel.`, 'good');
    else ensureWidget().setStatus(`The meeting ended. ${lines} caption lines are in this tab only. Export them before leaving.`, 'error');
  });
  report();
  if (!restoredRecording && settings.downloadOnEnd && !policy.exportDisabled) {
    if (settings.noticeAccepted) {
      const model = captionModel();
      void runQuick('download', () => model);
    } else {
      widget?.setStatus('The meeting ended. Select Download one time to accept the notice; later meetings download by themselves.');
    }
  }
}

async function captionsOn(): Promise<void> {
  if (turningOn) return;
  turningOn = true;
  report();
  let ok = false;
  try {
    ok = await turnOnCaptions(document);
  } finally {
    turningOn = false;
  }
  scanCaptions();
  if (ok) {
    captionsOffShown = false;
    captionsOffSince = 0;
    widget?.setStatus('Live captions are on. The recording started.', 'good');
  } else {
    widget?.setStatus('Teams did not turn on the captions. In the meeting, select More > Language and speech > Show live captions.', 'error');
  }
  report();
}

/**
 * Captions came back after a long time with none: a new meeting in the same
 * tab. Its lines must not go into the file of the earlier meeting, so the
 * earlier lines become the "earlier recording" until the user saves or
 * deletes them.
 */
function startNewMeeting(): void {
  captionsAbsentSince = 0;
  if (recorder.count === 0) return;
  if (!endHandled) saveToLibrary(true);
  previousRecording = { ...recorder.snapshot(), participants, screenshots: shots };
  void send({ type: 'captions-save', snapshot: previousRecording, previous: true });
  endHandled = false;
  recorder.clear();
  restoredRecording = false;
  participants = [];
  shots = [];
  lastShotSignature = null;
  recorder.setPaused(false);
  widget?.setStatus('A new meeting started. The earlier recording is kept until you save or delete it.');
}

/**
 * The user selected New meeting: the recording so far ends now, and the next
 * captions start a new one. With Saved meetings on, the recording is saved
 * there; with it off, it becomes the earlier recording, so it can still be
 * downloaded. The captions on the screen now are not recorded again.
 */
async function newMeetingByUser(): Promise<NewMeetingResponse> {
  const lines = recorder.count;
  captionsAbsentSince = 0;
  captionsOffDismissed = false;
  alerted.clear();
  if (lines === 0) return { ok: true, lines: 0, saved: false };
  const route = location.href;
  const backup = { ...recorder.snapshot(), participants, screenshots: shots };
  // Begin the write before the live buffer is cleared, but confirm its outcome.
  const saving = saveToLibrary(true);
  clearTimeout(captionSaveTimer);
  captionSaveTimer = undefined;
  // A meeting that the user ends is a meeting end: the download setting applies.
  if (!restoredRecording && settings.downloadOnEnd && !policy.exportDisabled && settings.noticeAccepted) {
    const model = captionModel();
    void runQuick('download', () => model);
  }
  void send({ type: 'captions-clear' });
  endHandled = false;
  recorder.clear();
  restoredRecording = false;
  participants = [];
  shots = [];
  lastShotSignature = null;
  recorder.setPaused(false);
  const saved = await saving;
  if (!saved && location.href === route) {
    previousRecording = backup;
    void send({ type: 'captions-save', snapshot: backup, previous: true });
  }
  const result = { ok: true, lines, saved };
  widget?.setStatus(newMeetingText(result), 'good');
  report();
  return result;
}

/** The lines that the worker has, by revision: the next push sends only the lines after the ones that did not change. */
let pushed: { rev: number; segments: Segment[] } | null = null;
let pushing = false;

async function pushLive(): Promise<void> {
  const model = captionModel();
  const keep = pushed ? commonPrefix(pushed.segments, model.segments) : 0;
  const base = pushed ? { rev: pushed.rev, keep } : undefined;
  pushing = true;
  try {
    let stored = await send<ModelStored>({ type: 'model-captured', model: base ? tail(model, keep) : model, live: true, ...(base ? { base } : {}) });
    // The worker did not have the revision (it restarted, or a capture came in between): send all of it.
    if (base && stored && !stored.ok) stored = await send<ModelStored>({ type: 'model-captured', model, live: true });
    pushed = stored?.ok && stored.rev !== null ? { rev: stored.rev, segments: model.segments } : null;
  } finally {
    pushing = false;
  }
}

/** Sends the captions to the side panel, which shows them as they arrive. */
function scheduleLivePush(): void {
  if (captionLiveTimer !== undefined) return;
  captionLiveTimer = setTimeout(() => {
    captionLiveTimer = undefined;
    // One push at a time: the next one builds on the revision of this one.
    if (pushing) {
      scheduleLivePush();
      return;
    }
    // A recap panel in this frame is the transcript. Do not replace it.
    if (recorder.count > 0 && (captionsLive || !panel)) void pushLive();
  }, CAPTION_LIVE_INTERVAL_MS);
}

function scheduleCaptionScan(): void {
  if (captionTimer !== undefined) return;
  const wait = Math.max(0, CAPTION_SCAN_INTERVAL_MS - (Date.now() - lastCaptionScan));
  captionTimer = setTimeout(() => {
    captionTimer = undefined;
    scanCaptions();
  }, wait);
}

/** The recording with its end state, so a page load keeps both. */
function currentSnapshot(): CaptionSnapshot {
  return {
    ...recorder.snapshot(),
    ...(participants.length > 0 ? { participants } : {}),
    ...(shots.length > 0 ? { screenshots: shots } : {}),
    ...(endHandled ? { ended: true } : {}),
  };
}

function saveCaptionsNow(): void {
  clearTimeout(captionSaveTimer);
  captionSaveTimer = undefined;
  if (recorder.count > 0 && contextValid()) void send({ type: 'captions-save', snapshot: currentSnapshot() });
}

/** Keeps a copy in the service worker, so a page load in the meeting does not lose the lines. */
function scheduleCaptionSave(): void {
  if (captionSaveTimer !== undefined) return;
  captionSaveTimer = setTimeout(saveCaptionsNow, CAPTION_SAVE_INTERVAL_MS);
}

async function restoreCaptions(adopted: CaptionSnapshot | null): Promise<void> {
  const route = location.href;
  if (!meetingFrame) return;
  if (!captionCaptureOn(settings, policy)) return;
  const stored = await send<{ current: unknown; previous: unknown } | null>({ type: 'captions-load' });
  if (route !== location.href) return;
  if (isCaptionSnapshot(stored?.previous) && stored.previous.lines.length > 0) previousRecording = stored.previous;
  // The copy of this script from before an update has the newest lines.
  const saved = adopted && adopted.lines.length > 0 ? adopted : stored?.current;
  if (!isCaptionSnapshot(saved) || saved.lines.length === 0) return;
  if (Date.now() - saved.updatedAt > CAPTION_RESTORE_MAX_AGE_MS) return;
  recorder.restore(saved);
  restoredRecording = true;
  participants = policy.participantsDisabled ? [] : sanitizeParticipants(saved.participants);
  shots = sanitizeScreenshots(saved.screenshots).map(({ data: _data, ...shot }) => shot);
  endHandled = saved.ended === true;
  // The captions were not on the page since the last change: the gap counts toward a new meeting.
  captionsAbsentSince = saved.updatedAt;
  if (adopted) saveCaptionsNow();
}

function reviewRecording(model: Transcript): void {
  // Never put a restored transcript into page-owned export controls.
  void send({ type: 'open-panel' });
  void send({ type: 'model-captured', model });
  widget?.setStatus('Use Copy or Download in the extension side panel.');
}

/** Restored lines were checked by the copy that recorded them. */
function setAlertFloor(): void {
  alertFloor = recorder.nextLineId;
}

function captionModel(snapshot?: CaptionSnapshot): Transcript {
  let source = recorder;
  if (snapshot) {
    source = new CaptionRecorder();
    source.restore(snapshot);
  }
  const start = source.startTime;
  const warnings = [CAPTION_WARNING];
  const early = source.earlyCount;
  if (early > 0) {
    warnings.push(`${early} lines were already on the screen when the recording started. They have no time.`);
  }
  if (source.wasPaused) warnings.push('The recording was paused. The lines from the pause are not in the transcript.');
  if (source.hitLimit) warnings.push('The recording reached its line limit. Later lines are not in the transcript.');
  const people = policy.participantsDisabled ? [] : snapshot ? sanitizeParticipants(snapshot.participants) : participants;
  const pictures = policy.screenshotsDisabled ? [] : withOffsets(snapshot ? sanitizeScreenshots(snapshot.screenshots) : shots, start);
  return withParticipants(buildTranscript(source.rows(), {
    meeting: {
      title: source.meetingTitle || readMeetingMeta(document).title,
      start: start > 0 ? localIso(start) : null,
      host: location.host,
    },
    method: 'captions',
    adapter: 'live-captions',
    warnings,
    complete: !source.hitLimit,
    recordingId: shotMeeting(start, snapshot ? sanitizeScreenshots(snapshot.screenshots) : shots),
  }), people, pictures);
}

function withParticipants(model: Transcript, people: Participant[], pictures: Screenshot[] = []): Transcript {
  return {
    ...model,
    ...(people.length > 0 ? { participants: people } : {}),
    ...(pictures.length > 0 ? { screenshots: pictures } : {}),
  };
}

const AUTO_SHOT_TICK_MS = 2000;
/** At most one automatic screenshot in this time. */
const AUTO_SHOT_GAP_MS = 8000;
/** Below this change between two checks, the shared content is still (not in a transition or a scroll). */
const STILL_CHANGE = 0.02;

/** Takes a screenshot of the shared content and stores it with the recording. */
async function takeScreenshot(trigger: 'manual' | 'auto', found: FoundShare | null): Promise<ScreenshotResponse> {
  if (policy.screenshotsDisabled) return { ok: false, error: 'Your organization has disabled screenshots.' };
  if (!found) return { ok: false, error: 'No shared content is on the screen. When someone shares, select Screenshot again.' };
  if (shots.length >= MAX_SCREENSHOTS) return { ok: false, error: `This recording has ${MAX_SCREENSHOTS} screenshots, the most that it keeps.` };
  if (shooting) return { ok: false, error: 'The last screenshot is still being saved.' };
  const frame = grabFrame(found.source);
  if (!frame) return { ok: false, error: 'Teams did not give the picture of this share. Try again in a moment.' };
  shooting = true;
  try {
    const takenAt = Date.now();
    const id = newShotId(takenAt);
    const priorShots = shots;
    const meeting = shotMeeting(recorder.startTime, shots, takenAt)!;
    const saved = await send<{ ok: boolean; receipt?: string }>({ type: 'screenshot-save', id, image: frame.image, takenAt, meeting });
    if (!saved?.ok || !saved.receipt) return { ok: false, error: 'The screenshot was not saved. The browser storage can be full, or your organization disabled screenshots.' };
    if (shots !== priorShots) return { ok: false, error: 'The meeting changed before the screenshot was saved.' };
    shots = [...shots, { id, receipt: saved.receipt, takenAt, offsetMs: null, width: frame.width, height: frame.height, trigger, ...(found.sharer ? { sharer: found.sharer } : {}) }];
    lastShotSignature = frameSignature(found.source);
    if (trigger === 'auto') lastAutoShotAt = takenAt;
    const what = trigger === 'auto' ? 'Automatic screenshot' : 'Screenshot';
    const by = found.sharer ? ` of the content of ${found.sharer}` : '';
    const note = recorder.count > 0 ? '' : ' It goes into the transcript of the caption recording: turn on live captions.';
    widget?.setStatus(`${what} ${shots.length}${by} is saved.${note}`, 'good');
    report();
    if (recorder.count > 0) {
      saveCaptionsNow();
      scheduleLibrarySave();
      scheduleLivePush();
    }
    return { ok: true, count: shots.length };
  } finally {
    shooting = false;
  }
}

/**
 * Automatic screenshots: when someone starts to share, and each time the
 * shared content changes (a new slide, page, or window) and then stays still
 * for one check, so a transition or a scroll is not taken.
 */
function autoScreenshotTick(): void {
  checkRoute();
  if (!meetingFrame) return;
  if (!settings.autoScreenshots || policy.screenshotsDisabled || shooting || document.hidden && !captionsLive) return;
  const found = findShare(document, false);
  if (!found) {
    lastTickSignature = null;
    return;
  }
  const signature = frameSignature(found.source);
  if (!signature || isBlank(signature)) return;
  const still = lastTickSignature !== null && imageDifference(signature, lastTickSignature) < STILL_CHANGE;
  lastTickSignature = signature;
  if (!still) return;
  if (lastShotSignature && imageDifference(signature, lastShotSignature) < AUTO_CHANGE) return;
  if (Date.now() - lastAutoShotAt < AUTO_SHOT_GAP_MS) return;
  void takeScreenshot('auto', found);
}

/**
 * Reads the People panel and the attendance report, at most once each 2
 * seconds while the page changes. The lists are virtual: each read adds the
 * people on the screen, so scrolling the list adds the others.
 */
function scheduleParticipantScan(): void {
  if (participantTimer !== undefined || policy.participantsDisabled) return;
  participantTimer = setTimeout(() => {
    participantTimer = undefined;
    scanParticipants();
  }, PARTICIPANT_SCAN_INTERVAL_MS);
}

function scanParticipants(): void {
  if (!meetingFrame) return;
  if (policy.participantsDisabled) return;
  const read = readParticipants(document);
  if (read.length === 0) return;
  const merged = mergeParticipants(participants, read);
  if (JSON.stringify(merged) === JSON.stringify(participants)) return;
  participants = merged;
  report();
  if (recorder.count > 0) {
    scheduleCaptionSave();
    scheduleLibrarySave();
    scheduleLivePush();
  }
}

// The runtime object of this copy. A later copy can replace the global, so the
// check must not read it again.
const ownRuntime = chrome.runtime;

/** False after the extension is reloaded or updated. The old script must then stop. */
function contextValid(): boolean {
  try {
    return Boolean(ownRuntime?.id);
  } catch {
    return false;
  }
}

let pageObserver: MutationObserver | null = null;

function shutDown(): void {
  pageObserver?.disconnect();
  pageObserver = null;
  clearTimeout(detectTimer);
  clearTimeout(captionTimer);
  clearTimeout(captionSaveTimer);
  clearTimeout(captionLiveTimer);
  clearTimeout(librarySaveTimer);
  clearInterval(meetingTimer);
  widget?.hide();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Captures the transcript and builds the model. */
async function capture(): Promise<Transcript> {
  if (policy.exportDisabled) throw new Error('Your organization has disabled transcript export.');
  if (abort) throw new Error('A capture is in progress.');

  const meta = readMeetingMeta(document);
  const meeting = { title: meta.title, start: meta.start, host: location.host };
  let model: Transcript;

  if (captionCaptureOn(settings, policy)) scanCaptions();
  const hasCaptions = captionCaptureOn(settings, policy) && recorder.count > 0;

  if (hasCaptions && (captionsLive || !panel)) {
    // In a meeting the captions are the transcript. A recap panel wins after the meeting.
    model = captionModel();
  } else if (networkCaptureOn(settings, policy) && networkRows && networkRows.length > 0) {
    model = buildTranscript(networkRows, { meeting, method: 'network', adapter: 'network-observer' });
  } else {
    const found = panel;
    if (!found) throw new Error('No transcript panel is open on this page.');
    abort = new AbortController();
    widget?.setBusy(true);
    let lastSent = 0;
    try {
      const result = await captureRows(found.adapter, found.root, {
        signal: abort.signal,
        onProgress: (progress) => {
          widget?.setProgress(progress.fraction, progress.rows, progress.expected);
          if (Date.now() - lastSent > 250) {
            lastSent = Date.now();
            void send({ type: 'progress', progress });
          }
        },
      });
      const check = checkCompleteness(result);
      model = buildTranscript(result.rows, {
        meeting,
        method: 'dom',
        adapter: found.adapter.id,
        warnings: check.warnings,
        complete: check.complete,
      });
    } finally {
      abort = null;
      widget?.setBusy(false);
    }
  }

  if (model.capture.method !== 'captions' && !policy.participantsDisabled) {
    // A recap: the attendance report (Attendance tab) or a People panel on the page.
    scanParticipants();
    model = withParticipants(model, mergeParticipants(model.participants ?? [], participants));
  }
  const lines = model.segments.length;
  const saving = lines > 0 && await autoSaveRecap(model);
  if (lines === 0) {
    widget?.setStatus('The capture found no transcript lines.', 'error');
  } else if (model.capture.method === 'captions') {
    widget?.setStatus(`Captured ${lines} caption lines.`, 'good');
  } else if (model.capture.complete) {
    widget?.setStatus(saving ? `Captured ${lines} lines and saved.` : `Captured ${lines} lines.`, 'good');
  } else {
    widget?.setStatus(`Captured ${lines} lines. ${model.capture.warnings[0] ?? ''}`, 'error');
  }
  void send({ type: 'model-captured', model });
  return model;
}

/**
 * Keeps a complete recap capture in Saved meetings, as a caption recording is
 * kept. An incomplete capture is not saved: the user can capture again, or
 * select Save to library. True only after the worker confirms persistence.
 */
async function autoSaveRecap(model: Transcript): Promise<boolean> {
  if (!meetingFrame) return false;
  if (model.capture.method !== 'dom' && model.capture.method !== 'network') return false;
  if (!model.capture.complete || !libraryOn(settings, policy)) return false;
  const next: SavedRecap = {
    id: transcriptId(model),
    href: location.href,
    title: model.meeting.title,
    first: model.segments[0]?.text ?? '',
    lines: model.segments.length,
  };
  const replaces = recapToReplace(savedRecap, next);
  const response = await send<{ ok: boolean }>({ type: 'library-save', model, ended: true, ...(replaces ? { replaces } : {}) });
  if (response?.ok && location.href === next.href) savedRecap = next;
  return response?.ok === true;
}

async function confirmNotice(current: Widget): Promise<boolean> {
  if (settings.noticeAccepted) return true;
  const accepted = await current.askNotice(policy.noticeText || DEFAULT_NOTICE);
  if (accepted) settings = await saveSettings({ noticeAccepted: true });
  return accepted;
}

/** Copy or download in the default format, from the widget or the popup. */
async function runQuick(action: QuickAction, source?: () => Transcript): Promise<void> {
  checkRoute();
  if (!meetingFrame) return;
  const route = location.href;
  if (restoredRecording) { reviewRecording(source ? source() : captionModel()); return; }
  const current = ensureWidget();
  current.reveal();
  try {
    if (policy.exportDisabled) throw new Error('Your organization has disabled transcript export.');
    if (action === 'copy' && policy.clipboardDisabled) throw new Error('Your organization has disabled copy.');
    if (!(await confirmNotice(current))) return;

    let format = resolveFormat(settings.defaultFormat, policy);
    if (action === 'copy' && format && getExporter(format).binary) {
      format = allowedFormats(policy).find((id) => !getExporter(id).binary) ?? null;
    }
    if (!format) throw new Error('Your organization permits no export format.');

    const model = source ? source() : await capture();
    if (model.segments.length === 0) return;
    // The bookmarks and notes from the side panel go into the file.
    const annotations = await loadAnnotations(transcriptId(model)).catch(() => undefined);
    const prepared = prepare(model, settings, policy, undefined, annotations);
    // Word and Web page show the screenshots: their images load only for the file.
    const withImages = action === 'download' && imageFormat(format) ? await withShotImages(prepared.transcript) : prepared.transcript;
    if (route !== location.href) return;
    const rendered = renderExport(withImages, format, settings);
    const omitted = settings.screenshots && (withImages.screenshots?.length ?? 0) < (prepared.transcript.screenshots?.length ?? 0);
    const suffix = (model.capture.complete ? '' : ' The transcript is not complete.') + (omitted ? ' ' + SHOT_NOTICE : '');
    const label = getExporter(format).label;

    if (action === 'download') {
      downloadRendered(rendered);
      current.setStatus(`Saved ${rendered.filename}.${suffix}`, model.capture.complete ? 'good' : 'error');
      return;
    }

    const text = rendered.data as string;
    const done = (ok: boolean): void => {
      if (ok) current.setStatus(`Copied ${model.segments.length} lines as ${label}.${suffix}`, model.capture.complete ? 'good' : 'error');
    };
    if (await copyText(text)) {
      done(true);
    } else {
      current.setStatus('The transcript is ready. Select "Copy now".');
      current.offerRetry(() => void copyText(text).then((ok) => (ok ? done(true) : current.setStatus('The browser refused the copy. Use Download.', 'error'))));
    }
  } catch (error) {
    current.setStatus(messageOf(error), 'error');
  }
}

function onPageMessage(event: MessageEvent): void {
  if (event.source !== window || event.origin !== location.origin) return;
  const data = event.data as { source?: unknown; type?: unknown; body?: unknown } | null;
  if (!data || data.source !== 'recap-export' || data.type !== 'transcript-payload') return;
  if (!networkCaptureOn(settings, policy) || typeof data.body !== 'string') return;
  const rows = parseTranscriptPayload(data.body);
  if (rows) {
    networkRows = rows;
    report();
  }
}

/** Asks the network observer for a payload that the page loaded before this script started. */
function requestPayload(): void {
  if (!networkCaptureOn(settings, policy)) return;
  try {
    window.postMessage({ source: 'recap-export', type: 'payload-request' }, location.origin);
  } catch {
    // A frame with an opaque origin. The observer does not run there.
  }
}

function onRequest(
  message: ContentRequest,
  _sender: chrome.runtime.MessageSender,
  respond: (response: CaptureResponse | NewMeetingResponse | ScreenshotResponse | { ok: boolean }) => void,
): boolean {
  checkRoute();
  // Optional embedded recaps support read-on-request, not automatic recording or page controls.
  if (!meetingFrame && !['rx-capture', 'rx-cancel'].includes(message.type)) return false;
  if (message.type === 'rx-cancel') {
    abort?.abort();
    return false;
  }
  if (message.type === 'rx-screenshot') {
    // Only a frame that shows shared content answers.
    const found = findShare(document, true);
    if (!found) return false;
    void takeScreenshot('manual', found).then(respond);
    return true;
  }
  if (message.type === 'rx-new-meeting') {
    // Each frame ends its own recording. Only a frame that had lines answers, so the answer has them.
    if (recorder.count === 0) return false;
    void newMeetingByUser().then(respond);
    return true;
  }

  const state = frameState();
  let ready = state.found || state.network || state.captions > 0;
  if (!ready && message.type === 'rx-capture' && message.force) {
    // The user asked for a search that does not need a "transcript" marker in the page.
    panel = findPanel(document, settings.customSelectors, true);
    ready = panel !== null;
    if (ready) report();
  }
  // A frame with no transcript does not answer. A different frame can have it.
  if (!ready) return false;

  if (message.type === 'rx-quick') {
    void runQuick(message.action);
    respond({ ok: true });
    return false;
  }
  if (message.type === 'rx-capture') {
    capture().then(
      (model) => respond({ ok: true, model }),
      (error: unknown) => respond({ ok: false, error: messageOf(error) }),
    );
    return true;
  }
  return false;
}

async function init(adopted: CaptionSnapshot | null): Promise<void> {
  [settings, policy] = await Promise.all([loadSettings(), loadPolicy()]);
  onStoreChanged(() => {
    void Promise.all([loadSettings(), loadPolicy()]).then(([nextSettings, nextPolicy]) => {
      const selectorsChanged = JSON.stringify(nextSettings.customSelectors) !== JSON.stringify(settings.customSelectors);
      settings = nextSettings;
      policy = nextPolicy;
      if (selectorsChanged) panel = null;
      detect();
    });
  });
  window.addEventListener('message', onPageMessage);
  requestPayload();
  chrome.runtime.onMessage.addListener(onRequest);
  // The saved captions load before the recorder starts, so the new lines come after them.
  // Only the same browser document and route can restore a session copy.
  await restoreCaptions(adopted);
  setAlertFloor();
  // The last lines before the page closes or loads again.
  window.addEventListener('pagehide', () => {
    saveCaptionsNow();
    saveToLibrary();
  });
  if (isTop && meetingFrame) meetingTimer = setInterval(checkMeeting, MEETING_CHECK_INTERVAL_MS);
  setInterval(autoScreenshotTick, AUTO_SHOT_TICK_MS);
  pageObserver = new MutationObserver((records) => {
    if (!contextValid()) {
      shutDown();
      return;
    }
    // Caption text changes in place, so the recorder also needs text changes.
    scheduleCaptionScan();
    scheduleParticipantScan();
    if (records.some((record) => record.type === 'childList')) scheduleDetect();
  });
  pageObserver.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  detect();
  scanCaptions();
}

// One page can get the script from the manifest, from a dynamic registration,
// and from the worker after an install. Copies of one extension load share one
// isolated world, so a global flag stops the second copy. A copy from before a
// reload or an update has a dead context, so the flag holds a liveness check.
// The flag also gives the recorded captions to the next copy: an update
// clears the session storage, and the old copy can still read its own memory.
interface LoadedFlag {
  alive(): boolean;
  route?: string;
  captions?(): CaptionSnapshot | null;
}
const scope = globalThis as unknown as { recapExportLoaded?: boolean | LoadedFlag };
const previous = scope.recapExportLoaded;
const previousFlag = typeof previous === 'object' && previous !== null ? previous : null;
// Version 0.1.0 set the flag to true. Its copy cannot be checked, and it is dead after an update.
const previousAlive = previousFlag ? previousFlag.alive() : false;
if (!previousAlive) {
  let adopted: CaptionSnapshot | null = null;
  try {
    const candidate = previousFlag?.route === location.href ? previousFlag?.captions?.() ?? null : null;
    adopted = isCaptionSnapshot(candidate) ? candidate : null;
  } catch {
    adopted = null;
  }
  const flag: LoadedFlag = { get route() { return recordingRoute; }, alive: contextValid, captions: () => (recorder.count > 0 ? currentSnapshot() : null) };
  scope.recapExportLoaded = flag;
  // A widget that a dead copy left on the page.
  for (const stale of document.querySelectorAll('[data-recap-export="widget"]')) stale.remove();
  init(adopted).catch((error: unknown) => {
    // A copy that did not start must not stop the next copy.
    if (scope.recapExportLoaded === flag) scope.recapExportLoaded = undefined;
    console.warn('Recap Export: the content script did not start', error);
  });
}
