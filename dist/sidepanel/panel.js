import {
  applyPatch
} from "../chunks/chunk-OZM47JWM.js";
import {
  KEY_NAMES,
  askErrorText,
  askProvider,
  loadKey,
  preloadProvider
} from "../chunks/chunk-LVFZBK2G.js";
import {
  MAX_FIELD,
  SHOT_NOTICE,
  imageFormat,
  loadAnnotations,
  loadIndex,
  loadItem,
  loadProjects,
  recordBytes,
  saveAnnotations,
  withShotImages
} from "../chunks/chunk-ZEQ67VPU.js";
import {
  clear,
  el
} from "../chunks/chunk-7TH6S2CV.js";
import {
  DEFAULT_NOTICE,
  DEFAULT_POLICY,
  DEFAULT_SETTINGS,
  EXPORTERS,
  MAX_SCREENSHOTS,
  NO_FILTER,
  aiModelOf,
  aiOn,
  aiWebSearchOn,
  allowedFormats,
  applyAliases,
  applyRedaction,
  filterTranscript,
  getExporter,
  libraryOn,
  loadPolicy,
  loadPolicyStrict,
  loadSettings,
  newMeetingText,
  onStoreChanged,
  ownAlias,
  providerAllowed,
  renderText,
  resolveFormat,
  saveSettings,
  send,
  shotCaption,
  speakerStats,
  textRedactor
} from "../chunks/chunk-OCSFBOXN.js";
import {
  LINE_ACTIONS,
  QUICK_ACTIONS,
  answerText,
  costText,
  formatCost,
  formatQuote,
  linePrompt,
  quickPrompt,
  stopNote
} from "../chunks/chunk-R4M45X7O.js";
import {
  LIBRARY_INDEX_KEY,
  MAX_NOTES,
  PROJECTS_KEY,
  annotationsKey,
  chatKey,
  entriesOf,
  keywordMatcher,
  libraryItemKey,
  sanitizeAnnotations,
  segmentKey,
  transcriptId,
  withAnnotations
} from "../chunks/chunk-HICVFTOT.js";
import {
  MAX_MEETING_NOTES,
  MAX_PARTICIPANTS,
  NOTES_TEMPLATES,
  PROVIDERS,
  SCHEMA_VERSION,
  buildTranscript,
  formatDuration,
  formatShort,
  isTranscript,
  isoClock,
  isoDate,
  listParticipants,
  notesBlocks,
  notesPlainText,
  notesPrompt,
  notesTemplate,
  parseTimestamp,
  participantLine,
  quickQuestions,
  sanitizeParticipants,
  speakerName
} from "../chunks/chunk-ZTCAO2RM.js";
import "../chunks/chunk-TRK4YWUA.js";
import "../chunks/chunk-NZLE2WMY.js";

// src/core/pipeline.ts
function redactionRules(settings, policy) {
  return {
    email: settings.redactEmail || policy.forceRedaction,
    phone: settings.redactPhone || policy.forceRedaction,
    custom: [...policy.redactionPatterns, ...settings.redactCustom]
  };
}
function prepare(model, settings, policy, filter3 = NO_FILTER, annotations2) {
  let transcript = filterTranscript(model, filter3);
  transcript = applyAliases(transcript, settings.aliases, settings.anonymize);
  if (annotations2) transcript = withAnnotations(transcript, annotations2, filter3);
  if (settings.anonymize) delete transcript.meetingNotes;
  const result = applyRedaction(transcript, redactionRules(settings, policy));
  if (policy.participantsDisabled) delete result.transcript.participants;
  if (policy.screenshotsDisabled) delete result.transcript.screenshots;
  else if (result.transcript.screenshots) {
    result.transcript.screenshots = result.transcript.screenshots.map(({ data: _inline, ...ref }) => ref);
  }
  return { transcript: result.transcript, redactions: result.count, invalidPatterns: result.invalid };
}
function exportOptions(settings) {
  return {
    timestamps: settings.timestamps,
    header: settings.header,
    participants: settings.participants,
    merge: settings.merge,
    chunkTokens: settings.chunkTokens,
    chunkOverlapTokens: settings.chunkOverlapTokens
  };
}
var ILLEGAL = /[\\/:*?"<>|\u0000-\u001f]/g;
function buildFilename(template, transcript, format2) {
  const exporter = getExporter(format2);
  const stamp = transcript.meeting.start ?? transcript.capture.capturedAt;
  const date = isoDate(stamp) || "undated";
  const time2 = isoClock(stamp);
  const values = {
    title: transcript.meeting.title,
    date,
    time: time2,
    format: format2
  };
  const base = template.replace(/\{(\w+)\}/g, (whole, key) => values[key] ?? whole).replace(ILLEGAL, " ").replace(/[\s_]+/g, "_").replace(/^[._-]+|[._-]+$/g, "").slice(0, 120);
  return `${base || "transcript"}.${exporter.extension}`;
}
function renderExport(prepared, format2, settings) {
  const exporter = getExporter(format2);
  const data = { ...prepared };
  if (!settings.participants) delete data.participants;
  if (!settings.meetingNotes) delete data.meetingNotes;
  if (!settings.screenshots) delete data.screenshots;
  return {
    format: format2,
    data: exporter.render(data, exportOptions(settings)),
    filename: buildFilename(settings.filenameTemplate, prepared, format2),
    mime: exporter.mime,
    binary: exporter.binary
  };
}

// src/shared/actions.ts
async function clipboardAllowed() {
  try {
    const policy = await loadPolicyStrict();
    return !policy.clipboardDisabled && !policy.exportDisabled;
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

// src/sidepanel/state.ts
var state = {
  tabId: null,
  tabStatus: null,
  model: null,
  settings: DEFAULT_SETTINGS,
  policy: DEFAULT_POLICY,
  viewingSaved: null,
  projects: [],
  libraryIndex: [],
  aiReady: false
};
var listeners = /* @__PURE__ */ new Map();
function on(event, listener) {
  listeners.set(event, [...listeners.get(event) ?? [], listener]);
}
function emit(event) {
  for (const listener of listeners.get(event) ?? []) listener();
}

// src/sidepanel/ui.ts
var statusLine = el("div", { class: "status", attrs: { role: "status", "aria-live": "polite" } });
function setStatus(text, kind = "info") {
  statusLine.textContent = text;
  statusLine.className = kind === "info" ? "status" : `status ${kind}`;
}
async function reportCopy(copied, what) {
  const ok = await copied;
  setStatus(ok ? `Copied ${what}.` : "The browser refused the copy.", ok ? "good" : "error");
}
function check(input, label) {
  return el("label", { class: "check" }, [input, label]);
}
function confirmButton(label, confirmLabel, action) {
  let armed;
  const button = el("button", { text: label });
  button.addEventListener("click", () => {
    if (armed === void 0) {
      button.textContent = confirmLabel;
      button.classList.add("danger");
      armed = setTimeout(() => {
        armed = void 0;
        button.textContent = label;
        button.classList.remove("danger");
      }, 4e3);
      return;
    }
    clearTimeout(armed);
    armed = void 0;
    action();
  });
  return button;
}
function fillSelect(select, options, value) {
  clear(select);
  for (const option of options) select.append(el("option", { value: option.value, text: option.text }));
  select.value = options.some((option) => option.value === value) ? value : options[0]?.value ?? "";
}
function formatWhen(when) {
  return new Intl.DateTimeFormat(void 0, { dateStyle: "medium", timeStyle: "short" }).format(when);
}
function entryLabel(entry) {
  const parts = [formatWhen(new Date(entry.start ? entry.start : entry.savedAt)), `${entry.lines} lines`];
  const duration = formatDuration(entry.durationSec);
  if (duration) parts.push(duration);
  if (!entry.ended && entry.method === "captions") parts.push("recording");
  return parts.join(" \xB7 ");
}

// src/sidepanel/annotations.ts
var annotations = { marks: {}, notes: [] };
var loadedId = null;
var ready = false;
var changeListeners = [];
function currentAnnotations() {
  return annotations;
}
function annotationsReadyFor(id) {
  return ready && loadedId === id;
}
function onAnnotationsChange(listener) {
  changeListeners.push(listener);
}
function changed() {
  for (const listener of changeListeners) listener();
}
async function changeAnnotations(change) {
  if (!state.model) return;
  const id = transcriptId(state.model);
  if (id !== loadedId || !ready) {
    setStatus("The bookmarks are still loading. Try again.", "error");
    return;
  }
  annotations = change(annotations);
  changed();
  await saveAnnotations(id, annotations);
}
function setMark(key, kind) {
  return changeAnnotations((current2) => {
    const marks = { ...current2.marks };
    if (kind) marks[key] = kind;
    else delete marks[key];
    return { ...current2, marks };
  });
}
function addNote(text) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return changeAnnotations((current2) => ({ ...current2, notes: [...current2.notes, { id, atMs: noteTime(), text }].slice(-MAX_NOTES) }));
}
function deleteNote(id) {
  return changeAnnotations((current2) => ({ ...current2, notes: current2.notes.filter((note2) => note2.id !== id) }));
}
function noteTime() {
  const model = state.model;
  if (!model || state.viewingSaved || model.capture.method !== "captions" || !model.meeting.start) return null;
  const at = Date.now() - Date.parse(model.meeting.start);
  return Number.isFinite(at) && at >= 0 && at < 24 * 36e5 ? at : null;
}
async function syncAnnotations() {
  const id = state.model ? transcriptId(state.model) : null;
  if (id === loadedId) return;
  loadedId = id;
  annotations = { marks: {}, notes: [] };
  ready = id === null;
  if (id === null) return;
  const loaded = await loadAnnotations(id);
  if (loadedId !== id) return;
  annotations = loaded;
  ready = true;
  changed();
}
function takeStorageChange(changes) {
  const key = loadedId === null ? null : annotationsKey(loadedId);
  if (!key || !(key in changes) || !ready) return;
  const loaded = sanitizeAnnotations(changes[key]?.newValue);
  if (JSON.stringify(loaded) === JSON.stringify(annotations)) return;
  annotations = loaded;
  changed();
}

// src/sidepanel/chat.ts
var HISTORY_TURNS = 12;
var MAX_STORED_TURNS = 100;
function isStoredTurn(value) {
  if (typeof value !== "object" || value === null) return false;
  const turn = value;
  if (turn.role === "user") return typeof turn.text === "string" && typeof turn.label === "string";
  if (turn.role === "assistant") {
    const answer = turn.answer;
    return typeof answer === "object" && answer !== null && Array.isArray(answer.parts);
  }
  return false;
}
async function loadChat(id) {
  const stored = (await chrome.storage.local.get(chatKey(id)))[chatKey(id)];
  return Array.isArray(stored?.turns) ? stored.turns.filter(isStoredTurn) : [];
}
async function saveChat(id, turns) {
  if (turns.length === 0) {
    await chrome.storage.local.remove(chatKey(id));
    return;
  }
  const chat2 = { updatedAt: Date.now(), turns: turns.slice(-MAX_STORED_TURNS) };
  await chrome.storage.local.set({ [chatKey(id)]: chat2 });
}
function requestTurns(stored, question) {
  const all = stored.map((turn) => turn.role === "user" ? { role: "user", text: turn.text } : { role: "assistant", text: answerText(turn.answer) || "(no answer)" });
  all.push({ role: "user", text: question });
  if (all.length <= HISTORY_TURNS + 1) return all;
  let tail = all.slice(-HISTORY_TURNS);
  if (tail[0]?.role !== "user") tail = tail.slice(1);
  const head = all.slice(0, 2);
  return [...head, ...tail];
}
async function scopeDigest(scope) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope));
  return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
}
var ChatView = class {
  constructor(deps) {
    this.deps = deps;
    this.blocked = el("div", { class: "box", hidden: true });
    this.quick = el(
      "div",
      { class: "row quick" },
      QUICK_ACTIONS.map((item) => el("button", { text: item.label, on: { click: () => void this.askQuick(item.id) } }))
    );
    this.log = el("div", { class: "chat", attrs: { role: "log", "aria-label": "Ask AI answers", "aria-live": "polite" } });
    this.input = el("textarea", {
      placeholder: "Ask about this meeting",
      attrs: { "aria-label": "Question for the AI", rows: "2", maxlength: "4000" }
    });
    this.input.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        void this.askTyped();
      }
    });
    this.askButton = el("button", { class: "primary", text: "Ask", on: { click: () => void this.askTyped() } });
    this.stopButton = el("button", { text: "Stop", hidden: true, on: { click: () => this.running?.controller.abort() } });
    this.newButton = el("button", { text: "New chat", title: "Delete this chat and start again", on: { click: () => void this.clearChat() } });
    this.status = el("p", { class: "quiet small", attrs: { role: "status" } });
    this.total = el("p", { class: "quiet small" });
    this.element = el("div", { class: "stack" }, [
      this.blocked,
      this.quick,
      this.log,
      this.status,
      el("div", { class: "stack" }, [this.input, el("div", { class: "row" }, [this.askButton, this.stopButton, this.newButton])]),
      this.total
    ]);
    this.render();
  }
  element;
  log;
  input;
  askButton;
  stopButton;
  newButton;
  quick;
  status;
  blocked;
  total;
  id = null;
  turns = [];
  running = null;
  availability = { ready: false, message: "" };
  loadToken = 0;
  quickKey = "";
  copyAllowed = true;
  setCopyAllowed(allowed) {
    this.copyAllowed = allowed;
    for (const button of this.log.querySelectorAll("button.copy-answer")) button.disabled = !allowed;
  }
  /** Why a question cannot go now, or ready. */
  setAvailability(availability) {
    this.availability = availability;
    this.renderControls();
  }
  /** Shows the chat of a meeting. A running answer of another meeting still finishes and is saved. */
  async setMeeting(id) {
    if (id === this.id) return;
    this.id = id;
    this.turns = [];
    this.render();
    if (!id) return;
    const token = ++this.loadToken;
    const turns = await loadChat(id);
    if (token !== this.loadToken || this.id !== id) return;
    this.turns = turns;
    this.render();
  }
  /** A question from the line menu or a quick action. label is what the chat shows. The answer, or null. */
  preparing = false;
  async ask(question, label = question, makeQuestion) {
    if (this.preparing) return null;
    this.preparing = true;
    try {
      return await this.askReady(question, label, makeQuestion);
    } catch (error) {
      this.status.textContent = error instanceof Error ? error.message : "Could not verify your privacy settings.";
      return null;
    } finally {
      this.preparing = false;
    }
  }
  async askReady(question, label, makeQuestion) {
    if (this.running) {
      this.status.textContent = "Wait for the answer, or select Stop.";
      return null;
    }
    if (!this.availability.ready) {
      this.status.textContent = this.availability.message;
      return null;
    }
    const selected = this.deps.context();
    const context = await this.deps.freshContext();
    if (!selected || !context || this.id !== context.id || selected.id !== context.id || selected.provider !== context.provider) {
      this.status.textContent = "The meeting, provider, or policy changed. Review the settings and ask again.";
      return null;
    }
    if (!await this.deps.confirmSend(context.provider)) {
      if (!this.input.value.trim() && label === question) this.input.value = question;
      return null;
    }
    const id = context.id;
    const history = id === this.id ? this.turns : context.keep ? await loadChat(id) : [];
    const userTurn = { role: "user", text: question, label, at: Date.now() };
    let keep = false;
    let scope = "";
    const authorize = async () => {
      const current2 = await this.deps.freshContext();
      if (!current2 || this.id !== id || current2.id !== id || current2.provider !== context.provider) {
        throw new Error("The meeting, provider, or policy changed. Review the settings and ask again.");
      }
      scope = await scopeDigest(current2.scope);
      const final = await this.deps.freshContext();
      if (!final || this.id !== id || final.id !== id || final.scope !== current2.scope || !final.noticeAccepted) {
        throw new Error("Privacy settings changed. Review them and ask again.");
      }
      keep = final.keep;
      userTurn.scope = scope;
      userTurn.text = final.redact(makeQuestion ? makeQuestion(final) : question);
      userTurn.label = final.redact(label);
      const boundary = history.map((turn) => turn.scope !== scope).lastIndexOf(true);
      const turns = requestTurns(history.slice(boundary + 1), userTurn.text).map((turn) => ({ ...turn, text: final.redact(turn.text) }));
      return {
        transcript: final.transcript,
        project: final.project,
        turns,
        model: final.model,
        effort: final.effort,
        webSearch: final.webSearch
      };
    };
    const controller = new AbortController();
    this.running = { id, controller };
    if (id === this.id) this.turns = [...history, userTurn];
    this.render();
    const pending = el("div", { class: "answer streaming" });
    const pendingText = el("div", { class: "answer-text" });
    pending.append(pendingText);
    this.log.append(pending);
    const reading = `${PROVIDERS[context.provider].name} is reading the meeting...`;
    this.status.textContent = reading;
    this.scrollToEnd();
    try {
      const answer = await askProvider(
        context.provider,
        authorize,
        {
          onText: (text) => {
            if (this.id !== id) return;
            if (this.status.textContent === reading) this.status.textContent = "";
            pendingText.textContent += text;
            this.scrollToEnd(true);
          },
          onStatus: (text) => {
            if (this.id === id) this.status.textContent = text;
          }
        },
        controller.signal
      );
      const turns = [...history, userTurn, { role: "assistant", answer, at: Date.now(), scope }];
      if (keep) await saveChat(id, turns);
      if (this.id === id) {
        this.turns = turns;
        this.status.textContent = "";
      }
      return answer;
    } catch (error) {
      if (this.id === id) {
        this.turns = history;
        this.status.textContent = askErrorText(context.provider, error);
        if (!this.input.value.trim() && label === question) this.input.value = question;
      }
      return null;
    } finally {
      this.running = null;
      this.render();
    }
  }
  async askTyped() {
    const question = this.input.value.trim();
    if (!question) return;
    if (this.running || !this.availability.ready) {
      await this.ask(question);
      return;
    }
    this.input.value = "";
    await this.ask(question);
  }
  /** The quick row: the built-in questions, then the user's own. Call it when the settings or the project change. */
  renderQuick() {
    const buttons2 = QUICK_ACTIONS.map((item) => el("button", { text: item.label, on: { click: () => void this.askQuick(item.id) } }));
    const scopes = { policy: "from your organization", all: "your question", project: "your question for this project" };
    for (const question of this.deps.questions()) {
      buttons2.push(
        el("button", {
          class: `custom ${question.scope}`,
          text: question.label,
          title: `${question.prompt}
(${scopes[question.scope]})`,
          on: { click: () => void this.askCustom(question) }
        })
      );
    }
    const key = buttons2.map((button) => `${button.className}|${button.textContent}|${button.title}`).join("\n");
    if (key === this.quickKey) return;
    this.quickKey = key;
    clear(this.quick);
    this.quick.append(...buttons2);
    this.renderControls();
  }
  async askCustom(question) {
    if (!this.deps.context()) {
      if (!this.availability.ready) this.status.textContent = this.availability.message;
      return;
    }
    await this.ask(question.prompt, question.label);
  }
  async askQuick(action) {
    const context = this.deps.context();
    if (!context) {
      if (!this.availability.ready) this.status.textContent = this.availability.message;
      return;
    }
    const label = QUICK_ACTIONS.find((item) => item.id === action)?.label ?? action;
    await this.ask(quickPrompt(action, context.transcript), label);
  }
  async clearChat() {
    if (!this.id || this.running) return;
    this.turns = [];
    await saveChat(this.id, []);
    this.status.textContent = "";
    this.render();
  }
  renderControls() {
    const ready2 = this.availability.ready;
    clear(this.blocked);
    this.blocked.hidden = ready2;
    if (!this.availability.ready) {
      this.blocked.append(el("p", { text: this.availability.message }));
      const action = this.availability.action;
      if (action) this.blocked.append(el("div", { class: "row" }, [el("button", { text: action.label, on: { click: () => action.run() } })]));
    }
    const busy = this.running !== null;
    this.askButton.disabled = !ready2 || busy;
    this.input.disabled = !ready2;
    for (const button of this.quick.querySelectorAll("button")) button.disabled = !ready2 || busy;
    this.stopButton.hidden = !busy;
    this.newButton.disabled = busy || this.turns.length === 0;
  }
  render() {
    clear(this.log);
    let cost = 0;
    let unpriced = 0;
    for (const turn of this.turns) {
      if (turn.role === "user") {
        this.log.append(el("div", { class: "question", text: turn.label }));
      } else {
        if (turn.answer.cost === null) unpriced += turn.answer.inputTokens + turn.answer.outputTokens;
        else cost += turn.answer.cost;
        this.log.append(this.renderAnswer(turn.answer, turn.scope));
      }
    }
    if (this.turns.length === 0) {
      this.log.append(
        el("p", {
          class: "quiet small",
          text: "Ask a question about the meeting, use a quick question, or select a time or a line in the conversation."
        })
      );
    }
    const totals = [];
    if (cost > 0) totals.push(`${formatCost(cost)} (estimate)`);
    if (unpriced > 0) totals.push(`${unpriced.toLocaleString("en-US")} tokens`);
    this.total.textContent = totals.length > 0 ? `This chat: ${totals.join(" and ")}, billed to your API key.` : "";
    this.renderControls();
    this.scrollToEnd();
  }
  renderAnswer(answer, scope) {
    const text = el("div", { class: "answer-text" });
    for (const part of answer.parts) {
      text.append(part.text);
      for (const source of part.sources) {
        if (source.kind === "line") {
          text.append(
            el("button", {
              class: "cite",
              text: source.label,
              title: source.quote,
              attrs: { "aria-label": `Go to the line: ${source.quote}` },
              on: { click: () => this.deps.revealLine(source.key) }
            })
          );
        } else {
          const host = (() => {
            try {
              return new URL(source.url).hostname.replace(/^www\./, "");
            } catch {
              return source.title;
            }
          })();
          text.append(
            el("a", {
              class: "cite web",
              text: host,
              title: `${source.title}
${source.quote}`,
              attrs: { href: source.url, target: "_blank", rel: "noopener noreferrer" }
            })
          );
        }
      }
    }
    const meta = [];
    if (answer.webSearches > 0) meta.push(`${answer.webSearches} web ${answer.webSearches === 1 ? "search" : "searches"}`);
    meta.push(answer.model);
    meta.push(costText(answer));
    const note2 = stopNote(answer.stopReason);
    const copy = el("button", {
      class: "tool copy-answer",
      disabled: !this.copyAllowed,
      text: "Copy",
      on: {
        click: () => void this.deps.copy(answerText(answer), scope).then((ok) => {
          this.status.textContent = ok ? "Copied the answer." : "The browser refused the copy.";
        })
      }
    });
    return el("div", { class: "answer" }, [
      text,
      ...note2 ? [el("p", { class: "warn small", text: note2 })] : [],
      el("div", { class: "row answer-meta" }, [el("span", { class: "quiet small", text: meta.join(" \xB7 ") }), copy])
    ]);
  }
  scrollToEnd(onlyIfNear = false) {
    if (onlyIfNear && this.log.scrollHeight - this.log.scrollTop - this.log.clientHeight > 80) return;
    this.log.scrollTop = this.log.scrollHeight;
  }
};

