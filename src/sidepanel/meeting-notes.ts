// The Meeting notes section: Ask AI writes notes from a template; they are
// saved with the meeting (in its annotations) and go at the top of the exports.

import { answerText } from '../core/ai';
import { transcriptId } from '../core/library';
import { MAX_MEETING_NOTES, NOTES_TEMPLATES, notesBlocks, notesPlainText, notesPrompt, notesTemplate } from '../core/notes';
import { redactionRules } from '../core/pipeline';
import { textRedactor } from '../core/transforms';
import { copyText } from '../shared/actions';
import { clear, el } from '../shared/dom';
import { aiSection, chat } from './ai';
import { annotationsReadyFor, changeAnnotations, currentAnnotations } from './annotations';
import { on, state } from './state';
import { confirmButton, formatWhen, reportCopy, setStatus } from './ui';
import { freshPrivacy, onRender, persist } from './view';

const summary = el('summary', { text: 'Meeting notes' });
const hint = el('p', { class: 'quiet small' });
const body = el('div', { class: 'meeting-notes' });
const templateSelect = el('select', { attrs: { 'aria-label': 'Template of the meeting notes' } });
for (const template of NOTES_TEMPLATES) templateSelect.append(el('option', { value: template.id, text: template.label }));
const writeButton = el('button', { class: 'primary', text: 'Write notes' });
const copyButton = el('button', { text: 'Copy' });
const editButton = el('button', { text: 'Edit' });
const editor = el('textarea', { hidden: true, attrs: { 'aria-label': 'Meeting notes', rows: '14', maxlength: String(MAX_MEETING_NOTES) } });
const saveButton = el('button', { class: 'primary', text: 'Save', hidden: true });
const cancelButton = el('button', { text: 'Cancel', hidden: true });
const deleteButton = confirmButton('Delete', 'Delete now', () => void changeAnnotations(({ summary: _summary, ...rest }) => rest));

export const notesSection = el('details', { class: 'notes-section', hidden: true }, [
  summary,
  hint,
  body,
  editor,
  el('div', { class: 'row' }, [templateSelect, writeButton, copyButton, editButton, saveButton, cancelButton, deleteButton]),
]);

/** Opens the section, for a search result in the notes. */
export function showNotes(): void {
  notesSection.open = true;
  notesSection.scrollIntoView({ block: 'start' });
}

let shown = '';

function currentSummary() {
  const model = state.model;
  return model && annotationsReadyFor(transcriptId(model)) ? currentAnnotations().summary : undefined;
}

/** The meeting notes of the transcript that shows, from its annotations. */
function render(): void {
  const notes = currentSummary();
  const { policy } = state;
  notesSection.hidden = !state.model || (policy.aiDisabled && !notes);
  summary.textContent = notes ? `Meeting notes (${notesTemplate(notes.template).label})` : 'Meeting notes';
  for (const button of [copyButton, editButton, deleteButton]) button.hidden = !notes || !editor.hidden;
  copyButton.disabled = policy.clipboardDisabled || policy.exportDisabled || state.settings.anonymize;
  writeButton.textContent = notes ? 'Write again' : 'Write notes';
  writeButton.disabled = !state.aiReady || policy.aiDisabled;
  templateSelect.disabled = writeButton.disabled;
  if (notes) {
    hint.textContent = `${notes.model === 'edited' ? 'Edited by you' : `Written by ${notes.model}`} on ${formatWhen(notes.createdAt)}. They go at the top of the exports.`;
  } else {
    hint.textContent = state.aiReady
      ? 'Ask AI writes notes from a template: a summary, the decisions, the action items with owners, and more. They are saved with the meeting and go at the top of the exports.'
      : 'Turn on Ask AI and add a key to write notes from a template. They are saved with the meeting and go at the top of the exports.';
  }
  const key = notes ? `${notes.createdAt}|${notes.text}` : '';
  if (key === shown) return;
  shown = key;
  clear(body);
  if (!notes) return;
  let list: HTMLUListElement | null = null;
  for (const block of notesBlocks(notes.text)) {
    if (block.kind === 'item') {
      if (!list) {
        list = el('ul');
        body.append(list);
      }
      list.append(el('li', { text: block.text }));
      continue;
    }
    list = null;
    body.append(el(block.kind === 'heading' ? 'h4' : 'p', { text: block.text }));
  }
}

/** Ask AI writes the notes from the selected template; the answer is saved with the meeting. */
async function writeNotes(): Promise<void> {
  if (!state.model) return;
  const template = notesTemplate(templateSelect.value);
  if (state.settings.notesTemplate !== template.id) void persist({ notesTemplate: template.id });
  const id = transcriptId(state.model);
  aiSection.open = true;
  writeButton.disabled = true;
  const answer = await chat.ask(notesPrompt(template), `Meeting notes: ${template.label}`);
  render();
  if (!answer) return;
  const text = answerText(answer).trim();
  if (!state.model || transcriptId(state.model) !== id) {
    setStatus('The notes were not saved: another meeting shows now. They are in the chat of that meeting.', 'error');
    return;
  }
  if (!text) return;
  await changeAnnotations((current) => ({ ...current, summary: { text, template: template.id, model: answer.model, createdAt: Date.now() } }));
  notesSection.open = true;
  setStatus('The meeting notes are saved with the meeting.', 'good');
}

function edit(editing: boolean): void {
  editor.hidden = !editing;
  body.hidden = editing;
  saveButton.hidden = !editing;
  cancelButton.hidden = !editing;
  if (editing) {
    editor.value = currentAnnotations().summary?.text ?? '';
    editor.focus();
  }
  render();
}

writeButton.addEventListener('click', () => void writeNotes());
copyButton.addEventListener('click', () => {
  const id = state.model && transcriptId(state.model);
  void reportCopy(freshPrivacy().then(({ settings, policy }) => {
    const text = currentSummary()?.text;
    if (!id || !state.model || id !== transcriptId(state.model) || !text || settings.anonymize ||
        policy.clipboardDisabled || policy.exportDisabled) return false;
    return copyText(notesPlainText(textRedactor(redactionRules(settings, policy)).redact(text)).join('\n'));
  }).catch(() => false), 'the meeting notes');
});
editButton.addEventListener('click', () => edit(true));
cancelButton.addEventListener('click', () => edit(false));
saveButton.addEventListener('click', () => {
  const text = editor.value.trim();
  void changeAnnotations(({ summary: notes, ...rest }) =>
    text ? { ...rest, summary: { text, template: notes?.template ?? 'standard', model: 'edited', createdAt: Date.now() } } : rest,
  ).then(() => edit(false));
});

on('settings', () => {
  templateSelect.value = notesTemplate(state.settings.notesTemplate).id;
  render();
});
on('ai', render);
onRender(render);
