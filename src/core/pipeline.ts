// The export pipeline: filter, aliases, redaction, then render.

import { getExporter, type ExportOptions, type FormatId } from './exporters';
import type { Transcript } from './model';
import { withAnnotations, type Annotations } from './library';
import { isoClock, isoDate } from './time';
import type { Policy, Settings } from './settings';
import { applyAliases, applyRedaction, filterTranscript, NO_FILTER, type ViewFilter } from './transforms';

export interface Prepared {
  transcript: Transcript;
  redactions: number;
  invalidPatterns: string[];
}

export function redactionRules(settings: Settings, policy: Policy) {
  return {
    email: settings.redactEmail || policy.forceRedaction,
    phone: settings.redactPhone || policy.forceRedaction,
    custom: [...policy.redactionPatterns, ...settings.redactCustom],
  };
}

/** Applies the filter, the speaker aliases, and the redaction rules. */
export function prepare(
  model: Transcript,
  settings: Settings,
  policy: Policy,
  filter: ViewFilter = NO_FILTER,
  annotations?: Annotations,
): Prepared {
  let transcript = filterTranscript(model, filter);
  transcript = applyAliases(transcript, settings.aliases, settings.anonymize);
  // After the aliases, so the names match; before the redaction, so it covers the notes.
  if (annotations) transcript = withAnnotations(transcript, annotations, filter);
  // The meeting notes are free text that names people: Hide speaker names cannot rename them all, so they stay out.
  if (settings.anonymize) delete transcript.meetingNotes;
  const result = applyRedaction(transcript, redactionRules(settings, policy));
  if (policy.participantsDisabled) delete result.transcript.participants;
  if (policy.screenshotsDisabled) delete result.transcript.screenshots;
  else if (result.transcript.screenshots) {
    // Inline bytes in historical records are not evidence of a local capture.
    result.transcript.screenshots = result.transcript.screenshots.map(({ data: _inline, ...ref }) => ref);
  }
  return { transcript: result.transcript, redactions: result.count, invalidPatterns: result.invalid };
}

export function exportOptions(settings: Settings): ExportOptions {
  return {
    timestamps: settings.timestamps,
    header: settings.header,
    participants: settings.participants,
    merge: settings.merge,
    chunkTokens: settings.chunkTokens,
    chunkOverlapTokens: settings.chunkOverlapTokens,
  };
}

const ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;

/** Builds a safe file name from a template with {title}, {date}, {time}, {format}. */
export function buildFilename(template: string, transcript: Transcript, format: FormatId): string {
  const exporter = getExporter(format);
  const stamp = transcript.meeting.start ?? transcript.capture.capturedAt;
  const date = isoDate(stamp) || 'undated';
  const time = isoClock(stamp);
  const values: Record<string, string> = {
    title: transcript.meeting.title,
    date,
    time,
    format,
  };
  const base = template
    .replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole)
    .replace(ILLEGAL, ' ')
    .replace(/[\s_]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 120);
  return `${base || 'transcript'}.${exporter.extension}`;
}

export interface Rendered {
  format: FormatId;
  data: string | Uint8Array;
  filename: string;
  mime: string;
  binary: boolean;
}

export function renderExport(prepared: Transcript, format: FormatId, settings: Settings): Rendered {
  const exporter = getExporter(format);
  // JSON has no header: the participant option applies to its data.
  const data: Transcript = { ...prepared };
  if (!settings.participants) delete data.participants;
  if (!settings.meetingNotes) delete data.meetingNotes;
  if (!settings.screenshots) delete data.screenshots;
  return {
    format,
    data: exporter.render(data, exportOptions(settings)),
    filename: buildFilename(settings.filenameTemplate, prepared, format),
    mime: exporter.mime,
    binary: exporter.binary,
  };
}
