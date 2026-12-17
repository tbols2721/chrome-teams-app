import { describe, expect, it } from 'vitest';
import type OpenAI from 'openai';
import { transcriptDocument } from '../../src/core/ai';
import { buildOpenAIRequest, citedLines, numberedTranscript, OPENAI_INSTRUCTIONS, readOpenAIAnswer, takesReasoning } from '../../src/core/ai-openai';
import type { Project } from '../../src/core/library';
import { buildTranscript } from '../../src/core/model';
import { prepare } from '../../src/core/pipeline';
import { DEFAULT_POLICY, sanitizeSettings } from '../../src/core/settings';

type Response = OpenAI.Responses.Response;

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

const PROJECT: Project = { id: 'p1', name: 'Northwind', context: 'Northwind is a retail client.', createdAt: 1 };

function input(overrides: Partial<Parameters<typeof buildOpenAIRequest>[0]> = {}) {
  return {
    transcript: meeting(),
    project: null,
    turns: [{ role: 'user' as const, text: 'Summarize the meeting.' }],
    model: 'gpt-6.2-sol',
    effort: 'low' as const,
    webSearch: false,
    ...overrides,
  };
}

function response(text: string, annotations: unknown[] = [], extra: Partial<Response> = {}, output: unknown[] = []): Response {
  return {
    id: 'resp_1',
    object: 'response',
    model: 'gpt-6.2-sol',
    status: 'completed',
    output: [...output, { type: 'message', id: 'msg_1', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations }] }],
    usage: { input_tokens: 1500, output_tokens: 300, total_tokens: 1800, input_tokens_details: { cached_tokens: 1024 }, output_tokens_details: { reasoning_tokens: 0 } },
    ...extra,
  } as unknown as Response;
}

describe('the OpenAI request', () => {
  it('numbers the lines and puts the transcript before the question', () => {
    const transcript = meeting();
    expect(numberedTranscript(transcript).split('\n')[0]).toMatch(/^\[L1\] .*Ana Ruiz.*Welcome to the review\./);
    const request = buildOpenAIRequest(input());
    expect(request.model).toBe('gpt-6.2-sol');
    expect(request.instructions).toBe(OPENAI_INSTRUCTIONS);
    expect(request.store).toBe(false);
    expect(request.reasoning).toEqual({ effort: 'low' });
    expect(request.tools).toBeUndefined();
    const first = (request.input as Array<{ role: string; content: Array<{ type: string; text: string }> }>)[0]!;
    expect(first.role).toBe('user');
    expect(first.content[0]!.text).toContain('[L3]');
    expect(first.content[0]!.text).toContain('Client review');
    expect(first.content[1]!.text).toMatch(/^About this meeting:\n/);
    expect(first.content[2]!.text).toBe('Summarize the meeting.');
  });

  it('keeps the start of the request the same when a line is added, for the cache', () => {
    const before = buildOpenAIRequest(input());
    const grown = meeting();
    grown.segments.push({ ...grown.segments[2]!, i: 3, key: 'c4', text: 'One more invented line.' });
    const after = buildOpenAIRequest(input({ transcript: grown }));
    const text = (request: typeof before) => (request.input as Array<{ content: Array<{ text: string }> }>)[0]!.content[0]!.text;
    // The transcript text only grows at its end; the line count is not in it.
    expect(text(after).startsWith(text(before))).toBe(true);
    expect(text(before)).not.toContain('Lines:');
    expect(after.instructions).toBe(before.instructions);
  });

  it('sends the redacted text of prepare()', () => {
    const settings = sanitizeSettings({ redactEmail: true });
    const prepared = prepare(meeting(), settings, DEFAULT_POLICY, { query: '', speakers: [] } as never);
    const request = buildOpenAIRequest(input({ transcript: prepared.transcript }));
    expect(JSON.stringify(request)).not.toContain('sam@example.com');
  });

  it('adds the project, web search, and the later turns', () => {
    const request = buildOpenAIRequest(
      input({
        project: PROJECT,
        webSearch: true,
        turns: [
          { role: 'user', text: 'Who spoke?' },
          { role: 'assistant', text: 'Ana and Sam.' },
          { role: 'user', text: 'Check the revenue.' },
        ],
      }),
    );
    expect(request.instructions).toContain('Project: Northwind');
    expect(request.instructions).toContain('retail client');
    expect(request.tools).toEqual([{ type: 'web_search' }]);
    expect(request.max_tool_calls).toBe(5);
    const items = request.input as Array<{ role: string; content: unknown }>;
    expect(items.map((item) => item.role)).toEqual(['user', 'assistant', 'user']);
    expect(items[2]!.content).toBe('Check the revenue.');
  });

  it('sends an effort only to reasoning models', () => {
    expect(takesReasoning('gpt-6-luna')).toBe(true);
    expect(takesReasoning('o4-mini')).toBe(true);
    expect(takesReasoning('gpt-4.1')).toBe(false);
    expect(buildOpenAIRequest(input({ model: 'gpt-4.1' })).reasoning).toBeUndefined();
  });

  it('refuses a chat that does not start and end with a question', () => {
    expect(() => buildOpenAIRequest(input({ turns: [] }))).toThrow();
    expect(() => buildOpenAIRequest(input({ turns: [{ role: 'user', text: 'a' }, { role: 'assistant', text: 'b' }] }))).toThrow();
  });
});

