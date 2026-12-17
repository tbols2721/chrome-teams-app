// Ask Claude: the request to the Claude API and the reading of its answer.
// Pure functions, so the tests check them with no network and no key.
//
// The transcript goes in as a document with one content block for each line,
// with citations on. A cited block index is then a line, so the side panel
// can jump to the lines that an answer used.

import type Anthropic from '@anthropic-ai/sdk';
import { speakerName, type Transcript } from './model';
import { segmentKey, type Project } from './library';
import { formatShort } from './time';
import type { AiEffort } from './settings';
import { CLAUDE_PRICES } from './models';
import { listParticipants, participantLine } from './participants';

type CreateParams = Anthropic.Beta.Messages.MessageCreateParamsStreaming;
type MessageParam = Anthropic.Beta.Messages.BetaMessageParam;
type Message = Anthropic.Beta.Messages.BetaMessage;
type TextBlockParam = Anthropic.Beta.Messages.BetaTextBlockParam;

/** Models with the server-side fallback for a declined request. */
const FALLBACK_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5'];
export const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
export const MAX_TOKENS = 64_000;
export const MAX_WEB_SEARCHES = 5;
/** "What did I miss?" covers this many minutes. */
export const MISSED_MINUTES = 10;

/** The rules of both providers. */
export const BASE_PROMPT = [
  'You help the user follow and understand a Microsoft Teams meeting.',
  'The lines come from live captions or a meeting transcript, so a word can be misheard. When a word seems wrong, say what was probably meant.',
  'When the transcript does not answer a question, say so plainly. Do not guess what someone said.',
  'For facts outside the meeting, and when the user asks you to research, verify, or find sources, use web search when it is available and cite the sources. When web search is not available, answer from what you know and say that you could not check sources.',
  'Write short answers: a few sentences or a short list. Use plain text with simple "-" lists; no tables.',
];

export const SYSTEM_PROMPT = [
  BASE_PROMPT[0],
  'The meeting transcript is the document in the first user message. Each block is one line: its time, its speaker, and what was said.',
  'Base every statement about the meeting on the transcript, and cite the lines that you use.',
  ...BASE_PROMPT.slice(1),
].join('\n');

// --- Quick actions and line actions --------------------------------------------

export type QuickAction = 'summary' | 'actions' | 'decisions' | 'questions' | 'missed' | 'email';

export const QUICK_ACTIONS: Array<{ id: QuickAction; label: string }> = [
  { id: 'summary', label: 'Summarize' },
  { id: 'actions', label: 'Action items' },
  { id: 'decisions', label: 'Decisions' },
  { id: 'questions', label: 'Open questions' },
  { id: 'missed', label: `What did I miss? (${MISSED_MINUTES} min)` },
  { id: 'email', label: 'Draft a follow-up email' },
];

export function quickPrompt(action: QuickAction, transcript: Transcript, now = Date.now()): string {
  switch (action) {
    case 'summary':
      return 'Summarize the meeting so far: the main topics, what was decided, and what is still open.';
    case 'actions':
      return 'List the action items: who agreed to do what, and by when if a date was said. Cite the line of each item.';
    case 'decisions':
      return 'List the decisions that were made in the meeting, each with the line where it was made.';
    case 'questions':
      return 'List the questions that were asked and not answered, and the topics that stay open.';
    case 'missed': {
      const from = missedFrom(transcript, now);
      return from === null
        ? `Summarize the last ${MISSED_MINUTES} minutes of the meeting.`
        : `Summarize what was said from ${formatShort(from)} (the last ${MISSED_MINUTES} minutes) to the end of the transcript. Say who said what, and mention anything that seems to need my answer.`;
    }
    case 'email':
      return 'Draft a short follow-up email to the participants: a thank-you line, the decisions, the action items with owners, and the next steps. Plain text, ready to paste.';
  }
}

/** The start of the last minutes, in milliseconds from the meeting start. Null when the lines have no times. */
export function missedFrom(transcript: Transcript, now: number): number | null {
  const start = transcript.meeting.start ? Date.parse(transcript.meeting.start) : Number.NaN;
  const last = Math.max(-1, ...transcript.segments.map((segment) => segment.startMs ?? -1));
  if (last < 0) return null;
  // In a live meeting "now" is the end; for a finished one, the last line is.
  const end = Number.isNaN(start) ? last : Math.min(Math.max(last, now - start), last + 60_000);
  return Math.max(0, end - MISSED_MINUTES * 60_000);
}

