// The user's own quick questions: buttons in Ask AI that send a saved
// question. A list for all meetings (settings), one for each project, and
// one from the admin policy. Pure; no imports, so settings and library can
// both use it.

export interface CustomQuestion {
  id: string;
  /** The text of the button, and of the question in the chat. */
  label: string;
  /** What goes to the AI. */
  prompt: string;
}

/** A button of the quick row: where the question comes from. */
export interface QuickQuestion extends CustomQuestion {
  scope: 'policy' | 'all' | 'project';
}

export const MAX_QUESTIONS = 12;
export const MAX_QUESTION_LABEL = 40;
export const MAX_QUESTION_PROMPT = 2000;

export function newQuestionId(now = Date.now(), random: () => number = Math.random): string {
  return `q${now.toString(36)}${Math.floor(random() * 0x100000).toString(36)}`;
}

/** Checks a stored or managed list. A question needs a prompt; the label falls back to its start. */
export function sanitizeQuestions(value: unknown): CustomQuestion[] {
  if (!Array.isArray(value)) return [];
  const result: CustomQuestion[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (result.length >= MAX_QUESTIONS) break;
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const prompt = typeof record.prompt === 'string' ? record.prompt.trim().slice(0, MAX_QUESTION_PROMPT) : '';
    if (!prompt) continue;
    const given = typeof record.label === 'string' ? record.label.trim().replace(/\s+/g, ' ') : '';
    const label = (given || prompt.replace(/\s+/g, ' ')).slice(0, MAX_QUESTION_LABEL);
    let id = typeof record.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(record.id) ? record.id : `q${result.length + 1}`;
    while (seen.has(id)) id = `${id}x`;
    seen.add(id);
    result.push({ id, label, prompt });
  }
  return result;
}

/** The custom buttons, in order: the organization's, the user's for all meetings, then the project's. */
export function quickQuestions(policy: CustomQuestion[], all: CustomQuestion[], project: CustomQuestion[] | undefined): QuickQuestion[] {
  return [
    ...policy.map((question) => ({ ...question, scope: 'policy' as const })),
    ...all.map((question) => ({ ...question, scope: 'all' as const })),
    ...(project ?? []).map((question) => ({ ...question, scope: 'project' as const })),
  ];
}

/** Moves the question at index by delta (-1 up, 1 down). */
export function moveQuestion(list: CustomQuestion[], index: number, delta: number): CustomQuestion[] {
  const target = index + delta;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
  const next = [...list];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}
