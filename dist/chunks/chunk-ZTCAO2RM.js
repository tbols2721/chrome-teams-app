import {
  keepModel
} from "./chunk-TRK4YWUA.js";

// src/core/time.ts
var OFFSET_RE = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,7}))?$/;
var CLOCK_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp])\.?\s?[Mm]\.?$/;
function parseTimestamp(input) {
  const text = input.trim();
  if (text.length === 0 || text.length > 24) return null;
  const clock = CLOCK_RE.exec(text);
  if (clock) {
    let hours2 = Number(clock[1]);
    const minutes2 = Number(clock[2]);
    const seconds2 = clock[3] ? Number(clock[3]) : 0;
    if (hours2 < 1 || hours2 > 12 || minutes2 > 59 || seconds2 > 59) return null;
    const pm = (clock[4] ?? "").toLowerCase() === "p";
    if (hours2 === 12) hours2 = 0;
    if (pm) hours2 += 12;
    return { ms: ((hours2 * 60 + minutes2) * 60 + seconds2) * 1e3, clock: true };
  }
  const offset = OFFSET_RE.exec(text);
  if (!offset) return null;
  const hours = offset[1] ? Number(offset[1]) : 0;
  const minutes = Number(offset[2]);
  const seconds = Number(offset[3]);
  if (seconds > 59) return null;
  if (offset[1] && minutes > 59) return null;
  const fraction = offset[4] ? Number((offset[4] + "000").slice(0, 3)) : 0;
  return { ms: ((hours * 60 + minutes) * 60 + seconds) * 1e3 + fraction, clock: false };
}
function pad(value, width) {
  return String(value).padStart(width, "0");
}
function formatTimecode(ms, separator) {
  const safe = Math.max(0, Math.round(ms));
  const hours = Math.floor(safe / 36e5);
  const minutes = Math.floor(safe % 36e5 / 6e4);
  const seconds = Math.floor(safe % 6e4 / 1e3);
  const millis = safe % 1e3;
  return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}${separator}${pad(millis, 3)}`;
}
function formatShort(ms) {
  if (ms === null) return "";
  const total = Math.max(0, Math.floor(ms / 1e3));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor(total % 3600 / 60);
  const seconds = total % 60;
  if (hours > 0) return `${hours}:${pad(minutes, 2)}:${pad(seconds, 2)}`;
  return `${minutes}:${pad(seconds, 2)}`;
}
function formatDuration(totalSeconds) {
  if (totalSeconds === null || !Number.isFinite(totalSeconds)) return "";
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${pad(minutes % 60, 2)} min`;
}
var OFFSET_ISO_RE = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})[^Z]*[+-]\d{2}:\d{2}$/;
function isoDate(iso) {
  if (!iso) return "";
  const own = OFFSET_ISO_RE.exec(iso);
  if (own) return own[1] ?? "";
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}`;
}
function isoClock(iso) {
  if (!iso) return "";
  const own = OFFSET_ISO_RE.exec(iso);
  if (own) return `${own[2]}${own[3]}`;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return "";
  const date = new Date(time);
  return `${pad(date.getHours(), 2)}${pad(date.getMinutes(), 2)}`;
}

// src/core/model.ts
var SCHEMA_VERSION = 1;
var UNKNOWN_SPEAKER = "Unknown speaker";
var WORD_MS = 400;
var MIN_SEGMENT_MS = 1e3;
var MAX_ESTIMATE_MS = 3e4;
function normalizeText(text) {
  return text.replace(/[\u00a0\s]+/g, " ").trim();
}
function estimateDurationMs(text) {
  const words = text.split(" ").filter((word) => word.length > 0).length;
  return Math.min(MAX_ESTIMATE_MS, Math.max(MIN_SEGMENT_MS, words * WORD_MS));
}
function buildTranscript(rows, input) {
  const speakers = [];
  const speakerIds = /* @__PURE__ */ new Map();
  const segments = [];
  const warnings = [...input.warnings ?? []];
  let lastSpeaker = null;
  let clockBase = null;
  let previousStart = 0;
  let dayOffset = 0;
  for (const row of rows) {
    const text = normalizeText(row.text);
    if (text.length === 0) continue;
    const name = normalizeText(row.speaker ?? "") || lastSpeaker || UNKNOWN_SPEAKER;
    lastSpeaker = name;
    let id = speakerIds.get(name);
    if (!id) {
      id = `s${speakers.length + 1}`;
      speakerIds.set(name, id);
      speakers.push({ id, name });
    }
    let startMs = row.startMs ?? null;
    if (startMs === null && row.timestamp) {
      const parsed = parseTimestamp(row.timestamp);
      if (parsed && parsed.clock) {
        if (clockBase === null) clockBase = parsed.ms;
        let value = parsed.ms - clockBase + dayOffset;
        if (value < previousStart - 12 * 36e5) {
          dayOffset += 24 * 36e5;
          value += 24 * 36e5;
        }
        startMs = value;
      } else if (parsed) {
        startMs = parsed.ms;
      }
    }
    if (startMs !== null) previousStart = startMs;
    const endMs = row.endMs ?? null;
    segments.push({ i: segments.length, speaker: id, startMs, endMs, text, key: row.key });
  }
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (!segment || segment.endMs !== null || segment.startMs === null) continue;
    const estimate = segment.startMs + estimateDurationMs(segment.text);
    let nextStart = null;
    for (let ahead = index + 1; ahead < segments.length; ahead += 1) {
      const candidate = segments[ahead]?.startMs ?? null;
      if (candidate !== null) {
        nextStart = candidate;
        break;
      }
    }
    segment.endMs = nextStart !== null && nextStart > segment.startMs ? Math.min(nextStart, estimate) : estimate;
    segment.endEstimated = true;
  }
  let lastEnd = 0;
  for (const segment of segments) {
    if (segment.endMs !== null && segment.endMs > lastEnd) lastEnd = segment.endMs;
  }
  if (segments.length === 0) warnings.push("The capture found no transcript lines.");
  return {
    schema: SCHEMA_VERSION,
    meeting: {
      title: normalizeText(input.meeting.title ?? "") || "Meeting transcript",
      start: input.meeting.start ?? null,
      durationSec: input.meeting.durationSec ?? (lastEnd > 0 ? Math.ceil(lastEnd / 1e3) : null),
      host: input.meeting.host
    },
    speakers,
    segments,
    notes: [],
    tasks: [],
    capture: {
      method: input.method,
      adapter: input.adapter,
      capturedAt: input.capturedAt ?? (/* @__PURE__ */ new Date()).toISOString(),
      complete: (input.complete ?? true) && segments.length > 0,
      warnings,
      ...input.recordingId ? { recordingId: input.recordingId } : {}
    }
  };
}
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function isTranscript(value) {
  if (!isRecord(value) || value.schema !== SCHEMA_VERSION) return false;
  const { meeting, speakers, segments, capture } = value;
  if (!isRecord(meeting) || typeof meeting.title !== "string") return false;
  if (!isRecord(capture) || !Array.isArray(capture.warnings)) return false;
  if (!Array.isArray(speakers) || !Array.isArray(segments)) return false;
  const speakersOk = speakers.every(
    (speaker) => isRecord(speaker) && typeof speaker.id === "string" && typeof speaker.name === "string"
  );
  const segmentsOk = segments.every(
    (segment) => isRecord(segment) && typeof segment.text === "string" && typeof segment.speaker === "string" && (segment.startMs === null || typeof segment.startMs === "number") && (segment.endMs === null || typeof segment.endMs === "number")
  );
  const participantsOk = value.participants === void 0 || Array.isArray(value.participants) && value.participants.every((item) => isRecord(item) && typeof item.name === "string");
  const screenshotsOk = value.screenshots === void 0 || Array.isArray(value.screenshots) && value.screenshots.every((item) => isRecord(item) && typeof item.id === "string" && typeof item.takenAt === "number");
  const notesOk = value.meetingNotes === void 0 || typeof value.meetingNotes === "string";
  return speakersOk && segmentsOk && participantsOk && screenshotsOk && notesOk;
}
function speakerName(transcript, id) {
  return transcript.speakers.find((speaker) => speaker.id === id)?.name ?? UNKNOWN_SPEAKER;
}

// src/core/models.json
var models_default = {
  updatedAt: "2026-12-28",
  source: "anthropic models endpoint and openai models endpoint",
  anthropic: [
    {
      id: "claude-opus-5-6",
      name: "Claude Opus 5.6"
    },
    {
      id: "claude-sonnet-5-6",
      name: "Claude Sonnet 5.6"
    },
    {
      id: "claude-fable-5-2",
      name: "Claude Fable 5.2"
    },
    {
      id: "claude-haiku-5-5",
      name: "Claude Haiku 5.5"
    },
    {
      id: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5"
    },
    {
      id: "claude-opus-5-5",
      name: "Claude Opus 5.5"
    },
    {
      id: "claude-fable-5-1",
      name: "Claude Fable 5.1"
    },
    {
      id: "claude-opus-5",
      name: "Claude Opus 5"
    },
    {
      id: "claude-sonnet-5",
      name: "Claude Sonnet 5"
    },
    {
      id: "claude-fable-5",
      name: "Claude Fable 5"
    },
    {
      id: "claude-opus-4-8",
      name: "Claude Opus 4.8"
    },
    {
      id: "claude-opus-4-7",
      name: "Claude Opus 4.7"
    }
  ],
  openai: [
    {
      id: "gpt-6.3-astra",
      name: "GPT-6.3 Astra"
    },
    {
      id: "gpt-6.2-sol",
      name: "GPT-6.2 Sol"
    },
    {
      id: "gpt-6.2-astra",
      name: "GPT-6.2 Astra"
    },
    {
      id: "gpt-6.1-terra",
      name: "GPT-6.1 Terra"
    },
    {
      id: "gpt-6.1-sol",
      name: "GPT-6.1 Sol"
    },
    {
      id: "gpt-6-luna",
      name: "GPT-6 Luna"
    },
    {
      id: "gpt-6-sol",
      name: "GPT-6 Sol"
    },
    {
      id: "gpt-6-astra",
      name: "GPT-6 Astra"
    },
    {
      id: "gpt-5.6-luna",
      name: "GPT-5.6 Luna"
    },
    {
      id: "gpt-5.6-terra",
      name: "GPT-5.6 Terra"
    },
    {
      id: "gpt-5.6-sol",
      name: "GPT-5.6 Sol"
    },
    {
      id: "gpt-5.5-pro",
      name: "GPT-5.5 Pro"
    }
  ]
};

// src/core/models.ts
var AI_PROVIDERS = ["anthropic", "openai"];
var PROVIDERS = {
  anthropic: {
    name: "Claude",
    company: "Anthropic",
    host: "api.anthropic.com",
    origin: "https://api.anthropic.com/*",
    console: "the Claude Console (platform.claude.com) under API keys",
    keyHint: "sk-ant-...",
    defaultModel: "claude-opus-5-5"
  },
  openai: {
    name: "ChatGPT",
    company: "OpenAI",
    host: "api.openai.com",
    origin: "https://api.openai.com/*",
    console: "the OpenAI Platform (platform.openai.com) under API keys",
    keyHint: "sk-...",
    defaultModel: "gpt-6.2-sol"
  }
};
var NOTES = {
  "claude-fable-5-2": "most capable, slower, costs more",
  "claude-opus-5-5": "best answers (recommended)",
  "claude-sonnet-5-5": "faster, lower cost",
  "claude-haiku-5-5": "fastest, lowest cost",
  "gpt-6.3-astra": "most capable, costs more",
  "gpt-6.2-sol": "balanced (recommended)",
  "gpt-6-luna": "fastest, lowest cost"
};
var CLAUDE_PRICES = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }
};
function isModelId(value) {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._-]{1,99}$/.test(value);
}
function isModelInfo(value) {
  const record = value;
  return typeof record === "object" && record !== null && isModelId(record.id) && typeof record.name === "string";
}
function builtInModels(provider) {
  const list = models_default[provider];
  return Array.isArray(list) ? list.filter(isModelInfo).filter((model) => keepModel(provider, model.id)) : [];
}
var CATALOG_UPDATED = models_default.updatedAt ?? "";
function modelLabel(model) {
  const note = NOTES[model.id];
  return note ? `${model.name}: ${note}` : model.name;
}
function modelChoices(provider, refreshed, selected) {
  const recommended = PROVIDERS[provider].defaultModel;
  const all = [...builtInModels(provider), ...refreshed.filter(isModelInfo)];
  const seen = /* @__PURE__ */ new Set();
  const unique = all.filter((model) => seen.has(model.id) ? false : (seen.add(model.id), true));
  const ordered = [...unique.filter((model) => model.id === recommended), ...unique.filter((model) => model.id !== recommended)];
  if (isModelId(selected) && !seen.has(selected)) ordered.push({ id: selected, name: selected });
  return ordered;
}
var refreshedModelsKey = (provider) => `ai:models:${provider}`;

// src/core/questions.ts
var MAX_QUESTIONS = 12;
var MAX_QUESTION_LABEL = 40;
var MAX_QUESTION_PROMPT = 2e3;
function newQuestionId(now = Date.now(), random = Math.random) {
  return `q${now.toString(36)}${Math.floor(random() * 1048576).toString(36)}`;
}
function sanitizeQuestions(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of value) {
    if (result.length >= MAX_QUESTIONS) break;
    if (typeof item !== "object" || item === null) continue;
    const record = item;
    const prompt = typeof record.prompt === "string" ? record.prompt.trim().slice(0, MAX_QUESTION_PROMPT) : "";
    if (!prompt) continue;
    const given = typeof record.label === "string" ? record.label.trim().replace(/\s+/g, " ") : "";
    const label = (given || prompt.replace(/\s+/g, " ")).slice(0, MAX_QUESTION_LABEL);
    let id = typeof record.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(record.id) ? record.id : `q${result.length + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    result.push({ id, label, prompt });
  }
  return result;
}
function quickQuestions(policy, all, project) {
  return [
    ...policy.map((question) => ({ ...question, scope: "policy" })),
    ...all.map((question) => ({ ...question, scope: "all" })),
    ...(project ?? []).map((question) => ({ ...question, scope: "project" }))
  ];
}
function moveQuestion(list, index, delta) {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

// src/core/notes.ts
var NOTES_TEMPLATES = [
  {
    id: "standard",
    label: "Standard",
    purpose: "notes for the participants of the meeting",
    sections: ["Summary", "Decisions", "Action items", "Open questions", "Next steps"]
  },
  {
    id: "client",
    label: "Client status",
    purpose: "a status record of a meeting with a client",
    sections: ["Summary", "Progress and status", "Client requests and concerns", "Decisions", "Action items: our side", "Action items: client side", "Risks", "Next meeting"]
  },
  {
    id: "discovery",
    label: "Discovery call",
    purpose: "notes of a first call that learns about a prospect or a new project",
    sections: ["Summary", "Their goals", "Current situation", "Problems and needs", "Requirements", "Budget, timeline, and people involved", "Next steps"]
  },
  {
    id: "internal",
    label: "Internal sync",
    purpose: "notes of an internal team meeting",
    sections: ["Summary", "Updates", "Blockers", "Decisions", "Action items"]
  }
];
function notesTemplate(id) {
  return NOTES_TEMPLATES.find((template) => template.id === id) ?? NOTES_TEMPLATES[0];
}
var MAX_MEETING_NOTES = 4e4;
function sanitizeMeetingNotes(value) {
  if (typeof value !== "object" || value === null) return void 0;
  const record = value;
  const text = typeof record.text === "string" ? record.text.trim().slice(0, MAX_MEETING_NOTES) : "";
  if (!text) return void 0;
  return {
    text,
    template: typeof record.template === "string" ? notesTemplate(record.template).id : NOTES_TEMPLATES[0].id,
    model: typeof record.model === "string" ? record.model.slice(0, 100) : "",
    createdAt: typeof record.createdAt === "number" ? record.createdAt : 0
  };
}
function notesPrompt(template) {
  return [
    `Write ${template.purpose}, from this meeting only.`,
    `Use exactly these sections, in this order, each as a line that starts with "## ": ${template.sections.map((section) => `"${section}"`).join(", ")}.`,
    'Under each heading, write short lines that start with "- ". Under "Summary", write two to four sentences instead.',
    'For an action item, name the owner and the due date when the meeting says them, for example "- Sam Lee: send the budget (Friday)".',
    "After each line, add the time of the line in the meeting that it comes from, in brackets, for example [12:05].",
    'When a section has nothing, write "- None."',
    "Write nothing before the first heading and nothing after the last section. Do not invent anything that the meeting does not say."
  ].join("\n");
}
function notesBlocks(text) {
  const blocks = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      blocks.push({ kind: "heading", text: heading[1].replace(/^\*\*(.+)\*\*$/, "$1") });
      continue;
    }
    const item = /^(?:[-*\u2022]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) blocks.push({ kind: "item", text: item[1] });
    else blocks.push({ kind: "text", text: line });
  }
  return blocks;
}
function notesPlainText(text) {
  const lines = [];
  for (const block of notesBlocks(text)) {
    if (block.kind === "heading") {
      if (lines.length > 0) lines.push("");
      lines.push(block.text);
    } else {
      lines.push(block.kind === "item" ? `- ${block.text}` : block.text);
    }
  }
  return lines;
}

