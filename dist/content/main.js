"use strict";
(() => {
  // src/core/record-limits.ts
  var MAX_FIELD = 8192;
  var MAX_RECORD_LINES = 2e4;
  var MAX_RECORD_BYTES = 4 * 1024 * 1024;

  // src/shared/capture-boundary.ts
  var TEAMS = /* @__PURE__ */ new Set(["https://teams.microsoft.com", "https://teams.cloud.microsoft", "https://gov.teams.microsoft.us", "https://dod.teams.microsoft.us"]);
  var isTeamsOrigin = (origin) => TEAMS.has(origin);
  var MAX_LOCAL_BYTES = 128 * 1024 * 1024;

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
  function isTimestampText(text) {
    return parseTimestamp(text) !== null;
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
  function localIso(epochMs) {
    const date = new Date(epochMs);
    const offset = -date.getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    const abs = Math.abs(offset);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1, 2)}-${pad(date.getDate(), 2)}T${pad(date.getHours(), 2)}:${pad(date.getMinutes(), 2)}:${pad(date.getSeconds(), 2)}${sign}${pad(Math.floor(abs / 60), 2)}:${pad(abs % 60, 2)}`;
  }

  // src/core/completeness.ts
  function checkCompleteness(input) {
    const { rows, expectedCount, cancelled, hitLimit, interrupted } = input;
    const warnings = [];
    let complete = true;
    if (cancelled) {
      warnings.push("You stopped the capture. The transcript is not complete.");
      complete = false;
    }
    if (hitLimit) {
      warnings.push("The capture stopped at its step limit. Lines at the end can be missing.");
      complete = false;
    }
    if (interrupted) {
      warnings.push("The transcript panel stopped scrolling or updating before the end. Lines may be missing.");
      complete = false;
    }
    if (rows.length === 0) {
      warnings.push("The capture found no transcript lines.");
      return { complete: false, warnings };
    }
    const indexes = rows.map((row) => row.index).filter((index) => index !== null);
    const allIndexed = indexes.length === rows.length;
    const captured = allIndexed ? new Set(indexes).size : rows.length;
    if (expectedCount !== null && expectedCount > 0 && captured < expectedCount) {
      warnings.push(`The page shows ${expectedCount} list items. The capture has ${captured}.`);
      complete = false;
    }
    if (allIndexed && indexes.length > 1) {
      const sorted = [...indexes].sort((a, b) => a - b);
      let gaps = 0;
      for (let position = 1; position < sorted.length; position += 1) {
        const previous2 = sorted[position - 1] ?? 0;
        const current = sorted[position] ?? 0;
        if (current - previous2 > 1) gaps += current - previous2 - 1;
      }
      if (gaps > 0) {
        warnings.push(`${gaps} line positions are missing between the first line and the last line.`);
        complete = false;
      }
    }
    let backward = 0;
    let previousMs = null;
    let clock = false;
    for (const row of rows) {
      const parsed = row.timestamp ? parseTimestamp(row.timestamp) : null;
      if (!parsed) continue;
      if (parsed.clock) clock = true;
      if (previousMs !== null && parsed.ms < previousMs) backward += 1;
      previousMs = parsed.ms;
    }
    if (backward > 0 && !clock) {
      warnings.push(`${backward} timestamps are earlier than the line before them. Check the line order.`);
    }
    const withoutTime = rows.filter((row) => !row.timestamp && (row.startMs ?? null) === null).length;
    if (withoutTime > 0) {
      warnings.push(`${withoutTime} lines have no timestamp.`);
    }
    return { complete, warnings };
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
    const words2 = text.split(" ").filter((word) => word.length > 0).length;
    return Math.min(MAX_ESTIMATE_MS, Math.max(MIN_SEGMENT_MS, words2 * WORD_MS));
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
  function speakerName(transcript, id) {
    return transcript.speakers.find((speaker) => speaker.id === id)?.name ?? UNKNOWN_SPEAKER;
  }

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
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r\n?|\n/g, " ");
  }
  function renderVtt(transcript) {
    const title = escapeVtt(transcript.meeting.title);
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

  // src/core/screenshots.ts
  var SHOT_PREFIX = "shot:";
  var shotKey = (id) => `${SHOT_PREFIX}${id}`;
  var MAX_SCREENSHOTS = 300;
  var MAX_SHOT_SIDE = 1920;
  function newShotId(now, random = Math.random) {
    return `s${now.toString(36)}${Math.floor(random() * 1048576).toString(36)}`;
  }
  function shotMeeting(start, shots2, now = 0) {
    const first2 = shots2.find((s) => s.receipt)?.takenAt;
    const when = first2 && (!start || first2 < start) ? first2 : start || now;
    return when ? `rec-${when}` : void 0;
  }
  function sanitizeScreenshots(value) {
    if (!Array.isArray(value)) return [];
    const result = [];
    for (const item of value.slice(0, MAX_SCREENSHOTS)) {
      if (typeof item !== "object" || item === null) continue;
      const record = item;
      if (typeof record.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(record.id)) continue;
      if (typeof record.takenAt !== "number" || typeof record.width !== "number" || typeof record.height !== "number") continue;
      const shot = {
        id: record.id,
        takenAt: record.takenAt,
        offsetMs: typeof record.offsetMs === "number" ? record.offsetMs : null,
        width: record.width,
        height: record.height,
        trigger: record.trigger === "auto" ? "auto" : "manual"
      };
      if (typeof record.receipt === "string" && record.receipt.length === 36) shot.receipt = record.receipt;
      if (typeof record.sharer === "string" && record.sharer.trim()) shot.sharer = record.sharer.trim().slice(0, 120);
      if (typeof record.data === "string" && /^data:image\/(jpeg|png|webp);base64,/.test(record.data)) shot.data = record.data;
      result.push(shot);
    }
    return result;
  }
  function withOffsets(shots2, startedAt) {
    return shots2.map((shot) => ({ ...shot, offsetMs: startedAt > 0 ? Math.max(0, shot.takenAt - startedAt) : null }));
  }
  function shotsInRange(shots2, fromMs, toMs) {
    return shots2.filter((shot) => {
      if (shot.offsetMs === null) return fromMs === null && toMs === null;
      return (fromMs === null || shot.offsetMs >= fromMs) && (toMs === null || shot.offsetMs <= toMs);
    });
  }
  function placeScreenshots(blocks, shots2) {
    const sorted = [...shots2 ?? []].sort((a, b) => (a.offsetMs ?? Infinity) - (b.offsetMs ?? Infinity) || a.takenAt - b.takenAt);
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
  function imageDifference(a, b, tolerance = 24) {
    if (a.length === 0 || a.length !== b.length) return 1;
    let changed = 0;
    for (let index = 0; index < a.length; index += 1) {
      if (Math.abs((a[index] ?? 0) - (b[index] ?? 0)) > tolerance) changed += 1;
    }
    return changed / a.length;
  }
  var AUTO_CHANGE = 0.08;
  function isBlank(gray) {
    if (gray.length === 0) return true;
    let min = 255;
    let max = 0;
    for (const value of gray) {
      if (value < min) min = value;
      if (value > max) max = value;
    }
    return max - min < 8;
  }
  function fitSize(width, height, max = MAX_SHOT_SIDE) {
    const scale = Math.min(1, max / Math.max(width, height, 1));
    return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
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

  // src/core/participants.ts
  var MAX_PARTICIPANTS = 2e3;
  var MAX_TEXT = 200;
  var EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
  var ROLES = [
    [/^co-?organi[sz]er$/i, "Co-organizer"],
    [/^organi[sz]er$/i, "Organizer"],
    [/^presenter$/i, "Presenter"],
    [/^attendee$/i, "Attendee"]
  ];
  var DETAILS = [
    [/^(meeting )?guest$/i, "Guest"],
    [/^external$/i, "External"],
    [/^unverified$/i, "Unverified"],
    [/^(waiting )?in (the )?lobby$/i, "In the lobby"],
    [/^(joined )?by phone$|^phone$/i, "By phone"]
  ];
  var TRANSIENT = /^(you|me|muted|unmuted|mic(rophone)? (is )?(off|on|muted)|camera (is )?(off|on)|video (is )?(off|on)|speaking|is speaking|talking|(hand )?raised( hand)?|raised|presenting|is presenting|sharing|pinned|spotlighted|more options|more actions|mute|unmute|pin|spotlight|remove|remove (from|participant).*|make (a )?(presenter|attendee)|admit|deny|view profile|chat|call|available|away|busy|do not disturb|offline|be right back|in a (call|meeting)|on the phone|out of office|presenting now|\d+)$/i;
  function clean(text) {
    return (text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_TEXT);
  }
  function roleOf(token) {
    return ROLES.find(([pattern]) => pattern.test(token))?.[1];
  }
  function detailOf(token) {
    return DETAILS.find(([pattern]) => pattern.test(token))?.[1];
  }
  function splitName(raw) {
    const tokens = [];
    let name = clean(raw);
    for (; ; ) {
      const match = /\s*[([]([^()[\]]{1,40})[)\]]\s*$/.exec(name);
      if (!match) break;
      tokens.push(match[1].trim());
      name = name.slice(0, match.index).trim();
    }
    return { name, tokens };
  }
  function participantFromRoster(lines, labels = []) {
    const texts = lines.map(clean).filter((text) => text.length > 0);
    const tokens = [...texts, ...labels.flatMap((label) => clean(label).split(/\s*[,;|\u00b7]\s*/))].filter((text) => text.length > 0);
    const email = tokens.map((token) => EMAIL.exec(token)?.[0]).find((value) => value !== void 0);
    let name = "";
    const found = [];
    for (const text of texts.length > 0 ? texts : tokens) {
      if (EMAIL.test(text) && text.replace(EMAIL, "").trim() === "") continue;
      const split = splitName(text);
      if (!split.name || roleOf(split.name) || detailOf(split.name) || TRANSIENT.test(split.name)) continue;
      name = split.name;
      found.push(...split.tokens);
      break;
    }
    if (!name) return null;
    let role;
    const details = [];
    for (const token of [...found, ...tokens]) {
      const split = splitName(token);
      for (const part of [split.name, ...split.tokens]) {
        if (!part || part === name || EMAIL.test(part) || TRANSIENT.test(part)) continue;
        const asRole = roleOf(part);
        if (asRole) {
          role ??= asRole;
          continue;
        }
        const detail = detailOf(part);
        if (detail && !details.includes(detail)) details.push(detail);
      }
    }
    for (const text of texts) {
      const split = splitName(text);
      if (split.name === name || roleOf(split.name) || detailOf(split.name) || TRANSIENT.test(split.name)) continue;
      if (EMAIL.test(text) || text.length > 60 || details.includes(split.name)) continue;
      details.push(split.name);
    }
    return {
      name,
      ...email ? { email } : {},
      ...role ? { role } : {},
      ...details.length > 0 ? { details: details.slice(0, 6) } : {},
      status: "joined"
    };
  }
  var COLUMNS = [
    [/^(full )?name$|^participant$|^attendee$|^display name$/i, "name"],
    [/e-?mail/i, "email"],
    [/participant id|upn|user principal/i, "upn"],
    [/first join|join time|^joined$|^join$/i, "firstJoin"],
    [/last leave|leave time|^left$|^leave$/i, "lastLeave"],
    [/duration|time in meeting/i, "duration"],
    [/^role$/i, "role"]
  ];
  function attendanceParticipants(headers, rows) {
    const columns = headers.map((header) => COLUMNS.find(([pattern]) => pattern.test(clean(header)))?.[1] ?? null);
    const nameAt = columns.indexOf("name");
    if (nameAt < 0) return null;
    const facts = ["email", "upn", "firstJoin", "lastLeave", "duration"];
    if (!facts.some((column) => columns.includes(column))) return null;
    const result = [];
    for (const row of rows) {
      const value = (column) => {
        const at = columns.indexOf(column);
        return at < 0 ? "" : clean(row[at]);
      };
      const { name, tokens } = splitName(value("name"));
      if (!name || name === clean(headers[nameAt])) continue;
      const email = EMAIL.exec(value("email"))?.[0] ?? EMAIL.exec(value("upn"))?.[0];
      const role = roleOf(value("role")) ?? (value("role") || void 0);
      const details = tokens.map((token) => detailOf(token) ?? token).filter((token) => !roleOf(token));
      const participant = { name, status: "joined" };
      if (email) participant.email = email;
      if (role) participant.role = role;
      if (details.length > 0) participant.details = details;
      for (const column of ["firstJoin", "lastLeave", "duration"]) {
        const text = value(column);
        if (text) participant[column] = text;
      }
      result.push(participant);
    }
    return result;
  }
  function nameKey(name) {
    return name.toLowerCase().replace(/\s+/g, " ").trim();
  }
  function mergeParticipants(base, incoming) {
    const result = base.map((participant) => ({ ...participant, ...participant.details ? { details: [...participant.details] } : {} }));
    for (const next of incoming) {
      const email = next.email?.toLowerCase();
      let match = email ? result.find((item) => item.email?.toLowerCase() === email) : void 0;
      match ??= result.find((item) => nameKey(item.name) === nameKey(next.name) && (!item.email || !email || item.email.toLowerCase() === email));
      if (!match) {
        if (result.length < MAX_PARTICIPANTS) result.push({ ...next, ...next.details ? { details: [...next.details] } : {} });
        continue;
      }
      match.email ??= next.email;
      match.role ??= next.role;
      if (next.status === "joined" || !match.status) match.status = next.status ?? match.status;
      for (const detail of next.details ?? []) {
        match.details ??= [];
        if (!match.details.includes(detail)) match.details.push(detail);
      }
      match.firstJoin ??= next.firstJoin;
      if (next.lastLeave) match.lastLeave = next.lastLeave;
      if (next.duration) match.duration = next.duration;
    }
    return result;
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
  function listParticipants(participants2, speakerNames) {
    const spoken = new Set(speakerNames.map(nameKey));
    const listed = (participants2 ?? []).map((participant) => ({ participant, spoke: spoken.has(nameKey(participant.name)) }));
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
  function participantSection(participants2, speakerNames) {
    if (!participants2 || participants2.length === 0) return [];
    return listParticipants(participants2, speakerNames).map(participantLine);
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
    const { recordingId: _localId, ...capture2 } = transcript.capture;
    const data = { ...transcript, capture: capture2, ...transcript.screenshots ? { screenshots: transcript.screenshots.map(({ takenAt, offsetMs: offsetMs2, width, height, sharer, trigger }) => ({ takenAt, offsetMs: offsetMs2, width, height, sharer, trigger })) } : {} };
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
    const document2 = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
    const encoder = new TextEncoder();
    const parts = [
      { name: "[Content_Types].xml", data: encoder.encode(CONTENT_TYPES) },
      { name: "_rels/.rels", data: encoder.encode(ROOT_RELS) },
      { name: "word/document.xml", data: encoder.encode(document2) }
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

  // src/core/sync.ts
  function sameSegment(a, b) {
    return a === b || a.i === b.i && a.key === b.key && a.speaker === b.speaker && a.startMs === b.startMs && a.endMs === b.endMs && a.endEstimated === b.endEstimated && a.text === b.text;
  }
  function commonPrefix(a, b) {
    const length = Math.min(a.length, b.length);
    let index = 0;
    while (index < length && sameSegment(a[index], b[index])) index += 1;
    return index;
  }
  function tail(transcript, keep) {
    return keep > 0 ? { ...transcript, segments: transcript.segments.slice(keep) } : transcript;
  }

  // src/core/parsers.ts
  var CUE_TIME_RE = /^\s*((?:\d+:)?\d+:\d+[.,]\d+)\s+-->\s+((?:\d+:)?\d+:\d+[.,]\d+)/;
  function decodeEntities(text) {
    return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  }
  function cueText(payload) {
    const chunks = [];
    let cursor = 0;
    while (cursor < payload.length) {
      const open = payload.indexOf("<", cursor);
      if (open < 0) {
        chunks.push(payload.slice(cursor));
        break;
      }
      const close = payload.indexOf(">", open + 1);
      if (close < 0) {
        chunks.push(payload.slice(cursor));
        break;
      }
      chunks.push(payload.slice(cursor, open));
      cursor = close + 1;
    }
    return decodeEntities(chunks.join("")).trim();
  }
  function parseVtt(source) {
    const rows = [];
    const text = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    if (!/^WEBVTT/.test(text)) return rows;
    for (const block of text.split(/\n{2,}/)) {
      const lines = block.split("\n").filter((line) => line.trim().length > 0);
      const timeIndex = lines.findIndex((line) => CUE_TIME_RE.test(line));
      if (timeIndex < 0) continue;
      const match = CUE_TIME_RE.exec(lines[timeIndex] ?? "");
      if (!match) continue;
      const start = parseTimestamp(match[1] ?? "");
      const end = parseTimestamp(match[2] ?? "");
      if (!start) continue;
      const payload = lines.slice(timeIndex + 1).join(" ");
      const voice = /<v(?:\.[^\s>]*)?\s+([^>]+)>/.exec(payload);
      const speaker = voice ? decodeEntities(voice[1] ?? "").trim() : null;
      const spoken = cueText(payload);
      if (!spoken) continue;
      rows.push({
        key: `vtt-${rows.length}`,
        index: rows.length,
        speaker,
        timestamp: null,
        startMs: start.ms,
        endMs: end ? end.ms : null,
        text: spoken
      });
    }
    return rows;
  }
  function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  function offsetMs(value) {
    if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
    if (typeof value === "string") return parseTimestamp(value)?.ms ?? null;
    return null;
  }
  function parseStreamJson(value) {
    if (!isRecord(value) || !Array.isArray(value.entries)) return null;
    const rows = [];
    for (const entry of value.entries) {
      if (!isRecord(entry) || typeof entry.text !== "string") return null;
      const speaker = typeof entry.speakerDisplayName === "string" && entry.speakerDisplayName.trim() ? entry.speakerDisplayName : null;
      rows.push({
        key: typeof entry.id === "string" ? entry.id : `net-${rows.length}`,
        index: rows.length,
        speaker,
        timestamp: null,
        startMs: offsetMs(entry.startOffset),
        endMs: offsetMs(entry.endOffset),
        text: entry.text
      });
    }
    if (rows.length === 0) return null;
    const withTime = rows.filter((row) => row.startMs !== null).length;
    return withTime >= rows.length / 2 ? rows : null;
  }
  function parseTranscriptPayload(body) {
    const trimmed = body.trimStart();
    if (trimmed.startsWith("WEBVTT") || trimmed.startsWith("\uFEFFWEBVTT")) {
      const rows = parseVtt(trimmed);
      return rows.length > 0 ? rows : null;
    }
    if (trimmed.startsWith("{")) {
      try {
        return parseStreamJson(JSON.parse(trimmed));
      } catch {
        return null;
      }
    }
    return null;
  }

  // src/core/questions.ts
  var MAX_QUESTIONS = 12;
  var MAX_QUESTION_LABEL = 40;
  var MAX_QUESTION_PROMPT = 2e3;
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

  // src/core/library.ts
  var annotationsKey = (id) => `notes:${id}`;
  var MAX_NOTE_LENGTH = 2e3;
  var MAX_NOTES = 500;
  var MAX_MARKS = 5e3;
  function hash(text) {
    let value = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
      value ^= text.charCodeAt(index);
      value = Math.imul(value, 16777619);
    }
    return (value >>> 0).toString(36);
  }
  function recapToReplace(previous2, next) {
    if (!previous2 || previous2.id === next.id) return void 0;
    const same = previous2.href === next.href && previous2.title === next.title && previous2.first === next.first;
    return same && next.lines >= previous2.lines ? previous2.id : void 0;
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
  function escape2(text) {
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
      pattern: new RegExp(`(?:^|[^\\p{L}\\p{N}])${escape2(keyword).replace(/\s+/g, "\\s+")}(?=$|[^\\p{L}\\p{N}])`, "iu")
    }));
    return (text) => patterns.filter(({ pattern }) => pattern.test(text)).map(({ keyword }) => keyword);
  }

  // src/core/pipeline.ts
  function redactionRules(settings2, policy2) {
    return {
      email: settings2.redactEmail || policy2.forceRedaction,
      phone: settings2.redactPhone || policy2.forceRedaction,
      custom: [...policy2.redactionPatterns, ...settings2.redactCustom]
    };
  }
  function prepare(model, settings2, policy2, filter = NO_FILTER, annotations) {
    let transcript = filterTranscript(model, filter);
    transcript = applyAliases(transcript, settings2.aliases, settings2.anonymize);
    if (annotations) transcript = withAnnotations(transcript, annotations, filter);
    if (settings2.anonymize) delete transcript.meetingNotes;
    const result = applyRedaction(transcript, redactionRules(settings2, policy2));
    if (policy2.participantsDisabled) delete result.transcript.participants;
    if (policy2.screenshotsDisabled) delete result.transcript.screenshots;
    else if (result.transcript.screenshots) {
      result.transcript.screenshots = result.transcript.screenshots.map(({ data: _inline, ...ref }) => ref);
    }
    return { transcript: result.transcript, redactions: result.count, invalidPatterns: result.invalid };
  }
  function exportOptions(settings2) {
    return {
      timestamps: settings2.timestamps,
      header: settings2.header,
      participants: settings2.participants,
      merge: settings2.merge,
      chunkTokens: settings2.chunkTokens,
      chunkOverlapTokens: settings2.chunkOverlapTokens
    };
  }
  var ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;
  function buildFilename(template, transcript, format) {
    const exporter = getExporter(format);
    const stamp2 = transcript.meeting.start ?? transcript.capture.capturedAt;
    const date = isoDate(stamp2) || "undated";
    const time = isoClock(stamp2);
    const values = {
      title: transcript.meeting.title,
      date,
      time,
      format
    };
    const base = template.replace(/\{(\w+)\}/g, (whole, key) => values[key] ?? whole).replace(ILLEGAL, " ").replace(/[\s_]+/g, "_").replace(/^[._-]+|[._-]+$/g, "").slice(0, 120);
    return `${base || "transcript"}.${exporter.extension}`;
  }
  function renderExport(prepared, format, settings2) {
    const exporter = getExporter(format);
    const data = { ...prepared };
    if (!settings2.participants) delete data.participants;
    if (!settings2.meetingNotes) delete data.meetingNotes;
    if (!settings2.screenshots) delete data.screenshots;
    return {
      format,
      data: exporter.render(data, exportOptions(settings2)),
      filename: buildFilename(settings2.filenameTemplate, prepared, format),
      mime: exporter.mime,
      binary: exporter.binary
    };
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
  function isModelId(value) {
    return typeof value === "string" && /^[a-z0-9][a-z0-9._-]{1,99}$/.test(value);
  }
  var CATALOG_UPDATED = models_default.updatedAt ?? "";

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
  function isRecord2(value) {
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
    if (!isRecord2(value)) return null;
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
    const source = isRecord2(raw) ? raw : {};
    const aliases = /* @__PURE__ */ Object.create(null);
    if (isRecord2(source.aliases)) {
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
    const source = isRecord2(raw) ? raw : {};
    let allowedFormats2 = null;
    if (Array.isArray(source.allowedFormats)) {
      const valid = source.allowedFormats.filter(isFormatId);
      allowedFormats2 = valid;
    }
    const policy2 = {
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
    if (policy2.allowedFormats && policy2.allowedFormats.length === 0) policy2.exportDisabled = true;
    return policy2;
  }
  function allowedFormats(policy2) {
    if (policy2.exportDisabled) return [];
    return policy2.allowedFormats ? [...policy2.allowedFormats] : [...FORMAT_IDS];
  }
  function resolveFormat(requested, policy2) {
    const allowed = allowedFormats(policy2);
    if (allowed.includes(requested)) return requested;
    return allowed[0] ?? null;
  }
  function networkCaptureOn(settings2, policy2) {
    return settings2.networkCapture && !policy2.networkCaptureDisabled && !policy2.exportDisabled;
  }
  function captionCaptureOn(settings2, policy2) {
    return settings2.captureCaptions && !policy2.captionCaptureDisabled && !policy2.exportDisabled;
  }
  function libraryOn(settings2, policy2) {
    return settings2.saveToLibrary && !policy2.libraryDisabled && !policy2.exportDisabled;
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

  // src/shared/actions.ts
  async function clipboardAllowed() {
    try {
      const policy2 = await loadPolicyStrict();
      return !policy2.clipboardDisabled && !policy2.exportDisabled;
    } catch {
      return false;
    }
  }
  async function copyText(text) {
    if (!await clipboardAllowed()) return false;
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
    }
    if (location.protocol !== "chrome-extension:") return false;
    if (!await clipboardAllowed()) return false;
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      const done = document.execCommand("copy");
      area.remove();
      return done;
    } catch {
      return false;
    }
  }
  function downloadRendered(rendered) {
    const type = rendered.binary ? rendered.mime : `${rendered.mime};charset=utf-8`;
    const blob = new Blob([rendered.data], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = rendered.filename;
    link.style.display = "none";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 3e4);
  }

  // src/shared/messages.ts
  function newMeetingText(result) {
    if (result.lines === 0) return "New meeting: nothing was recorded yet. The next captions start the recording.";
    const what = `The last meeting (${result.lines} lines)`;
    return result.saved ? `New meeting. ${what} is in Saved meetings. The next captions start a new recording.` : `New meeting. ${what} is kept as the earlier recording in the page control: select Save to download it.`;
  }
  function send(message) {
    try {
      return chrome.runtime.sendMessage(message).catch(() => void 0);
    } catch {
      return Promise.resolve(void 0);
    }
  }

  // src/content/adapters/dom.ts
  var HIDDEN_CLASS_RE = /(^|[\s_-])(sr-only|visually-?hidden|screen-?reader(-?only)?|offscreen)([\s_-]|$)/i;
  var INDEX_ATTRIBUTES = ["data-list-index", "aria-posinset", "data-index", "data-item-index"];
  function textOf(element) {
    return (element?.textContent ?? "").replace(/[\u00a0\s]+/g, " ").trim();
  }
  function isVisuallyHidden(element) {
    const className = typeof element.className === "string" ? element.className : "";
    if (className && HIDDEN_CLASS_RE.test(className)) return true;
    const view = element.ownerDocument.defaultView;
    if (!view) return false;
    try {
      const style = view.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden") return true;
      if (style.position === "absolute" || style.position === "fixed") {
        const clipped = style.clip === "rect(0px, 0px, 0px, 0px)" || style.clipPath === "inset(50%)";
        const tiny = parseFloat(style.width) <= 1 && parseFloat(style.height) <= 1;
        if (clipped || tiny) return true;
      }
    } catch {
    }
    return false;
  }
  function isScrollable(element) {
    if (!(element instanceof element.ownerDocument.defaultView.HTMLElement)) return false;
    if (element.getAttribute("data-is-scrollable") === "true") return true;
    if (element.scrollHeight <= element.clientHeight + 4) return false;
    try {
      const overflow = element.ownerDocument.defaultView.getComputedStyle(element).overflowY;
      return overflow === "auto" || overflow === "scroll" || overflow === "overlay";
    } catch {
      return false;
    }
  }
  function scrollableAncestor(element) {
    let current = element;
    while (current && current !== current.ownerDocument.documentElement) {
      if (isScrollable(current)) return current;
      current = current.parentElement;
    }
    return null;
  }
  function findScroller(root, selector) {
    if (selector) {
      try {
        const chosen = root.closest(selector) ?? root.querySelector(selector);
        if (chosen instanceof root.ownerDocument.defaultView.HTMLElement) return chosen;
      } catch {
      }
    }
    const above = scrollableAncestor(root);
    if (above) return above;
    for (const candidate of root.querySelectorAll('[data-is-scrollable="true"], *')) {
      if (isScrollable(candidate)) return candidate;
    }
    return null;
  }
  function ariaSetSize(root) {
    let best = null;
    for (const element of root.querySelectorAll("[aria-setsize]")) {
      const value = Number(element.getAttribute("aria-setsize"));
      if (Number.isInteger(value) && value > 0 && (best === null || value > best)) best = value;
    }
    return best;
  }
  function listIndex(row, root) {
    let current = row;
    while (current) {
      for (const attribute of INDEX_ATTRIBUTES) {
        const raw = current.getAttribute(attribute);
        if (raw !== null && raw !== "") {
          const value = Number(raw);
          if (Number.isInteger(value) && value >= 0) return attribute === "aria-posinset" ? value - 1 : value;
        }
      }
      if (current === root) break;
      current = current.parentElement;
    }
    return null;
  }
  function hashText(text) {
    let hash2 = 5381;
    for (let index = 0; index < text.length; index += 1) hash2 = (hash2 << 5) + hash2 + text.charCodeAt(index) | 0;
    return (hash2 >>> 0).toString(36);
  }
  function assignKeys(rows) {
    const perIndex = /* @__PURE__ */ new Map();
    for (const row of rows) {
      if (row.index !== null) {
        const ordinal = perIndex.get(row.index) ?? 0;
        perIndex.set(row.index, ordinal + 1);
        row.key = `i${row.index}.${ordinal}`;
      } else if (row.elementId) {
        row.key = `#${row.elementId}`;
      } else {
        row.key = `h${hashText(`${row.speaker ?? ""}|${row.timestamp ?? ""}|${row.text}`)}`;
      }
    }
  }

  // src/content/adapters/heuristic.ts
  var ROW_TIMESTAMP_RE = /^(?:\d{1,2}:)?\d{1,2}:\d{2}(?:\s?[AaPp]\.?\s?[Mm]\.?)?$/;
  var HINT_RE = /transcript/i;
  var HINT_SELECTOR = '[class*="transcript" i], [id*="transcript" i], [data-tid*="transcript" i], [data-testid*="transcript" i], [data-automationid*="transcript" i]';
  var MIN_TIMESTAMPS = 3;
  var MAX_TEXT_NODES = 6e4;
  var MAX_SPEAKER_LENGTH = 80;
  function clean2(text) {
    return (text ?? "").replace(/[\u00a0\s]+/g, " ").trim();
  }
  function textChunks(scope2, limit = MAX_TEXT_NODES) {
    const chunks = [];
    const hiddenCache = /* @__PURE__ */ new Map();
    const hidden = (element) => {
      let current = element;
      while (current && current !== scope2.parentElement) {
        let value = hiddenCache.get(current);
        if (value === void 0) {
          value = isVisuallyHidden(current);
          hiddenCache.set(current, value);
        }
        if (value) return true;
        if (current === scope2) break;
        current = current.parentElement;
      }
      return false;
    };
    const walker = scope2.ownerDocument.createTreeWalker(
      scope2,
      4
      /* NodeFilter.SHOW_TEXT */
    );
    let visited = 0;
    for (let node = walker.nextNode(); node && visited < limit; node = walker.nextNode()) {
      visited += 1;
      const text = clean2(node.nodeValue);
      if (!text) continue;
      const parent = node.parentElement;
      if (!parent || parent.closest("script, style, noscript, template")) continue;
      if (hidden(parent)) continue;
      chunks.push({ text, node });
    }
    return chunks;
  }
  function timestampElements(scope2) {
    const elements = [];
    const walker = scope2.ownerDocument.createTreeWalker(
      scope2,
      4
      /* NodeFilter.SHOW_TEXT */
    );
    let visited = 0;
    for (let node = walker.nextNode(); node && visited < MAX_TEXT_NODES; node = walker.nextNode()) {
      visited += 1;
      const raw = node.nodeValue ?? "";
      if (raw.length > 40) continue;
      const text = clean2(raw);
      if (text.length < 4 || text.length > 14 || !ROW_TIMESTAMP_RE.test(text)) continue;
      const parent = node.parentElement;
      if (!parent || parent.closest("script, style, noscript, template")) continue;
      let hidden = false;
      for (let current = parent; current && !hidden; current = current === scope2 ? null : current.parentElement) {
        hidden = isVisuallyHidden(current);
      }
      if (!hidden) elements.push(parent);
    }
    return elements;
  }
  function hasTranscriptHint(element) {
    for (let current = element; current; current = current.parentElement) {
      const marker = `${current.id} ${typeof current.className === "string" ? current.className : ""} ${current.getAttribute("data-tid") ?? ""} ${current.getAttribute("data-testid") ?? ""} ${current.getAttribute("data-automationid") ?? ""}`;
      if (HINT_RE.test(marker)) return true;
    }
    return element.querySelector(HINT_SELECTOR) !== null;
  }
  function commonAncestor(elements) {
    const first2 = elements[0];
    if (!first2) return null;
    let ancestor = first2.parentElement;
    while (ancestor && !elements.every((element) => ancestor.contains(element))) {
      ancestor = ancestor.parentElement;
    }
    return ancestor;
  }
  function rowElements(root, stamps) {
    const counts = /* @__PURE__ */ new Map();
    for (const stamp2 of stamps) {
      for (let current = stamp2; current && current !== root; current = current.parentElement) {
        counts.set(current, (counts.get(current) ?? 0) + 1);
      }
    }
    return stamps.map((stamp2) => {
      let row = stamp2;
      for (let parent = stamp2.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if ((counts.get(parent) ?? 0) !== 1) break;
        row = parent;
      }
      return row;
    });
  }
  function isInitials(text) {
    return text.length <= 3 && text === text.toUpperCase() && new RegExp("^\\p{L}+$", "u").test(text);
  }
  function readRow(row, stamp2, stampSet, root) {
    const before = [];
    const after = [];
    let timestamp = null;
    for (const chunk of textChunks(row, 2e3)) {
      if (chunk.node.parentElement === stamp2 && timestamp === null) {
        timestamp = chunk.text;
      } else if (timestamp === null) {
        before.push(chunk.text);
      } else {
        after.push(chunk.text);
      }
    }
    if (after.length === 0 && before.length === 0) {
      for (let sibling = row.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
        if (stampSet.has(sibling) || [...stampSet].some((other) => sibling.contains(other))) break;
        after.push(...textChunks(sibling, 500).map((chunk) => chunk.text));
      }
    }
    let names = before.filter((part) => !(isInitials(part) && before.length > 1));
    let text = after.join(" ");
    if (!text && names.length > 1) {
      text = names.slice(1).join(" ");
      names = names.slice(0, 1);
    } else if (!text && names.length === 1) {
      text = names[0] ?? "";
      names = [];
    }
    if (!text) return null;
    const speaker = names[0] && names[0].length <= MAX_SPEAKER_LENGTH ? names[0] : null;
    return {
      key: "",
      index: listIndex(row, root),
      speaker,
      timestamp,
      text,
      elementId: row.id || void 0
    };
  }
  var heuristicAdapter = {
    id: "heuristic",
    find(doc, force = false) {
      if (!doc.body) return null;
      if (!force && !doc.querySelector(HINT_SELECTOR)) return null;
      const stamps = timestampElements(doc.body);
      if (stamps.length < MIN_TIMESTAMPS) return null;
      const groups = /* @__PURE__ */ new Map();
      for (const stamp2 of stamps) {
        const scroller = scrollableAncestor(stamp2);
        const group = groups.get(scroller) ?? [];
        group.push(stamp2);
        groups.set(scroller, group);
      }
      const candidates = [...groups.entries()].map(([scroller, group]) => ({ root: scroller ?? commonAncestor(group), size: group.length })).filter((candidate) => candidate.root !== null).filter((candidate) => candidate.size >= MIN_TIMESTAMPS).sort((a, b) => b.size - a.size);
      for (const candidate of candidates) {
        if (force || hasTranscriptHint(candidate.root)) return candidate.root;
      }
      return null;
    },
    read(root) {
      const stamps = timestampElements(root);
      const stampSet = new Set(stamps);
      const rowsByElement = rowElements(root, stamps);
      const rows = [];
      stamps.forEach((stamp2, position) => {
        const element = rowsByElement[position];
        if (!element) return;
        const row = readRow(element, stamp2, stampSet, root);
        if (row) rows.push(row);
      });
      assignKeys(rows);
      return rows.map(({ elementId: _unused, ...row }) => row);
    },
    scroller(root) {
      return findScroller(root);
    },
    expectedCount(root) {
      return ariaSetSize(root);
    }
  };

  // src/content/adapters/selector.ts
  var CELL_SELECTOR = '[data-list-index], [role="listitem"], [role="group"]';
  function queryAll(scope2, selector) {
    if (!selector) return [];
    try {
      return [...scope2.querySelectorAll(selector)];
    } catch {
      return [];
    }
  }
  function queryFirst(scope2, selector) {
    return queryAll(scope2, selector)[0] ?? null;
  }
  function selectorAdapter(set) {
    const readRow2 = (row, root) => {
      const cell = row.closest(CELL_SELECTOR);
      const speakerElement = queryFirst(row, set.speaker) ?? (cell ? queryFirst(cell, set.speaker) : null);
      const timestampElement = queryAll(row, set.timestamp).find((element) => isTimestampText(textOf(element))) ?? (cell ? queryAll(cell, set.timestamp).find((element) => isTimestampText(textOf(element))) : void 0);
      const text = queryAll(row, set.text).map((element) => textOf(element)).filter((part) => part.length > 0).join(" ");
      if (!text) return null;
      return {
        key: "",
        index: listIndex(row, root),
        speaker: textOf(speakerElement) || null,
        timestamp: textOf(timestampElement) || null,
        text,
        elementId: row.id || void 0
      };
    };
    return {
      id: set.id,
      find(doc) {
        const rows = queryAll(doc, set.row);
        const first2 = rows[0];
        if (!first2) return null;
        const usable = rows.slice(0, 5).some((row) => queryAll(row, set.text).some((element) => textOf(element)));
        if (!usable) return null;
        const explicit = set.scroller ? first2.closest(set.scroller) : null;
        return explicit ?? scrollableAncestor(first2) ?? first2.parentElement;
      },
      read(root) {
        const rows = [];
        for (const element of queryAll(root, set.row)) {
          const row = readRow2(element, root);
          if (row) rows.push(row);
        }
        assignKeys(rows);
        return rows.map(({ elementId: _unused, ...row }) => row);
      },
      scroller(root) {
        return findScroller(root, set.scroller);
      },
      expectedCount(root) {
        return ariaSetSize(root);
      }
    };
  }
  var STREAM_SELECTORS = {
    id: "stream-2026",
    row: '[id^="sub-entry-"]',
    speaker: '[class*="itemDisplayName"], [class*="speakerName" i]',
    timestamp: '[id^="Header-timestamp-"], [class*="baseTimestamp"], [class*="timestamp" i]',
    text: '[class*="entryText"]',
    scroller: '[data-is-scrollable="true"]'
  };

  // src/content/adapters/index.ts
  function adapterChain(custom) {
    const chain2 = [];
    if (custom) chain2.push(selectorAdapter({ id: "custom", ...custom }));
    chain2.push(selectorAdapter(STREAM_SELECTORS), heuristicAdapter);
    return chain2;
  }
  function findPanel(doc, custom, force = false) {
    for (const adapter of adapterChain(custom)) {
      try {
        const root = adapter.find(doc, force);
        if (root && adapter.read(root).length > 0) return { adapter, root };
      } catch {
      }
    }
    return null;
  }

  // src/content/capture.ts
  function settle(target, quietMs, maxWaitMs, signal, ready2) {
    return new Promise((resolve, reject) => {
      const Observer = target.ownerDocument.defaultView?.MutationObserver;
      let quietTimer;
      let maxTimer;
      let observer;
      const cleanup = () => {
        clearTimeout(quietTimer);
        clearTimeout(maxTimer);
        observer?.disconnect();
        signal?.removeEventListener("abort", abort2);
      };
      const finish = (ok) => {
        cleanup();
        resolve(ok);
      };
      const abort2 = () => finish(false);
      const check = (deadline) => {
        try {
          if (signal?.aborted) finish(false);
          else if (!ready2 || ready2()) finish(true);
          else if (deadline) finish(false);
        } catch (error) {
          cleanup();
          reject(error);
        }
      };
      const restart = () => {
        clearTimeout(quietTimer);
        quietTimer = setTimeout(() => check(false), quietMs);
      };
      maxTimer = setTimeout(() => check(true), maxWaitMs);
      if (Observer) {
        observer = new Observer(restart);
        observer.observe(target, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["data-list-index", "aria-posinset", "data-index", "data-item-index"] });
      }
      signal?.addEventListener("abort", abort2, { once: true });
      if (signal?.aborted) abort2();
      else restart();
    });
  }
  function positions(rows) {
    return rows.every((row) => row.index !== null) ? new Set(rows.map((row) => row.index)).size : rows.length;
  }
  async function captureRows(adapter, root, options = {}) {
    const quietMs = options.quietMs ?? 150;
    const maxWaitMs = options.maxWaitMs ?? 2500;
    const maxSteps = options.maxSteps ?? 2e4;
    const stepRatio = options.stepRatio ?? 0.75;
    const seen = /* @__PURE__ */ new Map();
    const seenPositions = /* @__PURE__ */ new Set();
    let allSeenIndexed = true;
    let expected = null;
    const collect = (rows2) => {
      let added = 0;
      for (const row of rows2) {
        if (!seen.has(row.key)) {
          seen.set(row.key, row);
          if (row.index === null) allSeenIndexed = false;
          else seenPositions.add(row.index);
          added += 1;
        }
      }
      expected = adapter.expectedCount(root) ?? expected;
      return added;
    };
    const scroller = adapter.scroller(root);
    let cancelled = Boolean(options.signal?.aborted);
    let hitLimit = false;
    let interrupted = false;
    let steps = 0;
    if (!scroller) {
      if (!cancelled) collect(adapter.read(root));
      options.onProgress?.({ rows: seen.size, expected, fraction: 1 });
    } else if (!cancelled) {
      const original = scroller.scrollTop;
      const wait2 = async (before, target) => {
        const capturedPositions = allSeenIndexed ? seenPositions.size : seen.size;
        const virtual = expected !== null && expected > positions(before) && expected > capturedPositions;
        const moved = Math.abs(scroller.scrollTop - target) > 2;
        const changed = virtual && moved ? () => {
          const current = adapter.read(root);
          return current.length > 0 && (current.length !== before.length || current.some((row, index) => row.key !== before[index]?.key));
        } : void 0;
        scroller.scrollTop = target;
        const ok = await settle(root, quietMs, maxWaitMs, options.signal, changed);
        if (!ok) {
          cancelled = Boolean(options.signal?.aborted);
          interrupted = !cancelled;
        }
        return ok;
      };
      try {
        expected = adapter.expectedCount(root);
        const starting = adapter.read(root);
        let ready2 = await wait2(starting, 0);
        if (interrupted) collect(starting);
        let idleAtEnd = 0;
        let stuck = 0;
        while (ready2) {
          if (options.signal?.aborted) {
            cancelled = true;
            break;
          }
          if (!root.isConnected || !scroller.isConnected) {
            interrupted = true;
            break;
          }
          steps += 1;
          if (steps > maxSteps) {
            hitLimit = true;
            break;
          }
          const rows2 = adapter.read(root);
          const added = collect(rows2);
          const max = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
          const position = scroller.scrollTop;
          options.onProgress?.({ rows: seen.size, expected, fraction: max > 0 ? Math.min(1, position / max) : 1 });
          if (options.signal?.aborted) {
            cancelled = true;
            break;
          }
          if (position >= max - 2) {
            idleAtEnd = added === 0 ? idleAtEnd + 1 : 0;
            if (idleAtEnd >= 2) break;
            if (!await settle(root, quietMs, maxWaitMs, options.signal)) {
              cancelled = true;
              break;
            }
            continue;
          }
          idleAtEnd = 0;
          ready2 = await wait2(rows2, Math.min(max, position + Math.max(40, scroller.clientHeight * stepRatio)));
          if (scroller.scrollTop === position) {
            stuck += 1;
            if (stuck >= 3) {
              if (!cancelled) interrupted = true;
              break;
            }
          } else {
            stuck = 0;
          }
        }
      } finally {
        scroller.scrollTop = original;
      }
    }
    let rows = [...seen.values()];
    if (rows.length > 0 && rows.every((row) => row.index !== null)) {
      rows = rows.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    }
    return { rows, expectedCount: expected, cancelled, hitLimit, interrupted, steps };
  }

  // src/content/captions.ts
  var CAPTION_TEXT_SELECTORS = ['[data-tid="closed-caption-text"]', '[data-tid*="caption-text"]'];
  var CAPTION_AUTHOR_SELECTORS = [
    '[data-tid="author"]',
    '[data-tid="caption-author"]',
    ".ui-chat__message__author"
  ];
  var CAPTION_REGION_SELECTORS = [
    '[data-tid="closed-caption-renderer-wrapper"]',
    '[data-tid="closed-caption-v2-window-wrapper"]',
    '[data-tid="closed-captions-renderer"]'
  ];
  var SPEAKER_SEARCH_DEPTH = 8;
  var MAX_CAPTION_LINES = MAX_RECORD_LINES;
  function clean3(text) {
    return (text ?? "").slice(0, MAX_FIELD).replace(/\s+/g, " ").trim();
  }
  function words(text) {
    return text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, "").split(/\s+/).filter((word) => word.length > 0);
  }
  function normalized(text) {
    const joined = words(text).join(" ");
    return joined || text.trim();
  }
  function speakersAgree(a, b) {
    return !a || !b || a === b;
  }
  function continues(a, b) {
    const x = normalized(a);
    const y = normalized(b);
    return x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `) || x.startsWith(y) || y.startsWith(x);
  }
  function revision(a, b) {
    if (continues(a, b)) return true;
    const x = words(a);
    const y = words(b);
    const length = Math.min(3, x.length, y.length);
    if (length === 0) return false;
    for (let index = 0; index < length; index += 1) if (x[index] !== y[index]) return false;
    return true;
  }
  function drawnAgain(recorded, shown) {
    const before = normalized(recorded);
    const after = normalized(shown);
    if (after.startsWith(before)) return true;
    return revision(recorded, shown) && after.length >= before.length * 0.6;
  }
  function unrelated(before, after) {
    const x = words(before);
    const y = words(after);
    if (x.length < 4 || y.length === 0) return false;
    return x[0] !== y[0] && !continues(before, after);
  }
  function queryFirst2(scope2, selectors2) {
    for (const selector of selectors2) {
      const found = scope2.querySelector(selector);
      if (found) return found;
    }
    return null;
  }
  function captionSpans(doc) {
    for (const selector of CAPTION_TEXT_SELECTORS) {
      const matches2 = doc.querySelectorAll(selector);
      const found = Array.from({ length: Math.min(matches2.length, 256) }, (_, i) => matches2[i]);
      const outer = found.filter((element) => !found.some((other) => other !== element && other.contains(element)));
      if (outer.length > 0) return outer;
    }
    return [];
  }
  function captionSpeaker(span) {
    let current = span.parentElement;
    for (let depth = 0; current && depth < SPEAKER_SEARCH_DEPTH; depth += 1) {
      const author = queryFirst2(current, CAPTION_AUTHOR_SELECTORS);
      if (author) {
        if (captionCount(current) > 1) break;
        return clean3(author.textContent).slice(0, 256) || null;
      }
      current = current.parentElement;
    }
    const doc = span.ownerDocument;
    let speaker = null;
    for (const selector of CAPTION_AUTHOR_SELECTORS) {
      for (const author of doc.querySelectorAll(selector)) {
        if (author.compareDocumentPosition(span) & 4) speaker = clean3(author.textContent).slice(0, 256) || speaker;
      }
      if (speaker) return speaker;
    }
    return null;
  }
  function captionCount(scope2) {
    for (const selector of CAPTION_TEXT_SELECTORS) {
      const count = scope2.querySelectorAll(selector).length;
      if (count > 0) return count;
    }
    return 0;
  }
  var CaptionRecorder = class {
    constructor(now = () => Date.now()) {
      this.now = now;
    }
    lines = [];
    bound = /* @__PURE__ */ new Map();
    nextId = 1;
    startedAt = 0;
    updatedAt = 0;
    title = "";
    paused = false;
    hadPause = false;
    full = false;
    textChars = 0;
    get count() {
      return this.lines.length;
    }
    get isPaused() {
      return this.paused;
    }
    get wasPaused() {
      return this.hadPause;
    }
    get hitLimit() {
      return this.full;
    }
    get lastUpdate() {
      return this.updatedAt;
    }
    get meetingTitle() {
      return this.title;
    }
    get startTime() {
      return this.startedAt;
    }
    get earlyCount() {
      return this.lines.filter((line) => line.early).length;
    }
    /** The id that the next new line gets. Lines below it exist now. */
    get nextLineId() {
      return this.nextId;
    }
    /** The newest lines, as copies. */
    recentLines(count) {
      return this.lines.slice(-count).map((line) => ({ ...line }));
    }
    setTitle(title) {
      if (title && !this.title) this.title = title.slice(0, 512);
    }
    /** While paused, the recorder ignores new lines and changes, also after the pause ends. */
    setPaused(paused) {
      this.paused = paused;
      if (paused) this.hadPause = true;
    }
    /** True when the document shows live captions now. */
    static present(doc) {
      return captionSpans(doc).length > 0 || queryFirst2(doc, CAPTION_REGION_SELECTORS) !== null;
    }
    /**
     * Reads the caption lines in the document and records new lines and changes.
     * Returns true when the recorded lines changed.
     */
    scan(doc) {
      for (const element of [...this.bound.keys()]) {
        if (!element.isConnected) this.bound.delete(element);
      }
      const spans = captionSpans(doc);
      if (this.paused) {
        for (const span of spans) {
          const binding = this.bound.get(span);
          if (binding) binding.seen = clean3(span.textContent);
          else this.bound.set(span, { line: null, seen: clean3(span.textContent) });
        }
        return false;
      }
      const firstRecording = this.lines.length === 0 && this.startedAt === 0;
      let changed = this.alignNewElements(spans, firstRecording);
      for (let index = 0; index < spans.length; index += 1) {
        const span = spans[index];
        const binding = this.bound.get(span);
        if (!binding) continue;
        const text = clean3(span.textContent);
        if (text === binding.seen) continue;
        binding.seen = text;
        const line = binding.line;
        if (!line || !text) continue;
        const speaker = captionSpeaker(span);
        if (speaker && line.speaker && speaker !== line.speaker || unrelated(line.text, text)) {
          const fresh = this.newLine(speaker, text, false);
          if (!fresh) continue;
          this.lines.splice(this.lines.indexOf(line) + 1, 0, fresh);
          binding.line = fresh;
        } else {
          if (!this.changeText(line, text)) continue;
          line.lastChange = this.now();
          if (!line.speaker && speaker) line.speaker = speaker;
        }
        changed = true;
      }
      if (changed) this.updatedAt = this.now();
      return changed;
    }
    /**
     * Binds the elements that the recorder does not know. Runs of new elements
     * between known elements are lined up with the recorded lines in order.
     */
    alignNewElements(spans, firstRecording) {
      if (spans.every((span) => this.bound.has(span))) return false;
      let changed = false;
      let createdInScan = 0;
      let index = 0;
      while (index < spans.length) {
        if (this.bound.has(spans[index])) {
          index += 1;
          continue;
        }
        const start = index;
        while (index < spans.length && !this.bound.has(spans[index])) index += 1;
        const run2 = spans.slice(start, index).filter((span) => clean3(span.textContent).length > 0);
        if (run2.length === 0) continue;
        const position = /* @__PURE__ */ new Map();
        this.lines.forEach((line, at) => position.set(line, at));
        const boundLines = /* @__PURE__ */ new Set();
        for (const binding of this.bound.values()) if (binding.line) boundLines.add(binding.line);
        const anchorAt = (at) => {
          const binding = this.bound.get(spans[at]);
          if (!binding) return null;
          return binding.line ? position.get(binding.line) ?? this.lines.length - 1 : this.lines.length - 1;
        };
        const before = start > 0 ? anchorAt(start - 1) : null;
        const after = index < spans.length ? anchorAt(index) : null;
        const items = run2.map((span) => ({ span, text: clean3(span.textContent), speaker: captionSpeaker(span) }));
        const free = (line) => !boundLines.has(line);
        if (after !== null) {
          let pointer = after - 1;
          const floor = before ?? -1;
          for (let at = items.length - 1; at >= 0; at -= 1) {
            const item = items[at];
            let match = -1;
            for (const exact of [true, false]) {
              for (let candidate = pointer; candidate > floor && match < 0; candidate -= 1) {
                const line = this.lines[candidate];
                if (!free(line) || !speakersAgree(item.speaker, line.speaker)) continue;
                if (exact ? normalized(line.text) === normalized(item.text) : continues(line.text, item.text)) match = candidate;
              }
              if (match >= 0) break;
            }
            if (match >= 0) {
              const line = this.lines[match];
              if (normalized(item.text).startsWith(normalized(line.text)) && item.text.length > line.text.length) {
                this.changeText(line, item.text);
                changed = true;
              }
              this.bound.set(item.span, { line, seen: item.text });
              boundLines.add(line);
              pointer = match - 1;
            } else {
              const fresh = this.newLine(item.speaker, item.text, false);
              if (!fresh) continue;
              this.lines.splice(pointer + 1, 0, fresh);
              this.bound.set(item.span, { line: fresh, seen: item.text });
              changed = true;
              createdInScan += 1;
            }
          }
          continue;
        }
        const candidates = this.lines.slice((before ?? -1) + 1).filter(free);
        const fitsAt = (offset2, size) => {
          for (let at = 0; at < size; at += 1) {
            const line = candidates[offset2 + at];
            const item = items[at];
            if (!speakersAgree(item.speaker, line.speaker)) return false;
            const ok = at === size - 1 && offset2 + size === candidates.length ? drawnAgain(line.text, item.text) : continues(line.text, item.text);
            if (!ok) return false;
          }
          return true;
        };
        let offset = -1;
        let overlap = 0;
        if (items.length > 1) {
          for (let at = candidates.length - items.length; at >= 0 && offset < 0; at -= 1) {
            if (fitsAt(at, items.length)) offset = at;
          }
          if (offset >= 0) overlap = items.length;
        }
        for (let size = Math.min(items.length, candidates.length); offset < 0 && size > 0; size -= 1) {
          if (fitsAt(candidates.length - size, size)) {
            offset = candidates.length - size;
            overlap = size;
          }
        }
        const tail2 = offset < 0 ? [] : candidates.slice(offset, offset + overlap);
        const atEnd = offset + overlap === candidates.length;
        tail2.forEach((line, at) => {
          const item = items[at];
          const grows = normalized(item.text).startsWith(normalized(line.text)) && item.text.length > line.text.length;
          if (item.text !== line.text && (atEnd && at === overlap - 1 || grows)) {
            this.changeText(line, item.text);
            line.lastChange = this.now();
            changed = true;
          }
          this.bound.set(item.span, { line, seen: item.text });
        });
        for (const item of items.slice(overlap)) {
          const fresh = this.newLine(item.speaker, item.text, false);
          if (!fresh) break;
          this.lines.push(fresh);
          this.bound.set(item.span, { line: fresh, seen: item.text });
          changed = true;
          createdInScan += 1;
        }
      }
      if (firstRecording && createdInScan > 1) {
        for (const line of this.lines) line.early = true;
      }
      return changed;
    }
    changeText(line, text) {
      const chars = this.textChars - line.text.length + text.length;
      if (chars > 1e6) {
        this.full = true;
        return false;
      }
      this.textChars = chars;
      line.text = text;
      return true;
    }
    newLine(speaker, text, early) {
      if (this.lines.length >= MAX_CAPTION_LINES || this.textChars + text.length > 1e6) {
        this.full = true;
        return null;
      }
      this.textChars += text.length;
      const time = this.now();
      if (this.startedAt === 0) this.startedAt = time;
      return { id: this.nextId++, speaker, text, firstSeen: time, lastChange: time, ...early ? { early } : {} };
    }
    /** The recorded lines as raw rows, with times from the start of the recording. */
    rows() {
      const base = this.startedAt;
      return this.lines.map((line, index) => ({
        key: `c${line.id}`,
        index,
        speaker: line.speaker,
        timestamp: null,
        startMs: line.early ? null : line.firstSeen - base,
        endMs: line.early ? null : Math.max(line.lastChange, line.firstSeen + 1e3) - base,
        text: line.text
      }));
    }
    /** Deletes the recorded lines. The lines on the screen now are not recorded again. */
    clear() {
      this.lines = [];
      this.textChars = 0;
      for (const binding of this.bound.values()) binding.line = null;
      this.startedAt = 0;
      this.updatedAt = 0;
      this.title = "";
      this.hadPause = this.paused;
      this.full = false;
    }
    snapshot() {
      return {
        version: 1,
        startedAt: this.startedAt,
        updatedAt: this.updatedAt,
        title: this.title,
        paused: this.paused,
        hadPause: this.hadPause,
        lines: this.lines.map((line) => ({ ...line }))
      };
    }
    /**
     * Restores the lines that an earlier copy of this page recorded. The next
     * scan lines up the visible captions with the end of the restored lines.
     */
    restore(snapshot) {
      this.bound.clear();
      this.lines = snapshot.lines.map((line) => ({ ...line }));
      this.textChars = this.lines.reduce((total, line) => total + line.text.length, 0);
      this.nextId = this.lines.reduce((max, line) => Math.max(max, line.id), 0) + 1;
      this.startedAt = snapshot.startedAt;
      this.updatedAt = snapshot.updatedAt;
      this.title = snapshot.title;
      this.paused = snapshot.paused;
      this.hadPause = snapshot.hadPause;
      this.full = this.lines.length >= MAX_CAPTION_LINES;
    }
  };
  function isCaptionSnapshot(value) {
    if (typeof value !== "object" || value === null) return false;
    const record = value;
    return record.version === 1 && typeof record.startedAt === "number" && typeof record.updatedAt === "number" && typeof record.title === "string" && typeof record.paused === "boolean" && typeof record.hadPause === "boolean" && Array.isArray(record.lines) && record.lines.every(
      (line) => typeof line === "object" && line !== null && typeof line.id === "number" && typeof line.text === "string" && typeof line.firstSeen === "number" && typeof line.lastChange === "number"
    );
  }

  // src/shared/screenshots.ts
  var receiptKey = (id) => "shot-receipt:v1:" + id;
  var ORPHAN_SHOT_MS = 2 * 864e5;
  var IMAGE2 = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
  function matches(value, meeting, ref) {
    const v = value;
    return !!v && v.meeting === meeting && v.receipt === ref.receipt;
  }
  async function owned(refs, meeting) {
    const candidates = refs.filter((r) => typeof r.receipt === "string" && r.receipt.length === 36);
    if (!candidates.length) return [];
    const receipts = await chrome.storage.local.get(candidates.map((r) => receiptKey(r.id)));
    return candidates.filter((r) => matches(receipts[receiptKey(r.id)], meeting, r));
  }
  var SHOT_NOTICE = "Some screenshots are unavailable and are not exported. Older images without proof of capture are not shown or changed.";
  async function withShotImages(transcript) {
    if (!transcript.screenshots || transcript.screenshots.length === 0) return transcript;
    const meeting = transcript.capture.recordingId;
    if (!meeting || transcript.capture.method !== "captions") return { ...transcript, screenshots: [] };
    const verified = await owned(transcript.screenshots, meeting);
    if (!verified.length) return { ...transcript, screenshots: [] };
    const keys = verified.flatMap((shot) => [shotKey(shot.id), receiptKey(shot.id)]);
    const stored = await chrome.storage.local.get(keys);
    const screenshots = [];
    for (const shot of verified) {
      const data = stored[shotKey(shot.id)];
      if (matches(stored[receiptKey(shot.id)], meeting, shot) && typeof data === "string" && IMAGE2.test(data)) screenshots.push({ ...shot, data });
    }
    return { ...transcript, screenshots };
  }
  function imageFormat(format) {
    return format === "docx" || format === "html";
  }

  // src/shared/library.ts
  async function loadAnnotations(id) {
    const stored = await chrome.storage.local.get(annotationsKey(id));
    return sanitizeAnnotations(stored[annotationsKey(id)]);
  }
  var chain = Promise.resolve();

  // src/content/meeting.ts
  var CALL_SELECTORS = [
    "#hangup-button",
    '[data-tid="hangup-main-btn"]',
    '[data-tid="hangup-button"]',
    '[data-tid="call-hangup"]',
    '[data-tid="calling-toolbar"]'
  ];
  var MORE_SELECTORS = ["#callingButtons-showMoreBtn", '[data-tid="callingButtons-showMoreBtn"]', '[data-tid="more-button"]'];
  var LANGUAGE_SELECTORS = ["#LanguageSpeechMenuControl-id", '[data-tid="LanguageSpeechMenuControl-id"]'];
  var CAPTIONS_SELECTORS = ["#closed-captions-button", '[data-tid="closed-captions-button"]', '[data-tid="toggle-captions"]'];
  var LANGUAGE_TEXT = /language and speech/i;
  var CAPTIONS_TEXT = /(show|turn on)( live)? captions/i;
  function first(doc, selectors2) {
    for (const selector of selectors2) {
      try {
        const found = doc.querySelector(selector);
        if (found) return found;
      } catch {
      }
    }
    return null;
  }
  function captionAreaPresent(doc) {
    const candidates = doc.querySelectorAll(
      '[aria-label="Live Captions" i], [data-tid*="closed-caption-renderer" i], [data-tid*="closed-caption-v2" i], [data-tid*="closed-captions-renderer" i]'
    );
    return [...candidates].some((element) => !element.closest('button, [role^="menuitem"]'));
  }
  function inCall(doc) {
    return first(doc, CALL_SELECTORS) !== null;
  }
  function byText(doc, pattern) {
    for (const item of doc.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], button')) {
      if (pattern.test(item.getAttribute("aria-label") ?? "") || pattern.test(item.textContent ?? "")) return item;
    }
    return null;
  }
  function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  function closeMenu(doc) {
    (doc.activeElement ?? doc.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true }));
  }
  async function waitFor(find, timeoutMs) {
    const end = Date.now() + timeoutMs;
    for (; ; ) {
      const found = find();
      if (found || Date.now() >= end) return found;
      await wait(100);
    }
  }
  async function turnOnCaptions(doc) {
    if (CaptionRecorder.present(doc)) return true;
    if (captionAreaPresent(doc)) return false;
    const target = doc.activeElement ?? doc.body;
    for (const type of ["keydown", "keyup"]) {
      target.dispatchEvent(
        new KeyboardEvent(type, { key: "C", code: "KeyC", keyCode: 67, altKey: true, shiftKey: true, bubbles: true, cancelable: true })
      );
    }
    if (await waitFor(() => CaptionRecorder.present(doc) ? true : null, 2e3)) return true;
    const more = first(doc, MORE_SELECTORS);
    if (!more) return false;
    more.click();
    const language = await waitFor(() => first(doc, LANGUAGE_SELECTORS) ?? byText(doc, LANGUAGE_TEXT), 1500);
    const direct = first(doc, CAPTIONS_SELECTORS) ?? byText(doc, CAPTIONS_TEXT);
    if (direct) {
      direct.click();
    } else if (language) {
      language.click();
      const captions = await waitFor(() => first(doc, CAPTIONS_SELECTORS) ?? byText(doc, CAPTIONS_TEXT), 1500);
      if (!captions) {
        closeMenu(doc);
        return false;
      }
      captions.click();
    } else {
      closeMenu(doc);
      return false;
    }
    return await waitFor(() => CaptionRecorder.present(doc) ? true : null, 3e3) === true;
  }

  // src/content/meta.ts
  var RECORDING_RE = /^(.*?)-(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})-Meeting (?:Recording|Transcript)/i;
  var SUFFIX_RE = /\s*[|\-\u2013]\s*Microsoft (?:Teams|Stream|SharePoint).*$/i;
  var PREFIX_RE = /^(?:\(\d+\)\s*)?(?:(?:Chat|Calendar|Activity|Teams|Calls|Calling|Meet|OneDrive|Files|Apps|Copilot|Community|Communities)\s*\|\s*)?/i;
  function parseTitle(raw) {
    const cleaned = raw.replace(/\.(mp4|vtt|docx)$/i, "").replace(SUFFIX_RE, "").trim().replace(PREFIX_RE, "").trim();
    const recording = RECORDING_RE.exec(cleaned);
    if (recording) {
      const [, name, year, month, day, hour, minute, second] = recording;
      return {
        title: (name ?? "").trim() || "Meeting transcript",
        start: `${year}-${month}-${day}T${hour}:${minute}:${second}`
      };
    }
    const generic = /^(Microsoft Teams|Teams|Stream|Calendar|Chat)$/i.test(cleaned);
    return { title: cleaned && !generic ? cleaned : "Meeting transcript", start: null };
  }
  function readMeetingMeta(doc) {
    const fromTitle = parseTitle(doc.title ?? "");
    if (fromTitle.title !== "Meeting transcript") return fromTitle;
    const heading = doc.querySelector('[role="dialog"] [role="heading"], [role="main"] [role="heading"], h1, h2');
    const text = (heading?.textContent ?? "").replace(/\s+/g, " ").trim();
    return text && text.length <= 200 ? { title: text, start: fromTitle.start } : fromTitle;
  }

  // src/content/roster.ts
  var PANEL_LABEL = /^(participants|people|attendees|in this meeting)\b/i;
  var SECTION = /^(in this meeting|in the meeting|participants|presenters|attendees|organi[sz]ers?|others invited|invited|not joined|suggestions?|waiting in (the )?lobby|lobby)\b/i;
  var INVITED = /invited|not joined/i;
  var SKIPPED = /^suggestions?\b/i;
  var ITEM = '[role="treeitem"], [role="listitem"], [role="option"], li';
  var CONTROL = 'button, [role="button"], [role="menu"], [role="menuitem"], [role="tooltip"], input, select, svg, style, script';
  function labelOf(element) {
    const labelled = element.getAttribute("aria-labelledby");
    if (labelled) {
      const text = labelled.split(/\s+/).map((id) => element.ownerDocument.getElementById(id)?.textContent ?? "").join(" ").trim();
      if (text) return text;
    }
    return (element.getAttribute("aria-label") ?? "").trim();
  }
  function findRosterPanel(doc) {
    const hinted = doc.querySelectorAll('[data-tid*="roster" i], [data-tid*="participants-panel" i], [data-tid*="people-panel" i]');
    for (const element of Array.from(hinted)) if (element.querySelector(ITEM)) return element;
    const labelled = doc.querySelectorAll("[aria-label], [aria-labelledby]");
    for (const element of Array.from(labelled)) {
      if (element.matches('button, [role="button"], [role="tab"], a')) continue;
      if (PANEL_LABEL.test(labelOf(element)) && element.querySelector(ITEM)) return element;
    }
    for (const heading of Array.from(doc.querySelectorAll('h1, h2, h3, [role="heading"]'))) {
      if (!PANEL_LABEL.test((heading.textContent ?? "").trim())) continue;
      let container = heading.parentElement;
      for (let depth = 0; container && depth < 6; depth += 1, container = container.parentElement) {
        if (container.querySelector(ITEM)) return container;
      }
    }
    return null;
  }
  function entryLines(entry) {
    const lines = [];
    const walker = entry.ownerDocument.createTreeWalker(entry, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const parent = node.parentElement;
      if (!parent || parent.closest(CONTROL)) continue;
      const owner = parent.closest(ITEM);
      if (owner && owner !== entry) continue;
      const text = (node.textContent ?? "").replace(/\s+/g, " ").trim();
      if (text && lines[lines.length - 1] !== text) lines.push(text);
    }
    return lines;
  }
  function entryLabels(entry) {
    const labels = [labelOf(entry), entry.getAttribute("title") ?? ""];
    for (const element of Array.from(entry.querySelectorAll("[title], img[alt], [aria-label]"))) {
      if (element.closest(CONTROL) || element.closest(ITEM) !== entry) continue;
      labels.push(element.getAttribute("title") ?? "", element.getAttribute("alt") ?? "", element.getAttribute("aria-label") ?? "");
    }
    return labels.filter((label) => label.trim().length > 0);
  }
  function sectionOf(entry, panel2) {
    for (let node = entry.parentElement; node && node !== panel2; node = node.parentElement) {
      const label = labelOf(node);
      if (SECTION.test(label)) return label;
      if (node.matches(ITEM)) {
        const own = entryLines(node)[0] ?? "";
        if (SECTION.test(own)) return own;
      }
    }
    let section = "";
    for (const element of Array.from(panel2.querySelectorAll('[role="heading"], h2, h3, h4, [aria-expanded]'))) {
      if (element.compareDocumentPosition(entry) & Node.DOCUMENT_POSITION_FOLLOWING) {
        const text = (labelOf(element) || element.textContent || "").trim();
        if (SECTION.test(text)) section = text;
      }
    }
    return section;
  }
  function readRoster(doc) {
    const panel2 = findRosterPanel(doc);
    if (!panel2) return null;
    const people = [];
    for (const entry of Array.from(panel2.querySelectorAll(ITEM))) {
      const lines = entryLines(entry);
      if (lines.length > 0 && SECTION.test(lines[0]) && entry.querySelector(ITEM)) continue;
      if (lines.length <= 1 && SECTION.test(lines[0] ?? labelOf(entry))) continue;
      const section = sectionOf(entry, panel2);
      if (SKIPPED.test(section)) continue;
      const person = participantFromRoster(lines, entryLabels(entry));
      if (!person) continue;
      if (INVITED.test(section)) person.status = "invited";
      people.push(person);
    }
    return mergeParticipants([], people);
  }
  function cellText(cell) {
    return (cell.textContent ?? "").replace(/\s+/g, " ").trim();
  }
  function readAttendance(doc) {
    let result = null;
    for (const table2 of Array.from(doc.querySelectorAll('table, [role="grid"], [role="table"], [role="treegrid"]'))) {
      const headers = Array.from(table2.querySelectorAll('th, [role="columnheader"]')).map(cellText);
      if (headers.length < 2) continue;
      const rows = [];
      for (const row of Array.from(table2.querySelectorAll('tr, [role="row"]'))) {
        const cells = Array.from(row.querySelectorAll('td, [role="gridcell"], [role="cell"], [role="rowheader"]'));
        if (cells.length > 0) rows.push(cells.map(cellText));
      }
      const people = attendanceParticipants(headers, rows);
      if (people) result = mergeParticipants(result ?? [], people);
    }
    return result;
  }
  function readParticipants(doc) {
    return mergeParticipants(readRoster(doc) ?? [], readAttendance(doc) ?? []);
  }

  // src/content/share.ts
  var SHARE_LABEL = /(screen ?shar|shared (screen|content|window|presentation)|content (shared|from)|is (sharing|presenting)|sharing (their |the )?(screen|content|window)|presentation from|stage.*shar)/i;
  var SHARE_HINT = '[data-tid*="screen-share" i], [data-tid*="screenshare" i], [data-tid*="content-share" i], [data-tid*="sharing" i], [data-stream-type*="screen" i]';
  function sizeOf(source) {
    return source instanceof HTMLVideoElement ? { width: source.videoWidth, height: source.videoHeight } : { width: source.width, height: source.height };
  }
  function ready(source) {
    const { width, height } = sizeOf(source);
    if (width < 160 || height < 90) return false;
    return !(source instanceof HTMLVideoElement) || source.readyState >= 2;
  }
  function visible(element) {
    const rect = element.getBoundingClientRect();
    return rect.width >= 120 && rect.height >= 68;
  }
  function labelOf2(element) {
    return [element.getAttribute("aria-label"), element.getAttribute("title"), element.getAttribute("data-tid")].filter(Boolean).join(" ");
  }
  function sharerOf(label) {
    const patterns = [/^(.+?)\s+is\s+(sharing|presenting)\b/i, /\b(?:shared by|content from|presentation from)\s+(.+?)\s*$/i, /^(.+?)'s\s+(screen|presentation|shared content)\b/i];
    for (const pattern of patterns) {
      const match = pattern.exec(label.trim());
      const name = match?.[1]?.trim();
      if (name && name.length <= 80 && !/^(someone|a participant|you)$/i.test(name)) return name;
    }
    return void 0;
  }
  function largest(sources) {
    let best = null;
    let bestArea = 0;
    for (const source of sources) {
      if (!ready(source) || !visible(source)) continue;
      const rect = source.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (area > bestArea) {
        best = source;
        bestArea = area;
      }
    }
    return best;
  }
  function findShare(doc, allowLargest = false) {
    const areas = new Set(Array.from(doc.querySelectorAll(SHARE_HINT)));
    for (const element of Array.from(doc.querySelectorAll("[aria-label], [title]"))) {
      if (element.matches('button, [role="button"], [role="menuitem"], [role="tab"], a')) continue;
      if (SHARE_LABEL.test(labelOf2(element))) areas.add(element);
    }
    for (const area of areas) {
      const sources = area.matches("video, canvas") ? [area] : Array.from(area.querySelectorAll("video, canvas"));
      const source2 = largest(sources);
      if (!source2) continue;
      let sharer;
      for (let node = area; node && !sharer; node = node.parentElement) sharer = sharerOf(labelOf2(node));
      return { source: source2, labelled: true, ...sharer ? { sharer } : {} };
    }
    if (!allowLargest) return null;
    const source = largest(Array.from(doc.querySelectorAll("video, canvas")));
    return source ? { source, labelled: false } : null;
  }
  function frameSignature(source, width = 48, height = 27) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    try {
      context.drawImage(source, 0, 0, width, height);
      const { data } = context.getImageData(0, 0, width, height);
      const gray = new Uint8Array(width * height);
      for (let index = 0; index < gray.length; index += 1) {
        gray[index] = Math.round(0.299 * data[index * 4] + 0.587 * data[index * 4 + 1] + 0.114 * data[index * 4 + 2]);
      }
      return gray;
    } catch {
      return null;
    }
  }
  function grabFrame(source, quality = 0.85) {
    const natural = sizeOf(source);
    if (natural.width === 0 || natural.height === 0) return null;
    const { width, height } = fitSize(natural.width, natural.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) return null;
    try {
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, width, height);
      context.imageSmoothingQuality = "high";
      context.drawImage(source, 0, 0, width, height);
      const check = frameSignature(canvas);
      if (!check || isBlank(check)) return null;
      return { image: canvas.toDataURL("image/jpeg", quality), width, height };
    } catch {
      return null;
    }
  }

  // src/shared/dom.ts
  function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    if (props.class) node.className = props.class;
    if (props.text !== void 0) node.textContent = props.text;
    if (props.title) node.title = props.title;
    if (props.id) node.id = props.id;
    if (props.hidden) node.hidden = true;
    if (props.for) node.setAttribute("for", props.for);
    const input = node;
    if (props.type) input.type = props.type;
    if (props.value !== void 0) input.value = props.value;
    if (props.placeholder) input.placeholder = props.placeholder;
    if (props.checked !== void 0) input.checked = props.checked;
    if (props.disabled !== void 0) input.disabled = props.disabled;
    for (const [name, value] of Object.entries(props.attrs ?? {})) node.setAttribute(name, value);
    for (const [name, handler] of Object.entries(props.on ?? {})) {
      node.addEventListener(name, handler);
    }
    for (const child of children) {
      if (child) node.append(child);
    }
    return node;
  }

  // src/content/widget.ts
  var CSS = `
:host { all: initial; }
.box {
  position: fixed; right: 16px; bottom: 16px; z-index: 2147483000;
  width: 264px; box-sizing: border-box; padding: 10px 12px;
  font: 13px/1.4 "Segoe UI", system-ui, sans-serif;
  color: #1f1f1f; background: #ffffff;
  border: 1px solid #c8c8c8; border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
}
.head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }
.name { font-weight: 600; }
.row { display: flex; gap: 6px; }
button {
  font: inherit; color: inherit; cursor: pointer;
  padding: 5px 10px; border-radius: 4px;
  border: 1px solid #b4b4b4; background: #f5f5f5;
}
button:hover:not(:disabled) { background: #e8e8e8; }
button:disabled { opacity: 0.5; cursor: default; }
button.primary { color: #ffffff; background: #4f52b2; border-color: #4f52b2; }
button.primary:hover:not(:disabled) { background: #444791; }
button.plain { border: none; background: none; padding: 0 4px; font-size: 16px; line-height: 1; }
.row button { flex: 1; }
.status { margin-top: 8px; min-height: 18px; overflow-wrap: anywhere; }
.status.error { color: #b10e1c; }
.status.good { color: #0e700e; }
.bar { height: 4px; margin-top: 6px; border-radius: 2px; background: #e0e0e0; overflow: hidden; }
.fill { height: 100%; width: 0; background: #4f52b2; transition: width 120ms linear; }
.notice { margin: 0 0 8px; }
.captions { display: flex; align-items: center; gap: 6px; margin-bottom: 8px; }
.captions .label { flex: 1; }
.captions button { padding: 2px 8px; }
.dot { width: 8px; height: 8px; border-radius: 50%; background: #c50f1f; flex: none; }
.dot.off { background: #8a8a8a; }
.alert { margin-bottom: 8px; padding: 6px 8px; border-radius: 6px; background: #fff4ce; border: 1px solid #e0c060; }
.alert p { margin: 0 0 6px; }
.alert .row button { flex: none; }
[hidden] { display: none !important; }
@media (prefers-color-scheme: dark) {
  .box { color: #f0f0f0; background: #292929; border-color: #555555; }
  button { background: #3d3d3d; border-color: #666666; }
  button:hover:not(:disabled) { background: #4a4a4a; }
  .bar { background: #4a4a4a; }
  .fill, button.primary { background: #7f85f5; border-color: #7f85f5; color: #111111; }
  button.primary:hover:not(:disabled) { background: #9299f7; }
  .status.error { color: #ff8a8a; }
  .status.good { color: #7fd97f; }
  .alert { background: #4a3f12; border-color: #8a7a30; }
}
`;
  var Widget = class {
    host;
    actions;
    status;
    bar;
    fill;
    cancel;
    notice;
    noticeText;
    noticeAccept;
    noticeDecline;
    retry;
    captions;
    captionsDot;
    captionsLabel;
    captionsPause;
    previous;
    previousLabel;
    captionsOff;
    turnOn;
    buttons;
    dismissed = false;
    retryAction = null;
    constructor(handlers, copyAllowed) {
      this.host = el("div", { attrs: { "data-recap-export": "widget" } });
      const root = this.host.attachShadow({ mode: "closed" });
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(CSS);
        root.adoptedStyleSheets = [sheet];
      } catch {
        root.append(el("style", { text: CSS }));
      }
      const copy = el("button", { text: "Copy", title: "Copy the transcript in the default format", on: { click: handlers.onCopy } });
      copy.disabled = !copyAllowed;
      const download = el("button", { class: "primary", text: "Download", on: { click: handlers.onDownload } });
      const preview = el("button", { text: "Preview", title: "Open the side panel", on: { click: handlers.onPreview } });
      this.buttons = [copy, download, preview];
      this.actions = el("div", { class: "row" }, this.buttons);
      this.noticeText = el("p", { class: "notice" });
      this.noticeAccept = el("button", { class: "primary", text: "I understand" });
      this.noticeDecline = el("button", { text: "Cancel" });
      this.notice = el("div", { hidden: true }, [
        this.noticeText,
        el("div", { class: "row" }, [this.noticeAccept, this.noticeDecline])
      ]);
      this.status = el("div", { class: "status", attrs: { role: "status", "aria-live": "polite" } });
      this.fill = el("div", { class: "fill" });
      this.bar = el("div", { class: "bar", hidden: true }, [this.fill]);
      this.cancel = el("button", { text: "Stop", hidden: true, on: { click: handlers.onCancel } });
      this.retry = el("button", {
        class: "primary",
        text: "Copy now",
        hidden: true,
        on: { click: () => this.retryAction?.() }
      });
      this.captionsDot = el("span", { class: "dot", attrs: { "aria-hidden": "true" } });
      this.captionsLabel = el("span", { class: "label" });
      this.captionsPause = el("button", { text: "Pause", on: { click: handlers.onCaptionsPause } });
      const captionsClear = el("button", {
        text: "Clear",
        title: "Clear this tab\u2019s live buffer (keeps saved meetings)",
        on: { click: handlers.onCaptionsClear }
      });
      const screenshot = el("button", {
        text: "Screenshot",
        title: "Take a screenshot of the shared content (Alt+Shift+S)",
        on: { click: handlers.onScreenshot }
      });
      const newMeeting = el("button", {
        text: "New meeting",
        title: "End this recording (it is saved) and start a new one with the next captions",
        on: { click: handlers.onNewMeeting }
      });
      this.captions = el("div", { class: "captions", hidden: true }, [
        this.captionsDot,
        this.captionsLabel,
        this.captionsPause,
        screenshot,
        newMeeting,
        captionsClear
      ]);
      this.previousLabel = el("span", { class: "label" });
      this.previous = el("div", { class: "captions", hidden: true }, [
        this.previousLabel,
        el("button", { text: "Save", title: "Download the earlier meeting in the default format", on: { click: handlers.onPreviousDownload } }),
        el("button", { text: "Clear tab copy", on: { click: handlers.onPreviousDelete } })
      ]);
      this.turnOn = el("button", { class: "primary", text: "Turn on captions", on: { click: handlers.onTurnOnCaptions } });
      this.captionsOff = el("div", { class: "alert", hidden: true, attrs: { role: "alert" } }, [
        el("p", { text: "Live captions are off, so nothing is recorded." }),
        el("div", { class: "row" }, [
          this.turnOn,
          el("button", { text: "Not now", title: "Hide this warning until the next meeting", on: { click: handlers.onDismissCaptionsOff } })
        ])
      ]);
      const close = el("button", {
        class: "plain",
        text: "\xD7",
        title: "Hide until you load the page again",
        attrs: { "aria-label": "Hide" },
        on: {
          click: () => {
            this.dismissed = true;
            this.hide();
          }
        }
      });
      root.append(
        el("div", { class: "box", attrs: { role: "region", "aria-label": "Recap Export" } }, [
          el("div", { class: "head" }, [el("span", { class: "name", text: "Recap Export" }), close]),
          this.notice,
          this.captionsOff,
          this.previous,
          this.captions,
          this.actions,
          this.status,
          this.bar,
          el("div", { class: "row" }, [this.cancel, this.retry])
        ])
      );
    }
    show() {
      if (this.dismissed || this.host.isConnected) return;
      document.documentElement.append(this.host);
    }
    hide() {
      this.host.remove();
    }
    /** Shows the widget again for an action that the user started from the popup. */
    reveal() {
      this.dismissed = false;
      this.show();
    }
    setStatus(text, kind = "info") {
      this.status.textContent = text;
      this.status.className = kind === "info" ? "status" : `status ${kind}`;
    }
    setBusy(busy) {
      for (const button of this.buttons.slice(0, 2)) button.disabled = busy || button.dataset.locked === "1";
      this.bar.hidden = !busy;
      this.cancel.hidden = !busy;
      if (busy) {
        this.retry.hidden = true;
        this.fill.style.width = "0";
      }
    }
    setProgress(fraction, rows, expected) {
      this.fill.style.width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
      const total = expected ? ` of ${expected}` : "";
      this.setStatus(`Reading the transcript: ${rows}${total} lines`);
    }
    /** Shows the live caption recorder state. A count of 0 with no live captions hides it. */
    setCaptions(count, paused, live, people = 0, screenshots = 0) {
      this.captions.hidden = count === 0 && !live;
      this.captionsDot.className = paused || !live ? "dot off" : "dot";
      const state = paused ? "Paused" : live ? "Recording captions" : "Captions saved";
      const who = (people > 0 ? `, ${people} ${people === 1 ? "person" : "people"}` : "") + (screenshots > 0 ? `, ${screenshots} ${screenshots === 1 ? "screenshot" : "screenshots"}` : "");
      this.captionsLabel.textContent = `${state}: ${count} ${count === 1 ? "line" : "lines"}${who}`;
      this.captionsPause.textContent = paused ? "Resume" : "Pause";
    }
    /** The warning that the captions are off in a meeting. */
    setCaptionsOff(visible2, busy = false) {
      this.captionsOff.hidden = !visible2;
      this.turnOn.disabled = busy;
      this.turnOn.textContent = busy ? "Turning on..." : "Turn on captions";
    }
    /** Shows the recording of an earlier meeting in this tab. A count of 0 hides it. */
    setPrevious(count) {
      this.previous.hidden = count === 0;
      this.previousLabel.textContent = `Earlier meeting: ${count} ${count === 1 ? "line" : "lines"}`;
    }
    /** Shows the access notice. Resolves true when the user accepts it. */
    askNotice(text) {
      this.noticeText.textContent = text;
      this.notice.hidden = false;
      this.actions.hidden = true;
      return new Promise((resolve) => {
        const done = (accepted) => {
          this.notice.hidden = true;
          this.actions.hidden = false;
          this.noticeAccept.onclick = null;
          this.noticeDecline.onclick = null;
          resolve(accepted);
        };
        this.noticeAccept.onclick = () => done(true);
        this.noticeDecline.onclick = () => done(false);
      });
    }
    /** The browser refused a copy with no recent click. One more click completes it. */
    offerRetry(action) {
      this.retryAction = () => {
        this.retry.hidden = true;
        action();
      };
      this.retry.hidden = false;
    }
    lockCopy(locked) {
      const copy = this.buttons[0];
      if (!copy) return;
      copy.dataset.locked = locked ? "1" : "";
      copy.disabled = locked;
      this.retry.disabled = locked;
      if (locked) {
        this.retryAction = null;
        this.retry.hidden = true;
      }
    }
  };

  // src/content/main.ts
  var PARTICIPANT_SCAN_INTERVAL_MS = 2e3;
  var DETECT_MIN_INTERVAL_MS = 1200;
  var CAPTION_SCAN_INTERVAL_MS = 300;
  var CAPTION_SAVE_INTERVAL_MS = 3e3;
  var CAPTION_LIVE_INTERVAL_MS = 1e3;
  var CAPTION_RESTORE_MAX_AGE_MS = 12 * 36e5;
  var NEW_MEETING_GAP_MS = 10 * 6e4;
  var LIBRARY_SAVE_INTERVAL_MS = 15e3;
  var MEETING_CHECK_INTERVAL_MS = 2e3;
  var CAPTIONS_OFF_GRACE_MS = 5e3;
  var CALL_END_GRACE_MS = 4e3;
  var NO_CALL_END_MS = 12e4;
  var KEYWORD_LOOKBACK_LINES = 12;
  var CAPTION_WARNING = "Recorded from live captions: the lines are what the captions showed while this tab was open, and each time is when the line first appeared.";
  var settings = DEFAULT_SETTINGS;
  var policy = DEFAULT_POLICY;
  var panel = null;
  var networkRows = null;
  var abort = null;
  var widget = null;
  var lastReport = "";
  var detectTimer;
  var lastDetect = 0;
  var recorder = new CaptionRecorder();
  var captionsLive = false;
  var captionTimer;
  var lastCaptionScan = 0;
  var captionSaveTimer;
  var captionLiveTimer;
  var captionsAbsentSince = 0;
  var previousRecording = null;
  var restoredRecording = false;
  var participants = [];
  var participantTimer;
  var shots = [];
  var savedRecap = null;
  var shooting = false;
  var lastShotSignature = null;
  var lastTickSignature = null;
  var lastAutoShotAt = 0;
  var librarySaveTimer;
  var meetingTimer;
  var callSeen = false;
  var callGoneSince = 0;
  var captionsOffSince = 0;
  var captionsOffShown = false;
  var captionsOffDismissed = false;
  var turningOn = false;
  var endHandled = false;
  var alertFloor = 0;
  var alerted = /* @__PURE__ */ new Map();
  var matcher = null;
  var isTop = window === window.top;
  var meetingFrame = isTeamsOrigin(location.origin) && Array.from(location.ancestorOrigins).every(isTeamsOrigin);
  var recordingRoute = location.href;
  function checkRoute() {
    if (recordingRoute === location.href) return;
    recordingRoute = location.href;
    abort?.abort();
    recorder.clear();
    restoredRecording = false;
    previousRecording = null;
    participants = [];
    shots = [];
    savedRecap = null;
    pushed = null;
    networkRows = null;
    panel = null;
    endHandled = false;
    captionsAbsentSince = 0;
    captionsLive = false;
    callSeen = false;
    alerted.clear();
    lastReport = "";
    widget?.hide();
  }
  window.navigation?.addEventListener("currententrychange", checkRoute);
  function frameState() {
    return {
      found: panel !== null,
      adapter: panel?.adapter.id ?? null,
      network: networkCaptureOn(settings, policy) && networkRows !== null,
      captions: captionCaptureOn(settings, policy) ? recorder.count : 0
    };
  }
  function ensureWidget() {
    if (!widget) {
      widget = new Widget(
        {
          onCopy: () => void runQuick("copy"),
          onDownload: () => void runQuick("download"),
          onPreview: () => {
            void send({ type: "open-panel" });
            void capture().catch((error) => widget?.setStatus(messageOf(error), "error"));
          },
          onCancel: () => abort?.abort(),
          onCaptionsPause: () => {
            recorder.setPaused(!recorder.isPaused);
            scanCaptions();
            saveCaptionsNow();
            report();
          },
          onCaptionsClear: () => {
            checkRoute();
            clearTimeout(librarySaveTimer);
            librarySaveTimer = void 0;
            recorder.clear();
            restoredRecording = false;
            participants = [];
            shots = [];
            clearTimeout(captionSaveTimer);
            captionSaveTimer = void 0;
            void send({ type: "captions-clear" });
            widget?.setStatus("Live captions cleared. To delete a saved meeting, use Saved meetings in the side panel.");
            report();
          },
          onScreenshot: () => {
            void send({ type: "screenshot" }).then((response) => {
              if (response && !response.ok) widget?.setStatus(response.error ?? "No screenshot.", "error");
            });
          },
          onNewMeeting: () => {
            void send({ type: "new-meeting" }).then((response) => {
              if (response) widget?.setStatus(newMeetingText(response), "good");
            });
          },
          onPreviousDownload: () => {
            const snapshot = previousRecording;
            if (snapshot) reviewRecording(captionModel(snapshot));
          },
          onPreviousDelete: () => {
            checkRoute();
            previousRecording = null;
            void send({ type: "captions-save", snapshot: null, previous: true });
            widget?.setStatus("Earlier tab copy cleared. Saved meetings can only be deleted in the side panel.");
            report();
          },
          onTurnOnCaptions: () => void captionsOn(),
          onDismissCaptionsOff: () => {
            captionsOffDismissed = true;
            captionsOffShown = false;
            report();
          }
        },
        !policy.clipboardDisabled
      );
    }
    return widget;
  }
  function report() {
    const state = frameState();
    const text = JSON.stringify(state);
    if (text !== lastReport) {
      lastReport = text;
      void send({ type: "panel-state", state });
    }
    const captionsOn2 = captionCaptureOn(settings, policy);
    const visible2 = (state.found || captionsOn2 && (state.captions > 0 || captionsLive || previousRecording !== null || captionsOffShown)) && meetingFrame && settings.showWidget && !policy.exportDisabled;
    if (visible2) {
      const current = ensureWidget();
      current.lockCopy(policy.clipboardDisabled);
      current.setCaptions(captionsOn2 ? recorder.count : 0, recorder.isPaused, captionsOn2 && captionsLive, participants.length, shots.length);
      current.setPrevious(captionsOn2 && previousRecording ? previousRecording.lines.length : 0);
      current.setCaptionsOff(captionsOn2 && captionsOffShown, turningOn);
      current.show();
    } else {
      widget?.hide();
    }
  }
  function panelIsLive(found) {
    return found.root.isConnected && found.root.getClientRects().length > 0;
  }
  function detect() {
    if (abort) return;
    lastDetect = Date.now();
    if (!panel || !panelIsLive(panel)) {
      panel = findPanel(document, settings.customSelectors);
    }
    report();
  }
  function scheduleDetect() {
    if (detectTimer !== void 0) return;
    const wait2 = Math.max(400, DETECT_MIN_INTERVAL_MS - (Date.now() - lastDetect));
    detectTimer = setTimeout(() => {
      detectTimer = void 0;
      detect();
    }, wait2);
  }
  function scanCaptions() {
    checkRoute();
    if (!meetingFrame) return;
    lastCaptionScan = Date.now();
    if (!captionCaptureOn(settings, policy)) return;
    const live = CaptionRecorder.present(document);
    if (!live) {
      if (captionsLive) captionsAbsentSince = Date.now();
    } else if (!captionsLive && endHandled && recorder.count > 0) {
      startNewMeeting();
    } else if (!captionsLive && captionsAbsentSince > 0 && Date.now() - captionsAbsentSince > NEW_MEETING_GAP_MS) {
      startNewMeeting();
    }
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
  async function saveToLibrary(ended = endHandled) {
    clearTimeout(librarySaveTimer);
    librarySaveTimer = void 0;
    if (recorder.count === 0 || !libraryOn(settings, policy) || !contextValid()) return false;
    const response = await send({ type: "library-save", model: captionModel(), ended });
    if (!response?.ok) widget?.setStatus(response?.error || "Meeting not saved. Export the tab copy before closing.", "error");
    return response?.ok === true;
  }
  function scheduleLibrarySave() {
    if (librarySaveTimer !== void 0 || !libraryOn(settings, policy)) return;
    librarySaveTimer = setTimeout(() => saveToLibrary(), LIBRARY_SAVE_INTERVAL_MS);
  }
  function checkKeywords() {
    const keywords = settings.alertKeywords;
    if (keywords.length === 0) return;
    const key = JSON.stringify(keywords);
    if (matcher?.key !== key) matcher = { key, match: keywordMatcher(keywords) };
    for (const line of recorder.recentLines(KEYWORD_LOOKBACK_LINES)) {
      if (line.early || line.id < alertFloor) continue;
      const done = alerted.get(line.id) ?? /* @__PURE__ */ new Set();
      const found = matcher.match(line.text).filter((keyword) => !done.has(keyword.toLowerCase()));
      if (found.length === 0) continue;
      for (const keyword of found) done.add(keyword.toLowerCase());
      alerted.set(line.id, done);
      const speaker = line.speaker || "Someone";
      void send({ type: "keyword-alert", keywords: found, speaker, text: line.text, title: recorder.meetingTitle });
      widget?.setStatus(`Alert: ${speaker} said "${found.join('", "')}".`, "good");
    }
    if (alerted.size > 500) {
      for (const id of [...alerted.keys()].slice(0, alerted.size - 500)) alerted.delete(id);
    }
  }
  function checkMeeting() {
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
    if (calling && !captionsLive && captionsOnNow && !captionAreaPresent(document)) {
      if (captionsOffSince === 0) captionsOffSince = now;
    } else {
      captionsOffSince = 0;
    }
    const warn = settings.warnCaptionsOff && !captionsOffDismissed && captionsOffSince > 0 && now - captionsOffSince >= CAPTIONS_OFF_GRACE_MS;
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
  function meetingEnded() {
    endHandled = true;
    saveCaptionsNow();
    const lines = recorder.count;
    const route = location.href;
    void saveToLibrary(true).then((saved) => {
      if (location.href !== route || !endHandled) return;
      if (saved) ensureWidget().setStatus(`The meeting ended. ${lines} caption lines are saved in Saved meetings in the side panel.`, "good");
      else ensureWidget().setStatus(`The meeting ended. ${lines} caption lines are in this tab only. Export them before leaving.`, "error");
    });
    report();
    if (!restoredRecording && settings.downloadOnEnd && !policy.exportDisabled) {
      if (settings.noticeAccepted) {
        const model = captionModel();
        void runQuick("download", () => model);
      } else {
        widget?.setStatus("The meeting ended. Select Download one time to accept the notice; later meetings download by themselves.");
      }
    }
  }
  async function captionsOn() {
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
      widget?.setStatus("Live captions are on. The recording started.", "good");
    } else {
      widget?.setStatus("Teams did not turn on the captions. In the meeting, select More > Language and speech > Show live captions.", "error");
    }
    report();
  }
  function startNewMeeting() {
    captionsAbsentSince = 0;
    if (recorder.count === 0) return;
    if (!endHandled) saveToLibrary(true);
    previousRecording = { ...recorder.snapshot(), participants, screenshots: shots };
    void send({ type: "captions-save", snapshot: previousRecording, previous: true });
    endHandled = false;
    recorder.clear();
    restoredRecording = false;
    participants = [];
    shots = [];
    lastShotSignature = null;
    recorder.setPaused(false);
    widget?.setStatus("A new meeting started. The earlier recording is kept until you save or delete it.");
  }
  async function newMeetingByUser() {
    const lines = recorder.count;
    captionsAbsentSince = 0;
    captionsOffDismissed = false;
    alerted.clear();
    if (lines === 0) return { ok: true, lines: 0, saved: false };
    const route = location.href;
    const backup = { ...recorder.snapshot(), participants, screenshots: shots };
    const saving = saveToLibrary(true);
    clearTimeout(captionSaveTimer);
    captionSaveTimer = void 0;
    if (!restoredRecording && settings.downloadOnEnd && !policy.exportDisabled && settings.noticeAccepted) {
      const model = captionModel();
      void runQuick("download", () => model);
    }
    void send({ type: "captions-clear" });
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
      void send({ type: "captions-save", snapshot: backup, previous: true });
    }
    const result = { ok: true, lines, saved };
    widget?.setStatus(newMeetingText(result), "good");
    report();
    return result;
  }
  var pushed = null;
  var pushing = false;
  async function pushLive() {
    const model = captionModel();
    const keep = pushed ? commonPrefix(pushed.segments, model.segments) : 0;
    const base = pushed ? { rev: pushed.rev, keep } : void 0;
    pushing = true;
    try {
      let stored = await send({ type: "model-captured", model: base ? tail(model, keep) : model, live: true, ...base ? { base } : {} });
      if (base && stored && !stored.ok) stored = await send({ type: "model-captured", model, live: true });
      pushed = stored?.ok && stored.rev !== null ? { rev: stored.rev, segments: model.segments } : null;
    } finally {
      pushing = false;
    }
  }
  function scheduleLivePush() {
    if (captionLiveTimer !== void 0) return;
    captionLiveTimer = setTimeout(() => {
      captionLiveTimer = void 0;
      if (pushing) {
        scheduleLivePush();
        return;
      }
      if (recorder.count > 0 && (captionsLive || !panel)) void pushLive();
    }, CAPTION_LIVE_INTERVAL_MS);
  }
  function scheduleCaptionScan() {
    if (captionTimer !== void 0) return;
    const wait2 = Math.max(0, CAPTION_SCAN_INTERVAL_MS - (Date.now() - lastCaptionScan));
    captionTimer = setTimeout(() => {
      captionTimer = void 0;
      scanCaptions();
    }, wait2);
  }
  function currentSnapshot() {
    return {
      ...recorder.snapshot(),
      ...participants.length > 0 ? { participants } : {},
      ...shots.length > 0 ? { screenshots: shots } : {},
      ...endHandled ? { ended: true } : {}
    };
  }
  function saveCaptionsNow() {
    clearTimeout(captionSaveTimer);
    captionSaveTimer = void 0;
    if (recorder.count > 0 && contextValid()) void send({ type: "captions-save", snapshot: currentSnapshot() });
  }
  function scheduleCaptionSave() {
    if (captionSaveTimer !== void 0) return;
    captionSaveTimer = setTimeout(saveCaptionsNow, CAPTION_SAVE_INTERVAL_MS);
  }
  async function restoreCaptions(adopted) {
    const route = location.href;
    if (!meetingFrame) return;
    if (!captionCaptureOn(settings, policy)) return;
    const stored = await send({ type: "captions-load" });
    if (route !== location.href) return;
    if (isCaptionSnapshot(stored?.previous) && stored.previous.lines.length > 0) previousRecording = stored.previous;
    const saved = adopted && adopted.lines.length > 0 ? adopted : stored?.current;
    if (!isCaptionSnapshot(saved) || saved.lines.length === 0) return;
    if (Date.now() - saved.updatedAt > CAPTION_RESTORE_MAX_AGE_MS) return;
    recorder.restore(saved);
    restoredRecording = true;
    participants = policy.participantsDisabled ? [] : sanitizeParticipants(saved.participants);
    shots = sanitizeScreenshots(saved.screenshots).map(({ data: _data, ...shot }) => shot);
    endHandled = saved.ended === true;
    captionsAbsentSince = saved.updatedAt;
    if (adopted) saveCaptionsNow();
  }
  function reviewRecording(model) {
    void send({ type: "open-panel" });
    void send({ type: "model-captured", model });
    widget?.setStatus("Use Copy or Download in the extension side panel.");
  }
  function setAlertFloor() {
    alertFloor = recorder.nextLineId;
  }
  function captionModel(snapshot) {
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
    if (source.wasPaused) warnings.push("The recording was paused. The lines from the pause are not in the transcript.");
    if (source.hitLimit) warnings.push("The recording reached its line limit. Later lines are not in the transcript.");
    const people = policy.participantsDisabled ? [] : snapshot ? sanitizeParticipants(snapshot.participants) : participants;
    const pictures = policy.screenshotsDisabled ? [] : withOffsets(snapshot ? sanitizeScreenshots(snapshot.screenshots) : shots, start);
    return withParticipants(buildTranscript(source.rows(), {
      meeting: {
        title: source.meetingTitle || readMeetingMeta(document).title,
        start: start > 0 ? localIso(start) : null,
        host: location.host
      },
      method: "captions",
      adapter: "live-captions",
      warnings,
      complete: !source.hitLimit,
      recordingId: shotMeeting(start, snapshot ? sanitizeScreenshots(snapshot.screenshots) : shots)
    }), people, pictures);
  }
  function withParticipants(model, people, pictures = []) {
    return {
      ...model,
      ...people.length > 0 ? { participants: people } : {},
      ...pictures.length > 0 ? { screenshots: pictures } : {}
    };
  }
  var AUTO_SHOT_TICK_MS = 2e3;
  var AUTO_SHOT_GAP_MS = 8e3;
  var STILL_CHANGE = 0.02;
  async function takeScreenshot(trigger, found) {
    if (policy.screenshotsDisabled) return { ok: false, error: "Your organization has disabled screenshots." };
    if (!found) return { ok: false, error: "No shared content is on the screen. When someone shares, select Screenshot again." };
    if (shots.length >= MAX_SCREENSHOTS) return { ok: false, error: `This recording has ${MAX_SCREENSHOTS} screenshots, the most that it keeps.` };
    if (shooting) return { ok: false, error: "The last screenshot is still being saved." };
    const frame = grabFrame(found.source);
    if (!frame) return { ok: false, error: "Teams did not give the picture of this share. Try again in a moment." };
    shooting = true;
    try {
      const takenAt = Date.now();
      const id = newShotId(takenAt);
      const priorShots = shots;
      const meeting = shotMeeting(recorder.startTime, shots, takenAt);
      const saved = await send({ type: "screenshot-save", id, image: frame.image, takenAt, meeting });
      if (!saved?.ok || !saved.receipt) return { ok: false, error: "The screenshot was not saved. The browser storage can be full, or your organization disabled screenshots." };
      if (shots !== priorShots) return { ok: false, error: "The meeting changed before the screenshot was saved." };
      shots = [...shots, { id, receipt: saved.receipt, takenAt, offsetMs: null, width: frame.width, height: frame.height, trigger, ...found.sharer ? { sharer: found.sharer } : {} }];
      lastShotSignature = frameSignature(found.source);
      if (trigger === "auto") lastAutoShotAt = takenAt;
      const what = trigger === "auto" ? "Automatic screenshot" : "Screenshot";
      const by = found.sharer ? ` of the content of ${found.sharer}` : "";
      const note = recorder.count > 0 ? "" : " It goes into the transcript of the caption recording: turn on live captions.";
      widget?.setStatus(`${what} ${shots.length}${by} is saved.${note}`, "good");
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
  function autoScreenshotTick() {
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
    void takeScreenshot("auto", found);
  }
  function scheduleParticipantScan() {
    if (participantTimer !== void 0 || policy.participantsDisabled) return;
    participantTimer = setTimeout(() => {
      participantTimer = void 0;
      scanParticipants();
    }, PARTICIPANT_SCAN_INTERVAL_MS);
  }
  function scanParticipants() {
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
  var ownRuntime = chrome.runtime;
  function contextValid() {
    try {
      return Boolean(ownRuntime?.id);
    } catch {
      return false;
    }
  }
  var pageObserver = null;
  function shutDown() {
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
  function messageOf(error) {
    return error instanceof Error ? error.message : String(error);
  }
  async function capture() {
    if (policy.exportDisabled) throw new Error("Your organization has disabled transcript export.");
    if (abort) throw new Error("A capture is in progress.");
    const meta = readMeetingMeta(document);
    const meeting = { title: meta.title, start: meta.start, host: location.host };
    let model;
    if (captionCaptureOn(settings, policy)) scanCaptions();
    const hasCaptions = captionCaptureOn(settings, policy) && recorder.count > 0;
    if (hasCaptions && (captionsLive || !panel)) {
      model = captionModel();
    } else if (networkCaptureOn(settings, policy) && networkRows && networkRows.length > 0) {
      model = buildTranscript(networkRows, { meeting, method: "network", adapter: "network-observer" });
    } else {
      const found = panel;
      if (!found) throw new Error("No transcript panel is open on this page.");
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
              void send({ type: "progress", progress });
            }
          }
        });
        const check = checkCompleteness(result);
        model = buildTranscript(result.rows, {
          meeting,
          method: "dom",
          adapter: found.adapter.id,
          warnings: check.warnings,
          complete: check.complete
        });
      } finally {
        abort = null;
        widget?.setBusy(false);
      }
    }
    if (model.capture.method !== "captions" && !policy.participantsDisabled) {
      scanParticipants();
      model = withParticipants(model, mergeParticipants(model.participants ?? [], participants));
    }
    const lines = model.segments.length;
    const saving = lines > 0 && await autoSaveRecap(model);
    if (lines === 0) {
      widget?.setStatus("The capture found no transcript lines.", "error");
    } else if (model.capture.method === "captions") {
      widget?.setStatus(`Captured ${lines} caption lines.`, "good");
    } else if (model.capture.complete) {
      widget?.setStatus(saving ? `Captured ${lines} lines and saved.` : `Captured ${lines} lines.`, "good");
    } else {
      widget?.setStatus(`Captured ${lines} lines. ${model.capture.warnings[0] ?? ""}`, "error");
    }
    void send({ type: "model-captured", model });
    return model;
  }
  async function autoSaveRecap(model) {
    if (!meetingFrame) return false;
    if (model.capture.method !== "dom" && model.capture.method !== "network") return false;
    if (!model.capture.complete || !libraryOn(settings, policy)) return false;
    const next = {
      id: transcriptId(model),
      href: location.href,
      title: model.meeting.title,
      first: model.segments[0]?.text ?? "",
      lines: model.segments.length
    };
    const replaces = recapToReplace(savedRecap, next);
    const response = await send({ type: "library-save", model, ended: true, ...replaces ? { replaces } : {} });
    if (response?.ok && location.href === next.href) savedRecap = next;
    return response?.ok === true;
  }
  async function confirmNotice(current) {
    if (settings.noticeAccepted) return true;
    const accepted = await current.askNotice(policy.noticeText || DEFAULT_NOTICE);
    if (accepted) settings = await saveSettings({ noticeAccepted: true });
    return accepted;
  }
  async function runQuick(action, source) {
    checkRoute();
    if (!meetingFrame) return;
    const route = location.href;
    if (restoredRecording) {
      reviewRecording(source ? source() : captionModel());
      return;
    }
    const current = ensureWidget();
    current.reveal();
    try {
      if (policy.exportDisabled) throw new Error("Your organization has disabled transcript export.");
      if (action === "copy" && policy.clipboardDisabled) throw new Error("Your organization has disabled copy.");
      if (!await confirmNotice(current)) return;
      let format = resolveFormat(settings.defaultFormat, policy);
      if (action === "copy" && format && getExporter(format).binary) {
        format = allowedFormats(policy).find((id) => !getExporter(id).binary) ?? null;
      }
      if (!format) throw new Error("Your organization permits no export format.");
      const model = source ? source() : await capture();
      if (model.segments.length === 0) return;
      const annotations = await loadAnnotations(transcriptId(model)).catch(() => void 0);
      const prepared = prepare(model, settings, policy, void 0, annotations);
      const withImages = action === "download" && imageFormat(format) ? await withShotImages(prepared.transcript) : prepared.transcript;
      if (route !== location.href) return;
      const rendered = renderExport(withImages, format, settings);
      const omitted = settings.screenshots && (withImages.screenshots?.length ?? 0) < (prepared.transcript.screenshots?.length ?? 0);
      const suffix = (model.capture.complete ? "" : " The transcript is not complete.") + (omitted ? " " + SHOT_NOTICE : "");
      const label = getExporter(format).label;
      if (action === "download") {
        downloadRendered(rendered);
        current.setStatus(`Saved ${rendered.filename}.${suffix}`, model.capture.complete ? "good" : "error");
        return;
      }
      const text = rendered.data;
      const done = (ok) => {
        if (ok) current.setStatus(`Copied ${model.segments.length} lines as ${label}.${suffix}`, model.capture.complete ? "good" : "error");
      };
      if (await copyText(text)) {
        done(true);
      } else {
        current.setStatus('The transcript is ready. Select "Copy now".');
        current.offerRetry(() => void copyText(text).then((ok) => ok ? done(true) : current.setStatus("The browser refused the copy. Use Download.", "error")));
      }
    } catch (error) {
      current.setStatus(messageOf(error), "error");
    }
  }
  function onPageMessage(event) {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (!data || data.source !== "recap-export" || data.type !== "transcript-payload") return;
    if (!networkCaptureOn(settings, policy) || typeof data.body !== "string") return;
    const rows = parseTranscriptPayload(data.body);
    if (rows) {
      networkRows = rows;
      report();
    }
  }
  function requestPayload() {
    if (!networkCaptureOn(settings, policy)) return;
    try {
      window.postMessage({ source: "recap-export", type: "payload-request" }, location.origin);
    } catch {
    }
  }
  function onRequest(message, _sender, respond) {
    checkRoute();
    if (!meetingFrame && !["rx-capture", "rx-cancel"].includes(message.type)) return false;
    if (message.type === "rx-cancel") {
      abort?.abort();
      return false;
    }
    if (message.type === "rx-screenshot") {
      const found = findShare(document, true);
      if (!found) return false;
      void takeScreenshot("manual", found).then(respond);
      return true;
    }
    if (message.type === "rx-new-meeting") {
      if (recorder.count === 0) return false;
      void newMeetingByUser().then(respond);
      return true;
    }
    const state = frameState();
    let ready2 = state.found || state.network || state.captions > 0;
    if (!ready2 && message.type === "rx-capture" && message.force) {
      panel = findPanel(document, settings.customSelectors, true);
      ready2 = panel !== null;
      if (ready2) report();
    }
    if (!ready2) return false;
    if (message.type === "rx-quick") {
      void runQuick(message.action);
      respond({ ok: true });
      return false;
    }
    if (message.type === "rx-capture") {
      capture().then(
        (model) => respond({ ok: true, model }),
        (error) => respond({ ok: false, error: messageOf(error) })
      );
      return true;
    }
    return false;
  }
  async function init(adopted) {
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
    window.addEventListener("message", onPageMessage);
    requestPayload();
    chrome.runtime.onMessage.addListener(onRequest);
    await restoreCaptions(adopted);
    setAlertFloor();
    window.addEventListener("pagehide", () => {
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
      scheduleCaptionScan();
      scheduleParticipantScan();
      if (records.some((record) => record.type === "childList")) scheduleDetect();
    });
    pageObserver.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    detect();
    scanCaptions();
  }
  var scope = globalThis;
  var previous = scope.recapExportLoaded;
  var previousFlag = typeof previous === "object" && previous !== null ? previous : null;
  var previousAlive = previousFlag ? previousFlag.alive() : false;
  if (!previousAlive) {
    let adopted = null;
    try {
      const candidate = previousFlag?.route === location.href ? previousFlag?.captions?.() ?? null : null;
      adopted = isCaptionSnapshot(candidate) ? candidate : null;
    } catch {
      adopted = null;
    }
    const flag = { get route() {
      return recordingRoute;
    }, alive: contextValid, captions: () => recorder.count > 0 ? currentSnapshot() : null };
    scope.recapExportLoaded = flag;
    for (const stale of document.querySelectorAll('[data-recap-export="widget"]')) stale.remove();
    init(adopted).catch((error) => {
      if (scope.recapExportLoaded === flag) scope.recapExportLoaded = void 0;
      console.warn("Recap Export: the content script did not start", error);
    });
  }
})();
