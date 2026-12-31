import {
  formatShort,
  sanitizeMeetingNotes,
  sanitizeQuestions,
  speakerName
} from "./chunk-QDUBCDHK.js";

// src/core/library.ts
function shotsInUse(entries) {
  const used = /* @__PURE__ */ new Set();
  const unknown = [];
  for (const entry of entries) {
    if (Array.isArray(entry.shots)) for (const id of entry.shots) used.add(id);
    else unknown.push(entry.id);
  }
  return { used, unknown };
}
var PROJECTS_KEY = "library:projects";
var chatKey = (id) => `chat:${id}`;
var MAX_PROJECTS = 200;
var MAX_PROJECT_CONTEXT = 4e3;
function sanitizeProjects(value) {
  if (!Array.isArray(value)) return [];
  const seen = /* @__PURE__ */ new Set();
  const projects = [];
  for (const item of value.slice(0, MAX_PROJECTS)) {
    if (typeof item !== "object" || item === null) continue;
    const record = item;
    if (typeof record.id !== "string" || !record.id || seen.has(record.id)) continue;
    const name = typeof record.name === "string" ? record.name.trim().slice(0, 100) : "";
    if (!name) continue;
    seen.add(record.id);
    projects.push({
      id: record.id,
      name,
      context: typeof record.context === "string" ? record.context.slice(0, MAX_PROJECT_CONTEXT) : "",
      createdAt: typeof record.createdAt === "number" ? record.createdAt : 0,
      ...Array.isArray(record.questions) ? { questions: sanitizeQuestions(record.questions) } : {}
    });
  }
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}
function projectForSave(existing, activeProjectId, projects) {
  if (existing) return existing.projectId ?? null;
  return projects.some((project) => project.id === activeProjectId) ? activeProjectId : null;
}
function entriesOf(entries, filter) {
  if (filter === "all") return entries;
  if (filter === "none") return entries.filter((entry) => !entry.projectId);
  return entries.filter((entry) => entry.projectId === filter);
}
var LIBRARY_INDEX_KEY = "library:index";
var libraryItemKey = (id) => `library:t:${id}`;
var annotationsKey = (id) => `notes:${id}`;
var MAX_NOTE_LENGTH = 2e3;
var MAX_NOTES = 500;
var MAX_MARKS = 5e3;
var DAY_MS = 864e5;
function hash(text) {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return (value >>> 0).toString(36);
}
function transcriptId(transcript) {
  if (transcript.capture.recordingId) return transcript.capture.recordingId;
  const { segments, speakers, meeting } = transcript;
  const sample = [
    meeting.title,
    meeting.start ?? "",
    segments.length,
    speakers.map((speaker) => speaker.name).join(","),
    ...segments.slice(0, 3).map((segment) => segment.text),
    ...segments.slice(-3).map((segment) => `${segment.startMs ?? ""}:${segment.text}`)
  ].join("|");
  return `${transcript.capture.method}-${hash(sample)}`;
}
function segmentKey(segment) {
  return segment.key ?? `i${segment.i}`;
}
function isAnnotations(value) {
  if (typeof value !== "object" || value === null) return false;
  const record = value;
  return typeof record.marks === "object" && record.marks !== null && Array.isArray(record.notes);
}
function sanitizeAnnotations(value) {
  if (!isAnnotations(value)) return { marks: {}, notes: [] };
  const marks = {};
  for (const [key, kind] of Object.entries(value.marks).slice(0, MAX_MARKS)) {
    if (kind === "important" || kind === "action") marks[key] = kind;
  }
  const notes = [];
  for (const note of value.notes.slice(0, MAX_NOTES)) {
    if (typeof note !== "object" || note === null) continue;
    const record = note;
    if (typeof record.id !== "string" || typeof record.text !== "string" || !record.text.trim()) continue;
    const atMs = typeof record.atMs === "number" && Number.isFinite(record.atMs) ? record.atMs : null;
    notes.push({ id: record.id, atMs, text: record.text.slice(0, MAX_NOTE_LENGTH) });
  }
  const summary = sanitizeMeetingNotes(value.summary);
  return summary ? { marks, notes, summary } : { marks, notes };
}
function hasAnnotations(annotations) {
  return annotations.notes.length > 0 || Object.keys(annotations.marks).length > 0 || annotations.summary !== void 0;
}
function stamp(ms) {
  return ms === null ? "" : `[${formatShort(ms)}] `;
}
function withAnnotations(transcript, annotations, range = { fromMs: null, toMs: null }) {
  if (!hasAnnotations(annotations)) return transcript;
  const notes = [];
  const tasks = [];
  for (const segment of transcript.segments) {
    const kind = annotations.marks[segmentKey(segment)];
    if (!kind) continue;
    const text = `${stamp(segment.startMs)}${speakerName(transcript, segment.speaker)}: ${segment.text}`;
    const item = { at: segment.startMs ?? -1, order: segment.i, text };
    (kind === "action" ? tasks : notes).push(item);
  }
  for (const note of annotations.notes) {
    if (note.atMs !== null && (range.fromMs !== null && note.atMs < range.fromMs || range.toMs !== null && note.atMs > range.toMs)) continue;
    notes.push({ at: note.atMs ?? Number.MAX_SAFE_INTEGER, order: Number.MAX_SAFE_INTEGER, text: `${stamp(note.atMs)}Note: ${note.text}` });
  }
  const sorted = (items) => items.sort((a, b) => a.at - b.at || a.order - b.order).map((item) => item.text);
  return {
    ...transcript,
    notes: [...transcript.notes, ...sorted(notes)],
    tasks: [...transcript.tasks, ...sorted(tasks)],
    ...annotations.summary ? { meetingNotes: annotations.summary.text } : {}
  };
}
function entryFor(transcript, savedAt, ended, projectId = null) {
  return {
    projectId,
    id: transcriptId(transcript),
    title: transcript.meeting.title,
    start: transcript.meeting.start,
    savedAt,
    lines: transcript.segments.length,
    speakers: transcript.speakers.length,
    durationSec: transcript.meeting.durationSec,
    method: transcript.capture.method,
    ended,
    shots: (transcript.screenshots ?? []).map((shot) => shot.id)
  };
}
function retentionDays(settingDays, policyMaxDays) {
  if (policyMaxDays <= 0) return settingDays;
  return settingDays <= 0 ? policyMaxDays : Math.min(settingDays, policyMaxDays);
}
function expiredIds(entries, days, now) {
  if (days <= 0) return [];
  const limit = now - days * DAY_MS;
  return entries.filter((entry) => entry.savedAt < limit).map((entry) => entry.id);
}
function isLibraryEntry(value) {
  if (typeof value !== "object" || value === null) return false;
  const record = value;
  return typeof record.id === "string" && typeof record.title === "string" && typeof record.savedAt === "number";
}
function escape(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function keywordMatcher(keywords) {
  const seen = /* @__PURE__ */ new Set();
  const list = keywords.map((keyword) => keyword.trim()).filter((keyword) => {
    const lower = keyword.toLowerCase();
    if (!keyword || seen.has(lower)) return false;
    seen.add(lower);
    return true;
  });
  const patterns = list.map((keyword) => ({
    keyword,
    pattern: new RegExp(`(?:^|[^\\p{L}\\p{N}])${escape(keyword).replace(/\s+/g, "\\s+")}(?=$|[^\\p{L}\\p{N}])`, "iu")
  }));
  return (text) => patterns.filter(({ pattern }) => pattern.test(text)).map(({ keyword }) => keyword);
}

export {
  shotsInUse,
  PROJECTS_KEY,
  chatKey,
  MAX_PROJECT_CONTEXT,
  sanitizeProjects,
  projectForSave,
  entriesOf,
  LIBRARY_INDEX_KEY,
  libraryItemKey,
  annotationsKey,
  MAX_NOTES,
  transcriptId,
  segmentKey,
  sanitizeAnnotations,
  hasAnnotations,
  withAnnotations,
  entryFor,
  retentionDays,
  expiredIds,
  isLibraryEntry,
  keywordMatcher
};