// src/sidepanel/conversation.ts
var FOLLOW_SLACK_PX = 48;
var WINDOW_LINES = 300;
var TRIM_LINES = 600;
var SPEAKER_COLORS = 8;
var EARLY_TITLE = "This line was on the screen before the recording started. Its exact time is not known.";
var NOTE_PREFIX = "note:";
function timeFormatter(transcript, mode, locale) {
  const start = transcript.meeting.start ? Date.parse(transcript.meeting.start) : Number.NaN;
  if (mode === "clock" && !Number.isNaN(start)) {
    const clock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", second: "2-digit" });
    const shortClock = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" });
    return { early: `before ${shortClock.format(new Date(start))}`, at: (ms) => clock.format(new Date(start + ms)) };
  }
  return { early: "before 0:00", at: (ms) => formatShort(ms) };
}
var RowCache = class {
  timesKey = "";
  times = /* @__PURE__ */ new Map();
  alertsKey = "";
  alerts = /* @__PURE__ */ new Map();
  time(key, ms, format2) {
    if (key !== this.timesKey) {
      this.timesKey = key;
      this.times = /* @__PURE__ */ new Map();
    }
    let text = this.times.get(ms);
    if (text === void 0) {
      text = format2(ms);
      this.times.set(ms, text);
    }
    return text;
  }
  alert(key, text, match) {
    if (key !== this.alertsKey) {
      this.alertsKey = key;
      this.alerts = /* @__PURE__ */ new Map();
    }
    let found = this.alerts.get(text);
    if (found === void 0) {
      found = match(text).length > 0;
      this.alerts.set(text, found);
    }
    return found;
  }
};
function conversationRows(transcript, mode = "clock", locale, extras = {}, cache = new RowCache()) {
  const format2 = timeFormatter(transcript, mode, locale);
  const formatKey = `${mode}|${locale ?? ""}|${transcript.meeting.start ?? ""}`;
  const order = new Map(transcript.speakers.map((speaker, index) => [speaker.id, index]));
  const names = new Map(transcript.speakers.map((speaker) => [speaker.id, speakerName(transcript, speaker.id)]));
  const marks = extras.annotations?.marks ?? {};
  const match = extras.keywords && extras.keywords.length > 0 ? keywordMatcher(extras.keywords) : null;
  const alertsKey = JSON.stringify(extras.keywords ?? []);
  const rows = transcript.segments.map((segment) => {
    const early = segment.startMs === null;
    const key = segmentKey(segment);
    return {
      key,
      time: early ? format2.early : cache.time(formatKey, segment.startMs ?? 0, format2.at),
      early,
      speaker: names.get(segment.speaker) ?? speakerName(transcript, segment.speaker),
      speakerIndex: order.get(segment.speaker) ?? 0,
      text: segment.text,
      kind: "line",
      mark: marks[key] ?? null,
      alert: match ? cache.alert(alertsKey, segment.text, match) : false
    };
  });
  const notes = [...extras.annotations?.notes ?? []].sort(
    (a, b) => (a.atMs ?? Number.MAX_SAFE_INTEGER) - (b.atMs ?? Number.MAX_SAFE_INTEGER)
  );
  if (notes.length === 0) return rows;
  const result = [];
  let next = 0;
  const noteRow = (note2) => ({
    key: `${NOTE_PREFIX}${note2.id}`,
    time: note2.atMs === null ? "Note" : format2.at(note2.atMs),
    early: false,
    speaker: "My note",
    speakerIndex: -1,
    text: note2.text,
    kind: "note",
    mark: null,
    alert: false
  });
  const before = (atMs, startMs) => atMs !== null && startMs !== null && atMs < startMs;
  transcript.segments.forEach((segment, index) => {
    while (next < notes.length && before(notes[next].atMs, segment.startMs)) {
      result.push(noteRow(notes[next]));
      next += 1;
    }
    result.push(rows[index]);
  });
  while (next < notes.length) {
    result.push(noteRow(notes[next]));
    next += 1;
  }
  return result;
}
function filterRows(rows, filter3) {
  const query = filter3.query.trim().toLowerCase();
  return rows.filter(
    (row) => (!filter3.speaker || row.speaker === filter3.speaker || row.kind === "note") && (!filter3.marked || row.kind === "note" || Boolean(row.mark)) && (!query || row.text.toLowerCase().includes(query) || row.speaker.toLowerCase().includes(query))
  );
}
function fillMarked(target, text, query) {
  clear(target);
  const needle = query.trim().toLowerCase();
  if (!needle) {
    target.textContent = text;
    return;
  }
  const lower = text.toLowerCase();
  let from = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
    if (at > from) target.append(text.slice(from, at));
    target.append(el("mark", { text: text.slice(at, at + needle.length) }));
    from = at + needle.length;
  }
  if (from < text.length) target.append(text.slice(from));
}
var NO_HANDLERS = { onMark: () => void 0, onAddNote: () => void 0, onDeleteNote: () => void 0 };
var ConversationView = class {
  constructor(handlers = NO_HANDLERS) {
    this.handlers = handlers;
    this.search = el("input", {
      type: "search",
      placeholder: "Search the conversation",
      attrs: { "aria-label": "Search the conversation" }
    });
    this.search.addEventListener("input", () => {
      this.filter = { ...this.filter, query: this.search.value };
      this.render(true);
    });
    this.speakerSelect = el("select", { attrs: { "aria-label": "Show the lines of" } });
    this.speakerSelect.addEventListener("change", () => {
      this.filter = { ...this.filter, speaker: this.speakerSelect.value };
      this.render(true);
    });
    this.timeSelect = el("select", { attrs: { "aria-label": "Time" } }, [
      el("option", { value: "clock", text: "Clock time" }),
      el("option", { value: "offset", text: "Time from start" })
    ]);
    this.timeSelect.addEventListener("change", () => {
      this.mode = this.timeSelect.value === "offset" ? "offset" : "clock";
      this.render(false);
    });
    this.markedCheck = el("input", { type: "checkbox", attrs: { "aria-label": "Only bookmarks, action items, and notes" } });
    this.markedCheck.addEventListener("change", () => {
      this.filter = { ...this.filter, marked: this.markedCheck.checked };
      this.render(true);
    });
    this.count = el("span", { class: "quiet small line-count", attrs: { "aria-live": "polite" } });
    this.empty = el("p", { class: "quiet small", text: "No lines yet." });
    this.list = el("div", {
      class: "conversation",
      attrs: { role: "log", "aria-label": "Conversation", tabindex: "0" }
    });
    this.earlier = el("button", { class: "earlier", hidden: true });
    this.earlier.addEventListener("click", () => this.showFrom(this.start - WINDOW_LINES));
    this.list.append(this.earlier);
    this.jump = el("button", { class: "jump", text: "New lines: go to the newest", hidden: true });
    this.jump.addEventListener("click", () => this.scrollToEnd());
    this.list.addEventListener("scroll", () => {
      this.following = this.atEnd();
      if (this.following) this.jump.hidden = true;
    });
    this.noteInput = el("input", {
      type: "text",
      placeholder: "Add a note at this time",
      attrs: { "aria-label": "New note", maxlength: "2000" }
    });
    const addNote2 = () => {
      const text = this.noteInput.value.trim();
      if (!text) return;
      this.noteInput.value = "";
      this.handlers.onAddNote(text);
    };
    this.noteInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        addNote2();
      }
    });
    const noteButton = el("button", { text: "Add note", on: { click: addNote2 } });
    this.element = el("div", { class: "stack" }, [
      this.search,
      el("div", { class: "row spread" }, [this.speakerSelect, this.timeSelect]),
      el("label", { class: "check small" }, [this.markedCheck, "Only bookmarks, action items, and notes"]),
      this.count,
      this.empty,
      this.list,
      this.jump,
      el("div", { class: "row note-row" }, [this.noteInput, noteButton])
    ]);
    this.menu = el("div", { class: "ask-menu", hidden: true, attrs: { role: "group", "aria-label": "Ask AI about this line" } });
    this.list.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !this.menu.hidden) this.closeMenu();
    });
    this.renderSpeakerMenu();
  }
  element;
  list;
  jump;
  /** The list shows the newest line: new lines keep it there. Updated by the scroll events. */
  following = true;
  cache = new RowCache();
  scrollFrame = 0;
  empty;
  search;
  speakerSelect;
  timeSelect;
  markedCheck;
  count;
  noteInput;
  rows = [];
  /** The index, in the filtered rows, of the first row in the list. */
  start = 0;
  /** The filtered rows of the last render. */
  shownRows = [];
  earlier;
  transcript = null;
  extras = {};
  filter = { query: "", speaker: "", marked: false };
  mode = "clock";
  speakerNames = "";
  askEnabled = false;
  askHint = "";
  /** The menu of questions, under the line it is for. */
  menu;
  copyAllowed = true;
  setCopyAllowed(allowed) {
    this.copyAllowed = allowed;
    const button = this.menu.querySelector(".copy-quote");
    if (button) button.disabled = !allowed;
  }
  menuLine = null;
  /**
   * Turns the line menu on or off. Off, a click on a line does nothing.
   * The hint tells why a question cannot go now, for example no key.
   */
  setAsk(enabled, hint3 = "") {
    this.askEnabled = enabled;
    this.askHint = hint3;
    this.list.classList.toggle("askable", enabled);
    if (!enabled) this.closeMenu();
  }
  /** Shows a line, for example a line that an answer cites. Clears a filter that hides it. */
  reveal(key) {
    let target = this.findRow(key);
    if (!target && this.transcript && !this.shownRows.some((row) => row.key === key)) {
      this.search.value = "";
      this.speakerSelect.value = "";
      this.markedCheck.checked = false;
      this.filter = { query: "", speaker: "", marked: false };
      this.render(false);
      target = this.findRow(key);
    }
    if (!target) return false;
    target.root.scrollIntoView({ block: "center" });
    target.root.classList.remove("flash");
    void target.root.offsetWidth;
    target.root.classList.add("flash");
    this.jump.hidden = this.atEnd() || this.jump.hidden;
    return true;
  }
  /** The elements of a line; a line before the window comes into the list first. */
  findRow(key) {
    const found = this.rows.find((row) => row.row.key === key);
    if (found) return found;
    const index = this.shownRows.findIndex((row) => row.key === key);
    if (index < 0 || index >= this.start) return void 0;
    this.showFrom(index - 20);
    return this.rows.find((row) => row.row.key === key);
  }
  /** Puts the lines from this index on in the list, and keeps the place of the lines that were there. */
  showFrom(index) {
    const first = this.rows[0]?.root;
    const top = first ? first.getBoundingClientRect().top : 0;
    this.following = false;
    this.render(false, Math.max(0, Math.min(index, this.start)));
    if (first?.isConnected) this.list.scrollTop += first.getBoundingClientRect().top - top;
  }
  lineRef(elements) {
    const row = elements.row;
    const selection = window.getSelection();
    let quote = row.text;
    if (selection && !selection.isCollapsed && elements.text.contains(selection.anchorNode) && elements.text.contains(selection.focusNode)) {
      const picked = selection.toString().trim();
      if (picked) quote = picked;
    }
    return { key: row.key, quote, speaker: row.speaker, time: row.time };
  }
  openMenu(elements) {
    if (!this.askEnabled || elements.row.kind === "note") return;
    const line = this.lineRef(elements);
    if (!this.menu.hidden && this.menuLine?.key === line.key && this.menuLine.quote === line.quote) {
      this.closeMenu();
      return;
    }
    this.menuLine = line;
    clear(this.menu);
    const shown3 = line.quote.length > 160 ? `${line.quote.slice(0, 157)}...` : line.quote;
    const question = el("input", {
      type: "text",
      placeholder: "Ask about this line",
      attrs: { "aria-label": "Question about this line", maxlength: "2000" }
    });
    const ask = (action, text) => {
      const current2 = this.menuLine;
      if (!current2) return;
      this.closeMenu();
      this.handlers.onAsk?.(action, current2, text);
    };
    const askOwn = () => {
      const text = question.value.trim();
      if (text) ask("ask", text);
    };
    question.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        askOwn();
      }
      if (event.key === "Escape") this.closeMenu();
    });
    this.menu.append(
      el("div", { class: "quiet small ask-quote", text: `${line.time} ${line.speaker}: \u201C${shown3}\u201D` }),
      el(
        "div",
        { class: "row" },
        LINE_ACTIONS.filter((item) => item.id !== "ask").map(
          (item) => el("button", { text: item.label, on: { click: () => ask(item.id) } })
        )
      ),
      el("div", { class: "row note-row" }, [question, el("button", { text: "Ask", on: { click: askOwn } })]),
      el("div", { class: "row" }, [
        el("button", { text: "Copy quote", class: "copy-quote", disabled: !this.copyAllowed, on: { click: () => this.menuLine && this.handlers.onQuote?.(this.menuLine) } }),
        el("button", { text: "Close", on: { click: () => this.closeMenu() } })
      ])
    );
    if (this.askHint) this.menu.append(el("p", { class: "quiet small", text: this.askHint }));
    this.menu.hidden = false;
    elements.root.after(this.menu);
    this.menu.scrollIntoView({ block: "nearest" });
    question.focus({ preventScroll: true });
  }
  closeMenu() {
    this.menu.hidden = true;
    this.menuLine = null;
    this.menu.remove();
  }
  /** The hint in the note box: a live meeting gives a note the current time. */
  setNoteHint(text) {
    this.noteInput.placeholder = text;
  }
  /** Shows the transcript. Only the rows that changed are drawn again. */
  update(transcript, extras = {}) {
    this.transcript = transcript;
    this.extras = extras;
    this.renderSpeakerMenu();
    this.render(false);
  }
  renderSpeakerMenu() {
    const names = this.transcript ? this.transcript.speakers.map((speaker) => speakerName(this.transcript, speaker.id)) : [];
    const key = JSON.stringify(names);
    if (key === this.speakerNames) return;
    this.speakerNames = key;
    const selected = this.filter.speaker;
    clear(this.speakerSelect);
    this.speakerSelect.append(el("option", { value: "", text: "All speakers" }));
    for (const name of names) this.speakerSelect.append(el("option", { value: name, text: name }));
    this.speakerSelect.value = names.includes(selected) ? selected : "";
    if (this.speakerSelect.value !== selected) this.filter = { ...this.filter, speaker: "" };
  }
  /** A filter change shows the newest matches; a new line keeps the place of a user who reads. */
  render(filterChanged, from) {
    const all = this.transcript ? conversationRows(this.transcript, this.mode, void 0, this.extras, this.cache) : [];
    const filtered = filterRows(all, this.filter);
    const follow = filterChanged || this.following;
    const before = this.shownRows.length;
    const query = this.filter.query;
    let start = from ?? this.start;
    if (from === void 0) {
      if (filterChanged || this.rows.length === 0 || start > filtered.length) start = Math.max(0, filtered.length - WINDOW_LINES);
      else if (follow && filtered.length - start > TRIM_LINES) start = filtered.length - WINDOW_LINES;
    }
    if (start > this.start) {
      for (const gone of this.rows.splice(0, start - this.start)) gone.root.remove();
    } else if (start < this.start) {
      const made = filtered.slice(start, this.start).map((row) => this.make(row, query));
      this.earlier.after(...made.map((item) => item.root));
      this.rows.unshift(...made);
    }
    this.start = start;
    this.shownRows = filtered;
    const next = filtered.slice(start);
    this.earlier.hidden = start === 0;
    this.earlier.textContent = `Show earlier lines (${start} more)`;
    for (let index = 0; index < next.length; index += 1) {
      const row = next[index];
      const existing = this.rows[index];
      if (!existing) {
        const made = this.make(row, query);
        this.list.append(made.root);
        this.rows.push(made);
        continue;
      }
      if (existing.row.kind !== row.kind || row.kind === "note" && existing.row.key !== row.key) {
        const made = this.make(row, query);
        existing.root.replaceWith(made.root);
        this.rows[index] = made;
        continue;
      }
      this.refresh(existing, row, query);
    }
    for (const extra of this.rows.splice(next.length)) extra.root.remove();
    if (this.menuLine) {
      const owner = this.rows.find((row) => row.row.key === this.menuLine?.key);
      if (owner) owner.root.after(this.menu);
      else this.closeMenu();
    }
    let lines = 0;
    for (const row of all) if (row.kind !== "note") lines += 1;
    const narrowed = this.filter.query.trim() !== "" || this.filter.speaker !== "" || this.filter.marked === true;
    let shown3 = 0;
    for (const row of filtered) if (row.kind !== "note") shown3 += 1;
    this.count.textContent = lines === 0 ? "" : narrowed ? `${shown3} of ${lines} lines` : `${lines} lines`;
    this.empty.textContent = all.length === 0 ? "No lines yet." : "No line matches.";
    this.empty.hidden = filtered.length > 0;
    this.list.hidden = filtered.length === 0;
    if (follow) {
      this.scrollToEnd();
    } else if (filtered.length > before) {
      this.jump.hidden = false;
    }
  }
  refresh(existing, row, query) {
    const old = existing.row;
    if (old.time !== row.time) existing.time.textContent = row.time;
    if (old.early !== row.early) {
      existing.time.className = row.early ? "time early" : "time";
      existing.time.title = row.early ? EARLY_TITLE : "";
    }
    if (old.speaker !== row.speaker) existing.speaker.textContent = row.speaker;
    if (old.speakerIndex !== row.speakerIndex) existing.speaker.className = speakerClass(row.speakerIndex);
    if (old.text !== row.text || existing.query !== query) fillMarked(existing.text, row.text, query);
    if (old.mark !== row.mark || old.alert !== row.alert || old.kind !== row.kind) existing.root.className = lineClass(row);
    const markChanged = old.mark !== row.mark;
    existing.row = row;
    existing.query = query;
    if (markChanged) this.setMarkButtons(existing);
  }
  setMarkButtons(elements) {
    elements.star?.setAttribute("aria-pressed", String(elements.row.mark === "important"));
    elements.action?.setAttribute("aria-pressed", String(elements.row.mark === "action"));
  }
  make(row, query) {
    const time2 = el("span", { class: row.early ? "time early" : "time", text: row.time });
    if (row.early) time2.title = EARLY_TITLE;
    const speaker = el("span", { class: speakerClass(row.speakerIndex), text: row.speaker });
    const text = el("div", { class: "text" });
    fillMarked(text, row.text, query);
    const tools = el("span", { class: "tools" });
    const elements = { root: tools, time: time2, speaker, text, star: null, action: null, row, query };
    if (row.kind === "note") {
      tools.append(
        el("button", {
          class: "tool",
          text: "\xD7",
          title: "Delete this note",
          attrs: { "aria-label": "Delete this note" },
          on: { click: () => this.handlers.onDeleteNote(elements.row.key.slice(NOTE_PREFIX.length)) }
        })
      );
    } else {
      const toggle = (kind) => this.handlers.onMark(elements.row.key, elements.row.mark === kind ? null : kind);
      elements.star = el("button", {
        class: "tool star",
        text: "\u2605",
        title: "Bookmark: an important line",
        attrs: { "aria-label": "Bookmark" },
        on: { click: () => toggle("important") }
      });
      elements.action = el("button", {
        class: "tool action",
        text: "\u2713",
        title: "Action item",
        attrs: { "aria-label": "Action item" },
        on: { click: () => toggle("action") }
      });
      tools.append(elements.star, elements.action);
      this.setMarkButtons(elements);
    }
    elements.root = el("div", { class: lineClass(row) }, [el("div", { class: "meta" }, [time2, speaker, tools]), text]);
    if (row.kind !== "note") {
      time2.setAttribute("role", "button");
      time2.setAttribute("tabindex", "0");
      time2.setAttribute("aria-label", `Ask AI about the line at ${row.time}`);
      time2.addEventListener("click", () => this.openMenu(elements));
      time2.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          this.openMenu(elements);
        }
      });
      text.addEventListener("click", () => this.openMenu(elements));
    }
    return elements;
  }
  atEnd() {
    return this.list.scrollHeight - this.list.scrollTop - this.list.clientHeight < FOLLOW_SLACK_PX;
  }
  /** Goes to the newest line at the next frame, after the changes of this update. */
  scrollToEnd() {
    this.following = true;
    this.jump.hidden = true;
    if (this.scrollFrame) return;
    this.scrollFrame = requestAnimationFrame(() => {
      this.scrollFrame = 0;
      if (this.following) this.list.scrollTop = this.list.scrollHeight;
    });
  }
};
function lineClass(row) {
  const parts = ["line"];
  if (row.kind === "note") parts.push("note");
  if (row.mark) parts.push(`marked-${row.mark}`);
  if (row.alert) parts.push("alert");
  return parts.join(" ");
}
function speakerClass(index) {
  return index < 0 ? "who who-note" : `who who-${index % SPEAKER_COLORS}`;
}

