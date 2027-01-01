import {
  AI_PROVIDERS,
  PROVIDERS,
  formatDuration,
  formatShort,
  formatTimecode,
  isModelId,
  isoDate,
  notesBlocks,
  notesPlainText,
  notesTemplate,
  participantSection,
  sanitizeQuestions,
  speakerName
} from "./chunk-ZTCAO2RM.js";

// src/core/exporters/captions.ts
function toCues(transcript) {
  const cues = [];
  let cursor = 0;
  for (const segment of transcript.segments) {
    const startMs = segment.startMs ?? cursor;
    let endMs = segment.endMs ?? startMs + 2e3;
    if (endMs <= startMs) endMs = startMs + 1e3;
    cues.push({ startMs, endMs, speaker: speakerName(transcript, segment.speaker), text: segment.text });
    cursor = endMs;
  }
  return cues;
}
function escapeVtt(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, " ");
}
function renderVtt(transcript) {
  const title = transcript.meeting.title.replace(/-->/g, "->").replace(/\r?\n/g, " ");
  const parts = ["WEBVTT", "", `NOTE ${title}`, ""];
  toCues(transcript).forEach((cue, index) => {
    const voice = escapeVtt(cue.speaker.replace(/[\r\n]+/g, " ").trim());
    parts.push(
      String(index + 1),
      `${formatTimecode(cue.startMs, ".")} --> ${formatTimecode(cue.endMs, ".")}`,
      `<v ${voice}>${escapeVtt(cue.text)}</v>`,
      ""
    );
  });
  return parts.join("\n");
}
function renderSrt(transcript) {
  const parts = [];
  toCues(transcript).forEach((cue, index) => {
    parts.push(
      String(index + 1),
      `${formatTimecode(cue.startMs, ",")} --> ${formatTimecode(cue.endMs, ",")}`,
      `${cue.speaker}: ${cue.text.replace(/\r?\n/g, " ")}`,
      ""
    );
  });
  return parts.join("\n");
}

