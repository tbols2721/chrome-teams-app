// Settings (the user sets them) and policy (the tenant admin sets it).
// The values are checked each time, because storage can hold old or invalid data.

import { notesTemplate } from './notes';
import { FORMAT_IDS, isFormatId, type FormatId } from './exporters';
import { AI_PROVIDERS, isModelId, PROVIDERS, type AiProvider } from './models';
import { sanitizeQuestions, type CustomQuestion } from './questions';

export interface CustomSelectors {
  row: string;
  speaker: string;
  timestamp: string;
  text: string;
  scroller: string;
}

export interface Settings {
  defaultFormat: FormatId;
  timestamps: boolean;
  header: boolean;
  /** The participant list at the top of an export (with the header). */
  participants: boolean;
  /** The meeting notes of Ask AI at the top of the exports. */
  meetingNotes: boolean;
  /** The last template of the meeting notes. */
  notesTemplate: string;
  /** Screenshots of shared content in the exports (images in Word and Web page). */
  screenshots: boolean;
  /** Takes a screenshot when someone starts to share, and each time the shared content changes. */
  autoScreenshots: boolean;
  merge: boolean;
  filenameTemplate: string;
  chunkTokens: number;
  chunkOverlapTokens: number;
  redactEmail: boolean;
  redactPhone: boolean;
  redactCustom: string[];
  aliases: Record<string, string>;
  anonymize: boolean;
  /** Experimental. Reads the transcript payload that the page loads. */
  networkCapture: boolean;
  /** Advanced. Replaces the built-in adapters when Teams changes its page. */
  customSelectors: CustomSelectors | null;
  noticeAccepted: boolean;
  showWidget: boolean;
  /** Records the live captions of a meeting while captions are on. */
  captureCaptions: boolean;
  /** Keeps each caption recording on this computer, in the library of the side panel. */
  saveToLibrary: boolean;
  /** The library deletes a meeting this many days after its last save. 0 keeps it. */
  libraryDays: number;
  /** Downloads the transcript in the default format when a meeting ends. */
  downloadOnEnd: boolean;
  /** Shows a warning in a meeting when the live captions are off. */
  warnCaptionsOff: boolean;
  /** Words and names that start an alert when someone says them. */
  alertKeywords: string[];
  /** New saved meetings go to this project. Empty: no project. */
  activeProjectId: string;
  /** Ask Claude: sends the meeting text to the Claude API with the user's own key. Off until the user turns it on. */
  aiEnabled: boolean;
  /** Which API answers: Claude (Anthropic) or ChatGPT (OpenAI). */
  aiProvider: AiProvider;
  /** The Claude model. */
  aiModel: string;
  /** The OpenAI model. */
  openaiModel: string;
  aiEffort: AiEffort;
  /** The user's own quick questions for all meetings (Ask AI). */
  quickQuestions: CustomQuestion[];
  /** Claude can search the web for "research", "verify", and "cite". */
  aiWebSearch: boolean;
  /** The user accepted the notice that the meeting text goes to Anthropic. */
  aiNoticeAccepted: boolean;
  /** Keeps the API key after the browser closes. Off: the key is in session storage only. */
  aiRememberKey: boolean;
}

export const AI_EFFORTS = ['low', 'medium', 'high'] as const;
export type AiEffort = (typeof AI_EFFORTS)[number];

export const DEFAULT_SETTINGS: Settings = {
  defaultFormat: 'md',
  timestamps: true,
  header: true,
  participants: true,
  meetingNotes: true,
  notesTemplate: 'standard',
  screenshots: true,
  autoScreenshots: false,
  merge: true,
  filenameTemplate: '{title}_{date}',
  chunkTokens: 6000,
  chunkOverlapTokens: 200,
  redactEmail: false,
  redactPhone: false,
  redactCustom: [],
  aliases: {},
  anonymize: false,
  networkCapture: false,
  customSelectors: null,
  noticeAccepted: false,
  showWidget: true,
  captureCaptions: true,
  saveToLibrary: true,
  libraryDays: 30,
  downloadOnEnd: false,
  warnCaptionsOff: true,
  alertKeywords: [],
  activeProjectId: '',
  aiEnabled: false,
  aiProvider: 'anthropic',
  aiModel: PROVIDERS.anthropic.defaultModel,
  openaiModel: PROVIDERS.openai.defaultModel,
  aiEffort: 'low',
  quickQuestions: [],
  aiWebSearch: true,
  aiNoticeAccepted: false,
  aiRememberKey: true,
};

export interface Policy {
  exportDisabled: boolean;
  clipboardDisabled: boolean;
  /** Null permits all formats. */
  allowedFormats: FormatId[] | null;
  forceRedaction: boolean;
  redactionPatterns: string[];
  networkCaptureDisabled: boolean;
  captionCaptureDisabled: boolean;
  /** Stops the library: no meeting is kept on the computer after the browser closes. */
  libraryDisabled: boolean;
  /** The longest time in days that the library keeps a meeting. 0 sets no limit. */
  libraryMaxDays: number;
  /** The user cannot send meeting text to the Claude API. */
  aiDisabled: boolean;
  /** Claude cannot search the web. */
  aiWebSearchDisabled: boolean;
  /** The extension does not read the People panel or the attendance report, and exports no participant list. */
  participantsDisabled: boolean;
  /** The extension takes no screenshots of shared content. */
  screenshotsDisabled: boolean;
  /** The providers that the user can select. Empty: all. */
  aiProviders: AiProvider[];
  /** Quick questions of the organization: every user has them, before their own. */
  quickQuestions: CustomQuestion[];
  noticeText: string;
}

