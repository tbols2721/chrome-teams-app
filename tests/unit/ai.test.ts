import { describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import {
  answerText,
  buildRequest,
  costText,
  FALLBACK_BETA,
  formatQuote,
  linePrompt,
  missedFrom,
  quickPrompt,
  readAnswer,
  stopNote,
  SYSTEM_PROMPT,
  transcriptDocument,
  type LineRef,
} from '../../src/core/ai';
import { entriesOf, projectForSave, sanitizeProjects, type LibraryEntry, type Project } from '../../src/core/library';
import { buildTranscript } from '../../src/core/model';
import { prepare } from '../../src/core/pipeline';
import { aiModelOf, aiOn, aiWebSearchOn, DEFAULT_POLICY, DEFAULT_SETTINGS, sanitizePolicy, sanitizeSettings } from '../../src/core/settings';
import { requestTurns, type StoredTurn } from '../../src/sidepanel/chat';

type Message = Anthropic.Beta.Messages.BetaMessage;

function meeting() {
  return buildTranscript(
    [
      { key: 'c1', index: 0, speaker: 'Ana Ruiz', timestamp: null, startMs: 0, text: 'Welcome to the review.' },
      { key: 'c2', index: 1, speaker: 'Sam Lee', timestamp: null, startMs: 65_000, text: 'Mail me at sam@example.com.' },
      { key: 'c3', index: 2, speaker: 'Ana Ruiz', timestamp: null, startMs: 125_000, text: 'Revenue grew 40 percent last year.' },
    ],
    { meeting: { title: 'Client review', start: '2026-12-16T15:00:00Z', host: 'test' }, method: 'captions', adapter: 'live-captions' },
  );
}

const PROJECT: Project = { id: 'p1', name: 'Northwind', context: 'Northwind is a retail client. KPI means key performance indicator.', createdAt: 1 };

function message(content: unknown[], usage: Partial<Message['usage']> = {}, stop: string = 'end_turn'): Message {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-opus-5-5',
    content,
    stop_reason: stop,
    stop_sequence: null,
    usage: {
      input_tokens: 1000,
      output_tokens: 200,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
      server_tool_use: null,
      ...usage,
    },
  } as unknown as Message;
}

