import {
  segmentKey
} from "./chunk-IZ4A43WR.js";
import {
  CLAUDE_PRICES,
  formatShort,
  listParticipants,
  participantLine,
  speakerName
} from "./chunk-QDUBCDHK.js";

// src/core/ai.ts
var FALLBACK_MODELS = ["claude-opus-5-5", "claude-sonnet-5-5"];
var FALLBACK_BETA = "server-side-fallback-2026-07-01";
var MAX_TOKENS = 64e3;
var MAX_WEB_SEARCHES = 5;
var MISSED_MINUTES = 10;
var BASE_PROMPT = [
  "You help the user follow and understand a Microsoft Teams meeting.",
  "The lines come from live captions or a meeting transcript, so a word can be misheard. When a word seems wrong, say what was probably meant.",
  "When the transcript does not answer a question, say so plainly. Do not guess what someone said.",
  "For facts outside the meeting, and when the user asks you to research, verify, or find sources, use web search when it is available and cite the sources. When web search is not available, answer from what you know and say that you could not check sources.",
  'Write short answers: a few sentences or a short list. Use plain text with simple "-" lists; no tables.'
];
var SYSTEM_PROMPT = [
  BASE_PROMPT[0],
  "The meeting transcript is the document in the first user message. Each block is one line: its time, its speaker, and what was said.",
  "Base every statement about the meeting on the transcript, and cite the lines that you use.",
  ...BASE_PROMPT.slice(1)
].join("\n");
var QUICK_ACTIONS = [
  { id: "summary", label: "Summarize" },
  { id: "actions", label: "Action items" },
  { id: "decisions", label: "Decisions" },
  { id: "questions", label: "Open questions" },
  { id: "missed", label: `What did I miss? (${MISSED_MINUTES} min)` },
  { id: "email", label: "Draft a follow-up email" }
];
function quickPrompt(action, transcript, now = Date.now()) {
  switch (action) {
    case "summary":
      return "Summarize the meeting so far: the main topics, what was decided, and what is still open.";
    case "actions":
      return "List the action items: who agreed to do what, and by when if a date was said. Cite the line of each item.";
    case "decisions":
      return "List the decisions that were made in the meeting, each with the line where it was made.";
    case "questions":
      return "List the questions that were asked and not answered, and the topics that stay open.";
    case "missed": {
      const from = missedFrom(transcript, now);
      return from === null ? `Summarize the last ${MISSED_MINUTES} minutes of the meeting.` : `Summarize what was said from ${formatShort(from)} (the last ${MISSED_MINUTES} minutes) to the end of the transcript. Say who said what, and mention anything that seems to need my answer.`;
    }
    case "email":
      return "Draft a short follow-up email to the participants: a thank-you line, the decisions, the action items with owners, and the next steps. Plain text, ready to paste.";
  }
}
function missedFrom(transcript, now) {
  const start = transcript.meeting.start ? Date.parse(transcript.meeting.start) : Number.NaN;
  const last = Math.max(-1, ...transcript.segments.map((segment) => segment.startMs ?? -1));
  if (last < 0) return null;
  const end = Number.isNaN(start) ? last : Math.min(Math.max(last, now - start), last + 6e4);
  return Math.max(0, end - MISSED_MINUTES * 6e4);
}
var LINE_ACTIONS = [
  { id: "explain", label: "What are they talking about?" },
  { id: "cite", label: "Cite this" },
  { id: "research", label: "Research this" },
  { id: "verify", label: "Verify this" },
  { id: "ask", label: "Ask about this..." }
];
function linePrompt(action, line) {
  const where = `"${line.quote}" (${line.speaker}, ${line.time})`;
  switch (action) {
    case "explain":
      return `What are they talking about at this point: ${where}? Use the lines around it. Explain names, terms, and references that need background.`;
    case "cite":
      return `Find sources for this statement from the meeting: ${where}. Give each source with its link and say what it supports or contradicts.`;
    case "research":
      return `Research this topic from the meeting: ${where}. Give a short brief: what it is, why it matters here, and the key facts, with sources.`;
    case "verify":
      return `Fact-check this statement from the meeting: ${where}. Start with one word: Accurate, Inaccurate, Partly accurate, or Unclear. Then say why, with sources.`;
    case "ask":
      return `About ${where}: `;
  }
}
function formatQuote(line, transcript) {
  const date = transcript.meeting.start ? `, ${transcript.meeting.start.slice(0, 10)}` : "";
  return `"${line.quote}" - ${line.speaker}, ${line.time} (${transcript.meeting.title}${date})`;
}
var CHUNK_LINES = 200;
var LIVE_MARGIN_LINES = 20;
function transcriptDocument(transcript) {
  const blocks = [];
  const keys = [];
  for (const segment of transcript.segments) {
    const time = segment.startMs === null ? "before the start" : formatShort(segment.startMs);
    blocks.push(`[${time}] ${speakerName(transcript, segment.speaker)}: ${segment.text}`);
    keys.push(segmentKey(segment));
  }
  const starts = [];
  for (let start = 0; start < Math.max(blocks.length, 1); start += CHUNK_LINES) starts.push(start);
  const live = transcript.capture.method === "captions";
  const stable = live ? Math.max(0, blocks.length - LIVE_MARGIN_LINES) : blocks.length;
  const frozen = starts.filter((start) => Math.min(start + CHUNK_LINES, blocks.length) <= stable && blocks.length > 0).length;
  return { blocks, keys, starts, frozen };
}
function blockIndex(document, documentIndex, blockInDocument) {
  const start = document.starts[documentIndex];
  return start === void 0 ? -1 : start + blockInDocument;
}
function aboutMeeting(transcript) {
  const parts = [`Meeting: ${transcript.meeting.title}`];
  if (transcript.meeting.start) parts.push(`Started: ${transcript.meeting.start}`);
  parts.push(`Lines: ${transcript.segments.length}`);
  if (transcript.capture.method === "captions") parts.push("Source: live captions recorded in the browser");
  const people = listParticipants(transcript.participants, transcript.speakers.map((speaker) => speaker.name));
  if (transcript.participants && transcript.participants.length > 0) {
    parts.push(`Participants (${people.length}):
${people.map((item) => `- ${participantLine({ ...item, participant: { ...item.participant, email: void 0 } })}`).join("\n")}`);
  }
  return parts.join("\n");
}
function notesText(transcript) {
  const parts = [];
  if (transcript.notes.length > 0) parts.push(`Notes and bookmarks:
${transcript.notes.map((line) => `- ${line}`).join("\n")}`);
  if (transcript.tasks.length > 0) parts.push(`Action items marked by the user:
${transcript.tasks.map((line) => `- ${line}`).join("\n")}`);
  return parts.join("\n\n");
}
function buildRequest(input) {
  const { transcript, project, turns, model, effort, webSearch } = input;
  const document = transcriptDocument(transcript);
  const system = [{ type: "text", text: SYSTEM_PROMPT }];
  if (project) {
    const context = project.context.trim();
    system.push({ type: "text", text: `Project: ${project.name}${context ? `
Background from the user:
${context}` : ""}` });
  }
  const first = turns[0];
  if (!first || first.role !== "user" || turns[turns.length - 1]?.role !== "user") {
    throw new Error("A chat starts and ends with a question.");
  }
  const notes = notesText(transcript);
  const intro = [aboutMeeting(transcript), notes].filter((part) => part).join("\n\n");
  const documents = document.starts.map((start, index) => {
    const lines = document.blocks.slice(start, start + CHUNK_LINES);
    const cached = index < document.frozen && index >= document.frozen - 2;
    return {
      type: "document",
      // The title stays the same as the document grows: it is part of the cached prefix.
      title: document.starts.length === 1 ? `Transcript: ${transcript.meeting.title}` : `Transcript: ${transcript.meeting.title}, from line ${start + 1}`,
      citations: { enabled: true },
      // An empty meeting still needs one block.
      source: { type: "content", content: (lines.length > 0 ? lines : ["(No lines yet.)"]).map((text) => ({ type: "text", text })) },
      ...cached ? { cache_control: { type: "ephemeral" } } : {}
    };
  });
  const messages = [
    {
      role: "user",
      content: [...documents, { type: "text", text: `About this meeting:
${intro}` }, { type: "text", text: first.text }]
    },
    ...turns.slice(1).map((turn) => ({ role: turn.role, content: turn.text }))
  ];
  const params = {
    model,
    max_tokens: MAX_TOKENS,
    stream: true,
    system,
    messages,
    output_config: { effort }
  };
  if (webSearch) params.tools = [{ type: "web_search_20260318", name: "web_search", max_uses: MAX_WEB_SEARCHES }];
  if (FALLBACK_MODELS.includes(model)) {
    params.betas = [FALLBACK_BETA];
    params.fallbacks = "default";
  }
  return params;
}
function safeUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : null;
  } catch {
    return null;
  }
}
function readAnswer(message, document, model, transcript) {
  const parts = [];
  const cited = [];
  for (const block of message.content) {
    if (block.type !== "text") continue;
    const sources = [];
    for (const citation of block.citations ?? []) {
      if (citation.type === "content_block_location") {
        for (let inDocument = citation.start_block_index; inDocument < citation.end_block_index; inDocument += 1) {
          const index = blockIndex(document, citation.document_index, inDocument);
          const key = document.keys[index];
          if (!key || sources.some((source) => source.kind === "line" && source.key === key)) continue;
          const segment = transcript.segments[index];
          const label = segment ? `${segment.startMs === null ? "" : `${formatShort(segment.startMs)} `}${speakerName(transcript, segment.speaker)}` : "line";
          sources.push({ kind: "line", key, label, quote: document.blocks[index] ?? citation.cited_text });
          if (!cited.includes(key)) cited.push(key);
        }
      } else if (citation.type === "web_search_result_location") {
        const url = safeUrl(citation.url);
        if (url && !sources.some((source) => source.kind === "web" && source.url === url)) {
          sources.push({ kind: "web", url, title: citation.title || new URL(url).hostname, quote: citation.cited_text });
        }
      }
    }
    const last = parts[parts.length - 1];
    if (last && last.sources.length === 0 && sources.length === 0) last.text += block.text;
    else parts.push({ text: block.text, sources });
  }
  const usage = message.usage;
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  const scale = model === "claude-haiku-5-5" && input + cacheRead + cacheWrite > 1e5 ? 5 : 1;
  const base = CLAUDE_PRICES[model];
  const cost = base ? (input * base.input + output * base.output + cacheRead * base.cacheRead + cacheWrite * base.cacheWrite) * scale / 1e6 : null;
  return {
    parts,
    citedKeys: cited,
    stopReason: message.stop_reason ?? null,
    webSearches: usage.server_tool_use?.web_search_requests ?? 0,
    cost,
    inputTokens: input + cacheRead + cacheWrite,
    outputTokens: output,
    cachedTokens: cacheRead,
    model: message.model
  };
}
function answerText(answer) {
  return answer.parts.map((part) => part.text).join("").trim();
}
function stopNote(stopReason) {
  switch (stopReason) {
    case "refusal":
      return "Claude declined to answer this question.";
    case "max_tokens":
      return "The answer reached its length limit and stops early.";
    default:
      return null;
  }
}
function costText(answer) {
  return answer.cost === null ? `${(answer.inputTokens + answer.outputTokens).toLocaleString("en-US")} tokens` : formatCost(answer.cost);
}
function formatCost(dollars) {
  if (dollars < 0.01) return "less than $0.01";
  return `about $${dollars.toFixed(2)}`;
}