// src/sidepanel/view.ts
var RENDER_DELAY_MS = 120;
var LIVE_WINDOW_MS = 8e3;
var lineActions = {};
var conversation = new ConversationView({
  onMark: (key, kind) => void setMark(key, kind),
  onAddNote: (text) => void addNote(text),
  onDeleteNote: (id) => void deleteNote(id),
  onAsk: (action, line, question) => lineActions.ask?.(action, line, question),
  onQuote: (line) => lineActions.quote?.(line)
});
var liveMark = el("span", { class: "live", text: "\u25CF Live", hidden: true, title: "New caption lines arrive as people speak" });
var conversationSection = el("details", { attrs: { open: "" } }, [
  el("summary", {}, [el("strong", { text: "Conversation " }), liveMark]),
  conversation.element
]);
var lastLiveUpdate = 0;
function markLive() {
  lastLiveUpdate = Date.now();
  renderLiveMark();
}
function renderLiveMark() {
  const model = state.model;
  liveMark.hidden = !(state.viewingSaved === null && model?.capture.method === "captions" && Date.now() - lastLiveUpdate < LIVE_WINDOW_MS);
}
setInterval(renderLiveMark, 2e3);
function revealLine(key, missing = "That line is not in this transcript any more.") {
  conversationSection.open = true;
  const found = conversation.reveal(key);
  if (!found) setStatus(missing, "error");
  return found;
}
var renderers = [];
function onRender(renderer) {
  renderers.push(renderer);
}
var timer;
var pendingLiveOnly = true;
function renderNow(liveOnly = false) {
  clearTimeout(timer);
  timer = void 0;
  pendingLiveOnly = true;
  const view = state.model ? prepare(state.model, state.settings, state.policy) : null;
  conversation.setNoteHint(noteTime() === null ? "Add a note" : "Add a note at this time");
  conversation.update(view?.transcript ?? null, { annotations: currentAnnotations(), keywords: state.settings.alertKeywords });
  for (const renderer of renderers) renderer({ liveOnly, view });
}
function scheduleRender(liveOnly = false) {
  pendingLiveOnly &&= liveOnly;
  clearTimeout(timer);
  timer = setTimeout(() => renderNow(pendingLiveOnly), RENDER_DELAY_MS);
}
onAnnotationsChange(() => scheduleRender());
var settingsWrite = Promise.resolve();
var settingsWriteFailed = false;
var privacyRevision = 0;
onStoreChanged(() => {
  privacyRevision++;
});
async function freshPrivacy() {
  for (; ; ) {
    const revision = privacyRevision;
    if (!await settingsSaved()) throw new Error("A setting could not be saved. Reload and check your privacy settings.");
    const [settings, policy] = await Promise.all([loadSettings(), loadPolicyStrict()]);
    if (revision === privacyRevision) return { settings, policy };
  }
}
function persist(patch) {
  privacyRevision++;
  const next = settingsWrite.then(async () => {
    state.settings = await saveSettings(patch);
    scheduleRender();
  });
  settingsWrite = next.catch(() => {
    settingsWriteFailed = true;
    setStatus("A setting could not be saved. Reload the side panel and check the privacy settings before exporting.", "error");
  });
  return settingsWrite;
}
async function settingsSaved() {
  let pending;
  do {
    pending = settingsWrite;
    await pending;
  } while (pending !== settingsWrite);
  return !settingsWriteFailed;
}

