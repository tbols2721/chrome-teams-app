import { describe, expect, it } from 'vitest';
import { cleanModelList, keepModel, modelName } from '../../src/core/model-filter';
import { builtInModels, modelChoices, modelLabel, PROVIDERS } from '../../src/core/models';

describe('model lists', () => {
  it('keeps the models that answer questions', () => {
    expect(keepModel('openai', 'gpt-6.2-sol')).toBe(true);
    expect(keepModel('openai', 'o4-mini')).toBe(true);
    for (const id of ['gpt-6-audio', 'gpt-realtime', 'text-embedding-3-large', 'dall-e-3', 'gpt-4o', 'gpt-6.2-sol-2026-10-01', 'tts-1', 'whisper-1', 'gpt-6-image']) {
      expect(keepModel('openai', id), id).toBe(false);
    }
    expect(keepModel('anthropic', 'claude-opus-5-5')).toBe(true);
    expect(keepModel('anthropic', 'claude-haiku-4-5-20251001')).toBe(false);
    expect(keepModel('anthropic', 'claude-3-haiku')).toBe(false);
    expect(keepModel('anthropic', 'claude-mythos-5-2')).toBe(true);
    expect(keepModel('anthropic', 'claude-mythos-5-2', true)).toBe(false);
    expect(keepModel('anthropic', 'Claude <b>')).toBe(false);
  });

  it('names models and sorts the newest first', () => {
    expect(modelName('gpt-6.2-sol')).toBe('GPT-6.2 Sol');
    expect(modelName('claude-opus-5-5')).toBe('Claude Opus 5.5');
    const list = cleanModelList('openai', [
      { id: 'gpt-6-luna', created: 100 },
      { id: 'gpt-6.2-sol', created: 300 },
      { id: 'whisper-1', created: 400 },
      { id: 'gpt-6.2-sol', created: 300 },
    ]);
    expect(list).toEqual([
      { id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol' },
      { id: 'gpt-6-luna', name: 'GPT-6 Luna' },
    ]);
    const claude = cleanModelList('anthropic', [
      { id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-05-01T00:00:00Z' },
      { id: 'claude-opus-5-5', display_name: 'Claude Opus 5.5', created_at: '2026-09-01T00:00:00Z' },
    ], false, 1);
    expect(claude).toEqual([{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }]);
  });

  it('shows the recommended model first, then the built-in and refreshed models, and the selected one', () => {
    expect(builtInModels('anthropic').map((model) => model.id)).toContain('claude-opus-5-5');
    expect(builtInModels('openai').length).toBeGreaterThan(0);
    const choices = modelChoices('openai', [{ id: 'gpt-7-sol', name: 'GPT-7 Sol' }], 'gpt-custom-x');
    expect(choices[0]!.id).toBe(PROVIDERS.openai.defaultModel);
    expect(choices.map((model) => model.id)).toContain('gpt-7-sol');
    expect(choices[choices.length - 1]).toEqual({ id: 'gpt-custom-x', name: 'gpt-custom-x' });
    expect(new Set(choices.map((model) => model.id)).size).toBe(choices.length);
    expect(modelLabel({ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' })).toBe('Claude Opus 5.5: best answers (recommended)');
    expect(modelLabel({ id: 'gpt-7-sol', name: 'GPT-7 Sol' })).toBe('GPT-7 Sol');
  });
});