export const DEFAULT_POLICY: Policy = {
  exportDisabled: false,
  clipboardDisabled: false,
  allowedFormats: null,
  forceRedaction: false,
  redactionPatterns: [],
  networkCaptureDisabled: false,
  captionCaptureDisabled: false,
  libraryDisabled: false,
  libraryMaxDays: 0,
  aiDisabled: false,
  aiWebSearchDisabled: false,
  participantsDisabled: false,
  screenshotsDisabled: false,
  aiProviders: [],
  quickQuestions: [],
  noticeText: '',
};

export const DEFAULT_NOTICE =
  'This tool saves the transcript outside Microsoft Teams. Your organization can restrict that. ' +
  'Make sure that your organization and the meeting organizer permit the export. ' +
  'A saved file is not protected by retention or data loss prevention rules.';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function int(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function strings(value: unknown, limit = 50): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string' && item.length <= 500).slice(0, limit);
}

function selectors(value: unknown): CustomSelectors | null {
  if (!isRecord(value)) return null;
  const read = (key: string): string => (typeof value[key] === 'string' ? (value[key] as string).trim() : '');
  const result: CustomSelectors = {
    row: read('row'),
    speaker: read('speaker'),
    timestamp: read('timestamp'),
    text: read('text'),
    scroller: read('scroller'),
  };
  return result.row ? result : null;
}

export function sanitizeSettings(raw: unknown): Settings {
  const source = isRecord(raw) ? raw : {};
  const aliases: Record<string, string> = Object.create(null);
  if (isRecord(source.aliases)) {
    for (const [name, alias] of Object.entries(source.aliases)) {
      if (typeof alias === 'string' && alias.trim() && name.length <= 200) aliases[name] = alias.trim().slice(0, 200);
    }
  }
  const template =
    typeof source.filenameTemplate === 'string' && source.filenameTemplate.trim()
      ? source.filenameTemplate.trim().slice(0, 200)
      : DEFAULT_SETTINGS.filenameTemplate;
  return {
    defaultFormat: isFormatId(source.defaultFormat) ? source.defaultFormat : DEFAULT_SETTINGS.defaultFormat,
    timestamps: bool(source.timestamps, DEFAULT_SETTINGS.timestamps),
    header: bool(source.header, DEFAULT_SETTINGS.header),
    participants: bool(source.participants, DEFAULT_SETTINGS.participants),
    meetingNotes: bool(source.meetingNotes, DEFAULT_SETTINGS.meetingNotes),
    notesTemplate: typeof source.notesTemplate === 'string' ? notesTemplate(source.notesTemplate).id : DEFAULT_SETTINGS.notesTemplate,
    screenshots: bool(source.screenshots, DEFAULT_SETTINGS.screenshots),
    autoScreenshots: bool(source.autoScreenshots, DEFAULT_SETTINGS.autoScreenshots),
    merge: bool(source.merge, DEFAULT_SETTINGS.merge),
    filenameTemplate: template,
    chunkTokens: int(source.chunkTokens, DEFAULT_SETTINGS.chunkTokens, 200, 200_000),
    chunkOverlapTokens: int(source.chunkOverlapTokens, DEFAULT_SETTINGS.chunkOverlapTokens, 0, 20_000),
    redactEmail: bool(source.redactEmail, DEFAULT_SETTINGS.redactEmail),
    redactPhone: bool(source.redactPhone, DEFAULT_SETTINGS.redactPhone),
    redactCustom: strings(source.redactCustom),
    aliases,
    anonymize: bool(source.anonymize, DEFAULT_SETTINGS.anonymize),
    networkCapture: bool(source.networkCapture, DEFAULT_SETTINGS.networkCapture),
    customSelectors: selectors(source.customSelectors),
    noticeAccepted: bool(source.noticeAccepted, DEFAULT_SETTINGS.noticeAccepted),
    showWidget: bool(source.showWidget, DEFAULT_SETTINGS.showWidget),
    captureCaptions: bool(source.captureCaptions, DEFAULT_SETTINGS.captureCaptions),
    saveToLibrary: bool(source.saveToLibrary, DEFAULT_SETTINGS.saveToLibrary),
    libraryDays: int(source.libraryDays, DEFAULT_SETTINGS.libraryDays, 0, 3650),
    downloadOnEnd: bool(source.downloadOnEnd, DEFAULT_SETTINGS.downloadOnEnd),
    warnCaptionsOff: bool(source.warnCaptionsOff, DEFAULT_SETTINGS.warnCaptionsOff),
    alertKeywords: strings(source.alertKeywords)
      .map((keyword) => keyword.trim().slice(0, 100))
      .filter((keyword) => keyword.length > 0),
    activeProjectId: typeof source.activeProjectId === 'string' ? source.activeProjectId.slice(0, 100) : '',
    aiEnabled: bool(source.aiEnabled, DEFAULT_SETTINGS.aiEnabled),
    aiProvider: (AI_PROVIDERS as unknown[]).includes(source.aiProvider) ? (source.aiProvider as AiProvider) : DEFAULT_SETTINGS.aiProvider,
    // Any model name: the model list changes when the providers release models.
    aiModel: isModelId(source.aiModel) && source.aiModel.startsWith('claude-') ? source.aiModel : DEFAULT_SETTINGS.aiModel,
    openaiModel: isModelId(source.openaiModel) ? source.openaiModel : DEFAULT_SETTINGS.openaiModel,
    aiEffort: (AI_EFFORTS as readonly unknown[]).includes(source.aiEffort) ? (source.aiEffort as AiEffort) : DEFAULT_SETTINGS.aiEffort,
    quickQuestions: sanitizeQuestions(source.quickQuestions),
    aiWebSearch: bool(source.aiWebSearch, DEFAULT_SETTINGS.aiWebSearch),
    aiNoticeAccepted: bool(source.aiNoticeAccepted, DEFAULT_SETTINGS.aiNoticeAccepted),
    aiRememberKey: bool(source.aiRememberKey, DEFAULT_SETTINGS.aiRememberKey),
  };
}