// src/sidepanel/ai.ts
var aiTitle = el("strong", { text: "Ask AI" });
var aiNotice = el("div", { class: "warn", hidden: true });
function currentProject(settings = state.settings) {
  const model = state.model;
  if (!model) return null;
  const id = transcriptId(model);
  const entry = state.libraryIndex.find((item) => item.id === id);
  const projectId = entry ? entry.projectId : state.viewingSaved ? null : settings.activeProjectId;
  return state.projects.find((project) => project.id === projectId) ?? null;
}
function askContext({ settings, policy } = state) {
  const { model } = state;
  if (!model || !aiOn(settings, policy)) return null;
  const id = transcriptId(model);
  const prepared = prepare(model, settings, policy, NO_FILTER, annotationsReadyFor(id) ? currentAnnotations() : void 0);
  const rules = redactionRules(settings, policy);
  const { redact } = textRedactor(rules);
  const project = currentProject(settings);
  return {
    id,
    transcript: prepared.transcript,
    project: project ? { ...project, name: redact(project.name), context: redact(project.context) } : null,
    redact,
    noticeAccepted: settings.aiNoticeAccepted,
    // Used only locally, as a digest on stored turns. Legacy or differently
    // scoped history remains visible but is not sent to another provider.
    scope: JSON.stringify([
      settings.aiProvider,
      rules,
      settings.anonymize,
      Object.entries(settings.aliases).sort(),
      policy.participantsDisabled,
      policy.screenshotsDisabled,
      project?.id
    ]),
    provider: settings.aiProvider,
    model: aiModelOf(settings),
    effort: settings.aiEffort,
    webSearch: aiWebSearchOn(settings, policy),
    keep: libraryOn(settings, policy)
  };
}
var chat = new ChatView({
  context: () => askContext(),
  freshContext: async () => askContext(await freshPrivacy()),
  questions: () => state.policy.aiDisabled ? [] : quickQuestions(state.policy.quickQuestions, state.settings.quickQuestions, currentProject()?.questions),
  confirmSend: (provider) => confirmAiNotice(provider),
  revealLine: (key) => void revealLine(key),
  copy: async (text, scope) => {
    try {
      const snapshot = await freshPrivacy();
      if (snapshot.policy.clipboardDisabled || snapshot.policy.exportDisabled) return false;
      const current2 = askContext(snapshot);
      if (!current2 || snapshot.settings.anonymize && (!scope || await scopeDigest(current2.scope) !== scope)) return false;
      return copyText(current2.redact(text));
    } catch {
      return false;
    }
  }
});
var aiSection = el("details", { class: "ai", attrs: { open: "" } }, [el("summary", {}, [aiTitle]), aiNotice, chat.element]);
var openOptions = { label: "Open Options", run: () => void chrome.runtime.openOptionsPage() };
async function aiAvailability() {
  const { settings, policy } = state;
  const info = PROVIDERS[settings.aiProvider];
  if (policy.aiDisabled || policy.exportDisabled) return { ready: false, message: "Your organization turned off Ask AI." };
  if (!providerAllowed(policy, settings.aiProvider)) {
    return { ready: false, message: `Your organization does not permit ${info.name}. Select another provider in Options > Ask AI.`, action: openOptions };
  }
  if (!settings.aiEnabled) {
    return {
      ready: false,
      message: "Ask AI is off. With it on, you can ask Claude or ChatGPT about the meeting with your own API key. Turn it on in Options.",
      action: openOptions
    };
  }
  if (!await loadKey(settings.aiProvider)) return { ready: false, message: `Add your ${info.company} API key in Options > Ask AI.`, action: openOptions };
  if (!state.model) return { ready: false, message: "Open a meeting, a saved meeting, or a transcript to ask about it." };
  return { ready: true };
}
var aiCheck = 0;
async function refreshAi() {
  const token = ++aiCheck;
  const availability = await aiAvailability();
  if (token !== aiCheck) return;
  const { settings, policy } = state;
  state.aiReady = availability.ready;
  if (state.aiReady) preloadProvider(settings.aiProvider);
  aiTitle.textContent = settings.aiEnabled ? `Ask ${PROVIDERS[settings.aiProvider].name}` : "Ask AI";
  chat.setAvailability(availability);
  chat.renderQuick();
  aiSection.hidden = policy.aiDisabled;
  conversation.setAsk(aiOn(settings, policy), availability.ready ? "" : availability.message);
  emit("ai");
}
async function confirmAiNotice(provider) {
  const { settings } = await freshPrivacy();
  if (settings.aiProvider !== provider) return false;
  if (settings.aiNoticeAccepted) return true;
  aiSection.open = true;
  return new Promise((resolve) => {
    clear(aiNotice);
    const done = (accepted) => {
      aiNotice.hidden = true;
      if (!accepted) {
        resolve(false);
        return;
      }
      void persist((current2) => current2.aiProvider === provider ? { aiNoticeAccepted: true } : {}).then(() => freshPrivacy()).then(({ settings: settings2 }) => resolve(settings2.aiProvider === provider && settings2.aiNoticeAccepted), () => resolve(false));
    };
    const info = PROVIDERS[provider];
    aiNotice.append(
      el("p", {
        text: `Ask ${info.name} sends the text of this meeting, your bookmarks and notes, and your question to the ${info.name} API of ${info.company}, with your API key. The privacy settings below apply first: hidden names and removed email addresses and phone numbers are not sent. Web searches for "research", "verify", and "cite" go through ${info.company}. Make sure that the people in the meeting and your organization permit this.`
      }),
      el("div", { class: "row" }, [
        el("button", { class: "primary", text: "Send", on: { click: () => done(true) } }),
        el("button", { text: "Cancel", on: { click: () => done(false) } })
      ])
    );
    aiNotice.hidden = false;
    aiNotice.scrollIntoView({ block: "nearest" });
  });
}
function freshLine(line, transcript) {
  const segment = transcript.segments.find((item) => segmentKey(item) === line.key);
  if (!segment) return null;
  return {
    ...line,
    speaker: speakerName(transcript, segment.speaker),
    quote: segment.text.includes(line.quote) ? line.quote : segment.text
  };
}
async function askAboutLine(action, line, question) {
  const short = line.quote.length > 80 ? `${line.quote.slice(0, 77)}...` : line.quote;
  const label = LINE_ACTIONS.find((item) => item.id === action)?.label ?? "Ask";
  const prompt = action === "ask" ? `${linePrompt("ask", line)}${question ?? ""}` : linePrompt(action, line);
  const shown3 = action === "ask" ? `${question ?? ""} (about ${line.time}: \u201C${short}\u201D)` : `${label} ${line.time}: \u201C${short}\u201D`;
  aiSection.open = true;
  aiSection.scrollIntoView({ block: "start" });
  await chat.ask(prompt, shown3, (context) => {
    const current2 = freshLine(line, context.transcript);
    if (!current2) throw new Error("The selected line has changed. Select it again.");
    return linePrompt(action, current2) + (action === "ask" ? question ?? "" : "");
  });
}
async function quoteLine(line) {
  if (!state.model) return;
  const original = transcriptId(state.model);
  let ok = false;
  try {
    const { settings, policy } = await freshPrivacy();
    if (state.model && original === transcriptId(state.model) && !policy.clipboardDisabled && !policy.exportDisabled) {
      const { transcript } = prepare(state.model, settings, policy);
      const current2 = freshLine(line, transcript);
      if (current2) ok = await copyText(formatQuote(current2, transcript));
    }
  } catch {
  }
  setStatus(ok ? "Copied the quote." : "The browser refused the copy.", ok ? "good" : "error");
}
lineActions.ask = (action, line, question) => void askAboutLine(action, line, question);
lineActions.quote = (line) => void quoteLine(line);
on("settings", () => {
  const allowed = !state.policy.clipboardDisabled && !state.policy.exportDisabled;
  conversation.setCopyAllowed(allowed);
  chat.setCopyAllowed(allowed);
  void refreshAi();
});
on("model", () => {
  void chat.setMeeting(state.model ? transcriptId(state.model) : null);
  void refreshAi();
});
on("library", () => {
  chat.renderQuick();
  void refreshAi();
});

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

