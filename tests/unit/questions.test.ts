import { describe, expect, it } from 'vitest';
import { sanitizeProjects } from '../../src/core/library';
import { MAX_QUESTION_LABEL, MAX_QUESTIONS, moveQuestion, newQuestionId, quickQuestions, sanitizeQuestions } from '../../src/core/questions';
import { sanitizePolicy, sanitizeSettings } from '../../src/core/settings';

describe('quick questions', () => {
  it('keeps valid questions, and makes a label from the question when it has none', () => {
    const list = sanitizeQuestions([
      { id: 'q1', label: ' Risks ', prompt: ' What risks did the client raise? ' },
      { id: 'q2', label: '', prompt: 'Which   decisions need a follow-up with the invented buyer, and by when?' },
      { id: 'q3', label: 'Empty', prompt: '   ' },
      { id: '../bad', label: 'Odd id', prompt: 'Still a question.' },
      null,
      'text',
    ]);
    expect(list.map((item) => item.label)).toEqual(['Risks', 'Which decisions need a follow-up with th', 'Odd id']);
    expect(list[0]!.prompt).toBe('What risks did the client raise?');
    expect(list[1]!.label).toHaveLength(MAX_QUESTION_LABEL);
    expect(list[2]!.id).toMatch(/^q\d/);
    expect(sanitizeQuestions('nothing')).toEqual([]);
  });
  it('keeps at most 12 and makes the ids unique', () => {
    const many = Array.from({ length: 20 }, () => ({ id: 'same', label: 'A', prompt: 'B' }));
    const list = sanitizeQuestions(many);
    expect(list).toHaveLength(MAX_QUESTIONS);
    expect(new Set(list.map((item) => item.id)).size).toBe(MAX_QUESTIONS);
    expect(newQuestionId(1_800_000_000_000, () => 0.5)).toMatch(/^q[0-9a-z]+$/);
  });
  it('orders the buttons: organization, all meetings, project', () => {
    const one = (id: string) => [{ id, label: id, prompt: `${id}?` }];
    expect(quickQuestions(one('org'), one('mine'), one('client')).map((item) => `${item.scope}:${item.id}`)).toEqual([
      'policy:org',
      'all:mine',
      'project:client',
    ]);
    expect(quickQuestions([], [], undefined)).toEqual([]);
  });
  it('moves a question up and down, and not past the ends', () => {
    const list = sanitizeQuestions([{ prompt: 'a' }, { prompt: 'b' }, { prompt: 'c' }]);
    expect(moveQuestion(list, 2, -1).map((item) => item.prompt)).toEqual(['a', 'c', 'b']);
    expect(moveQuestion(list, 0, -1)).toBe(list);
    expect(moveQuestion(list, 2, 1)).toBe(list);
  });
  it('is in the settings, the policy, and each project', () => {
    expect(sanitizeSettings({}).quickQuestions).toEqual([]);
    expect(sanitizeSettings({ quickQuestions: [{ label: 'Risks', prompt: 'Risks?' }] }).quickQuestions[0]!.label).toBe('Risks');
    expect(sanitizePolicy({ quickQuestions: [{ label: 'Compliance', prompt: 'Any compliance topics?' }] }).quickQuestions).toHaveLength(1);
    const [project] = sanitizeProjects([{ id: 'p1', name: 'Northwind', context: '', createdAt: 1, questions: [{ label: 'KPIs', prompt: 'Which KPIs?' }, { prompt: '' }] }]);
    expect(project!.questions!.map((item) => item.label)).toEqual(['KPIs']);
    expect(sanitizeProjects([{ id: 'p2', name: 'Old', context: '' }])[0]!.questions).toBeUndefined();
  });
});