export function sanitizePolicy(raw: unknown): Policy {
  const source = isRecord(raw) ? raw : {};
  let allowedFormats: FormatId[] | null = null;
  if (Array.isArray(source.allowedFormats)) {
    const valid = source.allowedFormats.filter(isFormatId);
    // A list with no valid format would lock the user out by accident, so it disables export.
    allowedFormats = valid;
  }
  const policy: Policy = {
    exportDisabled: bool(source.exportDisabled, false),
    clipboardDisabled: bool(source.clipboardDisabled, false),
    allowedFormats,
    forceRedaction: bool(source.forceRedaction, false),
    redactionPatterns: strings(source.redactionPatterns),
    networkCaptureDisabled: bool(source.networkCaptureDisabled, false),
    captionCaptureDisabled: bool(source.captionCaptureDisabled, false),
    libraryDisabled: bool(source.libraryDisabled, false),
    libraryMaxDays: int(source.libraryMaxDays, 0, 0, 3650),
    aiDisabled: bool(source.aiDisabled, false),
    aiWebSearchDisabled: bool(source.aiWebSearchDisabled, false),
    participantsDisabled: bool(source.participantsDisabled, false),
    screenshotsDisabled: bool(source.screenshotsDisabled, false),
    aiProviders: Array.isArray(source.aiProviders)
      ? AI_PROVIDERS.filter((provider) => (source.aiProviders as unknown[]).includes(provider))
      : [],
    quickQuestions: sanitizeQuestions(source.quickQuestions),
    noticeText: typeof source.noticeText === 'string' ? source.noticeText.slice(0, 1000) : '',
  };
  if (policy.allowedFormats && policy.allowedFormats.length === 0) policy.exportDisabled = true;
  return policy;
}

export function allowedFormats(policy: Policy): FormatId[] {
  if (policy.exportDisabled) return [];
  return policy.allowedFormats ? [...policy.allowedFormats] : [...FORMAT_IDS];
}

/** The requested format, or the first permitted format when policy blocks it. */
export function resolveFormat(requested: FormatId, policy: Policy): FormatId | null {
  const allowed = allowedFormats(policy);
  if (allowed.includes(requested)) return requested;
  return allowed[0] ?? null;
}

export function networkCaptureOn(settings: Settings, policy: Policy): boolean {
  return settings.networkCapture && !policy.networkCaptureDisabled && !policy.exportDisabled;
}

export function captionCaptureOn(settings: Settings, policy: Policy): boolean {
  return settings.captureCaptions && !policy.captionCaptureDisabled && !policy.exportDisabled;
}

/** The library keeps meetings only when the user wants it and the policy permits it. */
export function libraryOn(settings: Settings, policy: Policy): boolean {
  return settings.saveToLibrary && !policy.libraryDisabled && !policy.exportDisabled;
}

/** Ask Claude is on only when the user turned it on and the policy permits it. */
export function providerAllowed(policy: Policy, provider: AiProvider): boolean {
  return policy.aiProviders.length === 0 || policy.aiProviders.includes(provider);
}

/** Ask AI is on only when the user turned it on, the policy permits it, and permits the provider. */
export function aiOn(settings: Settings, policy: Policy): boolean {
  return settings.aiEnabled && !policy.aiDisabled && !policy.exportDisabled && providerAllowed(policy, settings.aiProvider);
}

/** The model of the selected provider. */
export function aiModelOf(settings: Settings): string {
  return settings.aiProvider === 'openai' ? settings.openaiModel : settings.aiModel;
}

export function aiWebSearchOn(settings: Settings, policy: Policy): boolean {
  return aiOn(settings, policy) && settings.aiWebSearch && !policy.aiWebSearchDisabled;
}