describe('the Claude request', () => {
  it('sends the transcript as a citable document with one block for each line', () => {
    const transcript = meeting();
    const params = buildRequest({
      transcript,
      project: null,
      turns: [{ role: 'user', text: 'What was decided?' }],
      model: 'claude-opus-5-5',
      effort: 'low',
      webSearch: false,
    });
    const first = params.messages[0]!;
    expect(first.role).toBe('user');
    const content = first.content as unknown as Array<Record<string, unknown>>;
    const document = content[0] as { type: string; citations: unknown; cache_control: unknown; source: { type: string; content: Array<{ text: string }> } };
    expect(document.type).toBe('document');
    expect(document.citations).toEqual({ enabled: true });
    // A short live recording: every line can still change, so nothing is cached yet.
    expect(document.cache_control).toBeUndefined();
    expect(document.source.type).toBe('content');
    expect(document.source.content.map((block) => block.text)).toEqual([
      '[0:00] Ana Ruiz: Welcome to the review.',
      '[1:05] Sam Lee: Mail me at sam@example.com.',
      '[2:05] Ana Ruiz: Revenue grew 40 percent last year.',
    ]);
    expect((content[1] as { text: string }).text).toMatch(/^About this meeting:\nMeeting: Client review\n/);
    expect(content[2]).toEqual({ type: 'text', text: 'What was decided?' });
    expect(params.system).toEqual([{ type: 'text', text: SYSTEM_PROMPT }]);
    expect(params.output_config).toEqual({ effort: 'low' });
    expect(params.tools).toBeUndefined();
    expect(params.stream).toBe(true);
  });

  it('sends the redacted text, the aliases, and the notes of prepare()', () => {
    const settings = sanitizeSettings({ redactEmail: true, aliases: { 'Sam Lee': 'Sam (client)' } });
    const prepared = prepare(meeting(), settings, DEFAULT_POLICY, undefined, {
      marks: { c3: 'action' },
      notes: [{ id: 'n1', atMs: 70_000, text: 'Ask for the slides.' }],
    });
    const params = buildRequest({
      transcript: prepared.transcript,
      project: null,
      turns: [{ role: 'user', text: 'Summarize.' }],
      model: 'claude-opus-5-5',
      effort: 'low',
      webSearch: false,
    });
    const text = JSON.stringify(params);
    expect(text).not.toContain('sam@example.com');
    expect(text).toContain('Sam (client)');
    expect(text).toContain('Ask for the slides.');
    expect(text).toContain('Action items marked by the user');
  });

  it('adds the project, web search, and the fallback for Opus', () => {
    const params = buildRequest({
      transcript: meeting(),
      project: PROJECT,
      turns: [
        { role: 'user', text: 'First?' },
        { role: 'assistant', text: 'An answer.' },
        { role: 'user', text: 'Second?' },
      ],
      model: 'claude-opus-5-5',
      effort: 'medium',
      webSearch: true,
    });
    expect(params.system).toHaveLength(2);
    expect(JSON.stringify(params.system)).toContain('Northwind is a retail client.');
    expect(params.tools).toEqual([{ type: 'web_search_20260318', name: 'web_search', max_uses: 5 }]);
    expect(params.betas).toEqual([FALLBACK_BETA]);
    expect(params.fallbacks).toBe('default');
    expect(params.messages.map((item) => item.role)).toEqual(['user', 'assistant', 'user']);
    expect(params.messages[2]!.content).toBe('Second?');
  });

  it('sends no fallback for Haiku, which has none', () => {
    const params = buildRequest({
      transcript: meeting(),
      project: null,
      turns: [{ role: 'user', text: 'Hi' }],
      model: 'claude-haiku-5-5',
      effort: 'low',
      webSearch: false,
    });
    expect(params.fallbacks).toBeUndefined();
    expect(params.betas).toBeUndefined();
  });

  it('sends a placeholder block for a meeting with no lines', () => {
    const empty = buildTranscript([], { meeting: { title: 'Empty', host: 'test' }, method: 'captions', adapter: 'live-captions' });
    const params = buildRequest({ transcript: empty, project: null, turns: [{ role: 'user', text: 'Hi' }], model: 'claude-opus-5-5', effort: 'low', webSearch: false });
    expect(JSON.stringify(params.messages[0])).toContain('(No lines yet.)');
  });

  it('refuses a chat that does not start and end with a question', () => {
    const input = { transcript: meeting(), project: null, model: 'claude-opus-5-5' as const, effort: 'low' as const, webSearch: false };
    expect(() => buildRequest({ ...input, turns: [] })).toThrow();
    expect(() => buildRequest({ ...input, turns: [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }] })).toThrow();
  });
});

describe('the cache of a long meeting', () => {
  function long(lines: number, method: 'captions' | 'dom' = 'captions') {
    const rows = Array.from({ length: lines }, (_, index) => ({
      key: `k${index}`,
      index,
      speaker: index % 2 ? 'Sam Lee' : 'Ana Ruiz',
      timestamp: null,
      startMs: index * 5000,
      text: `Invented line ${index + 1}.`,
    }));
    return buildTranscript(rows, { meeting: { title: 'Long review', start: '2026-12-16T15:00:00Z', host: 'test' }, method, adapter: 'test' });
  }
  const ask = (transcript: ReturnType<typeof long>) =>
    buildRequest({ transcript, project: PROJECT, turns: [{ role: 'user', text: 'What changed?' }], model: 'claude-opus-5-5', effort: 'low', webSearch: false });
  type Block = { type: string; title?: string; cache_control?: unknown; source?: { content: Array<{ text: string }> } };
  const blocks = (params: ReturnType<typeof ask>) => params.messages[0]!.content as unknown as Block[];
  /** The request up to and with the last cache breakpoint, as the API sees the prefix. */
  function cachedPrefix(params: ReturnType<typeof ask>): string {
    const content = blocks(params);
    let last = -1;
    content.forEach((block, index) => {
      if (block.cache_control) last = index;
    });
    return JSON.stringify([params.system, params.tools ?? null, params.model, content.slice(0, last + 1).map(unmarked)]);
  }
  /** The markers are not part of the cached content: a request may move them and still read the entry. */
  const unmarked = ({ cache_control: _marker, ...block }: Block) => block;

  it('splits the transcript into documents, and caches the last two that cannot change', () => {
    const params = ask(long(650));
    const documents = blocks(params).filter((block) => block.type === 'document');
    expect(documents.map((document) => document.source!.content.length)).toEqual([200, 200, 200, 50]);
    // 630 lines cannot change: documents 1 to 3 are full and older than the last 20 lines.
    expect(documents.map((document) => Boolean(document.cache_control))).toEqual([false, true, true, false]);
    expect(documents[1]!.title).toBe('Transcript: Long review, from line 201');
  });

  it('keeps the cached prefix byte for byte when the meeting grows, and puts the line count after it', () => {
    const before = ask(long(650));
    const after = ask(long(655));
    expect(cachedPrefix(after)).toBe(cachedPrefix(before));
    expect(cachedPrefix(before)).not.toContain('Lines: 650');
    expect(JSON.stringify(before.messages)).toContain('Lines: 650');
  });

  it('reads the entry of the request before when a document has just become full', () => {
    // At 619 lines, line 600 is one of the last 20, so document 3 (lines 401-600) can still change. At 620 it cannot.
    const earlier = blocks(ask(long(619)));
    const later = blocks(ask(long(620)));
    const marked = (content: Block[]) => content.flatMap((block, index) => (block.cache_control ? [index] : []));
    expect(marked(earlier)).toEqual([0, 1]);
    expect(marked(later)).toEqual([1, 2]);
    // The older breakpoint of the later request is the newer one of the earlier request: the same bytes up to it.
    expect(JSON.stringify(later.slice(0, 2).map(unmarked))).toBe(JSON.stringify(earlier.slice(0, 2).map(unmarked)));
  });

  it('caches all of a recap, which does not change', () => {
    const documents = blocks(ask(long(450, 'dom'))).filter((block) => block.type === 'document');
    expect(documents.map((document) => Boolean(document.cache_control))).toEqual([false, true, true]);
  });

  it('maps a citation in a later document to its line', () => {
    const transcript = long(450, 'dom');
    const answer = readAnswer(
      message([
        {
          type: 'text',
          text: 'It changed.',
          citations: [{ type: 'content_block_location', cited_text: 'x', document_index: 2, document_title: null, start_block_index: 4, end_block_index: 5, file_id: null }],
        },
      ]),
      transcriptDocument(transcript),
      'claude-opus-5-5',
      transcript,
    );
    expect(answer.citedKeys).toEqual(['k404']);
    expect(answer.parts[0]!.sources[0]).toMatchObject({ kind: 'line', quote: '[33:40] Ana Ruiz: Invented line 405.' });
  });
});