export type LineAction = 'explain' | 'cite' | 'research' | 'verify' | 'ask';

export const LINE_ACTIONS: Array<{ id: LineAction; label: string }> = [
  { id: 'explain', label: 'What are they talking about?' },
  { id: 'cite', label: 'Cite this' },
  { id: 'research', label: 'Research this' },
  { id: 'verify', label: 'Verify this' },
  { id: 'ask', label: 'Ask about this...' },
];

export interface LineRef {
  key: string;
  /** The line, or the part of it that the user selected. */
  quote: string;
  speaker: string;
  /** As the conversation shows it, for example "3:05:12 PM". */
  time: string;
}

/** The question for a line action. "ask" gives the start of a question for the user to finish. */
export function linePrompt(action: LineAction, line: LineRef): string {
  const where = `"${line.quote}" (${line.speaker}, ${line.time})`;
  switch (action) {
    case 'explain':
      return `What are they talking about at this point: ${where}? Use the lines around it. Explain names, terms, and references that need background.`;
    case 'cite':
      return `Find sources for this statement from the meeting: ${where}. Give each source with its link and say what it supports or contradicts.`;
    case 'research':
      return `Research this topic from the meeting: ${where}. Give a short brief: what it is, why it matters here, and the key facts, with sources.`;
    case 'verify':
      return `Fact-check this statement from the meeting: ${where}. Start with one word: Accurate, Inaccurate, Partly accurate, or Unclear. Then say why, with sources.`;
    case 'ask':
      return `About ${where}: `;
  }
}

/** A quotation of a line for a document or an email. No network. */
export function formatQuote(line: LineRef, transcript: Transcript): string {
  const date = transcript.meeting.start ? `, ${transcript.meeting.start.slice(0, 10)}` : '';
  return `"${line.quote}" - ${line.speaker}, ${line.time} (${transcript.meeting.title}${date})`;
}

// --- The request ---------------------------------------------------------------

export interface ChatTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AskInput {
  /**
   * The transcript from prepare(): after the aliases, with the bookmarks and
   * notes in transcript.notes and transcript.tasks, and after the redaction.
   */
  transcript: Transcript;
  project: Project | null;
  /** The earlier turns of this chat, oldest first, then the new question last. */
  turns: ChatTurn[];
  model: string;
  effort: AiEffort;
  webSearch: boolean;
}

/** Lines in each document of the transcript. The documents before the last ones do not change, so they stay in the cache. */
export const CHUNK_LINES = 200;
/** During a live recording, the captions can still change these last lines. */
export const LIVE_MARGIN_LINES = 20;

export interface TranscriptDocument {
  /** One line for each content block, for all the documents. */
  blocks: string[];
  /** The segment key of each block. */
  keys: string[];
  /** The first block of each document. The citations give the document and the block in it. */
  starts: number[];
  /** How many documents, from the first, can no longer change: the cache breakpoints go on the last ones. */
  frozen: number;
}

export function transcriptDocument(transcript: Transcript): TranscriptDocument {
  const blocks: string[] = [];
  const keys: string[] = [];
  for (const segment of transcript.segments) {
    const time = segment.startMs === null ? 'before the start' : formatShort(segment.startMs);
    blocks.push(`[${time}] ${speakerName(transcript, segment.speaker)}: ${segment.text}`);
    keys.push(segmentKey(segment));
  }
  const starts: number[] = [];
  for (let start = 0; start < Math.max(blocks.length, 1); start += CHUNK_LINES) starts.push(start);
  // A recap or a file does not change. A caption recording can still grow, and its last lines can change.
  const live = transcript.capture.method === 'captions';
  const stable = live ? Math.max(0, blocks.length - LIVE_MARGIN_LINES) : blocks.length;
  const frozen = starts.filter((start) => Math.min(start + CHUNK_LINES, blocks.length) <= stable && blocks.length > 0).length;
  return { blocks, keys, starts, frozen };
}

