// Data exporters: JSON, CSV, and DOCX.

import type { Transcript } from '../model';
import { speakerName } from '../model';
import { formatDuration, formatShort, isoDate } from '../time';
import { mergeConsecutive, toBlocks } from '../transforms';
import { zipStore } from '../zip';
import { participantsOf } from './text';
import type { ExportOptions } from './types';

export function renderJson(transcript: Transcript): string {
  return `${JSON.stringify(transcript, null, 2)}\n`;
}

/**
 * Quotes a text cell. A cell that starts with = + - @ gets a leading apostrophe,
 * so that a spreadsheet does not run it as a formula.
 */
function csvText(value: string): string {
  const guarded = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${guarded.replace(/"/g, '""')}"`;
}

export function renderCsv(transcript: Transcript): string {
  const rows: string[] = ['index,start,end,start_ms,end_ms,speaker,text'];
  for (const segment of transcript.segments) {
    rows.push(
      [
        String(segment.i),
        csvText(formatShort(segment.startMs)),
        csvText(formatShort(segment.endMs)),
        segment.startMs === null ? '' : String(segment.startMs),
        segment.endMs === null ? '' : String(segment.endMs),
        csvText(speakerName(transcript, segment.speaker)),
        csvText(segment.text),
      ].join(','),
    );
  }
  // The byte order mark lets Excel read the file as UTF-8.
  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

function xml(text: string): string {
  return text
    // Remove the control characters that XML 1.0 does not permit.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function run(text: string, format: { bold?: boolean; size?: number; color?: string } = {}): string {
  const properties: string[] = [];
  if (format.bold) properties.push('<w:b/>');
  if (format.color) properties.push(`<w:color w:val="${format.color}"/>`);
  if (format.size) properties.push(`<w:sz w:val="${format.size}"/>`);
  const rPr = properties.length > 0 ? `<w:rPr>${properties.join('')}</w:rPr>` : '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
}

function paragraph(runs: string, spacingAfter = 120): string {
  return `<w:p><w:pPr><w:spacing w:after="${spacingAfter}"/></w:pPr>${runs}</w:p>`;
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '</Types>';

const ROOT_RELS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '</Relationships>';

export function renderDocx(transcript: Transcript, options: ExportOptions): Uint8Array {
  const body: string[] = [];
  if (options.header) {
    body.push(paragraph(run(transcript.meeting.title, { bold: true, size: 36 }), 160));
    const facts: string[] = [];
    const date = isoDate(transcript.meeting.start);
    if (date) facts.push(`Date: ${date}`);
    const duration = formatDuration(transcript.meeting.durationSec);
    if (duration) facts.push(`Duration: ${duration}`);
    if (transcript.speakers.length > 0) {
      facts.push(`Speakers: ${transcript.speakers.map((speaker) => speaker.name).join(', ')}`);
    }
    for (const fact of facts) body.push(paragraph(run(fact, { color: '595959' }), 40));
    body.push(paragraph('', 160));
    const people = participantsOf(transcript, options);
    if (people.length > 0) {
      body.push(paragraph(run(`Participants (${people.length})`, { bold: true, size: 28 }), 80));
      for (const line of people) body.push(paragraph(run(`\u2022 ${line}`), 40));
      body.push(paragraph('', 160));
    }
  }

  const section = (title: string, items: string[]): void => {
    if (items.length === 0) return;
    body.push(paragraph(run(title, { bold: true, size: 28 }), 80));
    for (const item of items) body.push(paragraph(run(`\u2022 ${item}`), 40));
    body.push(paragraph('', 160));
  };
  section('Notes and bookmarks', transcript.notes);
  section('Action items', transcript.tasks);

  const blocks = options.merge ? mergeConsecutive(transcript) : toBlocks(transcript);
  for (const block of blocks) {
    const time =
      options.timestamps && block.startMs !== null
        ? run(`  ${formatShort(block.startMs)}`, { color: '7F7F7F', size: 18 })
        : '';
    body.push(paragraph(run(block.speaker, { bold: true }) + time, 0));
    body.push(paragraph(run(block.text), 160));
  }

  const document =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body.join('')}` +
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>' +
    '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>' +
    '</w:sectPr></w:body></w:document>';

  const encoder = new TextEncoder();
  return zipStore([
    { name: '[Content_Types].xml', data: encoder.encode(CONTENT_TYPES) },
    { name: '_rels/.rels', data: encoder.encode(ROOT_RELS) },
    { name: 'word/document.xml', data: encoder.encode(document) },
  ]);
}