describe('the answer', () => {
  it('turns a cited block range into the keys of the lines', () => {
    const transcript = meeting();
    const document = transcriptDocument(transcript);
    const answer = readAnswer(
      message([
        { type: 'text', text: 'Ana said that ', citations: null },
        {
          type: 'text',
          text: 'revenue grew 40 percent',
          citations: [
            { type: 'content_block_location', cited_text: 'x', document_index: 0, document_title: null, start_block_index: 1, end_block_index: 3, file_id: null },
          ],
        },
        { type: 'text', text: '.', citations: null },
      ]),
      document,
      'claude-opus-5-5',
      transcript,
    );
    expect(answer.parts).toHaveLength(3);
    expect(answer.parts[1]!.sources.map((source) => (source.kind === 'line' ? source.key : null))).toEqual(['c2', 'c3']);
    expect(answer.parts[1]!.sources[0]).toMatchObject({ kind: 'line', label: '1:05 Sam Lee' });
    expect(answer.citedKeys).toEqual(['c2', 'c3']);
    expect(answerText(answer)).toBe('Ana said that revenue grew 40 percent.');
  });

  it('joins plain text blocks and keeps web sources with safe links only', () => {
    const transcript = meeting();
    const answer = readAnswer(
      message(
        [
          { type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'x' } },
          { type: 'text', text: 'The claim ', citations: null },
          { type: 'text', text: 'is close. ', citations: null },
          {
            type: 'text',
            text: 'Reports say 38 percent.',
            citations: [
              { type: 'web_search_result_location', cited_text: '38%', encrypted_index: 'e', title: 'Annual report', url: 'https://example.com/report' },
              { type: 'web_search_result_location', cited_text: 'bad', encrypted_index: 'e', title: 'Bad', url: 'javascript:alert(1)' },
            ],
          },
        ],
        { server_tool_use: { web_search_requests: 2, web_fetch_requests: 0 } as never },
      ),
      transcriptDocument(transcript),
      'claude-opus-5-5',
      transcript,
    );
    expect(answer.parts[0]!.text).toBe('The claim is close. ');
    expect(answer.parts[1]!.sources).toEqual([{ kind: 'web', url: 'https://example.com/report', title: 'Annual report', quote: '38%' }]);
    expect(answer.webSearches).toBe(2);
  });

  it('estimates the cost from the usage', () => {
    const transcript = meeting();
    const usage = { input_tokens: 1_000_000, output_tokens: 100_000, cache_read_input_tokens: 1_000_000 };
    const opus = readAnswer(message([], usage), transcriptDocument(transcript), 'claude-opus-5-5', transcript);
    expect(opus.cost).toBeCloseTo(4 + 2 + 0.2);
    expect(opus.inputTokens).toBe(2_000_000);
    expect(opus.cachedTokens).toBe(1_000_000);
    // Haiku costs more for a prompt over 100K tokens.
    const haiku = readAnswer(message([], { input_tokens: 200_000, output_tokens: 0 }), transcriptDocument(transcript), 'claude-haiku-5-5', transcript);
    expect(haiku.cost).toBeCloseTo(0.1);
    // A model with no built-in price (a new one from the model list) shows its tokens.
    const unknown = readAnswer(message([]), transcriptDocument(transcript), 'claude-opus-9', transcript);
    expect(unknown.cost).toBeNull();
    expect(costText(unknown)).toBe('1,200 tokens');
  });

  it('explains a refusal and a cut answer', () => {
    expect(stopNote('refusal')).toContain('declined');
    expect(stopNote('max_tokens')).toContain('limit');
    expect(stopNote('end_turn')).toBeNull();
  });
});