/** The global block index of a citation: the document and the block in it. */
export function blockIndex(document: TranscriptDocument, documentIndex: number, blockInDocument: number): number {
  const start = document.starts[documentIndex];
  return start === undefined ? -1 : start + blockInDocument;
}

export function aboutMeeting(transcript: Transcript): string {
  const parts = [`Meeting: ${transcript.meeting.title}`];
  if (transcript.meeting.start) parts.push(`Started: ${transcript.meeting.start}`);
  parts.push(`Lines: ${transcript.segments.length}`);
  if (transcript.capture.method === 'captions') parts.push('Source: live captions recorded in the browser');
  // Names, roles, and attendance only: the email addresses do not help an answer.
  const people = listParticipants(transcript.participants, transcript.speakers.map((speaker) => speaker.name));
  if (transcript.participants && transcript.participants.length > 0) {
    parts.push(`Participants (${people.length}):\n${people.map((item) => `- ${participantLine({ ...item, participant: { ...item.participant, email: undefined } })}`).join('\n')}`);
  }
  return parts.join('\n');
}

export function notesText(transcript: Transcript): string {
  const parts: string[] = [];
  if (transcript.notes.length > 0) parts.push(`Notes and bookmarks:\n${transcript.notes.map((line) => `- ${line}`).join('\n')}`);
  if (transcript.tasks.length > 0) parts.push(`Action items marked by the user:\n${transcript.tasks.map((line) => `- ${line}`).join('\n')}`);
  return parts.join('\n\n');
}

/**
 * The request. Caching is a prefix match, so the order goes from the parts
 * that never change to the parts that change each time: the system prompt,
 * the project, the transcript in documents of CHUNK_LINES lines (during a
 * meeting only the last ones change), then what changes (line count,
 * participants, notes), then the chat. The cache breakpoints go on the last
 * two documents that cannot change: the newer one writes, the older one
 * reads the entry of the request before, when a document has just become full.
 */
export function buildRequest(input: AskInput): CreateParams {
  const { transcript, project, turns, model, effort, webSearch } = input;
  const document = transcriptDocument(transcript);
  const system: TextBlockParam[] = [{ type: 'text', text: SYSTEM_PROMPT }];
  if (project) {
    const context = project.context.trim();
    system.push({ type: 'text', text: `Project: ${project.name}${context ? `\nBackground from the user:\n${context}` : ''}` });
  }

  const first = turns[0];
  if (!first || first.role !== 'user' || turns[turns.length - 1]?.role !== 'user') {
    throw new Error('A chat starts and ends with a question.');
  }
  const notes = notesText(transcript);
  const intro = [aboutMeeting(transcript), notes].filter((part) => part).join('\n\n');
  const documents = document.starts.map((start, index) => {
    const lines = document.blocks.slice(start, start + CHUNK_LINES);
    const cached = index < document.frozen && index >= document.frozen - 2;
    return {
      type: 'document' as const,
      // The title stays the same as the document grows: it is part of the cached prefix.
      title: document.starts.length === 1 ? `Transcript: ${transcript.meeting.title}` : `Transcript: ${transcript.meeting.title}, from line ${start + 1}`,
      citations: { enabled: true },
      // An empty meeting still needs one block.
      source: { type: 'content' as const, content: (lines.length > 0 ? lines : ['(No lines yet.)']).map((text) => ({ type: 'text' as const, text })) },
      ...(cached ? { cache_control: { type: 'ephemeral' as const } } : {}),
    };
  });
  const messages: MessageParam[] = [
    {
      role: 'user',
      content: [...documents, { type: 'text', text: `About this meeting:\n${intro}` }, { type: 'text', text: first.text }],
    },
    ...turns.slice(1).map((turn): MessageParam => ({ role: turn.role, content: turn.text })),
  ];

  const params: CreateParams = {
    model,
    max_tokens: MAX_TOKENS,
    stream: true,
    system,
    messages,
    output_config: { effort },
  };
  if (webSearch) params.tools = [{ type: 'web_search_20260318', name: 'web_search', max_uses: MAX_WEB_SEARCHES }];
  if (FALLBACK_MODELS.includes(model)) {
    params.betas = [FALLBACK_BETA];
    params.fallbacks = 'default';
  }
  return params;
}

