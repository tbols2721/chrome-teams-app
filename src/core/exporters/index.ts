import { renderSrt, renderVtt } from './captions';
import { renderCsv, renderDocx, renderJson } from './data';
import { renderHtml } from './html';
import { renderChunks, renderCompact, renderMarkdown, renderText } from './text';
import type { Exporter, FormatId } from './types';

export type { Exporter, ExportOptions, FormatId } from './types';

export const EXPORTERS: readonly Exporter[] = [
  { id: 'txt', label: 'Plain text', extension: 'txt', mime: 'text/plain', binary: false, render: renderText },
  { id: 'md', label: 'Markdown', extension: 'md', mime: 'text/markdown', binary: false, render: renderMarkdown },
  { id: 'compact', label: 'Compact AI text', extension: 'txt', mime: 'text/plain', binary: false, render: renderCompact },
  { id: 'chunks', label: 'Chunked AI text', extension: 'txt', mime: 'text/plain', binary: false, render: renderChunks },
  { id: 'vtt', label: 'WebVTT', extension: 'vtt', mime: 'text/vtt', binary: false, render: (t) => renderVtt(t) },
  { id: 'srt', label: 'SRT', extension: 'srt', mime: 'application/x-subrip', binary: false, render: (t) => renderSrt(t) },
  { id: 'json', label: 'JSON', extension: 'json', mime: 'application/json', binary: false, render: (t) => renderJson(t) },
  { id: 'csv', label: 'CSV', extension: 'csv', mime: 'text/csv', binary: false, render: (t) => renderCsv(t) },
  {
    id: 'docx',
    label: 'Word (DOCX)',
    extension: 'docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    binary: true,
    render: renderDocx,
  },
  { id: 'html', label: 'Web page (HTML, with screenshots)', extension: 'html', mime: 'text/html', binary: false, render: renderHtml },
];

export const FORMAT_IDS: readonly FormatId[] = EXPORTERS.map((exporter) => exporter.id);

export function getExporter(id: FormatId): Exporter {
  const exporter = EXPORTERS.find((candidate) => candidate.id === id);
  if (!exporter) throw new Error(`Unknown format: ${id}`);
  return exporter;
}

export function isFormatId(value: unknown): value is FormatId {
  return typeof value === 'string' && (FORMAT_IDS as readonly string[]).includes(value);
}