describe('questions', () => {
  const line: LineRef = { key: 'c3', quote: 'Revenue grew 40 percent last year.', speaker: 'Ana Ruiz', time: '3:02:05 PM' };

  it('builds the line questions with the quote, the speaker, and the time', () => {
    expect(linePrompt('explain', line)).toContain('"Revenue grew 40 percent last year." (Ana Ruiz, 3:02:05 PM)');
    expect(linePrompt('verify', line)).toMatch(/Accurate, Inaccurate, Partly accurate, or Unclear/);
    expect(linePrompt('cite', line)).toMatch(/sources/);
    expect(linePrompt('research', line)).toMatch(/Research/);
    expect(linePrompt('ask', line)).toMatch(/: $/);
  });

  it('formats a quote for a document with no network', () => {
    expect(formatQuote(line, meeting())).toBe('"Revenue grew 40 percent last year." - Ana Ruiz, 3:02:05 PM (Client review, 2026-12-16)');
  });

  it('asks about the last ten minutes for "What did I miss?"', () => {
    const transcript = meeting();
    const start = Date.parse('2026-12-16T15:00:00Z');
    // Fifteen minutes in: the last ten minutes start at 5:00, capped to the last line plus a minute.
    expect(missedFrom(transcript, start + 15 * 60_000)).toBe(0);
    const long = buildTranscript(
      Array.from({ length: 30 }, (_, index) => ({ key: `c${index}`, index, speaker: 'A', timestamp: null, startMs: index * 60_000, text: `Line ${index}` })),
      { meeting: { title: 'Long', start: '2026-12-16T15:00:00Z', host: 'test' }, method: 'captions', adapter: 'live-captions' },
    );
    expect(missedFrom(long, start + 29 * 60_000 + 30_000)).toBe(19 * 60_000 + 30_000);
    expect(quickPrompt('missed', long, start + 29 * 60_000 + 30_000)).toContain('from 19:30');
    expect(quickPrompt('summary', long)).toMatch(/Summarize/);
  });
});

describe('chat history', () => {
  const answer = (text: string): StoredTurn => ({
    role: 'assistant',
    at: 0,
    answer: { parts: [{ text, sources: [] }], citedKeys: [], stopReason: 'end_turn', webSearches: 0, cost: 0, inputTokens: 0, outputTokens: 0, cachedTokens: 0, model: 'm' },
  });
  const question = (text: string): StoredTurn => ({ role: 'user', text, label: text, at: 0 });

  it('sends the whole chat when it is short', () => {
    expect(requestTurns([question('a'), answer('b')], 'c').map((turn) => turn.text)).toEqual(['a', 'b', 'c']);
  });

  it('keeps the first exchange and the newest turns of a long chat, in turn order', () => {
    const stored: StoredTurn[] = [];
    for (let index = 0; index < 20; index += 1) stored.push(question(`q${index}`), answer(`a${index}`));
    const turns = requestTurns(stored, 'new');
    expect(turns[0]!.text).toBe('q0');
    expect(turns[1]!.text).toBe('a0');
    expect(turns[turns.length - 1]!.text).toBe('new');
    for (let index = 0; index < turns.length; index += 1) expect(turns[index]!.role).toBe(index % 2 === 0 ? 'user' : 'assistant');
    expect(turns.length).toBeLessThanOrEqual(14);
  });
});