// --- The answer ----------------------------------------------------------------

export type Source =
  | { kind: 'line'; key: string; label: string; quote: string }
  | { kind: 'web'; url: string; title: string; quote: string };

export interface AnswerPart {
  text: string;
  /** The sources of this part of the text. */
  sources: Source[];
}

export interface Answer {
  parts: AnswerPart[];
  /** The line keys that the answer cites, in order, no repeats. */
  citedKeys: string[];
  stopReason: string | null;
  webSearches: number;
  /** Estimated cost in US dollars. Null when the price of the model is not known. */
  cost: number | null;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** The model that wrote the answer; a different one when the fallback ran. */
  model: string;
}

export function safeUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Reads the text and the citations of an answer. Line citations become line keys. */
export function readAnswer(message: Message, document: TranscriptDocument, model: string, transcript: Transcript): Answer {
  const parts: AnswerPart[] = [];
  const cited: string[] = [];
  for (const block of message.content) {
    if (block.type !== 'text') continue;
    const sources: Source[] = [];
    for (const citation of block.citations ?? []) {
      if (citation.type === 'content_block_location') {
        for (let inDocument = citation.start_block_index; inDocument < citation.end_block_index; inDocument += 1) {
          const index = blockIndex(document, citation.document_index, inDocument);
          const key = document.keys[index];
          if (!key || sources.some((source) => source.kind === 'line' && source.key === key)) continue;
          const segment = transcript.segments[index];
          const label = segment
            ? `${segment.startMs === null ? '' : `${formatShort(segment.startMs)} `}${speakerName(transcript, segment.speaker)}`
            : 'line';
          sources.push({ kind: 'line', key, label, quote: document.blocks[index] ?? citation.cited_text });
          if (!cited.includes(key)) cited.push(key);
        }
      } else if (citation.type === 'web_search_result_location') {
        const url = safeUrl(citation.url);
        if (url && !sources.some((source) => source.kind === 'web' && source.url === url)) {
          sources.push({ kind: 'web', url, title: citation.title || new URL(url).hostname, quote: citation.cited_text });
        }
      }
    }
    // Citations split one paragraph into many blocks: join the plain ones.
    const last = parts[parts.length - 1];
    if (last && last.sources.length === 0 && sources.length === 0) last.text += block.text;
    else parts.push({ text: block.text, sources });
  }

  const usage = message.usage;
  const input = usage.input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  const cacheRead = usage.cache_read_input_tokens ?? 0;
  const cacheWrite = usage.cache_creation_input_tokens ?? 0;
  // Haiku costs 5 times more for a prompt over 100K tokens.
  const scale = model === 'claude-haiku-5-5' && input + cacheRead + cacheWrite > 100_000 ? 5 : 1;
  const base = CLAUDE_PRICES[model];
  const cost = base
    ? (input * base.input + output * base.output + cacheRead * base.cacheRead + cacheWrite * base.cacheWrite) * scale / 1_000_000
    : null;
  return {
    parts,
    citedKeys: cited,
    stopReason: message.stop_reason ?? null,
    webSearches: usage.server_tool_use?.web_search_requests ?? 0,
    cost,
    inputTokens: input + cacheRead + cacheWrite,
    outputTokens: output,
    cachedTokens: cacheRead,
    model: message.model,
  };
}

/** The plain text of an answer, for the next turn and for Copy. */
export function answerText(answer: Answer): string {
  return answer.parts.map((part) => part.text).join('').trim();
}

/** A short note when an answer did not end normally. Null when it did. */
export function stopNote(stopReason: string | null): string | null {
  switch (stopReason) {
    case 'refusal':
      return 'Claude declined to answer this question.';
    case 'max_tokens':
      return 'The answer reached its length limit and stops early.';
    default:
      return null;
  }
}

/** The cost of an answer, or its tokens when the price is not known. */
export function costText(answer: Answer): string {
  return answer.cost === null ? `${(answer.inputTokens + answer.outputTokens).toLocaleString('en-US')} tokens` : formatCost(answer.cost);
}

export function formatCost(dollars: number): string {
  if (dollars < 0.01) return 'less than $0.01';
  return `about $${dollars.toFixed(2)}`;
}