// src/core/file-import.ts
var IMPORT_BYTES = 2 * 1024 * 1024;
var IMPORT_ROWS = 5e3;
var ImportFieldLimit = class extends Error {
};
var LINE = MAX_FIELD;
var LABEL = 512;
var LIST = 500;
function reject() {
  throw new Error("The file has invalid fields or exceeds the transcript import limits.");
}
function object(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) reject();
  return v;
}
function array(v, max) {
  if (!Array.isArray(v) || v.length > max) reject();
  return v;
}
function str(v, max) {
  if (typeof v !== "string") reject();
  if (v.length > max) throw new ImportFieldLimit(`A text field exceeds its ${max.toLocaleString("en-US")}-character limit. Shorten it and import the file again. Nothing was imported.`);
  return v;
}
function strings(v, max, size) {
  return array(v, max).map((item) => str(item, size));
}
function unsigned(v) {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) reject();
  return v;
}
var time = (v) => v === null ? null : unsigned(v);
var localIdentity = () => "import-" + crypto.randomUUID();
function native(value) {
  if (value.schema !== SCHEMA_VERSION) reject();
  const m = object(value.meeting), c = object(value.capture);
  const inputSpeakers = array(value.speakers, MAX_PARTICIPANTS);
  const ids = /* @__PURE__ */ new Map();
  const speakers = inputSpeakers.map((item, n) => {
    const s = object(item), id = str(s.id, LABEL);
    if (!id || ids.has(id)) reject();
    const localId = "s" + (n + 1);
    ids.set(id, localId);
    return { id: localId, name: str(s.name, LABEL) };
  });
  const segments = array(value.segments, IMPORT_ROWS).map((item, i) => {
    const s = object(item);
    unsigned(s.i);
    const speaker = ids.get(str(s.speaker, LABEL));
    if (!speaker) reject();
    return {
      i,
      key: "i" + i,
      speaker,
      text: str(s.text, LINE),
      startMs: time(s.startMs),
      endMs: time(s.endMs),
      ...s.endEstimated === true ? { endEstimated: true } : {}
    };
  });
  const people = array(value.participants ?? [], MAX_PARTICIPANTS);
  for (const person of people) {
    const p = object(person);
    str(p.name, LABEL);
    for (const key of ["email", "role", "firstJoin", "lastLeave", "duration"]) if (p[key] !== void 0) str(p[key], LABEL);
    if (p.details !== void 0) strings(p.details, 16, LABEL);
  }
  array(value.screenshots ?? [], MAX_SCREENSHOTS);
  if (typeof c.complete !== "boolean") reject();
  return {
    schema: SCHEMA_VERSION,
    meeting: {
      title: str(m.title, LABEL),
      start: m.start === null ? null : str(m.start, 128),
      durationSec: time(m.durationSec),
      host: "file"
    },
    capture: {
      method: "import",
      adapter: "recap-json-file",
      recordingId: localIdentity(),
      capturedAt: (/* @__PURE__ */ new Date()).toISOString(),
      complete: c.complete,
      warnings: strings(c.warnings, LIST, LINE)
    },
    segments,
    speakers,
    notes: strings(value.notes, LIST, LINE),
    tasks: strings(value.tasks, LIST, LINE),
    ...people.length ? { participants: sanitizeParticipants(people) } : {},
    ...value.meetingNotes !== void 0 ? { meetingNotes: str(value.meetingNotes, LINE) } : {}
  };
}
function fromRows(rows, name, adapter) {
  if (!rows?.length) return null;
  array(rows, IMPORT_ROWS);
  const names = /* @__PURE__ */ new Set();
  for (const [i, r] of rows.entries()) {
    str(r.text, LINE);
    if (r.speaker !== null) names.add(str(r.speaker, LABEL));
    if (names.size > MAX_PARTICIPANTS) reject();
    time(r.startMs ?? null);
    time(r.endMs ?? null);
    r.key = "i" + i;
  }
  return buildTranscript(rows, { meeting: { title: str(name, LABEL), host: "file" }, method: "import", adapter, recordingId: localIdentity() });
}
function parseFile(text, name) {
  if (text.length > IMPORT_BYTES || new TextEncoder().encode(text).length > IMPORT_BYTES) reject();
  if (/^\uFEFF?WEBVTT/.test(text)) {
    const blocks = text.replace(/\r\n?/g, "\n").split(/\n{2,}/, IMPORT_ROWS + 4);
    if (blocks.length > IMPORT_ROWS + 2 || blocks.some((block) => block.length > LINE + 1024)) reject();
    return fromRows(parseVtt(text), name, "vtt-file");
  }
  const src = object(JSON.parse(text));
  if ("schema" in src) return native(src);
  if ("entries" in src) {
    for (const entry of array(src.entries, IMPORT_ROWS)) {
      const e = object(entry);
      str(e.text, LINE);
      if (e.speakerDisplayName != null) str(e.speakerDisplayName, LABEL);
      for (const v of [e.startOffset, e.endOffset]) if (typeof v === "string") str(v, 128);
    }
  }
  return fromRows(parseStreamJson(src), name, "json-file");
}
function parseTranscriptFile(text, name) {
  const model = parseFile(text, name);
  if (model && recordBytes(model) === null) reject();
  return model;
}
async function readTranscriptFile(file) {
  if (file.size > IMPORT_BYTES) reject();
  return parseTranscriptFile(await file.text(), file.name.replace(/\.[^.]+$/, ""));
}

// src/sidepanel/screenshots.ts
var ScreenshotsView = class {
  constructor(deps) {
    this.deps = deps;
    this.title = el("strong", { text: "Screenshots" });
    this.grid = el("div", { class: "shots", attrs: { role: "list" } });
    this.empty = el("p", {
      class: "quiet small",
      text: "No screenshots yet. When someone shares, select Screenshot (Alt+Shift+S), or turn on automatic screenshots."
    });
    this.auto = el("input", { type: "checkbox" });
    this.auto.addEventListener("change", () => this.deps.setAuto(this.auto.checked));
    this.large = el("img", { attrs: { alt: "" } });
    this.largeCaption = el("p", { class: "quiet small" });
    this.dialog = el("dialog", { class: "shot-dialog", attrs: { "aria-label": "Screenshot" } }, [
      this.large,
      el("div", { class: "row spread" }, [this.largeCaption, el("button", { text: "Close", on: { click: () => this.dialog.close() } })])
    ]);
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.dialog.close();
    });
    this.element = el("details", { class: "shots-section" }, [
      el("summary", {}, [this.title]),
      el("label", { class: "check" }, [
        this.auto,
        "Take screenshots automatically when someone shares (a new one each time the content changes)"
      ]),
      this.empty,
      this.grid,
      this.dialog
    ]);
  }
  element;
  title;
  grid;
  empty;
  auto;
  dialog;
  large;
  largeCaption;
  shown = "";
  load = 0;
  setAuto(on2, disabled) {
    this.auto.checked = on2;
    this.auto.disabled = disabled;
  }
  /** Shows the screenshots of a transcript. Only the ones with an image (not deleted). */
  async update(model) {
    const shots = model?.screenshots ?? [];
    const key = JSON.stringify([model?.capture.method, model?.capture.recordingId, model && transcriptId(model), shots.map((shot) => [shot.id, shot.receipt, shot.offsetMs, shot.sharer])]);
    if (key === this.shown) return;
    this.shown = key;
    const token = ++this.load;
    clear(this.grid);
    if (this.dialog.open) this.dialog.close();
    this.large.removeAttribute("src");
    this.large.alt = "";
    this.largeCaption.textContent = "";
    this.title.textContent = "Screenshots";
    this.empty.hidden = true;
    const verified = model && shots.length ? (await withShotImages(model)).screenshots ?? [] : [];
    if (token !== this.load) return;
    for (const [i, shot] of verified.entries()) this.grid.append(this.card(shot, shot.data, i + 1, model));
    if (verified.length) this.title.textContent = `Screenshots (${verified.length})`;
    this.empty.textContent = verified.length < shots.length ? SHOT_NOTICE : "No screenshots yet. When someone shares, select Screenshot (Alt+Shift+S), or turn on automatic screenshots.";
    this.empty.hidden = verified.length > 0 && verified.length === shots.length;
  }
  card(shot, image, n, model) {
    const caption = shotCaption(shot, formatShort);
    const clock = clockTime(shot);
    const label = `${n}. ${caption}${clock ? ` (${clock})` : ""}`;
    const thumb = el("button", {
      class: "shot-thumb",
      title: "Show larger",
      attrs: { "aria-label": `Show screenshot ${n} larger` },
      on: {
        click: () => {
          this.large.src = image;
          this.large.alt = caption;
          this.largeCaption.textContent = label;
          this.dialog.showModal();
        }
      }
    }, [el("img", { attrs: { src: image, alt: caption, loading: "lazy" } })]);
    const actions = [];
    if (shot.offsetMs !== null) {
      const offset = shot.offsetMs;
      actions.push(el("button", { text: "Go to line", on: { click: () => this.deps.revealAt(offset) } }));
    }
    const remove = el("button", { text: "Delete" });
    remove.addEventListener("click", () => {
      if (remove.dataset.armed !== "1") {
        remove.dataset.armed = "1";
        remove.textContent = "Delete now";
        setTimeout(() => {
          remove.dataset.armed = "";
          remove.textContent = "Delete";
        }, 4e3);
        return;
      }
      this.shown = "";
      void this.deps.remove(shot.id, shot.receipt, transcriptId(model)).then(() => {
        if (this.shown === "") void this.update(model);
      });
    });
    actions.push(remove);
    return el("div", { class: "shot", attrs: { role: "listitem" } }, [
      thumb,
      el("div", { class: "shot-meta" }, [
        el("span", { class: "shot-label", text: [shot.offsetMs === null ? `Screenshot ${n}` : formatShort(shot.offsetMs), clock].filter(Boolean).join(" \xB7 ") }),
        el("span", { class: "quiet", text: [shot.sharer ? `Shared by ${shot.sharer}` : "", shot.trigger === "auto" ? "automatic" : "by hand"].filter(Boolean).join(" \xB7 ") })
      ]),
      el("div", { class: "row" }, actions)
    ]);
  }
};
function clockTime(shot) {
  const date = new Date(shot.takenAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(void 0, { hour: "numeric", minute: "2-digit", second: "2-digit" });
}

// src/sidepanel/shots.ts
var gallery = new ScreenshotsView({
  revealAt: (offsetMs2) => {
    const model = state.model;
    const segment = model?.segments.find((item) => item.startMs !== null && item.startMs >= offsetMs2) ?? model?.segments.at(-1);
    if (segment) revealLine(segmentKey(segment));
  },
  remove: async (id, receipt, meeting) => {
    const result = await send({ type: "screenshot-delete", id, receipt, meeting });
    if (result?.ok) setStatus("The screenshot is deleted.", "good");
    else setStatus("The screenshot was not deleted. Another meeting may still reference it.", "error");
  },
  setAuto: (auto) => {
    void persist({ autoScreenshots: auto });
    setStatus(
      auto ? "Automatic screenshots are on: a screenshot when someone starts to share, and each time the content changes." : "Automatic screenshots are off.",
      "good"
    );
  }
});
var shotsSection = gallery.element;
function openShots() {
  gallery.element.open = true;
}
function render() {
  const { model, policy } = state;
  gallery.element.hidden = policy.screenshotsDisabled || !model?.screenshots?.length && state.tabId === null;
  void gallery.update(policy.screenshotsDisabled ? null : model);
}
on("settings", () => {
  gallery.setAuto(state.settings.autoScreenshots, state.policy.screenshotsDisabled);
  render();
});
on("model", render);
on("lines", render);

// src/sidepanel/source.ts
var freshCapturedAt = null;
function setModel(next) {
  state.model = next;
  emit("model");
  renderNow();
  void syncAnnotations();
}
function peopleKey(transcript) {
  return JSON.stringify([transcript?.speakers ?? [], transcript?.participants ?? []]);
}
function updateLive(next) {
  const peopleChanged = peopleKey(state.model) !== peopleKey(next);
  state.model = next;
  void syncAnnotations();
  markLive();
  emit("lines");
  scheduleRender(!peopleChanged);
}
function adoptFresh(next) {
  state.model = next;
  freshCapturedAt = next.capture.capturedAt;
  void syncAnnotations();
  emit("lines");
  renderNow();
}
var tabCopy = null;
function readReply(tabId, reply) {
  const base = tabCopy?.tabId === tabId ? tabCopy : null;
  if (base && reply.rev < base.rev) return base.model;
  if (reply.keep > 0 && (!base || reply.keep > base.model.segments.length)) return void 0;
  const model = base && reply.keep > 0 ? applyPatch(base.model, reply.keep, reply.model) : reply.model;
  if (!isTranscript(model)) return null;
  tabCopy = { tabId, rev: reply.rev, model };
  return model;
}
async function readTab(tabId) {
  const since = tabCopy?.tabId === tabId ? tabCopy.rev : void 0;
  const reply = await send({ type: "get-model", tabId, ...since === void 0 ? {} : { since } });
  if (!reply) {
    if (tabCopy?.tabId === tabId) tabCopy = null;
    return null;
  }
  const model = readReply(tabId, reply);
  if (model !== void 0) return model;
  tabCopy = null;
  return readTab(tabId);
}
async function refreshFromTab(live = false) {
  if (state.viewingSaved) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const nextTab = tab?.id ?? null;
  const sameTab = nextTab === state.tabId;
  state.tabId = nextTab;
  if (state.tabId === null) return;
  state.tabStatus = await send({ type: "tab-status", tabId: state.tabId }) ?? null;
  const tabId = state.tabId;
  const next = await readTab(tabId);
  if (state.viewingSaved || state.tabId !== tabId) return;
  const model = state.model;
  const sameRecording = next !== null && model !== null && next.capture.method === "captions" && model.capture.method === "captions" && next.meeting.start === model.meeting.start;
  if (live && sameTab && sameRecording) updateLive(next);
  else if (sameTab && next !== null && freshCapturedAt !== null && next.capture.capturedAt === freshCapturedAt) adoptFresh(next);
  else {
    setModel(next);
    if (live) markLive();
    else renderLiveMark();
  }
}
async function openSaved(entry) {
  const item = await loadItem(entry.id);
  if (!item) {
    setStatus("This saved meeting cannot be read. Delete it.", "error");
    return false;
  }
  state.viewingSaved = entry;
  setModel(item);
  renderLiveMark();
  setStatus(`Opened the saved meeting "${entry.title}".`, "good");
  conversationSection.open = true;
  conversationSection.scrollIntoView({ block: "start" });
  return true;
}
async function backToTab() {
  state.viewingSaved = null;
  await refreshFromTab();
}

// src/sidepanel/capture.ts
var title = el("h1", { text: "Recap Export" });
var stats = el("p", { class: "quiet", text: "No transcript yet." });
var warnings = el("div", { class: "warn", hidden: true });
var captureButton = el("button", { class: "primary", text: "Capture transcript" });
var searchPageButton = el("button", { text: "Search this page", hidden: true, title: "Look for a transcript without the usual page markers" });
var importButton = el("button", { text: "Import file", title: "Open a .vtt or .json transcript file" });
var newMeetingButton = el("button", { text: "New meeting", title: "Save the meeting of this tab and start empty for the next one" });
var screenshotButton = el("button", {
  text: "Screenshot",
  title: "Take a screenshot of the content that someone shares in the meeting (Alt+Shift+S). It goes into the transcript at its time."
});
var fileInput = el("input", { type: "file", hidden: true, attrs: { accept: ".vtt,.json,text/vtt,application/json" } });
var stopButton = el("button", { text: "Stop", hidden: true });
var progressFill = el("div");
var buttons = el("div", { class: "row" }, [captureButton, searchPageButton, importButton, stopButton, screenshotButton, newMeetingButton, fileInput]);
var progressBar = el("div", { class: "bar", hidden: true }, [progressFill]);
function renderHeader() {
  const model = state.model;
  if (!model) {
    title.textContent = "Recap Export";
    const captions = state.tabStatus?.state.captions ?? 0;
    stats.textContent = state.tabStatus?.state.found ? 'A transcript panel is open on this tab. Select "Capture transcript".' : captions > 0 ? `Live captions recorded on this tab: ${captions} lines. Select "Capture transcript".` : 'Open a meeting recap in Teams and select Transcript, or turn on live captions in a meeting. Then select "Capture transcript".';
    warnings.hidden = true;
    return;
  }
  title.textContent = model.meeting.title;
  const source = model.capture.method === "dom" ? "from the page" : model.capture.method === "network" ? "from the network" : model.capture.method === "captions" ? "from live captions" : "from a file";
  stats.textContent = [`${model.segments.length} lines`, `${model.speakers.length} speakers`, formatDuration(model.meeting.durationSec), source].filter((part) => part).join(" \xB7 ");
}
function renderWarnings(invalidPatterns) {
  const lines = [...state.model?.capture.warnings ?? []];
  if (invalidPatterns.length > 0) lines.push(`These redaction patterns are not valid and were not used: ${invalidPatterns.join(", ")}`);
  clear(warnings);
  warnings.hidden = lines.length === 0;
  if (lines.length > 0) warnings.append(el("ul", {}, lines.map((line) => el("li", { text: line }))));
}
function renderButtons() {
  const blocked = state.policy.exportDisabled;
  for (const button of [captureButton, importButton]) button.disabled = blocked;
  screenshotButton.hidden = state.policy.screenshotsDisabled;
  if (blocked) setStatus("Your organization has disabled transcript export.", "error");
}
function setBusy(busy) {
  captureButton.disabled = busy || state.policy.exportDisabled;
  searchPageButton.disabled = busy;
  stopButton.hidden = !busy;
  progressBar.hidden = !busy;
  if (busy) progressFill.style.width = "0";
}
function showProgress(progress) {
  const { fraction, rows, expected } = progress;
  progressFill.style.width = `${Math.round(fraction * 100)}%`;
  setStatus(`Reading the transcript: ${rows}${expected ? ` of ${expected}` : ""} lines`);
}
async function runCapture(force) {
  if (state.tabId === null) return;
  setBusy(true);
  setStatus("Reading the transcript\u2026");
  const response = await send({ type: "capture", tabId: state.tabId, force });
  setBusy(false);
  if (!response) {
    setStatus("The page did not answer. Load the Teams tab again, then try again.", "error");
    return;
  }
  if (!response.ok) {
    setStatus(response.error, "error");
    searchPageButton.hidden = false;
    return;
  }
  searchPageButton.hidden = true;
  state.viewingSaved = null;
  setModel(response.model);
  const { capture } = response.model;
  const saved = capture.complete && (capture.method === "dom" || capture.method === "network") && libraryOn(state.settings, state.policy);
  setStatus(
    capture.complete ? `Captured ${response.model.segments.length} lines.${saved ? " Saved in Saved meetings." : ""}` : "The capture is not complete, so it is not saved. See the warnings, then capture again or select Save to library.",
    capture.complete ? "good" : "error"
  );
}
async function startNewMeeting() {
  if (state.tabId === null) return;
  newMeetingButton.disabled = true;
  const response = await send({ type: "new-meeting", tabId: state.tabId });
  newMeetingButton.disabled = false;
  state.viewingSaved = null;
  searchPageButton.hidden = true;
  setModel(null);
  setStatus(response ? newMeetingText(response) : "The page did not answer. Load the Teams tab again, then try again.", response ? "good" : "error");
}
async function takeScreenshot() {
  if (state.tabId === null) return;
  screenshotButton.disabled = true;
  const response = await send({ type: "screenshot", tabId: state.tabId });
  screenshotButton.disabled = false;
  if (response?.ok) {
    setStatus(`Screenshot ${response.count ?? ""} is saved. It goes into the Word and Web page exports at its time.`.replace("  ", " "), "good");
    openShots();
  } else {
    setStatus(response?.error ?? "No shared content is on the screen of this tab. When someone shares, select Screenshot again.", "error");
  }
}
async function importFile(file) {
  try {
    const next = await readTranscriptFile(file);
    if (!next) throw new Error("not a transcript");
    state.viewingSaved = null;
    setModel(next);
    if (state.tabId !== null) void send({ type: "set-model", tabId: state.tabId, model: next });
    setStatus(`Imported ${next.segments.length} lines from ${file.name}.`, "good");
  } catch (error) {
    setStatus(error instanceof ImportFieldLimit ? error.message : "Cannot import this transcript. Use a valid WebVTT or transcript JSON file (up to 2 MiB and 5,000 lines).", "error");
  }
}
captureButton.addEventListener("click", () => void runCapture(false));
searchPageButton.addEventListener("click", () => void runCapture(true));
stopButton.addEventListener("click", () => state.tabId !== null && void send({ type: "cancel", tabId: state.tabId }));
importButton.addEventListener("click", () => fileInput.click());
newMeetingButton.addEventListener("click", () => void startNewMeeting());
screenshotButton.addEventListener("click", () => void takeScreenshot());
fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (file) void importFile(file);
  fileInput.value = "";
});
on("settings", renderButtons);
on("model", renderHeader);
on("lines", renderHeader);
onRender(({ view }) => renderWarnings(view?.invalidPatterns ?? []));