// src/core/ai-openai.ts
var OPENAI_MAX_OUTPUT_TOKENS = 32e3;
var OPENAI_MAX_WEB_SEARCHES = 5;
var MAX_RANGE = 10;
var OPENAI_INSTRUCTIONS = [
  BASE_PROMPT[0],
  "The meeting transcript is in the first user message. Each line starts with its line number in square brackets, for example [L12], then its time, its speaker, and what was said.",
  "Base every statement about the meeting on the transcript. After each statement, cite the lines that support it with their line numbers in square brackets: [L12], or [L12-L14] for a range, or [L3, L7]. Use only line numbers that are in the transcript.",
  ...BASE_PROMPT.slice(1)
].join("\n");
function takesReasoning(model) {
  return /^(gpt-([5-9]|\d{2})|o\d)/.test(model);
}
function numberedTranscript(transcript, document = transcriptDocument(transcript)) {
  const lines = document.blocks.map((block, index) => `[L${index + 1}] ${block}`);
  return lines.length > 0 ? lines.join("\n") : "(No lines yet.)";
}
function buildOpenAIRequest(input) {
  const { transcript, project, turns, model, effort, webSearch } = input;
  const first = turns[0];
  if (!first || first.role !== "user" || turns[turns.length - 1]?.role !== "user") {
    throw new Error("A chat starts and ends with a question.");
  }
  let instructions = OPENAI_INSTRUCTIONS;
  if (project) {
    const context = project.context.trim();
    instructions += `

Project: ${project.name}${context ? `
Background from the user:
${context}` : ""}`;
  }
  const intro = [aboutMeeting(transcript), notesText(transcript)].filter((part) => part).join("\n\n");
  const input_ = [
    {
      role: "user",
      content: [
        { type: "input_text", text: `Transcript of ${transcript.meeting.title}:
${numberedTranscript(transcript)}` },
        { type: "input_text", text: `About this meeting:
${intro}` },
        { type: "input_text", text: first.text }
      ]
    },
    ...turns.slice(1).map((turn) => ({ role: turn.role, content: turn.text }))
  ];
  const params = {
    model,
    instructions,
    input: input_,
    store: false,
    max_output_tokens: OPENAI_MAX_OUTPUT_TOKENS
  };
  if (takesReasoning(model)) params.reasoning = { effort };
  if (webSearch) {
    params.tools = [{ type: "web_search" }];
    params.max_tool_calls = OPENAI_MAX_WEB_SEARCHES;
  }
  return params;
}
var INVISIBLE = /[\uE000-\uF8FF\u200B-\u200D\u2060\uFEFF]/g;
function cleanText(text) {
  return text.replace(INVISIBLE, "");
}
function citedLines(body, lineCount) {
  const numbers = [];
  for (const piece of body.split(",")) {
    const match = /^\s*L(\d+)\s*(?:[-\u2013]\s*L?(\d+))?\s*$/.exec(piece);
    if (!match) return [];
    const from = Number(match[1]);
    const to = match[2] ? Number(match[2]) : from;
    for (let line = from; line <= Math.min(to, from + MAX_RANGE - 1); line += 1) {
      if (line >= 1 && line <= lineCount && !numbers.includes(line)) numbers.push(line);
    }
  }
  return numbers;
}
var LINE_CITATION = /\s?\[(L\d+(?:\s*[-\u2013,]\s*L?\d+)*)\]/g;
function splitLineCitations(text, document, transcript, cited) {
  const pieces = [];
  let from = 0;
  for (const match of text.matchAll(LINE_CITATION)) {
    const lines = citedLines(match[1] ?? "", document.keys.length);
    if (lines.length === 0) continue;
    const sources = lines.map((line) => {
      const index = line - 1;
      const key = document.keys[index];
      const segment = transcript.segments[index];
      const label = segment ? `${segment.startMs === null ? "" : `${formatShort(segment.startMs)} `}${speakerName(transcript, segment.speaker)}` : `line ${line}`;
      if (!cited.includes(key)) cited.push(key);
      return { kind: "line", key, label, quote: document.blocks[index] ?? "" };
    });
    pieces.push({ text: text.slice(from, match.index), sources });
    from = match.index + match[0].length;
  }
  pieces.push({ text: text.slice(from), sources: [] });
  return pieces;
}
var LINK_ONLY = /^\s*\(?\s*\[[^\]]*\]\([^)]*\)\s*\)?\s*$/;
function readOpenAIAnswer(response, document, transcript) {
  const parts = [];
  const cited = [];
  let refused = false;
  const push = (piece) => {
    const text = cleanText(piece.text);
    const last = parts[parts.length - 1];
    if (last && last.sources.length === 0) last.text += text;
    else parts.push({ text, sources: [] });
    if (piece.sources.length > 0) {
      const target = parts[parts.length - 1];
      for (const source of piece.sources) {
        const same = target.sources.some(
          (item) => item.kind === "line" && source.kind === "line" ? item.key === source.key : item.kind === "web" && source.kind === "web" && item.url === source.url
        );
        if (!same) target.sources.push(source);
      }
    }
  };
  for (const item of response.output ?? []) {
    if (item.type !== "message") continue;
    for (const content of item.content) {
      if (content.type === "refusal") {
        refused = true;
        push({ text: content.refusal, sources: [] });
        continue;
      }
      if (content.type !== "output_text") continue;
      const text = content.text;
      const web = (content.annotations ?? []).filter((annotation) => annotation.type === "url_citation").sort((a, b) => a.end_index - b.end_index);
      let from = 0;
      for (const annotation of web) {
        const url = safeUrl(annotation.url);
        if (!url || annotation.end_index < from) continue;
        const span = text.slice(annotation.start_index, annotation.end_index);
        const linkOnly = LINK_ONLY.test(span) && annotation.start_index >= from;
        const end = linkOnly ? annotation.start_index : annotation.end_index;
        for (const piece of splitLineCitations(text.slice(from, end), document, transcript, cited)) push(piece);
        push({ text: "", sources: [{ kind: "web", url, title: annotation.title || new URL(url).hostname, quote: linkOnly ? "" : span }] });
        from = annotation.end_index;
      }
      for (const piece of splitLineCitations(text.slice(from), document, transcript, cited)) push(piece);
    }
  }
  const usage = response.usage;
  const input = usage?.input_tokens ?? 0;
  const output = usage?.output_tokens ?? 0;
  const incomplete = response.status === "incomplete" && response.incomplete_details?.reason === "max_output_tokens";
  return {
    parts: parts.filter((part) => part.text.length > 0 || part.sources.length > 0),
    citedKeys: cited,
    stopReason: refused ? "refusal" : incomplete ? "max_tokens" : response.status ?? null,
    webSearches: (response.output ?? []).filter((item) => item.type === "web_search_call").length,
    // OpenAI prices are not built in: the answer shows its tokens.
    cost: null,
    inputTokens: input,
    outputTokens: output,
    cachedTokens: usage?.input_tokens_details?.cached_tokens ?? 0,
    model: response.model
  };
}

export {
  QUICK_ACTIONS,
  quickPrompt,
  LINE_ACTIONS,
  linePrompt,
  formatQuote,
  transcriptDocument,
  buildRequest,
  readAnswer,
  answerText,
  stopNote,
  costText,
  formatCost,
  buildOpenAIRequest,
  cleanText,
  readOpenAIAnswer
};
