// Data exporters: JSON, CSV, and DOCX.

import { notesBlocks } from '../notes';
import type { Transcript } from '../model';
import { speakerName } from '../model';
import { formatDuration, formatShort, isoDate } from '../time';
import { mergeConsecutive, toBlocks } from '../transforms';
import { zipStore, type ZipEntry } from '../zip';
import { dataUrlBytes, placeScreenshots, shotCaption, type Screenshot } from '../screenshots';
import { participantsOf } from './text';
import type { ExportOptions } from './types';

export function renderJson(transcript: Transcript): string {
  // The screenshot images are files of their own; JSON keeps their times and sizes.
  const { recordingId: _localId, ...capture } = transcript.capture;
  const data = { ...transcript, capture, ...(transcript.screenshots ? { screenshots: transcript.screenshots.map(({ takenAt, offsetMs, width, height, sharer, trigger }) => ({ takenAt, offsetMs, width, height, sharer, trigger })) } : {}) };
  return `${JSON.stringify(data, null, 2)}\n`;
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
        Number.isSafeInteger(segment.i) && segment.i >= 0 ? String(segment.i) : '',
        csvText(formatShort(segment.startMs)),
        csvText(formatShort(segment.endMs)),
        segment.startMs !== null && Number.isSafeInteger(segment.startMs) && segment.startMs >= 0 ? String(segment.startMs) : '',
        segment.endMs !== null && Number.isSafeInteger(segment.endMs) && segment.endMs >= 0 ? String(segment.endMs) : '',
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

function run(text: string, format: { bold?: boolean; size?: number; color?: string; italic?: boolean } = {}): string {
  const properties: string[] = [];
  if (format.bold) properties.push('<w:b/>');
  if (format.italic) properties.push('<w:i/>');
  if (format.color) properties.push(`<w:color w:val="${format.color}"/>`);
  if (format.size) properties.push(`<w:sz w:val="${format.size}"/>`);
  const rPr = properties.length > 0 ? `<w:rPr>${properties.join('')}</w:rPr>` : '';
  return `<w:r>${rPr}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
}

function paragraph(runs: string, spacingAfter = 120, align?: 'center'): string {
  const jc = align ? `<w:jc w:val="${align}"/>` : '';
  return `<w:p><w:pPr><w:spacing w:after="${spacingAfter}"/>${jc}</w:pPr>${runs}</w:p>`;
}

/** EMU (English Metric Units): 914400 for each inch. */
const EMU_PER_INCH = 914_400;
/** The text width of a Letter page with 1-inch margins, and a height that leaves room for the caption. */
const IMAGE_MAX_WIDTH = 6.5 * EMU_PER_INCH;
const IMAGE_MAX_HEIGHT = 7.5 * EMU_PER_INCH;

/** An image paragraph: the n-th image (word/media/shot<n>.jpeg), page wide, with a light border. */
function pictureParagraph(n: number, shot: Screenshot, description: string): string {
  const scale = Math.min(IMAGE_MAX_WIDTH / Math.max(shot.width, 1), IMAGE_MAX_HEIGHT / Math.max(shot.height, 1));
  const cx = Math.round(shot.width * scale);
  const cy = Math.round(shot.height * scale);
  const a = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const pic = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
  return (
    '<w:p><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="60"/><w:jc w:val="center"/></w:pPr><w:r><w:drawing>' +
    `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:docPr id="${n}" name="Screenshot ${n}" descr="${xml(description)}"/>` +
    `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="${a}" noChangeAspect="1"/></wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="${a}"><a:graphicData uri="${pic}"><pic:pic xmlns:pic="${pic}">` +
    `<pic:nvPicPr><pic:cNvPr id="${n}" name="shot${n}.jpeg"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rIdShot${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
    `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    '<a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></pic:spPr>' +
    '</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
  );
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Default Extension="jpeg" ContentType="image/jpeg"/>' +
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
  if (transcript.meetingNotes) {
    body.push(paragraph(run('Meeting notes', { bold: true, size: 28 }), 80));
    for (const block of notesBlocks(transcript.meetingNotes)) {
      if (block.kind === 'heading') body.push(paragraph(run(block.text, { bold: true, size: 24 }), 40));
      else body.push(paragraph(run(block.kind === 'item' ? `\u2022 ${block.text}` : block.text), 40));
    }
    body.push(paragraph('', 160));
  }
  section('Notes and bookmarks', transcript.notes);
  section('Action items', transcript.tasks);

  const blocks = options.merge ? mergeConsecutive(transcript) : toBlocks(transcript);
  const images: Array<{ name: string; bytes: Uint8Array }> = [];
  for (const item of placeScreenshots(blocks, transcript.screenshots)) {
    if (item.kind === 'shot') {
      const bytes = item.shot.data ? dataUrlBytes(item.shot.data) : null;
      if (!bytes) continue;
      images.push({ name: `shot${images.length + 1}.jpeg`, bytes });
      body.push(pictureParagraph(images.length, item.shot, shotCaption(item.shot, formatShort)));
      body.push(paragraph(run(shotCaption(item.shot, formatShort), { color: '7F7F7F', size: 18, italic: true }), 200, 'center'));
      continue;
    }
    const { block } = item;
    const time =
      options.timestamps && block.startMs !== null
        ? run(`  ${formatShort(block.startMs)}`, { color: '7F7F7F', size: 18 })
        : '';
    body.push(paragraph(run(block.speaker, { bold: true }) + time, 0));
    body.push(paragraph(run(block.text), 160));
  }

  const document =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"' +
    ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' +
    ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
    `<w:body>${body.join('')}` +
    '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>' +
    '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>' +
    '</w:sectPr></w:body></w:document>';

  const encoder = new TextEncoder();
  const parts: ZipEntry[] = [
    { name: '[Content_Types].xml', data: encoder.encode(CONTENT_TYPES) },
    { name: '_rels/.rels', data: encoder.encode(ROOT_RELS) },
    { name: 'word/document.xml', data: encoder.encode(document) },
  ];
  if (images.length > 0) {
    const relationships = images
      .map(
        (image, index) =>
          `<Relationship Id="rIdShot${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${image.name}"/>`,
      )
      .join('');
    parts.push({
      name: 'word/_rels/document.xml.rels',
      data: encoder.encode(
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${relationships}</Relationships>`,
      ),
    });
    for (const image of images) parts.push({ name: `word/media/${image.name}`, data: image.bytes });
  }
  return zipStore(parts);
}