// src/sidepanel/diagnostics.ts
var report = el("pre", { class: "preview" });
var copyButton = el("button", { text: "Copy diagnostics", on: { click: () => void reportCopy(copyText(report.textContent ?? ""), "the diagnostics") } });
var diagnosticsSection = el("details", {}, [
  el("summary", { text: "Diagnostics" }),
  el("p", { class: "quiet small", text: "This report has no transcript text and no names. Send it when you report a problem." }),
  report,
  el("div", { class: "row" }, [
    copyButton,
    el("button", { text: "Options", on: { click: () => void chrome.runtime.openOptionsPage() } })
  ])
]);
function startupMs() {
  const mark = performance.getEntriesByName("recap:ready")[0];
  return mark ? Math.round(mark.startTime) : null;
}
function render2() {
  copyButton.disabled = state.policy.clipboardDisabled || state.policy.exportDisabled;
  if (!diagnosticsSection.open) return;
  const { model, settings, policy } = state;
  const data = {
    extensionVersion: chrome.runtime.getManifest().version,
    browser: navigator.userAgent,
    startupMs: startupMs(),
    tab: state.tabStatus?.state ?? null,
    capture: model ? {
      host: model.meeting.host,
      method: model.capture.method,
      adapter: model.capture.adapter,
      capturedAt: model.capture.capturedAt,
      complete: model.capture.complete,
      lines: model.segments.length,
      speakers: model.speakers.length,
      durationSec: model.meeting.durationSec,
      linesWithoutTime: model.segments.filter((segment) => segment.startMs === null).length,
      warnings: model.capture.warnings
    } : null,
    settings: {
      networkCapture: settings.networkCapture,
      captureCaptions: settings.captureCaptions,
      customSelectors: settings.customSelectors !== null
    },
    policy: { ...policy, redactionPatterns: policy.redactionPatterns.length, noticeText: policy.noticeText.length > 0 }
  };
  report.textContent = JSON.stringify(data, null, 2);
}
diagnosticsSection.addEventListener("toggle", render2);
onRender(render2);

