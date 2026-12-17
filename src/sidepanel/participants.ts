// Everyone on the call: the people that the page listed (People panel,
// attendance report) and the speakers. The original names, as in the
// conversation; the export applies the privacy settings.

import { listParticipants, participantLine } from '../core/participants';
import { clear, el } from '../shared/dom';
import { on, state } from './state';

const list = el('ul', { class: 'participants' });
const hint = el('p', { class: 'quiet small' });
const summary = el('summary', { text: 'Participants' });

export const participantsSection = el('details', { class: 'participants-section', hidden: true }, [summary, hint, list]);

function render(): void {
  clear(list);
  const model = state.model;
  if (!model || state.policy.participantsDisabled) {
    participantsSection.hidden = true;
    return;
  }
  const people = listParticipants(model.participants, model.speakers.map((speaker) => speaker.name));
  participantsSection.hidden = people.length === 0;
  summary.textContent = `Participants (${people.length})`;
  list.append(...people.map((item) => el('li', { text: participantLine(item) })));
  const listed = (model.participants?.length ?? 0) > 0;
  hint.textContent = listed
    ? 'From the People panel or the attendance report of Teams, and the speakers. The export lists them at the top.'
    : model.capture.method === 'dom' || model.capture.method === 'network'
      ? 'Only the speakers. To list everyone with their email addresses, open the Attendance tab of the recap, then capture again.'
      : 'Only the speakers. To list everyone on the call, also the people who do not speak, open People in the Teams meeting once.';
}

let shown = '';

/** New lines of a live meeting draw the list only when the people changed. */
function renderIfChanged(): void {
  const model = state.model;
  const key = JSON.stringify([model?.participants ?? [], model?.speakers ?? [], state.policy.participantsDisabled]);
  if (key === shown) return;
  shown = key;
  render();
}

on('settings', renderIfChanged);
on('model', renderIfChanged);
on('lines', renderIfChanged);
