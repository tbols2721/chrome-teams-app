// Ask AI with OpenAI (ChatGPT models, Responses API). Pure functions, so the
// tests check them with no network and no key.
//
// OpenAI has no document citations, so each line goes with its number ("[L12]")
// and the model cites lines with those numbers. readOpenAIAnswer turns the
// numbers into line sources, and the url_citation annotations of web search
// into web sources: the same Answer as the Claude path.

import type OpenAI from 'openai';
import { aboutMeeting, BASE_PROMPT, notesText, safeUrl, transcriptDocument, type Answer, type AnswerPart, type AskInput, type Source, type TranscriptDocument } from './ai';
import { speakerName, type Transcript } from './model';
import { formatShort } from './time';

type CreateParams = Omit<OpenAI.Responses.ResponseCreateParamsNonStreaming, 'stream'>;
type Response = OpenAI.Responses.Response;
type InputItem = OpenAI.Responses.ResponseInputItem;

export const OPENAI_MAX_OUTPUT_TOKENS = 32_000;
export const OPENAI_MAX_WEB_SEARCHES = 5;
/** The most lines that one citation range adds. */
const MAX_RANGE = 10;

export const OPENAI_INSTRUCTIONS = [
  BASE_PROMPT[0],
  'The meeting transcript is in the first user message. Each line starts with its line number in square brackets, for example [L12], then its time, its speaker, and what was said.',
  'Base every statement about the meeting on the transcript. After each statement, cite the lines that support it with their line numbers in square brackets: [L12], or [L12-L14] for a range, or [L3, L7]. Use only line numbers that are in the transcript.',
  ...BASE_PROMPT.slice(1),
].join('\n');

/** Reasoning models take an effort; older models refuse the parameter. */
export function takesReasoning(model: string): boolean {
  return /^(gpt-([5-9]|\d{2})|o\d)/.test(model);
}

export function numberedTranscript(transcript: Transcript, document: TranscriptDocument = transcriptDocument(transcript)): string {
  const lines = document.blocks.map((block, index) => `[L${index + 1}] ${block}`);
  return lines.length > 0 ? lines.join('\n') : '(No lines yet.)';
}

/**
 * The request. The order keeps the automatic prompt cache (a prefix match):
 * the fixed instructions, then the transcript (it only grows during a
 * meeting), then what changes (line count, participants, notes), then the
 * chat. store: false, so OpenAI does not keep the conversation for later
 * retrieval.
 */
export function buildOpenAIRequest(input: AskInput): CreateParams {
  const { transcript, project, turns, model, effort, webSearch } = input;
  const first = turns[0];
  if (!first || first.role !== 'user' || turns[turns.length - 1]?.role !== 'user') {
    throw new Error('A chat starts and ends with a question.');
  }
  let instructions = OPENAI_INSTRUCTIONS;
  if (project) {
    const context = project.context.trim();
    instructions += `\n\nProject: ${project.name}${context ? `\nBackground from the user:\n${context}` : ''}`;
  }
  // The transcript first: it only grows at the end, so the cache keeps its start. The line count,
  // participants, and notes change, so they come after it.
  const intro = [aboutMeeting(transcript), notesText(transcript)].filter((part) => part).join('\n\n');
  const input_: InputItem[] = [
    {
      role: 'user',
      content: [
        { type: 'input_text', text: `Transcript of ${transcript.meeting.title}:\n${numberedTranscript(transcript)}` },
        { type: 'input_text', text: `About this meeting:\n${intro}` },
        { type: 'input_text', text: first.text },
      ],
    },
    ...turns.slice(1).map((turn): InputItem => ({ role: turn.role, content: turn.text })),
  ];
  const params: CreateParams = {
    model,
    instructions,
    input: input_,
    store: false,
    max_output_tokens: OPENAI_MAX_OUTPUT_TOKENS,
  };
  if (takesReasoning(model)) params.reasoning = { effort };
  if (webSearch) {
    params.tools = [{ type: 'web_search' }];
    params.max_tool_calls = OPENAI_MAX_WEB_SEARCHES;
  }
  return params;
}

// --- The answer ------------------------------------------------------------------

/** Characters that some models leave in the text around citations: private use and zero width. */
const INVISIBLE = /[\uE000-\uF8FF\u200B-\u200D\u2060\uFEFF]/g;

export function cleanText(text: string): string {
  return text.replace(INVISIBLE, '');
}