describe('the OpenAI answer', () => {
  it('reads the line numbers of a citation', () => {
    expect(citedLines('L2', 3)).toEqual([2]);
    expect(citedLines('L1-L3', 3)).toEqual([1, 2, 3]);
    expect(citedLines('L1-3', 3)).toEqual([1, 2, 3]);
    expect(citedLines('L3, L1', 3)).toEqual([3, 1]);
    expect(citedLines('L9', 3)).toEqual([]);
    expect(citedLines('L1-L500', 500)).toHaveLength(10);
    expect(citedLines('see L1', 3)).toEqual([]);
  });

  it('turns line citations into line sources', () => {
    const transcript = meeting();
    const answer = readOpenAIAnswer(
      response('Ana opened the review [L1]. Revenue grew 40 percent [L3]. Sam shared an address [L2-L2].'),
      transcriptDocument(transcript),
      transcript,
    );
    expect(answer.parts.map((part) => part.text)).toEqual(['Ana opened the review', '. Revenue grew 40 percent', '. Sam shared an address', '.']);
    expect(answer.parts[0]!.sources).toEqual([{ kind: 'line', key: 'c1', label: '0:00 Ana Ruiz', quote: transcriptDocument(transcript).blocks[0] }]);
    expect(answer.citedKeys).toEqual(['c1', 'c3', 'c2']);
    expect(answer.cost).toBeNull();
    expect(answer.inputTokens).toBe(1500);
    expect(answer.cachedTokens).toBe(1024);
    expect(answer.model).toBe('gpt-6.2-sol');
    expect(answer.stopReason).toBe('completed');
  });

  it('keeps unknown line numbers as text', () => {
    const transcript = meeting();
    const answer = readOpenAIAnswer(response('See [L7] and [note].'), transcriptDocument(transcript), transcript);
    expect(answer.parts).toEqual([{ text: 'See [L7] and [note].', sources: [] }]);
  });

  it('turns url_citation annotations into web sources with safe links only', () => {
    const transcript = meeting();
    const text = 'The market grew 3 percent ([example.org](https://example.org/a)). Bad link here.';
    const linkStart = text.indexOf('([');
    const linkEnd = text.indexOf(').') + 1;
    const bad = text.indexOf('Bad link');
    const answer = readOpenAIAnswer(
      response(text, [
        { type: 'url_citation', start_index: linkStart, end_index: linkEnd, url: 'https://example.org/a', title: 'Example report' },
        { type: 'url_citation', start_index: bad, end_index: bad + 8, url: 'javascript:alert(1)', title: 'Bad' },
      ], {}, [{ type: 'web_search_call', id: 'ws_1', status: 'completed' }]),
      transcriptDocument(transcript),
      transcript,
    );
    expect(answer.parts[0]).toEqual({
      text: 'The market grew 3 percent ',
      sources: [{ kind: 'web', url: 'https://example.org/a', title: 'Example report', quote: '' }],
    });
    expect(answer.parts.map((part) => part.text).join('')).toBe('The market grew 3 percent . Bad link here.');
    expect(answer.webSearches).toBe(1);
  });

  it('removes invisible characters, and explains a refusal and a cut answer', () => {
    const transcript = meeting();
    const document = transcriptDocument(transcript);
    expect(readOpenAIAnswer(response('Hi\uE200 there\u200B.'), document, transcript).parts[0]!.text).toBe('Hi there.');
    const cut = readOpenAIAnswer(response('Part', [], { status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } } as never), document, transcript);
    expect(cut.stopReason).toBe('max_tokens');
    const refused = {
      ...response(''),
      output: [{ type: 'message', id: 'm', role: 'assistant', status: 'completed', content: [{ type: 'refusal', refusal: 'I cannot help with that.' }] }],
    } as unknown as Response;
    expect(readOpenAIAnswer(refused, document, transcript).stopReason).toBe('refusal');
  });
});
