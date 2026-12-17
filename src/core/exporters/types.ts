import type { Transcript } from '../model';

export type FormatId = 'txt' | 'md' | 'compact' | 'chunks' | 'vtt' | 'srt' | 'json' | 'csv' | 'docx' | 'html';

export interface ExportOptions {
  timestamps: boolean;
  header: boolean;
  /** The participant list in the header (with header on). */
  participants: boolean;
  /** Join consecutive lines from the same speaker (plain text and Markdown). */
  merge: boolean;
  chunkTokens: number;
  chunkOverlapTokens: number;
}

export interface Exporter {
  id: FormatId;
  label: string;
  extension: string;
  mime: string;
  /** Binary formats cannot go to the clipboard. */
  binary: boolean;
  render(transcript: Transcript, options: ExportOptions): string | Uint8Array;
}
