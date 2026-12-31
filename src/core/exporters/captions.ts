// Caption exporters: WebVTT and SRT.

import type { Transcript } from '../model';
import { speakerName } from '../model';
import { formatTimecode } from '../time';

interface Cue {
  startMs: number;
  endMs: number;
  speaker: string;
  text: string;
}

/** Gives each segment a start time and an end time that is later than the start. */
function toCues(transcript: Transcript): Cue[] {
  const cues: Cue[] = [];
  let cursor = 0;
  for (const segment of transcript.segments) {
    const startMs = segment.startMs ?? cursor;
    let endMs = segment.endMs ?? startMs + 2000;
    if (endMs <= startMs) endMs = startMs + 1000;
    cues.push({ startMs, endMs, speaker: speakerName(transcript, segment.speaker), text: segment.text });
    cursor = endMs;
  }
  return cues;
}

function escapeVtt(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\r?\n/g, ' ');
}

export function renderVtt(transcript: Transcript): string {
  const title = transcript.meeting.title.replace(/-->/g, '->').replace(/\r?\n/g, ' ');
  const parts: string[] = ['WEBVTT', '', `NOTE ${title}`, ''];
  toCues(transcript).forEach((cue, index) => {
    // Voice annotations allow character references, just like cue text.
    const voice = escapeVtt(cue.speaker.replace(/[\r\n]+/g, ' ').trim());
    parts.push(
      String(index + 1),
      `${formatTimecode(cue.startMs, '.')} --> ${formatTimecode(cue.endMs, '.')}`,
      `<v ${voice}>${escapeVtt(cue.text)}</v>`,
      '',
    );
  });
  return parts.join('\n');
}

export function renderSrt(transcript: Transcript): string {
  const parts: string[] = [];
  toCues(transcript).forEach((cue, index) => {
    parts.push(
      String(index + 1),
      `${formatTimecode(cue.startMs, ',')} --> ${formatTimecode(cue.endMs, ',')}`,
      `${cue.speaker}: ${cue.text.replace(/\r?\n/g, ' ')}`,
      '',
    );
  });
  return parts.join('\n');
}
