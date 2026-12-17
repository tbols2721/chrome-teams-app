// Reads the meeting title and date from the page.

export interface PageMeta {
  title: string;
  start: string | null;
}

// Teams names a recording "<title>-<YYYYMMDD>_<HHMMSS>-Meeting Recording.mp4".
const RECORDING_RE = /^(.*?)-(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})-Meeting (?:Recording|Transcript)/i;
const SUFFIX_RE = /\s*[|\-\u2013]\s*Microsoft (?:Teams|Stream|SharePoint).*$/i;
// Teams puts the open app and an unread count before the name: "(1) Calendar | Weekly sync".
const PREFIX_RE = /^(?:\(\d+\)\s*)?(?:(?:Chat|Calendar|Activity|Teams|Calls|Calling|Meet|OneDrive|Files|Apps|Copilot|Community|Communities)\s*\|\s*)?/i;

export function parseTitle(raw: string): PageMeta {
  const cleaned = raw.replace(/\.(mp4|vtt|docx)$/i, '').replace(SUFFIX_RE, '').trim().replace(PREFIX_RE, '').trim();
  const recording = RECORDING_RE.exec(cleaned);
  if (recording) {
    const [, name, year, month, day, hour, minute, second] = recording;
    // The time zone of the file name is not documented, so the time has no
    // zone and is used as written. The date is the useful part.
    return {
      title: (name ?? '').trim() || 'Meeting transcript',
      start: `${year}-${month}-${day}T${hour}:${minute}:${second}`,
    };
  }
  const generic = /^(Microsoft Teams|Teams|Stream|Calendar|Chat)$/i.test(cleaned);
  return { title: cleaned && !generic ? cleaned : 'Meeting transcript', start: null };
}

export function readMeetingMeta(doc: Document): PageMeta {
  const fromTitle = parseTitle(doc.title ?? '');
  if (fromTitle.title !== 'Meeting transcript') return fromTitle;
  // The top frame can have a generic title. A dialog or main heading has the meeting name.
  const heading = doc.querySelector('[role="dialog"] [role="heading"], [role="main"] [role="heading"], h1, h2');
  const text = (heading?.textContent ?? '').replace(/\s+/g, ' ').trim();
  return text && text.length <= 200 ? { title: text, start: fromTitle.start } : fromTitle;
}
