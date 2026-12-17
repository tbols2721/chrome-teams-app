// Meeting notes: structured notes that Ask AI writes from a template
// (summary, decisions, action items, ...), saved with the meeting and put
// at the top of the exports. Pure.

export interface NotesTemplate {
  id: string;
  label: string;
  /** The section headings, in order. */
  sections: string[];
  /** What the notes are for, in the prompt. */
  purpose: string;
}

export const NOTES_TEMPLATES: NotesTemplate[] = [
  {
    id: 'standard',
    label: 'Standard',
    purpose: 'notes for the participants of the meeting',
    sections: ['Summary', 'Decisions', 'Action items', 'Open questions', 'Next steps'],
  },
  {
    id: 'client',
    label: 'Client status',
    purpose: 'a status record of a meeting with a client',
    sections: ['Summary', 'Progress and status', 'Client requests and concerns', 'Decisions', 'Action items: our side', 'Action items: client side', 'Risks', 'Next meeting'],
  },
  {
    id: 'discovery',
    label: 'Discovery call',
    purpose: 'notes of a first call that learns about a prospect or a new project',
    sections: ['Summary', 'Their goals', 'Current situation', 'Problems and needs', 'Requirements', 'Budget, timeline, and people involved', 'Next steps'],
  },
  {
    id: 'internal',
    label: 'Internal sync',
    purpose: 'notes of an internal team meeting',
    sections: ['Summary', 'Updates', 'Blockers', 'Decisions', 'Action items'],
  },
];

export function notesTemplate(id: string): NotesTemplate {
  return NOTES_TEMPLATES.find((template) => template.id === id) ?? NOTES_TEMPLATES[0]!;
}

export interface MeetingNotes {
  text: string;
  /** The template id. */
  template: string;
  /** The model that wrote the notes, or "edited" after the user changed them. */
  model: string;
  createdAt: number;
}

export const MAX_MEETING_NOTES = 40_000;

export function sanitizeMeetingNotes(value: unknown): MeetingNotes | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const record = value as Record<string, unknown>;
  const text = typeof record.text === 'string' ? record.text.trim().slice(0, MAX_MEETING_NOTES) : '';
  if (!text) return undefined;
  return {
    text,
    template: typeof record.template === 'string' ? notesTemplate(record.template).id : NOTES_TEMPLATES[0]!.id,
    model: typeof record.model === 'string' ? record.model.slice(0, 100) : '',
    createdAt: typeof record.createdAt === 'number' ? record.createdAt : 0,
  };
}

/** The question for Ask AI. The answer becomes the notes. */
export function notesPrompt(template: NotesTemplate): string {
  return [
    `Write ${template.purpose}, from this meeting only.`,
    `Use exactly these sections, in this order, each as a line that starts with "## ": ${template.sections.map((section) => `"${section}"`).join(', ')}.`,
    'Under each heading, write short lines that start with "- ". Under "Summary", write two to four sentences instead.',
    'For an action item, name the owner and the due date when the meeting says them, for example "- Sam Lee: send the budget (Friday)".',
    'After each line, add the time of the line in the meeting that it comes from, in brackets, for example [12:05].',
    'When a section has nothing, write "- None."',
    'Write nothing before the first heading and nothing after the last section. Do not invent anything that the meeting does not say.',
  ].join('\n');
}

export type NotesBlock = { kind: 'heading' | 'item' | 'text'; text: string };

/** The notes as headings, list items, and text, for Word, Web page, and the side panel. */
export function notesBlocks(text: string): NotesBlock[] {
  const blocks: NotesBlock[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (heading) {
      blocks.push({ kind: 'heading', text: heading[1]!.replace(/^\*\*(.+)\*\*$/, '$1') });
      continue;
    }
    const item = /^(?:[-*\u2022]|\d+[.)])\s+(.+)$/.exec(line);
    if (item) blocks.push({ kind: 'item', text: item[1]! });
    else blocks.push({ kind: 'text', text: line });
  }
  return blocks;
}

/** The notes as plain text: headings on their own line, items with "- ". */
export function notesPlainText(text: string): string[] {
  const lines: string[] = [];
  for (const block of notesBlocks(text)) {
    if (block.kind === 'heading') {
      if (lines.length > 0) lines.push('');
      lines.push(block.text);
    } else {
      lines.push(block.kind === 'item' ? `- ${block.text}` : block.text);
    }
  }
  return lines;
}
