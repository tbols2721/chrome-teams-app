// Files may carry text, not authority over a saved meeting or local image.
// These limits apply only to files, before anything is rendered or persisted.
import { buildTranscript, SCHEMA_VERSION, type Transcript, type RawRow } from './model';
import { parseStreamJson, parseVtt } from './parsers';
import { MAX_PARTICIPANTS, sanitizeParticipants } from './participants';
import { MAX_FIELD, recordBytes } from './record-limits';
import { MAX_SCREENSHOTS } from './screenshots';

export const IMPORT_BYTES = 2 * 1024 * 1024;
export const IMPORT_ROWS = 5000;
export class ImportFieldLimit extends Error {}
const LINE = MAX_FIELD;
const LABEL = 512;
const LIST = 500;

function reject(): never { throw new Error('The file has invalid fields or exceeds the transcript import limits.'); }
function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) reject();
  return v as Record<string, unknown>;
}
function array(v: unknown, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max) reject();
  return v;
}
function str(v: unknown, max: number): string {
  if (typeof v !== 'string') reject();
  if (v.length > max) throw new ImportFieldLimit(`A text field exceeds its ${max.toLocaleString('en-US')}-character limit. Shorten it and import the file again. Nothing was imported.`);
  return v;
}
function strings(v: unknown, max: number, size: number): string[] {
  return array(v, max).map(item => str(item, size));
}
function unsigned(v: unknown): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) reject();
  return v;
}
const time = (v: unknown): number | null => v === null ? null : unsigned(v);
const localIdentity = () => 'import-' + crypto.randomUUID();

function native(value: Record<string, unknown>): Transcript {
  if (value.schema !== SCHEMA_VERSION) reject();
  const m = object(value.meeting), c = object(value.capture);
  const inputSpeakers = array(value.speakers, MAX_PARTICIPANTS);
  const ids = new Map<string, string>();
  const speakers = inputSpeakers.map((item, n) => {
    const s = object(item), id = str(s.id, LABEL);
    if (!id || ids.has(id)) reject();
    const localId = 's' + (n + 1);
    ids.set(id, localId);
    return { id: localId, name: str(s.name, LABEL) };
  });
  const segments = array(value.segments, IMPORT_ROWS).map((item, i) => {
    const s = object(item);
    unsigned(s.i); // Retain the text in file order, never a caller-supplied index or bookmark key.
    const speaker = ids.get(str(s.speaker, LABEL));
    if (!speaker) reject();
    return { i, key: 'i' + i, speaker, text: str(s.text, LINE), startMs: time(s.startMs), endMs: time(s.endMs),
      ...(s.endEstimated === true ? { endEstimated: true } : {}) };
  });
  const people = array(value.participants ?? [], MAX_PARTICIPANTS);
  for (const person of people) {
    const p = object(person);
    str(p.name, LABEL);
    for (const key of ['email','role','firstJoin','lastLeave','duration']) if (p[key] !== undefined) str(p[key], LABEL);
    if (p.details !== undefined) strings(p.details, 16, LABEL);
  }
  // Old JSON exports contained local screenshot IDs; do not import the references or bytes.
  array(value.screenshots ?? [], MAX_SCREENSHOTS);
  if (typeof c.complete !== 'boolean') reject();
  return {
    schema: SCHEMA_VERSION,
    meeting: { title: str(m.title, LABEL), start: m.start === null ? null : str(m.start, 128),
      durationSec: time(m.durationSec), host: 'file' },
    capture: { method: 'import', adapter: 'recap-json-file', recordingId: localIdentity(),
      capturedAt: new Date().toISOString(), complete: c.complete, warnings: strings(c.warnings, LIST, LINE) },
    segments, speakers, notes: strings(value.notes, LIST, LINE), tasks: strings(value.tasks, LIST, LINE),
    ...(people.length ? { participants: sanitizeParticipants(people) } : {}),
    ...(value.meetingNotes !== undefined ? { meetingNotes: str(value.meetingNotes, LINE) } : {}),
  };
}

function fromRows(rows: RawRow[] | null, name: string, adapter: string): Transcript | null {
  if (!rows?.length) return null;
  array(rows, IMPORT_ROWS);
  const names = new Set<string>();
  for (const [i, r] of rows.entries()) {
    str(r.text, LINE);
    if (r.speaker !== null) names.add(str(r.speaker, LABEL));
    if (names.size > MAX_PARTICIPANTS) reject();
    time(r.startMs ?? null); time(r.endMs ?? null);
    r.key = 'i' + i;
  }
  return buildTranscript(rows, { meeting: { title: str(name, LABEL), host: 'file' }, method: 'import', adapter, recordingId: localIdentity() });
}

/** Importers are intentionally separate from isTranscript, which also reads trusted worker/storage models. */
function parseFile(text: string, name: string): Transcript | null {
  if (text.length > IMPORT_BYTES || new TextEncoder().encode(text).length > IMPORT_BYTES) reject();
  if (/^\uFEFF?WEBVTT/.test(text)) {
    const blocks = text.replace(/\r\n?/g, '\n').split(/\n{2,}/, IMPORT_ROWS + 4);
    if (blocks.length > IMPORT_ROWS + 2 || blocks.some(block => block.length > LINE + 1024)) reject();
    return fromRows(parseVtt(text), name, 'vtt-file');
  }
  const src = object(JSON.parse(text));
  if ('schema' in src) return native(src);
  if ('entries' in src) {
    for (const entry of array(src.entries, IMPORT_ROWS)) {
      const e = object(entry);
      str(e.text, LINE);
      if (e.speakerDisplayName != null) str(e.speakerDisplayName, LABEL);
      for (const v of [e.startOffset, e.endOffset]) if (typeof v === 'string') str(v, 128);
    }
  }
  return fromRows(parseStreamJson(src), name, 'json-file');
}

export function parseTranscriptFile(text: string, name: string): Transcript | null {
  const model = parseFile(text, name);
  if (model && recordBytes(model) === null) reject();
  return model;
}

export async function readTranscriptFile(file: Pick<File, 'size'|'name'|'text'>): Promise<Transcript | null> {
  if (file.size > IMPORT_BYTES) reject();
  return parseTranscriptFile(await file.text(), file.name.replace(/\.[^.]+$/, ''));
}