describe('projects', () => {
  const entry = (id: string, projectId?: string | null): LibraryEntry => ({
    id,
    title: id,
    start: null,
    savedAt: 0,
    lines: 1,
    speakers: 1,
    durationSec: null,
    method: 'captions',
    ended: true,
    ...(projectId !== undefined ? { projectId } : {}),
  });

  it('checks the stored projects', () => {
    expect(sanitizeProjects('x')).toEqual([]);
    const projects = sanitizeProjects([
      { id: 'b', name: ' Zeta ', context: 'c' },
      { id: 'a', name: 'Alpha' },
      { id: 'a', name: 'Duplicate' },
      { id: 'c', name: '' },
      null,
    ]);
    expect(projects.map((project) => project.name)).toEqual(['Alpha', 'Zeta']);
    expect(projects[0]!.context).toBe('');
  });

  it('puts a new meeting in the active project, and keeps the project of a saved one', () => {
    const projects = [PROJECT];
    expect(projectForSave(undefined, 'p1', projects)).toBe('p1');
    expect(projectForSave(undefined, 'deleted', projects)).toBeNull();
    expect(projectForSave(undefined, '', projects)).toBeNull();
    // The user moved the meeting: a later autosave keeps it there.
    expect(projectForSave(entry('m', null), 'p1', projects)).toBeNull();
    expect(projectForSave(entry('m', 'p2'), 'p1', projects)).toBe('p2');
  });

  it('filters the meetings of a project', () => {
    const entries = [entry('a', 'p1'), entry('b', null), entry('c'), entry('d', 'p2')];
    expect(entriesOf(entries, 'all').map((item) => item.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(entriesOf(entries, 'none').map((item) => item.id)).toEqual(['b', 'c']);
    expect(entriesOf(entries, 'p1').map((item) => item.id)).toEqual(['a']);
  });
});

describe('Ask AI settings', () => {
  it('is off until the user turns it on, and the policy wins', () => {
    expect(DEFAULT_SETTINGS.aiEnabled).toBe(false);
    expect(aiOn(DEFAULT_SETTINGS, DEFAULT_POLICY)).toBe(false);
    const on = sanitizeSettings({ aiEnabled: true });
    expect(aiOn(on, DEFAULT_POLICY)).toBe(true);
    expect(aiWebSearchOn(on, DEFAULT_POLICY)).toBe(true);
    expect(aiOn(on, sanitizePolicy({ aiDisabled: true }))).toBe(false);
    expect(aiOn(on, sanitizePolicy({ exportDisabled: true }))).toBe(false);
    expect(aiWebSearchOn(on, sanitizePolicy({ aiWebSearchDisabled: true }))).toBe(false);
  });

  it('keeps valid models and known efforts', () => {
    const settings = sanitizeSettings({ aiModel: 'gpt-x', aiEffort: 'max', activeProjectId: 42 });
    expect(settings.aiModel).toBe('claude-opus-5-5');
    expect(settings.aiEffort).toBe('low');
    expect(settings.activeProjectId).toBe('');
    expect(sanitizeSettings({ aiModel: 'claude-haiku-5-5' }).aiModel).toBe('claude-haiku-5-5');
    // A model that a later model list brings is kept.
    expect(sanitizeSettings({ aiModel: 'claude-opus-6' }).aiModel).toBe('claude-opus-6');
    expect(sanitizeSettings({ openaiModel: 'gpt-7-sol' }).openaiModel).toBe('gpt-7-sol');
    expect(sanitizeSettings({ openaiModel: 'GPT <b>' }).openaiModel).toBe('gpt-6.2-sol');
  });

  it('selects the provider, and the policy can permit only some providers', () => {
    expect(DEFAULT_SETTINGS.aiProvider).toBe('anthropic');
    expect(sanitizeSettings({ aiProvider: 'other' }).aiProvider).toBe('anthropic');
    const openai = sanitizeSettings({ aiEnabled: true, aiProvider: 'openai' });
    expect(aiModelOf(openai)).toBe('gpt-6.2-sol');
    expect(aiModelOf(sanitizeSettings({}))).toBe('claude-opus-5-5');
    const onlyClaude = sanitizePolicy({ aiProviders: ['anthropic', 'other'] });
    expect(onlyClaude.aiProviders).toEqual(['anthropic']);
    expect(aiOn(openai, onlyClaude)).toBe(false);
    expect(aiOn(openai, DEFAULT_POLICY)).toBe(true);
    expect(sanitizePolicy({ aiProviders: 'openai' }).aiProviders).toEqual([]);
  });
});