/** The line numbers of a citation such as "L12", "L12-L14", "L3, L7". */
export function citedLines(body: string, lineCount: number): number[] {
  const numbers: number[] = [];
  for (const piece of body.split(',')) {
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

const LINE_CITATION = /\s?\[(L\d+(?:\s*[-\u2013,]\s*L?\d+)*)\]/g;

interface Piece {
  text: string;
  sources: Source[];
}

/** Splits text at its line citations: each citation goes to the text before it. */
function splitLineCitations(text: string, document: TranscriptDocument, transcript: Transcript, cited: string[]): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  for (const match of text.matchAll(LINE_CITATION)) {
    const lines = citedLines(match[1] ?? '', document.keys.length);
    if (lines.length === 0) continue;
    const sources: Source[] = lines.map((line) => {
      const index = line - 1;
      const key = document.keys[index]!;
      const segment = transcript.segments[index];
      const label = segment ? `${segment.startMs === null ? '' : `${formatShort(segment.startMs)} `}${speakerName(transcript, segment.speaker)}` : `line ${line}`;
      if (!cited.includes(key)) cited.push(key);
      return { kind: 'line', key, label, quote: document.blocks[index] ?? '' };
    });
    pieces.push({ text: text.slice(from, match.index), sources });
    from = match.index + match[0].length;
  }
  pieces.push({ text: text.slice(from), sources: [] });
  return pieces;
}

/** A url_citation span that is only a link, such as "([site](url))": the source button replaces it. */
const LINK_ONLY = /^\s*\(?\s*\[[^\]]*\]\([^)]*\)\s*\)?\s*$/;

export function readOpenAIAnswer(response: Response, document: TranscriptDocument, transcript: Transcript): Answer {
  const parts: AnswerPart[] = [];
  const cited: string[] = [];
  let refused = false;
  const push = (piece: Piece): void => {
    const text = cleanText(piece.text);
    const last = parts[parts.length - 1];
    if (last && last.sources.length === 0) last.text += text;
    else parts.push({ text, sources: [] });
    if (piece.sources.length > 0) {
      const target = parts[parts.length - 1]!;
      for (const source of piece.sources) {
        const same = target.sources.some((item) =>
          item.kind === 'line' && source.kind === 'line' ? item.key === source.key : item.kind === 'web' && source.kind === 'web' && item.url === source.url,
        );
        if (!same) target.sources.push(source);
      }
    }
  };

  for (const item of response.output ?? []) {
    if (item.type !== 'message') continue;
    for (const content of item.content) {
      if (content.type === 'refusal') {
        refused = true;
        push({ text: content.refusal, sources: [] });
        continue;
      }
      if (content.type !== 'output_text') continue;
      const text = content.text;
      // Web citations first, by their place in the original text.
      const web = (content.annotations ?? [])
        .filter((annotation): annotation is Extract<typeof annotation, { type: 'url_citation' }> => annotation.type === 'url_citation')
        .sort((a, b) => a.end_index - b.end_index);
      let from = 0;
      for (const annotation of web) {
        const url = safeUrl(annotation.url);
        if (!url || annotation.end_index < from) continue;
        const span = text.slice(annotation.start_index, annotation.end_index);
        const linkOnly = LINK_ONLY.test(span) && annotation.start_index >= from;
        const end = linkOnly ? annotation.start_index : annotation.end_index;
        for (const piece of splitLineCitations(text.slice(from, end), document, transcript, cited)) push(piece);
        push({ text: '', sources: [{ kind: 'web', url, title: annotation.title || new URL(url).hostname, quote: linkOnly ? '' : span }] });
        from = annotation.end_index;
      }
      for (const piece of splitLineCitations(text.slice(from), document, transcript, cited)) push(piece);
    }
  }

  const usage = response.usage;
  const input = usage?.input_tokens ?? 0;
  const output = usage?.output_tokens ?? 0;
  const incomplete = response.status === 'incomplete' && response.incomplete_details?.reason === 'max_output_tokens';
  return {
    parts: parts.filter((part) => part.text.length > 0 || part.sources.length > 0),
    citedKeys: cited,
    stopReason: refused ? 'refusal' : incomplete ? 'max_tokens' : (response.status ?? null),
    webSearches: (response.output ?? []).filter((item) => item.type === 'web_search_call').length,
    // OpenAI prices are not built in: the answer shows its tokens.
    cost: null,
    inputTokens: input,
    outputTokens: output,
    cachedTokens: usage?.input_tokens_details?.cached_tokens ?? 0,
    model: response.model,
  };
}