// src/core/participants.ts
var MAX_PARTICIPANTS = 2e3;
var MAX_TEXT = 200;
function clean(text) {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
}
function nameKey(name) {
  return name.toLowerCase().replace(/\s+/g, " ").trim();
}
function sanitizeParticipants(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const item of value.slice(0, MAX_PARTICIPANTS)) {
    if (typeof item !== "object" || item === null) continue;
    const record = item;
    const name = typeof record.name === "string" ? clean(record.name) : "";
    if (!name) continue;
    const participant = { name };
    for (const key of ["email", "role", "firstJoin", "lastLeave", "duration"]) {
      const text = typeof record[key] === "string" ? clean(record[key]) : "";
      if (text) participant[key] = text;
    }
    if (record.status === "joined" || record.status === "invited") participant.status = record.status;
    if (Array.isArray(record.details)) {
      const details = record.details.filter((detail) => typeof detail === "string").map(clean).filter(Boolean);
      if (details.length > 0) participant.details = details.slice(0, 6);
    }
    result.push(participant);
  }
  return result;
}
function listParticipants(participants, speakerNames) {
  const spoken = new Set(speakerNames.map(nameKey));
  const listed = (participants ?? []).map((participant) => ({ participant, spoke: spoken.has(nameKey(participant.name)) }));
  const known = new Set(listed.map((item) => nameKey(item.participant.name)));
  for (const name of speakerNames) {
    if (known.has(nameKey(name))) continue;
    known.add(nameKey(name));
    listed.push({ participant: { name, status: "joined" }, spoke: true });
  }
  return listed;
}
function participantLine(item) {
  const { participant: person, spoke } = item;
  const parts = [person.email ? `${person.name} <${person.email}>` : person.name];
  const about = [person.role, ...person.details ?? []].filter((text) => Boolean(text));
  if (about.length > 0) parts.push(about.join(", "));
  const times = [
    person.firstJoin ? `joined ${person.firstJoin}` : "",
    person.lastLeave ? `left ${person.lastLeave}` : "",
    person.duration ? `in the meeting ${person.duration}` : ""
  ].filter(Boolean);
  if (times.length > 0) parts.push(times.join(", "));
  if (person.status === "invited") parts.push("invited, did not join");
  else if (!spoke) parts.push("did not speak");
  return parts.join(" - ");
}
function participantSection(participants, speakerNames) {
  if (!participants || participants.length === 0) return [];
  return listParticipants(participants, speakerNames).map(participantLine);
}

export {
  NOTES_TEMPLATES,
  notesTemplate,
  MAX_MEETING_NOTES,
  sanitizeMeetingNotes,
  notesPrompt,
  notesBlocks,
  notesPlainText,
  parseTimestamp,
  formatTimecode,
  formatShort,
  formatDuration,
  isoDate,
  isoClock,
  SCHEMA_VERSION,
  buildTranscript,
  isTranscript,
  speakerName,
  MAX_PARTICIPANTS,
  sanitizeParticipants,
  listParticipants,
  participantLine,
  participantSection,
  AI_PROVIDERS,
  PROVIDERS,
  CLAUDE_PRICES,
  isModelId,
  CATALOG_UPDATED,
  modelLabel,
  modelChoices,
  refreshedModelsKey,
  MAX_QUESTIONS,
  MAX_QUESTION_LABEL,
  MAX_QUESTION_PROMPT,
  newQuestionId,
  sanitizeQuestions,
  quickQuestions,
  moveQuestion
};
