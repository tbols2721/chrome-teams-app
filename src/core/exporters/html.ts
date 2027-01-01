// Web page export: one self-contained HTML file with the header, the
// participants, the notes, and the transcript, with each screenshot at its
// time. It opens in any browser, and prints to PDF with clean page breaks.
// Every text is escaped: meeting text never becomes markup.

import { notesBlocks } from '../notes';
import type { Transcript } from '../model';
import { formatDuration, formatShort, isoDate } from '../time';
import { mergeConsecutive, toBlocks } from '../transforms';
import { MAX_SHOT_SIDE, placeScreenshots, shotCaption } from '../screenshots';
import { participantsOf } from './text';
import type { ExportOptions } from './types';

function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

const STYLE = `
:root { color-scheme: light; --ink: #1b1b1f; --quiet: #62636b; --line: #e4e4e8; --accent: #4f52b2; --soft: #f6f6f9; }
* { box-sizing: border-box; }
body { margin: 0; background: var(--soft); color: var(--ink);
  font: 15px/1.6 "Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif; }
main { max-width: 860px; margin: 32px auto; padding: 40px 48px; background: #fff;
  border: 1px solid var(--line); border-radius: 10px; }
header { border-bottom: 3px solid var(--accent); padding-bottom: 16px; margin-bottom: 24px; }
h1 { font-size: 26px; line-height: 1.25; margin: 0 0 8px; }
h3 { font-size: 15px; margin: 16px 0 4px; }
.meeting-notes p { margin: 4px 0; }
h2 { font-size: 13px; letter-spacing: .08em; text-transform: uppercase; color: var(--accent); margin: 28px 0 10px; }
.facts { display: flex; flex-wrap: wrap; gap: 6px 22px; margin: 0; padding: 0; list-style: none; color: var(--quiet); font-size: 13px; }
.facts b { color: var(--ink); font-weight: 600; }
.people, .notes { margin: 0; padding: 0; list-style: none; }
.people li, .notes li { padding: 6px 0; border-bottom: 1px solid var(--line); font-size: 14px; }
.people li:last-child, .notes li:last-child { border-bottom: 0; }
.turn { display: grid; grid-template-columns: 150px 1fr; gap: 16px; padding: 8px 0; border-bottom: 1px solid var(--line); break-inside: avoid; }
.who { font-weight: 600; font-size: 14px; overflow-wrap: anywhere; }
.time { display: block; font-weight: 400; font-size: 12px; color: var(--quiet); font-variant-numeric: tabular-nums; }
.turn p { margin: 0; }
figure { margin: 18px 0; padding: 12px; background: var(--soft); border: 1px solid var(--line); border-radius: 8px; break-inside: avoid; }
figure img { display: block; width: 100%; height: auto; border-radius: 4px; border: 1px solid var(--line); background: #fff; }
figcaption { margin-top: 8px; font-size: 12px; color: var(--quiet); text-align: center; }
footer { margin-top: 28px; font-size: 12px; color: var(--quiet); }
.warning { color: #8a5300; }
@media (max-width: 640px) { main { margin: 0; padding: 20px; border-radius: 0; } .turn { grid-template-columns: 1fr; gap: 2px; } }
@media print { body { background: #fff; } main { margin: 0; padding: 0; border: 0; max-width: none; } h2 { break-after: avoid; } }
`;

export function renderHtml(transcript: Transcript, options: ExportOptions): string {
  const parts: string[] = [];
  const title = escape(transcript.meeting.title || 'Meeting transcript');
  if (options.header) {
    const facts: Array<[string, string]> = [];
    const date = isoDate(transcript.meeting.start);
    if (date) facts.push(['Date', date]);
    const duration = formatDuration(transcript.meeting.durationSec);
    if (duration) facts.push(['Duration', duration]);
    facts.push(['Lines', String(transcript.segments.length)]);
    if (transcript.screenshots?.length) facts.push(['Screenshots', String(transcript.screenshots.length)]);
    parts.push(
      `<header><h1>${title}</h1><ul class="facts">${facts.map(([label, value]) => `<li>${escape(label)}: <b>${escape(value)}</b></li>`).join('')}</ul>`,
    );
    if (!transcript.capture.complete) parts.push('<p class="warning">The capture is not complete.</p>');
    parts.push('</header>');
    const people = participantsOf(transcript, options);
    if (people.length > 0) {
      parts.push(`<section><h2>Participants (${people.length})</h2><ul class="people">${people.map((line) => `<li>${escape(line)}</li>`).join('')}</ul></section>`);
    } else if (transcript.speakers.length > 0) {
      parts.push(`<section><h2>Speakers</h2><ul class="people">${transcript.speakers.map((speaker) => `<li>${escape(speaker.name)}</li>`).join('')}</ul></section>`);
    }
  } else {
    parts.push(`<header><h1>${title}</h1></header>`);
  }
  const list = (heading: string, items: string[]): void => {
    if (items.length > 0) parts.push(`<section><h2>${heading}</h2><ul class="notes">${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul></section>`);
  };
  if (transcript.meetingNotes) {
    const html: string[] = [];
    let open = false;
    for (const block of notesBlocks(transcript.meetingNotes)) {
      if (block.kind === 'item') {
        if (!open) html.push('<ul class="notes">');
        open = true;
        html.push(`<li>${escape(block.text)}</li>`);
        continue;
      }
      if (open) html.push('</ul>');
      open = false;
      html.push(block.kind === 'heading' ? `<h3>${escape(block.text)}</h3>` : `<p>${escape(block.text)}</p>`);
    }
    if (open) html.push('</ul>');
    parts.push(`<section class="meeting-notes"><h2>Meeting notes</h2>${html.join('')}</section>`);
  }
  list('Notes and bookmarks', transcript.notes);
  list('Action items', transcript.tasks);

  parts.push('<section><h2>Transcript</h2>');
  const blocks = options.merge ? mergeConsecutive(transcript) : toBlocks(transcript);
  for (const item of placeScreenshots(blocks, transcript.screenshots)) {
    if (item.kind === 'shot') {
      const caption = escape(shotCaption(item.shot, formatShort));
      if (!item.shot.data || !IMAGE.test(item.shot.data)) continue;
      if (![item.shot.width, item.shot.height].every(n => Number.isSafeInteger(n) && n > 0 && n <= MAX_SHOT_SIDE)) continue;
      parts.push(
        `<figure><img src="${item.shot.data}" width="${item.shot.width}" height="${item.shot.height}" alt="${caption}"><figcaption>${caption}</figcaption></figure>`,
      );
      continue;
    }
    const { block } = item;
    const time = options.timestamps && block.startMs !== null ? `<span class="time">${escape(formatShort(block.startMs))}</span>` : '';
    parts.push(`<div class="turn"><div class="who">${escape(block.speaker)}${time}</div><p>${escape(block.text)}</p></div>`);
  }
  parts.push('</section>');
  parts.push(`<footer>Exported with Recap Export on ${escape(isoDate(transcript.capture.capturedAt) || '')}.</footer>`);

  return (
    '<!doctype html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    // The file shows only its own images and style: no script, no request.
    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src data:; style-src 'unsafe-inline'\">" +
    `<title>${title}</title><style>${STYLE}</style></head><body><main>\n${parts.join('\n')}\n</main></body></html>\n`
  );
}