// src/core/screenshots.ts
var SHOT_PREFIX = "shot:";
var shotKey = (id) => `${SHOT_PREFIX}${id}`;
var MAX_SCREENSHOTS = 300;
var MAX_SHOT_SIDE = 1920;
function shotsInRange(shots, fromMs, toMs) {
  return shots.filter((shot) => {
    if (shot.offsetMs === null) return fromMs === null && toMs === null;
    return (fromMs === null || shot.offsetMs >= fromMs) && (toMs === null || shot.offsetMs <= toMs);
  });
}
function placeScreenshots(blocks, shots) {
  const sorted = [...shots ?? []].sort((a, b) => (a.offsetMs ?? Infinity) - (b.offsetMs ?? Infinity) || a.takenAt - b.takenAt);
  const result = [];
  let next = 0;
  for (const block of blocks) {
    while (next < sorted.length && sorted[next].offsetMs !== null && block.startMs !== null && sorted[next].offsetMs < block.startMs) {
      result.push({ kind: "shot", shot: sorted[next] });
      next += 1;
    }
    result.push({ kind: "block", block });
  }
  for (; next < sorted.length; next += 1) result.push({ kind: "shot", shot: sorted[next] });
  return result;
}
function shotCaption(shot, time) {
  const at = shot.offsetMs === null ? "" : ` at ${time(shot.offsetMs)}`;
  return `Screenshot${at}${shot.sharer ? `, shared by ${shot.sharer}` : ""}`;
}
function dataUrlBytes(url) {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(url);
  if (!match) return null;
  const binary = atob(match[2]);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// src/core/transforms.ts
var REDACTED = "[REDACTED]";
var EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
var PHONE_RE = /(?<![\w.])\+?\d[\d\s().-]{5,18}\d(?![\w])/g;
function ownAlias(aliases, name) {
  const value = Object.hasOwn(aliases, name) ? aliases[name] : void 0;
  return typeof value === "string" && value.trim() ? value.trim() : void 0;
}
function applyAliases(transcript, aliases, anonymize) {
  const result = { ...transcript };
  const renamed = /* @__PURE__ */ new Map();
  result.speakers = result.speakers.map((speaker, index) => {
    const name = anonymize ? `Speaker ${index + 1}` : ownAlias(aliases, speaker.name) || speaker.name;
    renamed.set(speaker.name.toLowerCase(), name);
    return { ...speaker, name };
  });
  if (result.participants) {
    let others = 0;
    result.participants = result.participants.map((participant) => {
      const spoken = renamed.get(participant.name.toLowerCase());
      if (anonymize) {
        others += spoken ? 0 : 1;
        const { email: _email, details: _details, ...rest } = participant;
        return { ...rest, name: spoken ?? `Participant ${others}` };
      }
      return { ...participant, name: spoken ?? (ownAlias(aliases, participant.name) || participant.name) };
    });
  }
  if (result.screenshots) {
    result.screenshots = result.screenshots.map((shot) => {
      if (!shot.sharer) return shot;
      const { sharer, ...rest } = shot;
      const name = renamed.get(sharer.toLowerCase()) ?? (anonymize ? void 0 : ownAlias(aliases, sharer) || sharer);
      return name ? { ...rest, sharer: name } : rest;
    });
  }
  return result;
}
function textRedactor(rules) {
  const invalid = [];
  const patterns = [];
  if (rules.email) patterns.push(EMAIL_RE);
  for (const source of rules.custom) {
    const trimmed = source.trim();
    if (!trimmed) continue;
    try {
      patterns.push(new RegExp(trimmed, "giu"));
    } catch {
      invalid.push(trimmed);
    }
  }
  let count = 0;
  const redact = (text) => {
    let output = text;
    for (const pattern of patterns) {
      pattern.lastIndex = 0;
      output = output.replace(pattern, (match) => {
        if (match.length === 0) return match;
        count += 1;
        return REDACTED;
      });
    }
    if (rules.phone) {
      output = output.replace(PHONE_RE, (match) => {
        const digits = match.replace(/\D/g, "").length;
        if (digits < 7 || digits > 15) return match;
        count += 1;
        return REDACTED;
      });
    }
    return output;
  };
  return { redact, invalid, enabled: patterns.length > 0 || rules.phone, count: () => count };
}
function applyRedaction(transcript, rules) {
  const result = { ...transcript };
  const redactor = textRedactor(rules);
  const { redact, invalid } = redactor;
  if (!redactor.enabled) return { transcript: result, count: 0, invalid };
  result.meeting = { ...result.meeting, title: redact(result.meeting.title), host: redact(result.meeting.host) };
  result.speakers = result.speakers.map((speaker) => ({ ...speaker, name: redact(speaker.name) }));
  result.capture = { ...result.capture, adapter: redact(result.capture.adapter), warnings: result.capture.warnings.map(redact) };
  let removedEmails = 0;
  result.segments = result.segments.map((segment) => {
    const text = redact(segment.text);
    return text === segment.text ? segment : { ...segment, text };
  });
  result.notes = result.notes.map(redact);
  result.tasks = result.tasks.map(redact);
  if (result.meetingNotes) result.meetingNotes = redact(result.meetingNotes);
  if (result.participants) {
    result.participants = result.participants.map((participant) => {
      const next = { ...participant, name: redact(participant.name) };
      if (next.role) next.role = redact(next.role);
      if (next.details) next.details = next.details.map(redact);
      if (next.firstJoin) next.firstJoin = redact(next.firstJoin);
      if (next.lastLeave) next.lastLeave = redact(next.lastLeave);
      if (next.duration) next.duration = redact(next.duration);
      if (next.email) {
        if (rules.email) {
          delete next.email;
          removedEmails += 1;
        } else {
          next.email = redact(next.email);
        }
      }
      return next;
    });
  }
  if (result.screenshots) {
    result.screenshots = result.screenshots.map((shot) => shot.sharer ? { ...shot, sharer: redact(shot.sharer) } : shot);
  }
  return { transcript: result, count: redactor.count() + removedEmails, invalid };
}
var NO_FILTER = { speakers: null, fromMs: null, toMs: null, query: "" };
function filterTranscript(transcript, filter) {
  const result = { ...transcript };
  const allowed = filter.speakers ? new Set(filter.speakers) : null;
  const query = filter.query.trim().toLowerCase();
  const kept = [];
  for (const segment of result.segments) {
    if (allowed && !allowed.has(segment.speaker)) continue;
    if (filter.fromMs !== null && (segment.startMs === null || segment.startMs < filter.fromMs)) continue;
    if (filter.toMs !== null && (segment.startMs === null || segment.startMs > filter.toMs)) continue;
    if (query && !segment.text.toLowerCase().includes(query)) continue;
    kept.push({ ...segment, key: segment.key ?? `i${segment.i}`, i: kept.length });
  }
  result.segments = kept;
  const used = new Set(kept.map((segment) => segment.speaker));
  result.speakers = result.speakers.filter((speaker) => used.has(speaker.id));
  if (result.screenshots) result.screenshots = shotsInRange(result.screenshots, filter.fromMs, filter.toMs);
  return result;
}
var MERGE_MAX_MS = 6e4;
var MERGE_MAX_CHARS = 1200;
function mergeConsecutive(transcript) {
  const blocks = [];
  for (const segment of transcript.segments) {
    const name = speakerName(transcript, segment.speaker);
    const last = blocks[blocks.length - 1];
    const long = last !== void 0 && (last.text.length + segment.text.length > MERGE_MAX_CHARS || last.startMs !== null && segment.startMs !== null && segment.startMs - last.startMs > MERGE_MAX_MS);
    if (last && last.speaker === name && !long) {
      last.text = `${last.text} ${segment.text}`;
      last.endMs = segment.endMs ?? last.endMs;
    } else {
      blocks.push({ speaker: name, startMs: segment.startMs, endMs: segment.endMs, text: segment.text });
    }
  }
  return blocks;
}
function toBlocks(transcript) {
  return transcript.segments.map((segment) => ({
    speaker: speakerName(transcript, segment.speaker),
    startMs: segment.startMs,
    endMs: segment.endMs,
    text: segment.text
  }));
}
function speakerStats(transcript) {
  const stats = /* @__PURE__ */ new Map();
  for (const speaker of transcript.speakers) {
    stats.set(speaker.id, { id: speaker.id, name: speaker.name, segments: 0, words: 0, talkMs: 0 });
  }
  for (const segment of transcript.segments) {
    const entry = stats.get(segment.speaker);
    if (!entry) continue;
    entry.segments += 1;
    entry.words += segment.text.split(" ").filter((word) => word.length > 0).length;
    if (segment.startMs !== null && segment.endMs !== null && segment.endMs > segment.startMs) {
      entry.talkMs += segment.endMs - segment.startMs;
    }
  }
  return [...stats.values()];
}

// src/core/zip.ts
var crcTable = null;
function table() {
  if (crcTable) return crcTable;
  const result = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    result[n] = c >>> 0;
  }
  crcTable = result;
  return result;
}
function crc32(data) {
  const lookup = table();
  let crc = 4294967295;
  for (const byte of data) crc = (lookup[(crc ^ byte) & 255] ?? 0) ^ crc >>> 8;
  return (crc ^ 4294967295) >>> 0;
}
var DOS_TIME = 0;
var DOS_DATE = 0 << 9 | 1 << 5 | 1;
var UTF8_FLAG = 2048;
function zipStore(entries) {
  const encoder = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;
    const local = new Uint8Array(30 + name.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 67324752, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(6, UTF8_FLAG, true);
    localView.setUint16(8, 0, true);
    localView.setUint16(10, DOS_TIME, true);
    localView.setUint16(12, DOS_DATE, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, size, true);
    localView.setUint32(22, size, true);
    localView.setUint16(26, name.length, true);
    localView.setUint16(28, 0, true);
    local.set(name, 30);
    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 33639248, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(8, UTF8_FLAG, true);
    centralView.setUint16(10, 0, true);
    centralView.setUint16(12, DOS_TIME, true);
    centralView.setUint16(14, DOS_DATE, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, size, true);
    centralView.setUint32(24, size, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint16(30, 0, true);
    centralView.setUint16(32, 0, true);
    centralView.setUint16(34, 0, true);
    centralView.setUint16(36, 0, true);
    centralView.setUint32(38, 0, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    locals.push(local, entry.data);
    centrals.push(central);
    offset += local.length + size;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 101010256, true);
  endView.setUint16(8, entries.length, true);
  endView.setUint16(10, entries.length, true);
  endView.setUint32(12, centralSize, true);
  endView.setUint32(16, offset, true);
  const output = new Uint8Array(offset + centralSize + end.length);
  let position = 0;
  for (const part of [...locals, ...centrals, end]) {
    output.set(part, position);
    position += part.length;
  }
  return output;
}

// src/core/exporters/text.ts
function headerFields(transcript) {
  const fields = [];
  const date = isoDate(transcript.meeting.start);
  if (date) fields.push(["Date", date]);
  const duration = formatDuration(transcript.meeting.durationSec);
  if (duration) fields.push(["Duration", duration]);
  if (transcript.speakers.length > 0) {
    fields.push(["Speakers", transcript.speakers.map((speaker) => speaker.name).join(", ")]);
  }
  fields.push(["Lines", String(transcript.segments.length)]);
  if (!transcript.capture.complete) fields.push(["Warning", "The capture is not complete."]);
  return fields;
}
function participantsOf(transcript, options) {
  if (!options.header || !options.participants) return [];
  return participantSection(
    transcript.participants,
    transcript.speakers.map((speaker) => speaker.name)
  );
}
function noteSections(transcript, heading, item) {
  const lines = [];
  const add = (title, items) => {
    if (items.length === 0) return;
    lines.push(heading(title), ...items.map(item), "");
  };
  if (transcript.meetingNotes) lines.push(heading("Meeting notes"), ...notesPlainText(transcript.meetingNotes), "");
  add("Notes and bookmarks", transcript.notes);
  add("Action items", transcript.tasks);
  return lines;
}
function blocksFor(transcript, options) {
  return options.merge ? mergeConsecutive(transcript) : toBlocks(transcript);
}
function renderText(transcript, options) {
  const lines = [];
  if (options.header) {
    lines.push(transcript.meeting.title);
    for (const [label, value] of headerFields(transcript)) lines.push(`${label}: ${value}`);
    lines.push("");
    const people = participantsOf(transcript, options);
    if (people.length > 0) lines.push(`Participants (${people.length})`, ...people.map((line) => `- ${line}`), "");
  }
  const notes = noteSections(transcript, (title) => title, (text) => `- ${text}`);
  if (notes.length > 0) lines.push(...notes, "Transcript");
  for (const item of placeScreenshots(blocksFor(transcript, options), transcript.screenshots)) {
    if (item.kind === "shot") {
      lines.push(`[${shotCaption(item.shot, formatShort)}]`);
      continue;
    }
    const { block } = item;
    const time = options.timestamps && block.startMs !== null ? `[${formatShort(block.startMs)}] ` : "";
    lines.push(`${time}${block.speaker}: ${block.text}`);
  }
  return `${lines.join("\n")}
`;
}
function renderMarkdown(transcript, options) {
  const lines = [];
  if (options.header) {
    lines.push(`# ${mdEscape(transcript.meeting.title)}`, "");
    for (const [label, value] of headerFields(transcript)) lines.push(`- **${label}:** ${mdEscape(value)}`);
    lines.push("");
    const people = participantsOf(transcript, options);
    if (people.length > 0) lines.push(`## Participants (${people.length})`, "", ...people.map((line) => `- ${mdEscape(line)}`), "");
  }
  const notes = noteSections({ ...transcript, meetingNotes: void 0 }, (title) => `## ${title}
`, (text) => `- ${mdEscape(text)}`);
  if (transcript.meetingNotes) {
    const body = notesBlocks(transcript.meetingNotes).map(
      (block) => block.kind === "heading" ? `
### ${mdEscape(block.text)}
` : block.kind === "item" ? `- ${mdEscape(block.text)}` : mdEscape(block.text)
    );
    notes.unshift("## Meeting notes", ...body, "");
  }
  if (notes.length > 0) lines.push(...notes, "## Transcript", "");
  for (const item of placeScreenshots(blocksFor(transcript, options), transcript.screenshots)) {
    if (item.kind === "shot") {
      lines.push(`*${mdEscape(shotCaption(item.shot, formatShort))} (the image is in the Word and Web page exports)*`, "");
      continue;
    }
    const { block } = item;
    const time = options.timestamps && block.startMs !== null ? ` \`${formatShort(block.startMs)}\`` : "";
    lines.push(`**${mdEscape(block.speaker)}**${time}  `, mdEscape(block.text), "");
  }
  return `${lines.join("\n").trimEnd()}
`;
}
function mdEscape(text) {
  return text.replace(/\s+/gu, " ").trim().replace(/[\\\x60*_[\]<>#|!()~&@=]/g, "\\$&").replace(/^(?:[+-]|\d{1,9}[.)])(?=\s|$)|^(?:-{3,}|\+{3,})$/u, (mark) => mark.replace(/[.+-]/, "\\$&")).replace(/:(?=\/\/)/g, "\\:").replace(/(?<=[\p{L}\p{N}])\.(?=[\p{L}\p{N}])/gu, "\\.");
}
function compactHeader(transcript, options) {
  const parts = [`Meeting: ${transcript.meeting.title}`];
  const date = isoDate(transcript.meeting.start);
  if (date) parts.push(date);
  const duration = formatDuration(transcript.meeting.durationSec);
  if (duration) parts.push(duration);
  if (transcript.speakers.length > 0) {
    parts.push(`Speakers: ${transcript.speakers.map((speaker) => speaker.name).join(", ")}`);
  }
  const people = options ? participantsOf(transcript, options) : [];
  if (people.length > 0) return `${parts.join(" | ")}
Participants: ${people.join("; ")}`;
  return parts.join(" | ");
}
function compactLines(transcript) {
  return mergeConsecutive(transcript).map((block) => `${block.speaker}: ${block.text}`);
}
function renderCompact(transcript, options) {
  const lines = compactLines(transcript);
  lines.unshift(...noteSections(transcript, (title) => `${title}:`, (text) => `- ${text}`));
  if (options.header) lines.unshift(compactHeader(transcript, options), "");
  return `${lines.join("\n")}
`;
}
function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}
function splitLongLine(line, maxTokens) {
  const maxChars = Math.max(40, maxTokens * 4);
  if (line.length <= maxChars) return [line];
  const parts = [];
  let rest = line;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf(". ", maxChars);
    if (cut < maxChars * 0.5) cut = rest.lastIndexOf(" ", maxChars);
    if (cut <= 0) cut = maxChars;
    else cut += 1;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}
function chunkCompact(transcript, options) {
  const budget = Math.max(50, options.chunkTokens);
  const overlap = Math.max(0, Math.min(options.chunkOverlapTokens, Math.floor(budget / 2)));
  const lines = compactLines(transcript).flatMap((line) => splitLongLine(line, budget));
  const chunks = [];
  let current = [];
  let currentTokens = 0;
  let freshLines = 0;
  for (const line of lines) {
    const tokens = estimateTokens(line) + 1;
    if (freshLines > 0 && currentTokens + tokens > budget) {
      chunks.push(current);
      const carried = [];
      let carriedTokens = 0;
      for (let index = current.length - 1; index >= 0 && overlap > 0; index -= 1) {
        const candidate = current[index] ?? "";
        const size = estimateTokens(candidate) + 1;
        if (carriedTokens + size > overlap) break;
        carried.unshift(candidate);
        carriedTokens += size;
      }
      current = carried;
      currentTokens = carriedTokens;
      freshLines = 0;
    }
    current.push(line);
    currentTokens += tokens;
    freshLines += 1;
  }
  if (freshLines > 0) chunks.push(current);
  const title = transcript.meeting.title;
  return chunks.map(
    (chunk, index) => `=== Part ${index + 1} of ${chunks.length} | ${title} ===
${chunk.join("\n")}`
  );
}
function renderChunks(transcript, options) {
  const parts = chunkCompact(transcript, options);
  const notes = noteSections(transcript, (title) => `${title}:`, (text) => `- ${text}`).join("\n");
  const head = `${options.header ? `${compactHeader(transcript, options)}

` : ""}${notes ? `${notes}
` : ""}`;
  return `${head}${parts.join("\n\n")}
`;
}

// src/core/exporters/data.ts
function renderJson(transcript) {
  const { recordingId: _localId, ...capture } = transcript.capture;
  const data = { ...transcript, capture, ...transcript.screenshots ? { screenshots: transcript.screenshots.map(({ takenAt, offsetMs, width, height, sharer, trigger }) => ({ takenAt, offsetMs, width, height, sharer, trigger })) } : {} };
  return `${JSON.stringify(data, null, 2)}
`;
}
function csvText(value) {
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${guarded.replace(/"/g, '""')}"`;
}
function renderCsv(transcript) {
  const rows = ["index,start,end,start_ms,end_ms,speaker,text"];
  for (const segment of transcript.segments) {
    rows.push(
      [
        Number.isSafeInteger(segment.i) && segment.i >= 0 ? String(segment.i) : "",
        csvText(formatShort(segment.startMs)),
        csvText(formatShort(segment.endMs)),
        segment.startMs !== null && Number.isSafeInteger(segment.startMs) && segment.startMs >= 0 ? String(segment.startMs) : "",
        segment.endMs !== null && Number.isSafeInteger(segment.endMs) && segment.endMs >= 0 ? String(segment.endMs) : "",
        csvText(speakerName(transcript, segment.speaker)),
        csvText(segment.text)
      ].join(",")
    );
  }
  return `\uFEFF${rows.join("\r\n")}\r
`;
}
function xml(text) {
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function run(text, format = {}) {
  const properties = [];
  if (format.bold) properties.push("<w:b/>");
  if (format.italic) properties.push("<w:i/>");
  if (format.color) properties.push(`<w:color w:val="${format.color}"/>`);
  if (format.size) properties.push(`<w:sz w:val="${format.size}"/>`);
  const rPr = properties.length > 0 ? `<w:rPr>${properties.join("")}</w:rPr>` : "";
  return `<w:r>${rPr}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
}
function paragraph(runs, spacingAfter = 120, align) {
  const jc = align ? `<w:jc w:val="${align}"/>` : "";
  return `<w:p><w:pPr><w:spacing w:after="${spacingAfter}"/>${jc}</w:pPr>${runs}</w:p>`;
}
var EMU_PER_INCH = 914400;
var IMAGE_MAX_WIDTH = 6.5 * EMU_PER_INCH;
var IMAGE_MAX_HEIGHT = 7.5 * EMU_PER_INCH;
function pictureParagraph(n, shot, description) {
  const scale = Math.min(IMAGE_MAX_WIDTH / Math.max(shot.width, 1), IMAGE_MAX_HEIGHT / Math.max(shot.height, 1));
  const cx = Math.round(shot.width * scale);
  const cy = Math.round(shot.height * scale);
  const a = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const pic = "http://schemas.openxmlformats.org/drawingml/2006/picture";
  return `<w:p><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="60"/><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Screenshot ${n}" descr="${xml(description)}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${a}" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="${a}"><a:graphicData uri="${pic}"><pic:pic xmlns:pic="${pic}"><pic:nvPicPr><pic:cNvPr id="${n}" name="shot${n}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdShot${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}
var CONTENT_TYPES = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
var ROOT_RELS = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>';
function renderDocx(transcript, options) {
  const body = [];
  if (options.header) {
    body.push(paragraph(run(transcript.meeting.title, { bold: true, size: 36 }), 160));
    const facts = [];
    const date = isoDate(transcript.meeting.start);
    if (date) facts.push(`Date: ${date}`);
    const duration = formatDuration(transcript.meeting.durationSec);
    if (duration) facts.push(`Duration: ${duration}`);
    if (transcript.speakers.length > 0) {
      facts.push(`Speakers: ${transcript.speakers.map((speaker) => speaker.name).join(", ")}`);
    }
    for (const fact of facts) body.push(paragraph(run(fact, { color: "595959" }), 40));
    body.push(paragraph("", 160));
    const people = participantsOf(transcript, options);
    if (people.length > 0) {
      body.push(paragraph(run(`Participants (${people.length})`, { bold: true, size: 28 }), 80));
      for (const line of people) body.push(paragraph(run(`\u2022 ${line}`), 40));
      body.push(paragraph("", 160));
    }
  }
  const section = (title, items) => {
    if (items.length === 0) return;
    body.push(paragraph(run(title, { bold: true, size: 28 }), 80));
    for (const item of items) body.push(paragraph(run(`\u2022 ${item}`), 40));
    body.push(paragraph("", 160));
  };
  if (transcript.meetingNotes) {
    body.push(paragraph(run("Meeting notes", { bold: true, size: 28 }), 80));
    for (const block of notesBlocks(transcript.meetingNotes)) {
      if (block.kind === "heading") body.push(paragraph(run(block.text, { bold: true, size: 24 }), 40));
      else body.push(paragraph(run(block.kind === "item" ? `\u2022 ${block.text}` : block.text), 40));
    }
    body.push(paragraph("", 160));
  }
  section("Notes and bookmarks", transcript.notes);
  section("Action items", transcript.tasks);
  const blocks = options.merge ? mergeConsecutive(transcript) : toBlocks(transcript);
  const images = [];
  for (const item of placeScreenshots(blocks, transcript.screenshots)) {
    if (item.kind === "shot") {
      const bytes = item.shot.data ? dataUrlBytes(item.shot.data) : null;
      if (!bytes) continue;
      images.push({ name: `shot${images.length + 1}.jpeg`, bytes });
      body.push(pictureParagraph(images.length, item.shot, shotCaption(item.shot, formatShort)));
      body.push(paragraph(run(shotCaption(item.shot, formatShort), { color: "7F7F7F", size: 18, italic: true }), 200, "center"));
      continue;
    }
    const { block } = item;
    const time = options.timestamps && block.startMs !== null ? run(`  ${formatShort(block.startMs)}`, { color: "7F7F7F", size: 18 }) : "";
    body.push(paragraph(run(block.speaker, { bold: true }) + time, 0));
    body.push(paragraph(run(block.text), 160));
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const encoder = new TextEncoder();
  const parts = [
    { name: "[Content_Types].xml", data: encoder.encode(CONTENT_TYPES) },
    { name: "_rels/.rels", data: encoder.encode(ROOT_RELS) },
    { name: "word/document.xml", data: encoder.encode(document) }
  ];
  if (images.length > 0) {
    const relationships = images.map(
      (image, index) => `<Relationship Id="rIdShot${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${image.name}"/>`
    ).join("");
    parts.push({
      name: "word/_rels/document.xml.rels",
      data: encoder.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`
      )
    });
    for (const image of images) parts.push({ name: `word/media/${image.name}`, data: image.bytes });
  }
  return zipStore(parts);
}

// src/core/exporters/html.ts
function escape(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
var IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
var STYLE = `
:root { color-scheme: light; --ink: #1b1b1f; --quiet: #62636b; --line: #e4e4e8; --accent: #4f52b2; --soft: #f6f6f9; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--soft); color: var(--ink);
  font: 15px/1.6 "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif; }
main { max-width: 860px; margin: 32px auto; padding: 40px 48px; background: #fff;
  border: 1px solid var(--line); border-radius: 10px; }
header { border-bottom: 3px solid var(--accent); padding-bottom: 16px; margin-bottom: 24px; }
h1 { font-size: 26px; line-height: 1.25; margin: 0 0 8px; }
h3 { font-size: 15px; margin: 16px 0 4px; }
.meeting-notes p { margin: 4px 0; }
h2 { font-size: 13px; letter-spacing: .08em; text-transform: uppercase; color: var(--accent); margin: 28px 0 10px; }
.facts { display: flex; flex-wrap: wrap; gap: 6px 22px; margin: 0; padding: 0; list-style: none; color: var(--quiet); font-size: 13px; }
.facts b { color: var(--ink); font-weight: 600; }
.people, .notes { margin: 0; padding: 0; list-style: none; }
.people li, .notes li { padding: 6px 0; border-bottom: 1px solid var(--line); font-size: 14px; }
.people li:last-child, .notes li:last-child { border-bottom: 0; }
.turn { display: grid; grid-template-columns: 150px 1fr; gap: 16px; padding: 8px 0; border-bottom: 1px solid var(--line); break-inside: avoid; }
.who { font-weight: 600; font-size: 14px; overflow-wrap: anywhere; }
.time { display: block; font-weight: 400; font-size: 12px; color: var(--quiet); font-variant-numeric: tabular-nums; }
.turn p { margin: 0; }
figure { margin: 18px 0; padding: 12px; background: var(--soft); border: 1px solid var(--line); border-radius: 8px; break-inside: avoid; }
figure img { display: block; width: 100%; height: auto; border-radius: 4px; border: 1px solid var(--line); background: #fff; }
figcaption { margin-top: 8px; font-size: 12px; color: var(--quiet); text-align: center; }
footer { margin-top: 28px; font-size: 12px; color: var(--quiet); }
.warning { color: #8a5300; }
@media (max-width: 640px) { main { margin: 0; padding: 20px; border-radius: 0; } .turn { grid-template-columns: 1fr; gap: 2px; } }
@media print { body { background: #fff; } main { margin: 0; padding: 0; border: 0; max-width: none; } h2 { break-after: avoid; } }
`;
function renderHtml(transcript, options) {
  const parts = [];
  const title = escape(transcript.meeting.title || "Meeting transcript");
  if (options.header) {
    const facts = [];
    const date = isoDate(transcript.meeting.start);
    if (date) facts.push(["Date", date]);
    const duration = formatDuration(transcript.meeting.durationSec);
    if (duration) facts.push(["Duration", duration]);
    facts.push(["Lines", String(transcript.segments.length)]);
    if (transcript.screenshots?.length) facts.push(["Screenshots", String(transcript.screenshots.length)]);
    parts.push(
      `<header><h1>${title}</h1><ul class="facts">${facts.map(([label, value]) => `<li>${escape(label)}: <b>${escape(value)}</b></li>`).join("")}</ul>`
    );
    if (!transcript.capture.complete) parts.push('<p class="warning">The capture is not complete.</p>');
    parts.push("</header>");
    const people = participantsOf(transcript, options);
    if (people.length > 0) {
      parts.push(`<section><h2>Participants (${people.length})</h2><ul class="people">${people.map((line) => `<li>${escape(line)}</li>`).join("")}</ul></section>`);
    } else if (transcript.speakers.length > 0) {
      parts.push(`<section><h2>Speakers</h2><ul class="people">${transcript.speakers.map((speaker) => `<li>${escape(speaker.name)}</li>`).join("")}</ul></section>`);
    }
  } else {
    parts.push(`<header><h1>${title}</h1></header>`);
  }
  const list = (heading, items) => {
    if (items.length > 0) parts.push(`<section><h2>${heading}</h2><ul class="notes">${items.map((item) => `<li>${escape(item)}</li>`).join("")}</ul></section>`);
  };
  if (transcript.meetingNotes) {
    const html = [];
    let open = false;
    for (const block of notesBlocks(transcript.meetingNotes)) {
      if (block.kind === "item") {
        if (!open) html.push('<ul class="notes">');
        open = true;
        html.push(`<li>${escape(block.text)}</li>`);
        continue;
      }
      if (open) html.push("</ul>");
      open = false;
      html.push(block.kind === "heading" ? `<h3>${escape(block.text)}</h3>` : `<p>${escape(block.text)}</p>`);
    }
    if (open) html.push("</ul>");
    parts.push(`<section class="meeting-notes"><h2>Meeting notes</h2>${html.join("")}</section>`);
  }
  list("Notes and bookmarks", transcript.notes);
  list("Action items", transcript.tasks);
  parts.push("<section><h2>Transcript</h2>");
  const blocks = options.merge ? mergeConsecutive(transcript) : toBlocks(transcript);
  for (const item of placeScreenshots(blocks, transcript.screenshots)) {
    if (item.kind === "shot") {
      const caption = escape(shotCaption(item.shot, formatShort));
      if (!item.shot.data || !IMAGE.test(item.shot.data)) continue;
      if (![item.shot.width, item.shot.height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= MAX_SHOT_SIDE)) continue;
      parts.push(
        `<figure><img src="${item.shot.data}" width="${item.shot.width}" height="${item.shot.height}" alt="${caption}"><figcaption>${caption}</figcaption></figure>`
      );
      continue;
    }
    const { block } = item;
    const time = options.timestamps && block.startMs !== null ? `<span class="time">${escape(formatShort(block.startMs))}</span>` : "";
    parts.push(`<div class="turn"><div class="who">${escape(block.speaker)}${time}</div><p>${escape(block.text)}</p></div>`);
  }
  parts.push("</section>");
  parts.push(`<footer>Exported with Recap Export on ${escape(isoDate(transcript.capture.capturedAt) || "")}.</footer>`);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><title>${title}</title><style>${STYLE}</style></head><body><main>
${parts.join("\n")}
</main></body></html>
`;
}

// src/core/exporters/index.ts
var EXPORTERS = [
  { id: "txt", label: "Plain text", extension: "txt", mime: "text/plain", binary: false, render: renderText },
  { id: "md", label: "Markdown", extension: "md", mime: "text/markdown", binary: false, render: renderMarkdown },
  { id: "compact", label: "Compact AI text", extension: "txt", mime: "text/plain", binary: false, render: renderCompact },
  { id: "chunks", label: "Chunked AI text", extension: "txt", mime: "text/plain", binary: false, render: renderChunks },
  { id: "vtt", label: "WebVTT", extension: "vtt", mime: "text/vtt", binary: false, render: (t) => renderVtt(t) },
  { id: "srt", label: "SRT", extension: "srt", mime: "application/x-subrip", binary: false, render: (t) => renderSrt(t) },
  { id: "json", label: "JSON", extension: "json", mime: "application/json", binary: false, render: (t) => renderJson(t) },
  { id: "csv", label: "CSV", extension: "csv", mime: "text/csv", binary: false, render: (t) => renderCsv(t) },
  {
    id: "docx",
    label: "Word (DOCX)",
    extension: "docx",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    binary: true,
    render: renderDocx
  },
  { id: "html", label: "Web page (HTML, with screenshots)", extension: "html", mime: "text/html", binary: false, render: renderHtml }
];
var FORMAT_IDS = EXPORTERS.map((exporter) => exporter.id);
function getExporter(id) {
  const exporter = EXPORTERS.find((candidate) => candidate.id === id);
  if (!exporter) throw new Error(`Unknown format: ${id}`);
  return exporter;
}
function isFormatId(value) {
  return typeof value === "string" && FORMAT_IDS.includes(value);
}

// src/core/settings.ts
var AI_EFFORTS = ["low", "medium", "high"];
var DEFAULT_SETTINGS = {
  defaultFormat: "md",
  timestamps: true,
  header: true,
  participants: true,
  meetingNotes: true,
  notesTemplate: "standard",
  screenshots: true,
  autoScreenshots: false,
  merge: true,
  filenameTemplate: "{title}_{date}",
  chunkTokens: 6e3,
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
  activeProjectId: "",
  aiEnabled: false,
  aiProvider: "anthropic",
  aiModel: PROVIDERS.anthropic.defaultModel,
  openaiModel: PROVIDERS.openai.defaultModel,
  aiEffort: "low",
  quickQuestions: [],
  aiWebSearch: true,
  aiNoticeAccepted: false,
  aiRememberKey: true
};
var DEFAULT_POLICY = {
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
  noticeText: ""
};
var DEFAULT_NOTICE = "This tool saves the transcript outside Microsoft Teams. Your organization can restrict that. Make sure that your organization and the meeting organizer permit the export. A saved file is not protected by retention or data loss prevention rules.";
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function bool(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}
function int(value, fallback, min, max) {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}
function strings(value, limit = 50) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => typeof item === "string" && item.length <= 500).slice(0, limit);
}
function selectors(value) {
  if (!isRecord(value)) return null;
  const read = (key) => typeof value[key] === "string" ? value[key].trim() : "";
  const result = {
    row: read("row"),
    speaker: read("speaker"),
    timestamp: read("timestamp"),
    text: read("text"),
    scroller: read("scroller")
  };
  return result.row ? result : null;
}
function sanitizeSettings(raw) {
  const source = isRecord(raw) ? raw : {};
  const aliases = /* @__PURE__ */ Object.create(null);
  if (isRecord(source.aliases)) {
    for (const [name, alias] of Object.entries(source.aliases)) {
      if (typeof alias === "string" && alias.trim() && name.length <= 200) aliases[name] = alias.trim().slice(0, 200);
    }
  }
  const template = typeof source.filenameTemplate === "string" && source.filenameTemplate.trim() ? source.filenameTemplate.trim().slice(0, 200) : DEFAULT_SETTINGS.filenameTemplate;
  return {
    defaultFormat: isFormatId(source.defaultFormat) ? source.defaultFormat : DEFAULT_SETTINGS.defaultFormat,
    timestamps: bool(source.timestamps, DEFAULT_SETTINGS.timestamps),
    header: bool(source.header, DEFAULT_SETTINGS.header),
    participants: bool(source.participants, DEFAULT_SETTINGS.participants),
    meetingNotes: bool(source.meetingNotes, DEFAULT_SETTINGS.meetingNotes),
    notesTemplate: typeof source.notesTemplate === "string" ? notesTemplate(source.notesTemplate).id : DEFAULT_SETTINGS.notesTemplate,
    screenshots: bool(source.screenshots, DEFAULT_SETTINGS.screenshots),
    autoScreenshots: bool(source.autoScreenshots, DEFAULT_SETTINGS.autoScreenshots),
    merge: bool(source.merge, DEFAULT_SETTINGS.merge),
    filenameTemplate: template,
    chunkTokens: int(source.chunkTokens, DEFAULT_SETTINGS.chunkTokens, 200, 2e5),
    chunkOverlapTokens: int(source.chunkOverlapTokens, DEFAULT_SETTINGS.chunkOverlapTokens, 0, 2e4),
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
    alertKeywords: strings(source.alertKeywords).map((keyword) => keyword.trim().slice(0, 100)).filter((keyword) => keyword.length > 0),
    activeProjectId: typeof source.activeProjectId === "string" ? source.activeProjectId.slice(0, 100) : "",
    aiEnabled: bool(source.aiEnabled, DEFAULT_SETTINGS.aiEnabled),
    aiProvider: AI_PROVIDERS.includes(source.aiProvider) ? source.aiProvider : DEFAULT_SETTINGS.aiProvider,
    // Any model name: the model list changes when the providers release models.
    aiModel: isModelId(source.aiModel) && source.aiModel.startsWith("claude-") ? source.aiModel : DEFAULT_SETTINGS.aiModel,
    openaiModel: isModelId(source.openaiModel) ? source.openaiModel : DEFAULT_SETTINGS.openaiModel,
    aiEffort: AI_EFFORTS.includes(source.aiEffort) ? source.aiEffort : DEFAULT_SETTINGS.aiEffort,
    quickQuestions: sanitizeQuestions(source.quickQuestions),
    aiWebSearch: bool(source.aiWebSearch, DEFAULT_SETTINGS.aiWebSearch),
    aiNoticeAccepted: bool(source.aiNoticeAccepted, DEFAULT_SETTINGS.aiNoticeAccepted),
    aiRememberKey: bool(source.aiRememberKey, DEFAULT_SETTINGS.aiRememberKey)
  };
}
function sanitizePolicy(raw) {
  const source = isRecord(raw) ? raw : {};
  let allowedFormats2 = null;
  if (Array.isArray(source.allowedFormats)) {
    const valid = source.allowedFormats.filter(isFormatId);
    allowedFormats2 = valid;
  }
  const policy = {
    exportDisabled: bool(source.exportDisabled, false),
    clipboardDisabled: bool(source.clipboardDisabled, false),
    allowedFormats: allowedFormats2,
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
    aiProviders: Array.isArray(source.aiProviders) ? AI_PROVIDERS.filter((provider) => source.aiProviders.includes(provider)) : [],
    quickQuestions: sanitizeQuestions(source.quickQuestions),
    noticeText: typeof source.noticeText === "string" ? source.noticeText.slice(0, 1e3) : ""
  };
  if (policy.allowedFormats && policy.allowedFormats.length === 0) policy.exportDisabled = true;
  return policy;
}
function allowedFormats(policy) {
  if (policy.exportDisabled) return [];
  return policy.allowedFormats ? [...policy.allowedFormats] : [...FORMAT_IDS];
}
function resolveFormat(requested, policy) {
  const allowed = allowedFormats(policy);
  if (allowed.includes(requested)) return requested;
  return allowed[0] ?? null;
}
function networkCaptureOn(settings, policy) {
  return settings.networkCapture && !policy.networkCaptureDisabled && !policy.exportDisabled;
}
function libraryOn(settings, policy) {
  return settings.saveToLibrary && !policy.libraryDisabled && !policy.exportDisabled;
}
function providerAllowed(policy, provider) {
  return policy.aiProviders.length === 0 || policy.aiProviders.includes(provider);
}
function aiOn(settings, policy) {
  return settings.aiEnabled && !policy.aiDisabled && !policy.exportDisabled && providerAllowed(policy, settings.aiProvider);
}
function aiModelOf(settings) {
  return settings.aiProvider === "openai" ? settings.openaiModel : settings.aiModel;
}
function aiWebSearchOn(settings, policy) {
  return aiOn(settings, policy) && settings.aiWebSearch && !policy.aiWebSearchDisabled;
}

// src/shared/messages.ts
function newMeetingText(result) {
  if (result.lines === 0) return "New meeting: nothing was recorded yet. The next captions start the recording.";
  const what = `The last meeting (${result.lines} lines)`;
  return result.saved ? `New meeting. ${what} is in Saved meetings. The next captions start a new recording.` : `New meeting. ${what} is kept as the earlier recording in the page control: select Save to download it.`;
}
var NO_FRAME_STATE = { found: false, adapter: null, network: false, captions: 0 };
function send(message) {
  try {
    return chrome.runtime.sendMessage(message).catch(() => void 0);
  } catch {
    return Promise.resolve(void 0);
  }
}

// src/shared/store.ts
var SETTINGS_KEY = "settings";
async function loadSettings() {
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return sanitizeSettings(stored[SETTINGS_KEY]);
}
async function saveSettings(patch) {
  const current = await loadSettings();
  const next = sanitizeSettings({ ...current, ...typeof patch === "function" ? patch(current) : patch });
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}
async function loadPolicyStrict() {
  return sanitizePolicy(await chrome.storage.managed.get(null));
}
async function loadPolicy() {
  try {
    return await loadPolicyStrict();
  } catch {
    return DEFAULT_POLICY;
  }
}
function onStoreChanged(callback) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && SETTINGS_KEY in changes || area === "managed") callback();
  });
}

export {
  shotKey,
  MAX_SCREENSHOTS,
  shotCaption,
  ownAlias,
  applyAliases,
  textRedactor,
  applyRedaction,
  NO_FILTER,
  filterTranscript,
  speakerStats,
  renderText,
  EXPORTERS,
  getExporter,
  AI_EFFORTS,
  DEFAULT_SETTINGS,
  DEFAULT_POLICY,
  DEFAULT_NOTICE,
  allowedFormats,
  resolveFormat,
  networkCaptureOn,
  libraryOn,
  providerAllowed,
  aiOn,
  aiModelOf,
  aiWebSearchOn,
  newMeetingText,
  NO_FRAME_STATE,
  send,
  loadSettings,
  saveSettings,
  loadPolicyStrict,
  loadPolicy,
  onStoreChanged
};