// src/sidepanel/export.ts
var PREVIEW_LIMIT = 15e4;
var formatSelect = el("select", { attrs: { "aria-label": "Export format" } });
var timestampsCheck = el("input", { type: "checkbox" });
var headerCheck = el("input", { type: "checkbox" });
var participantsCheck = el("input", { type: "checkbox" });
var meetingNotesCheck = el("input", { type: "checkbox" });
var screenshotsCheck = el("input", { type: "checkbox" });
var mergeCheck = el("input", { type: "checkbox" });
var emailCheck = el("input", { type: "checkbox" });
var phoneCheck = el("input", { type: "checkbox" });
var anonymizeCheck = el("input", { type: "checkbox" });
var speakersBody = el("tbody");
var fromInput = el("input", { type: "text", placeholder: "From 0:00", attrs: { "aria-label": "From time" } });
var toInput = el("input", { type: "text", placeholder: "To 1:00:00", attrs: { "aria-label": "To time" } });
var searchInput = el("input", { type: "text", placeholder: "Show only lines that contain\u2026", attrs: { "aria-label": "Search" } });
var preview = el("pre", { class: "preview", attrs: { tabindex: "0", "aria-label": "Preview" } });
var counts = el("p", { class: "quiet small" });
var copyButton2 = el("button", { text: "Copy" });
var downloadButton = el("button", { class: "primary", text: "Download" });
var notice = el("div", { class: "warn", hidden: true });
var exportActions = el("div", { class: "row" }, [copyButton2, downloadButton]);
var exportParts = [
  el("h2", { text: "Format" }),
  el("div", { class: "stack" }, [
    formatSelect,
    el("div", { class: "row" }, [
      check(timestampsCheck, "Timestamps"),
      check(headerCheck, "Header"),
      check(participantsCheck, "Participants"),
      check(meetingNotesCheck, "Meeting notes"),
      check(screenshotsCheck, "Screenshots"),
      check(mergeCheck, "Join lines of one speaker")
    ])
  ]),
  el("h2", { text: "Filter the export" }),
  el("div", { class: "stack" }, [el("div", { class: "row spread" }, [fromInput, toInput]), searchInput]),
  el("h2", { text: "Speakers" }),
  el("table", { class: "speakers" }, [speakersBody]),
  el("h2", { text: "Privacy" }),
  el("div", { class: "row" }, [check(emailCheck, "Remove email addresses"), check(phoneCheck, "Remove phone numbers"), check(anonymizeCheck, "Hide speaker names")]),
  el("h2", { text: "Preview" }),
  preview,
  counts,
  notice,
  exportActions
];
var filter = { ...NO_FILTER };
var format = null;
var current = null;
var previewShown = false;
var previewStale = false;
function renderControls() {
  const { settings, policy } = state;
  const allowed = allowedFormats(policy);
  clear(formatSelect);
  for (const exporter of EXPORTERS) {
    if (allowed.includes(exporter.id)) formatSelect.append(el("option", { value: exporter.id, text: exporter.label }));
  }
  format = resolveFormat(format ?? settings.defaultFormat, policy);
  if (format) formatSelect.value = format;
  timestampsCheck.checked = settings.timestamps;
  headerCheck.checked = settings.header;
  participantsCheck.checked = settings.participants;
  participantsCheck.disabled = policy.participantsDisabled;
  meetingNotesCheck.checked = settings.meetingNotes;
  screenshotsCheck.checked = settings.screenshots;
  screenshotsCheck.disabled = policy.screenshotsDisabled;
  mergeCheck.checked = settings.merge;
  emailCheck.checked = settings.redactEmail || policy.forceRedaction;
  phoneCheck.checked = settings.redactPhone || policy.forceRedaction;
  emailCheck.disabled = policy.forceRedaction;
  phoneCheck.disabled = policy.forceRedaction;
  anonymizeCheck.checked = settings.anonymize;
  copyButton2.hidden = policy.clipboardDisabled;
  for (const button of [copyButton2, downloadButton]) button.disabled = policy.exportDisabled;
}
var speakersShown = "";
function renderSpeakers() {
  const model = state.model;
  speakersShown = JSON.stringify(model?.speakers ?? []);
  clear(speakersBody);
  if (!model) return;
  for (const entry of speakerStats(model)) {
    const included = filter.speakers === null || filter.speakers.includes(entry.id);
    const include = el("input", {
      type: "checkbox",
      checked: included,
      attrs: { "aria-label": `Include ${entry.name}` },
      on: {
        change: () => {
          const all = (state.model?.speakers ?? []).map((speaker) => speaker.id);
          const selected = new Set(filter.speakers ?? all);
          if (include.checked) selected.add(entry.id);
          else selected.delete(entry.id);
          filter = { ...filter, speakers: selected.size === all.length ? null : [...selected] };
          scheduleRender();
        }
      }
    });
    const alias = el("input", {
      type: "text",
      value: ownAlias(state.settings.aliases, entry.name) ?? "",
      placeholder: "Rename",
      attrs: { "aria-label": `New name for ${entry.name}` },
      on: {
        change: () => {
          const value = alias.value.trim();
          void persist((settings) => {
            const aliases = Object.assign(/* @__PURE__ */ Object.create(null), settings.aliases);
            if (value) aliases[entry.name] = value;
            else delete aliases[entry.name];
            return { aliases };
          });
        }
      }
    });
    speakersBody.append(
      el("tr", {}, [
        el("td", {}, [include]),
        el("td", { text: entry.name }),
        el("td", { class: "num", text: `${entry.segments} \xB7 ${formatShort(entry.talkMs)}` }),
        el("td", {}, [alias])
      ])
    );
  }
}
function resetFilter() {
  filter = { ...NO_FILTER };
  fromInput.value = "";
  toInput.value = "";
  searchInput.value = "";
  renderSpeakers();
}
function exportNow() {
  if (!state.model || !format) return null;
  current ??= { prepared: prepare(state.model, state.settings, state.policy, filter, currentAnnotations()), rendered: null };
  return current;
}
function renderedNow() {
  const now = exportNow();
  if (!now || !format) return null;
  now.rendered ??= renderExport(now.prepared.transcript, format, state.settings);
  return { prepared: now.prepared, rendered: now.rendered };
}
function renderPreview() {
  const now = exportNow();
  const model = state.model;
  if (!now || !format || !model) return;
  const exporter = getExporter(format);
  const textual = !exporter.binary && format !== "html";
  const text = textual ? renderedNow().rendered.data : renderText(now.prepared.transcript, exportOptions(state.settings));
  preview.textContent = text.length > PREVIEW_LIMIT ? `${text.slice(0, PREVIEW_LIMIT)}

\u2026 The preview stops here. The export has all the text.` : text;
  const shown3 = now.prepared.transcript.segments.length;
  const parts = [`${shown3} of ${model.segments.length} lines`, buildFilename(state.settings.filenameTemplate, now.prepared.transcript, format)];
  if (now.prepared.redactions > 0) parts.push(`${now.prepared.redactions} redactions`);
  if (exporter.binary) parts.push("the preview shows plain text");
  counts.textContent = parts.join(" \xB7 ");
  copyButton2.disabled = exporter.binary || state.policy.exportDisabled || state.policy.clipboardDisabled;
}
onRender(({ liveOnly }) => {
  current = null;
  if (!state.model || !format) {
    preview.textContent = "";
    counts.textContent = "";
    previewStale = false;
    return;
  }
  previewStale = liveOnly && !previewShown;
  if (!previewStale) renderPreview();
});
new IntersectionObserver(
  (entries) => {
    previewShown = entries.some((entry) => entry.isIntersecting);
    if (previewShown && previewStale) {
      previewStale = false;
      renderPreview();
    }
  },
  // A little before it comes into view, so that the text is there when it does.
  { rootMargin: "300px 0px" }
).observe(preview);
function confirmNotice() {
  if (state.settings.noticeAccepted) return Promise.resolve(true);
  return new Promise((resolve) => {
    clear(notice);
    const done = (accepted) => {
      notice.hidden = true;
      if (accepted) void persist({ noticeAccepted: true });
      resolve(accepted);
    };
    notice.append(
      el("p", { text: state.policy.noticeText || DEFAULT_NOTICE }),
      el("div", { class: "row" }, [
        el("button", { class: "primary", text: "I understand", on: { click: () => done(true) } }),
        el("button", { text: "Cancel", on: { click: () => done(false) } })
      ])
    );
    notice.hidden = false;
    notice.scrollIntoView({ block: "nearest" });
  });
}
async function refreshForExport() {
  const model = state.model;
  if (state.viewingSaved || state.tabId === null || !model || model.capture.method === "import") return;
  setBusy(true);
  setStatus("Reading the whole transcript from the page\u2026");
  const response = await send({ type: "capture", tabId: state.tabId, force: false });
  setBusy(false);
  if (!response?.ok || state.viewingSaved) {
    setStatus("The page did not give the transcript again: the export has the lines in this panel.", "error");
    return;
  }
  adoptFresh(response.model);
}
async function runExport(action) {
  if (!state.model || !format || state.policy.exportDisabled) return;
  if (!await settingsSaved()) {
    setStatus("A setting could not be saved. Reload the side panel and check the privacy settings before exporting.", "error");
    return;
  }
  if (!await confirmNotice()) return;
  await refreshForExport();
  if (!await settingsSaved()) {
    setStatus("A setting could not be saved. Reload the side panel and check the privacy settings before exporting.", "error");
    return;
  }
  try {
    ({ settings: state.settings, policy: state.policy } = await freshPrivacy());
  } catch {
    setStatus("Could not read the settings. Check the privacy settings and try again.", "error");
    return;
  }
  if (state.policy.exportDisabled) return;
  current = null;
  const now = renderedNow();
  if (!now) return;
  const { rendered, prepared } = now;
  if (prepared.transcript.segments.length === 0) {
    setStatus("The filter leaves no lines to export.", "error");
    return;
  }
  if (action === "download") {
    const images = state.settings.screenshots && imageFormat(rendered.format) && prepared.transcript.screenshots?.length ? await withShotImages(prepared.transcript) : null;
    const file = images ? renderExport(images, rendered.format, state.settings) : rendered;
    const omitted = images && (images.screenshots?.length ?? 0) < (prepared.transcript.screenshots?.length ?? 0);
    downloadRendered(file);
    setStatus(`Saved ${file.filename}.${omitted ? " " + SHOT_NOTICE : ""}`, "good");
    return;
  }
  if (state.policy.clipboardDisabled || rendered.binary) return;
  const ok = await copyText(rendered.data);
  setStatus(
    ok ? `Copied ${prepared.transcript.segments.length} lines as ${getExporter(rendered.format).label}.` : "The browser refused the copy. Select Copy again, or use Download.",
    ok ? "good" : "error"
  );
}
function timeFilter(input) {
  const value = input.value.trim();
  if (!value) return null;
  return parseTimestamp(value)?.ms ?? null;
}
formatSelect.addEventListener("change", () => {
  format = formatSelect.value;
  void persist({ defaultFormat: format });
});
var toggles = [
  [timestampsCheck, (checked) => ({ timestamps: checked })],
  [headerCheck, (checked) => ({ header: checked })],
  [participantsCheck, (checked) => ({ participants: checked })],
  [meetingNotesCheck, (checked) => ({ meetingNotes: checked })],
  [screenshotsCheck, (checked) => ({ screenshots: checked })],
  [mergeCheck, (checked) => ({ merge: checked })],
  [emailCheck, (checked) => ({ redactEmail: checked })],
  [phoneCheck, (checked) => ({ redactPhone: checked })],
  [anonymizeCheck, (checked) => ({ anonymize: checked })]
];
for (const [input, patch] of toggles) input.addEventListener("change", () => void persist(patch(input.checked)));
for (const input of [fromInput, toInput, searchInput]) {
  input.addEventListener("input", () => {
    filter = { ...filter, fromMs: timeFilter(fromInput), toMs: timeFilter(toInput), query: searchInput.value };
    scheduleRender();
  });
}
copyButton2.addEventListener("click", () => void runExport("copy"));
downloadButton.addEventListener("click", () => void runExport("download"));
on("settings", renderControls);
on("model", resetFilter);
on("lines", () => {
  if (JSON.stringify(state.model?.speakers ?? []) !== speakersShown) renderSpeakers();
});

// src/sidepanel/meeting-notes.ts
var summary = el("summary", { text: "Meeting notes" });
var hint = el("p", { class: "quiet small" });
var body = el("div", { class: "meeting-notes" });
var templateSelect = el("select", { attrs: { "aria-label": "Template of the meeting notes" } });
for (const template of NOTES_TEMPLATES) templateSelect.append(el("option", { value: template.id, text: template.label }));
var writeButton = el("button", { class: "primary", text: "Write notes" });
var copyButton3 = el("button", { text: "Copy" });
var editButton = el("button", { text: "Edit" });
var editor = el("textarea", { hidden: true, attrs: { "aria-label": "Meeting notes", rows: "14", maxlength: String(MAX_MEETING_NOTES) } });
var saveButton = el("button", { class: "primary", text: "Save", hidden: true });
var cancelButton = el("button", { text: "Cancel", hidden: true });
var deleteButton = confirmButton("Delete", "Delete now", () => void changeAnnotations(({ summary: _summary, ...rest }) => rest));
var notesSection = el("details", { class: "notes-section", hidden: true }, [
  summary,
  hint,
  body,
  editor,
  el("div", { class: "row" }, [templateSelect, writeButton, copyButton3, editButton, saveButton, cancelButton, deleteButton])
]);
function showNotes() {
  notesSection.open = true;
  notesSection.scrollIntoView({ block: "start" });
}
var shown = "";
function currentSummary() {
  const model = state.model;
  return model && annotationsReadyFor(transcriptId(model)) ? currentAnnotations().summary : void 0;
}
function render3() {
  const notes = currentSummary();
  const { policy } = state;
  notesSection.hidden = !state.model || policy.aiDisabled && !notes;
  summary.textContent = notes ? `Meeting notes (${notesTemplate(notes.template).label})` : "Meeting notes";
  for (const button of [copyButton3, editButton, deleteButton]) button.hidden = !notes || !editor.hidden;
  copyButton3.disabled = policy.clipboardDisabled || policy.exportDisabled || state.settings.anonymize;
  writeButton.textContent = notes ? "Write again" : "Write notes";
  writeButton.disabled = !state.aiReady || policy.aiDisabled;
  templateSelect.disabled = writeButton.disabled;
  if (notes) {
    hint.textContent = `${notes.model === "edited" ? "Edited by you" : `Written by ${notes.model}`} on ${formatWhen(notes.createdAt)}. They go at the top of the exports.`;
  } else {
    hint.textContent = state.aiReady ? "Ask AI writes notes from a template: a summary, the decisions, the action items with owners, and more. They are saved with the meeting and go at the top of the exports." : "Turn on Ask AI and add a key to write notes from a template. They are saved with the meeting and go at the top of the exports.";
  }
  const key = notes ? `${notes.createdAt}|${notes.text}` : "";
  if (key === shown) return;
  shown = key;
  clear(body);
  if (!notes) return;
  let list3 = null;
  for (const block of notesBlocks(notes.text)) {
    if (block.kind === "item") {
      if (!list3) {
        list3 = el("ul");
        body.append(list3);
      }
      list3.append(el("li", { text: block.text }));
      continue;
    }
    list3 = null;
    body.append(el(block.kind === "heading" ? "h4" : "p", { text: block.text }));
  }
}
async function writeNotes() {
  if (!state.model) return;
  const template = notesTemplate(templateSelect.value);
  if (state.settings.notesTemplate !== template.id) void persist({ notesTemplate: template.id });
  const id = transcriptId(state.model);
  aiSection.open = true;
  writeButton.disabled = true;
  const answer = await chat.ask(notesPrompt(template), `Meeting notes: ${template.label}`);
  render3();
  if (!answer) return;
  const text = answerText(answer).trim();
  if (!state.model || transcriptId(state.model) !== id) {
    setStatus("The notes were not saved: another meeting shows now. They are in the chat of that meeting.", "error");
    return;
  }
  if (!text) return;
  await changeAnnotations((current2) => ({ ...current2, summary: { text, template: template.id, model: answer.model, createdAt: Date.now() } }));
  notesSection.open = true;
  setStatus("The meeting notes are saved with the meeting.", "good");
}
function edit(editing) {
  editor.hidden = !editing;
  body.hidden = editing;
  saveButton.hidden = !editing;
  cancelButton.hidden = !editing;
  if (editing) {
    editor.value = currentAnnotations().summary?.text ?? "";
    editor.focus();
  }
  render3();
}
writeButton.addEventListener("click", () => void writeNotes());
copyButton3.addEventListener("click", () => {
  const id = state.model && transcriptId(state.model);
  void reportCopy(freshPrivacy().then(({ settings, policy }) => {
    const text = currentSummary()?.text;
    if (!id || !state.model || id !== transcriptId(state.model) || !text || settings.anonymize || policy.clipboardDisabled || policy.exportDisabled) return false;
    return copyText(notesPlainText(textRedactor(redactionRules(settings, policy)).redact(text)).join("\n"));
  }).catch(() => false), "the meeting notes");
});
editButton.addEventListener("click", () => edit(true));
cancelButton.addEventListener("click", () => edit(false));
saveButton.addEventListener("click", () => {
  const text = editor.value.trim();
  void changeAnnotations(
    ({ summary: notes, ...rest }) => text ? { ...rest, summary: { text, template: notes?.template ?? "standard", model: "edited", createdAt: Date.now() } } : rest
  ).then(() => edit(false));
});
on("settings", () => {
  templateSelect.value = notesTemplate(state.settings.notesTemplate).id;
  render3();
});
on("ai", render3);
onRender(render3);

// src/sidepanel/participants.ts
var list = el("ul", { class: "participants" });
var hint2 = el("p", { class: "quiet small" });
var summary2 = el("summary", { text: "Participants" });
var participantsSection = el("details", { class: "participants-section", hidden: true }, [summary2, hint2, list]);
function render4() {
  clear(list);
  const model = state.model;
  if (!model || state.policy.participantsDisabled) {
    participantsSection.hidden = true;
    return;
  }
  const people = listParticipants(model.participants, model.speakers.map((speaker) => speaker.name));
  participantsSection.hidden = people.length === 0;
  summary2.textContent = `Participants (${people.length})`;
  list.append(...people.map((item) => el("li", { text: participantLine(item) })));
  const listed = (model.participants?.length ?? 0) > 0;
  hint2.textContent = listed ? "From the People panel or the attendance report of Teams, and the speakers. The export lists them at the top." : model.capture.method === "dom" || model.capture.method === "network" ? "Only the speakers. To list everyone with their email addresses, open the Attendance tab of the recap, then capture again." : "Only the speakers. To list everyone on the call, also the people who do not speak, open People in the Teams meeting once.";
}
var shown2 = "";
function renderIfChanged() {
  const model = state.model;
  const key = JSON.stringify([model?.participants ?? [], model?.speakers ?? [], state.policy.participantsDisabled]);
  if (key === shown2) return;
  shown2 = key;
  render4();
}
on("settings", renderIfChanged);
on("model", renderIfChanged);
on("lines", renderIfChanged);

// src/core/search.ts
var MAX_HITS_PER_MEETING = 5;
var MAX_MEETINGS = 50;
function parseQuery(text) {
  const terms = [];
  const pattern = /"([^"]+)"|(\S+)/g;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const term = (match[1] ?? match[2] ?? "").trim().toLocaleLowerCase();
    if (term && !terms.includes(term)) terms.push(term);
  }
  return terms;
}
function matchRanges(text, terms) {
  const lower = text.toLocaleLowerCase();
  const ranges = [];
  for (const term of terms) {
    for (let at = lower.indexOf(term); at !== -1; at = lower.indexOf(term, at + term.length)) ranges.push([at, at + term.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([...range]);
  }
  return merged;
}
function matches(text, speaker, terms) {
  const haystack = `${text}
${speaker}`.toLocaleLowerCase();
  return terms.every((term) => haystack.includes(term));
}
function searchLibrary(sources, query, limits = { hits: MAX_HITS_PER_MEETING, meetings: MAX_MEETINGS }) {
  const terms = parseQuery(query);
  if (terms.length === 0) return [];
  const results2 = [];
  for (const { entry, transcript, annotations: annotations2 } of sources) {
    const hits = [];
    if (annotations2?.summary) {
      for (const block of notesBlocks(annotations2.summary.text)) {
        if (block.kind !== "heading" && matches(block.text, "", terms)) {
          hits.push({ kind: "meeting-notes", startMs: null, text: block.text, ranges: matchRanges(block.text, terms) });
        }
      }
    }
    for (const note2 of annotations2?.notes ?? []) {
      if (matches(note2.text, "", terms)) hits.push({ kind: "note", startMs: note2.atMs, text: note2.text, ranges: matchRanges(note2.text, terms) });
    }
    for (const segment of transcript.segments) {
      const speaker = speakerName(transcript, segment.speaker);
      if (!matches(segment.text, speaker, terms)) continue;
      hits.push({ kind: "line", key: segmentKey(segment), startMs: segment.startMs, speaker, text: segment.text, ranges: matchRanges(segment.text, terms) });
    }
    if (hits.length === 0) continue;
    results2.push({ entry, hits: hits.slice(0, limits.hits), total: hits.length });
    if (results2.length >= limits.meetings) break;
  }
  return results2;
}
function markedParts(text, ranges, around = 80) {
  const parts = [];
  const first = ranges[0]?.[0] ?? 0;
  const from = text.length > around * 2 && first > around ? first - around : 0;
  const to = Math.min(text.length, Math.max(from + around * 3, (ranges[ranges.length - 1]?.[1] ?? 0) + around));
  let at = from;
  for (const [start, end] of ranges) {
    if (end <= from || start >= to) continue;
    if (start > at) parts.push({ text: text.slice(at, start), mark: false });
    parts.push({ text: text.slice(Math.max(start, at), Math.min(end, to)), mark: true });
    at = Math.min(end, to);
  }
  if (at < to) parts.push({ text: text.slice(at, to), mark: false });
  if (from > 0) parts.unshift({ text: "\u2026", mark: false });
  if (to < text.length) parts.push({ text: "\u2026", mark: false });
  return parts;
}

// src/sidepanel/saved.ts
var projectFilter = el("select", { attrs: { "aria-label": "Show the meetings of" } });
var activeProjectSelect = el("select", { attrs: { "aria-label": "New meetings go to" } });
var list2 = el("div", { class: "stack library" });
var note = el("p", { class: "quiet small" });
var searchBox = el("input", {
  type: "search",
  placeholder: "Search all saved meetings",
  attrs: { "aria-label": "Search all saved meetings", title: 'Words that must all be in a line (or in its speaker name), or "a phrase in quotes". On this computer only.' }
});
var results = el("div", { class: "stack search-results", hidden: true, attrs: { "aria-live": "polite" } });
var summary3 = el("summary", { text: "Saved meetings" });
var librarySection = el("details", {}, [
  summary3,
  note,
  el("label", { class: "stack small" }, ["New meetings go to", activeProjectSelect]),
  el("label", { class: "stack small" }, ["Show", projectFilter]),
  searchBox,
  results,
  list2
]);
var savedBanner = el("div", { class: "box saved-banner", hidden: true });
var saveLibraryButton = el("button", { text: "Save to library", hidden: true, title: "Keep this transcript in Saved meetings on this computer" });
var filter2 = "all";
function projectName(id) {
  return id ? state.projects.find((project) => project.id === id)?.name ?? null : null;
}
var libraryRun = 0;
async function renderLibrary() {
  const run = ++libraryRun;
  const [entries, projects] = await Promise.all([loadIndex(), loadProjects()]);
  if (run !== libraryRun) return;
  state.libraryIndex = entries;
  state.projects = projects;
  draw();
  emit("library");
}
function draw() {
  const { libraryIndex: entries, projects, settings, policy } = state;
  clear(list2);
  note.textContent = libraryOn(settings, policy) ? "Caption recordings are saved on this computer as the meeting goes. Saving never sends them anywhere." + (settings.libraryDays > 0 || policy.libraryMaxDays > 0 ? " Old meetings are deleted after the time set in Options." : "") : "Saving meetings is off. Turn it on in Options.";
  const projectOptions = projects.map((project) => ({ value: project.id, text: project.name }));
  fillSelect(activeProjectSelect, [{ value: "", text: "No project" }, ...projectOptions], settings.activeProjectId);
  if (filter2 !== "all" && filter2 !== "none" && !projects.some((project) => project.id === filter2)) filter2 = "all";
  fillSelect(
    projectFilter,
    [
      { value: "all", text: `All meetings (${entries.length})` },
      { value: "none", text: "No project" },
      ...projectOptions.map((option) => ({ ...option, text: `Project: ${option.text}` }))
    ],
    filter2
  );
  activeProjectSelect.parentElement.hidden = projects.length === 0;
  projectFilter.parentElement.hidden = projects.length === 0;
  summary3.textContent = entries.length > 0 ? `Saved meetings (${entries.length})` : "Saved meetings";
  const shown3 = entriesOf(entries, filter2);
  searchBox.hidden = entries.length === 0;
  if (searchBox.value.trim()) void runSearch();
  if (shown3.length === 0) {
    list2.append(el("p", { class: "quiet small", text: entries.length === 0 ? "No saved meetings." : "No saved meetings in this project." }));
    if (entries.length === 0) return;
  }
  for (const entry of shown3) {
    const name = projectName(entry.projectId);
    const move = el("select", { attrs: { "aria-label": `Project of ${entry.title}` } });
    fillSelect(move, [{ value: "", text: "No project" }, ...projectOptions], entry.projectId ?? "");
    move.addEventListener("change", () => void moveToProject([entry.id], move.value || null));
    list2.append(
      el("div", { class: "saved" + (state.viewingSaved?.id === entry.id ? " current" : "") }, [
        el("div", { class: "saved-text" }, [
          el("strong", { text: entry.title }),
          el("div", { class: "quiet small", text: entryLabel(entry) + (name && filter2 === "all" ? ` \xB7 ${name}` : "") })
        ]),
        el("div", { class: "row" }, [
          el("button", { text: "Open", on: { click: () => void openSaved(entry) } }),
          ...projects.length > 0 ? [move] : [],
          confirmButton("Delete", "Delete now", () => void deleteSaved([entry.id]))
        ])
      ])
    );
  }
  if (shown3.length > 0) {
    const all = filter2 === "all";
    list2.append(
      el("div", { class: "row" }, [
        confirmButton(
          all ? "Delete all saved meetings" : "Delete the meetings shown",
          "Select again to delete them",
          () => void deleteSaved(shown3.map((entry) => entry.id))
        )
      ])
    );
  }
}
async function moveToProject(ids, projectId) {
  await send({ type: "library-move", ids, projectId });
  const name = projectName(projectId);
  setStatus(name ? `Moved to the project ${name}.` : "Moved out of its project.", "good");
}
async function deleteSaved(ids) {
  await send({ type: "library-delete", ids });
  if (state.viewingSaved && ids.includes(state.viewingSaved.id)) await backToTab();
  setStatus(ids.length === 1 ? "The saved meeting is deleted." : `${ids.length} saved meetings are deleted.`, "good");
}
var searchCache = /* @__PURE__ */ new Map();
var searchTimer;
var searchToken = 0;
async function searchSources(entries) {
  const kept = new Set(state.libraryIndex.map((entry) => entry.id));
  for (const id of searchCache.keys()) if (!kept.has(id)) searchCache.delete(id);
  const missing = entries.filter((entry) => searchCache.get(entry.id)?.savedAt !== entry.savedAt);
  if (missing.length > 0) {
    const stored = await chrome.storage.local.get(missing.flatMap((entry) => [libraryItemKey(entry.id), annotationsKey(entry.id)]));
    for (const entry of missing) {
      const item = stored[libraryItemKey(entry.id)];
      if (!isTranscript(item)) continue;
      const annotations2 = sanitizeAnnotations(stored[annotationsKey(entry.id)]);
      searchCache.set(entry.id, { savedAt: entry.savedAt, source: { entry, transcript: item, annotations: annotations2 } });
    }
  }
  return entries.flatMap((entry) => {
    const cached = searchCache.get(entry.id);
    return cached ? [{ ...cached.source, entry }] : [];
  });
}
async function runSearch() {
  const query = searchBox.value.trim();
  const token = ++searchToken;
  list2.hidden = query.length > 0;
  if (!query) {
    results.hidden = true;
    clear(results);
    return;
  }
  const shown3 = entriesOf(state.libraryIndex, filter2);
  const found = searchLibrary(await searchSources(shown3), query);
  if (token !== searchToken) return;
  clear(results);
  results.hidden = false;
  const total = found.reduce((sum, result) => sum + result.total, 0);
  results.append(
    el("p", {
      class: "quiet small",
      text: found.length === 0 ? `Nothing found in ${shown3.length} saved ${shown3.length === 1 ? "meeting" : "meetings"}.` : `${total} ${total === 1 ? "match" : "matches"} in ${found.length} ${found.length === 1 ? "meeting" : "meetings"}${found.length >= MAX_MEETINGS ? " (the first 50)" : ""}.`
    })
  );
  for (const result of found) {
    const hits = result.hits.map((hit) => {
      const where = hit.kind === "meeting-notes" ? "Meeting notes" : hit.kind === "note" ? "Your note" : hit.speaker ?? "";
      const time2 = hit.startMs === null ? "" : `${formatShort(hit.startMs)} `;
      const text = el(
        "span",
        {},
        markedParts(hit.text, hit.ranges).map((part) => part.mark ? el("mark", { text: part.text }) : part.text)
      );
      return el(
        "button",
        { class: "hit", title: "Open the meeting at this place", on: { click: () => void openHit(result.entry, hit) } },
        [el("span", { class: "quiet small", text: `${time2}${where}` }), text]
      );
    });
    const more = result.total > result.hits.length ? [el("p", { class: "quiet small", text: `${result.total - result.hits.length} more in this meeting.` })] : [];
    results.append(
      el("div", { class: "saved search-result" }, [
        el("div", { class: "saved-text" }, [el("strong", { text: result.entry.title }), el("div", { class: "quiet small", text: entryLabel(result.entry) })]),
        ...hits,
        ...more
      ])
    );
  }
}
async function openHit(entry, hit) {
  if (!await openSaved(entry)) return;
  if (hit.kind === "meeting-notes") showNotes();
  else if (hit.key) revealLine(hit.key, "That line is not in this meeting any more.");
}
function renderBanner() {
  clear(savedBanner);
  savedBanner.hidden = state.viewingSaved === null;
  if (state.viewingSaved) {
    savedBanner.append(el("span", { text: "A saved meeting. " }), el("button", { text: "Back to this tab", on: { click: () => void backToTab() } }));
  }
  const model = state.model;
  saveLibraryButton.hidden = !(model !== null && model.capture.method !== "captions" && state.viewingSaved === null && libraryOn(state.settings, state.policy));
}
async function saveToLibrary() {
  if (!state.model) return;
  const response = await send({ type: "library-save", model: state.model, ended: true });
  setStatus(response?.ok ? "Saved to Saved meetings." : "The transcript was not saved. Check Options.", response?.ok ? "good" : "error");
}
searchBox.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => void runSearch(), 250);
});
saveLibraryButton.addEventListener("click", () => void saveToLibrary());
activeProjectSelect.addEventListener("change", () => {
  void persist({ activeProjectId: activeProjectSelect.value }).then(() => {
    const name = projectName(activeProjectSelect.value);
    setStatus(name ? `New meetings go to the project ${name}.` : "New meetings go to no project.", "good");
  });
});
projectFilter.addEventListener("change", () => {
  filter2 = projectFilter.value;
  draw();
});
on("settings", () => {
  renderBanner();
  void renderLibrary();
});
on("model", () => {
  renderBanner();
  void renderLibrary();
});

// src/sidepanel/panel.ts
exportActions.append(saveLibraryButton);
document.getElementById("app")?.append(
  title,
  stats,
  buttons,
  progressBar,
  statusLine,
  savedBanner,
  warnings,
  participantsSection,
  notesSection,
  shotsSection,
  conversationSection,
  aiSection,
  librarySection,
  ...exportParts,
  diagnosticsSection
);
chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type === "model-updated" && message.tabId === state.tabId) void refreshFromTab(message.live === true);
  if (message.type === "progress" && message.progress && sender.tab?.id === state.tabId) showProgress(message.progress);
  return false;
});
chrome.tabs.onActivated.addListener(() => void refreshFromTab());
onStoreChanged(() => {
  void Promise.all([loadSettings(), loadPolicy()]).then(([settings, policy]) => {
    state.settings = settings;
    state.policy = policy;
    emit("settings");
    scheduleRender();
  });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (KEY_NAMES.some((name) => name in changes)) void refreshAi();
  if (area !== "local") return;
  if (LIBRARY_INDEX_KEY in changes || PROJECTS_KEY in changes) void renderLibrary();
  takeStorageChange(changes);
});
void (async () => {
  [state.settings, state.policy] = await Promise.all([loadSettings(), loadPolicy()]);
  emit("settings");
  await refreshFromTab();
  await renderLibrary();
  await refreshAi();
  performance.mark("recap:ready");
})();
