// Browser-supplied document identity, never a location supplied in a page message.
const TEAMS = new Set(['https://teams.microsoft.com', 'https://teams.cloud.microsoft', 'https://gov.teams.microsoft.us', 'https://dod.teams.microsoft.us']);
const OPTIONAL_RECAP = new Set(['https://*.sharepoint.com/*', 'https://*.sharepoint.us/*', 'https://*.sharepoint-mil.us/*']);
export const isTeamsOrigin = (origin: string): boolean => TEAMS.has(origin);
export const isCapturePattern = (pattern: string): boolean => OPTIONAL_RECAP.has(pattern) || [...TEAMS].some(origin => pattern === origin + '/*');

export function recordingScope(sender: chrome.runtime.MessageSender): string | null {
  try {
    if (sender.tab?.id === undefined || sender.frameId === undefined || !sender.documentId || !sender.url || !sender.tab.url) return null;
    const frame = new URL(sender.url), top = new URL(sender.tab.url);
    if (!isTeamsOrigin(top.origin) || !isTeamsOrigin(frame.origin) || sender.origin !== frame.origin) return null;
    if (frame.href.length > 8192 || top.href.length > 8192) return null;
    return JSON.stringify([sender.tab.id, sender.frameId, sender.documentId, top.href, frame.href]);
  } catch { return null; }
}

export { MAX_FIELD, MAX_RECORD_LINES, MAX_RECORD_BYTES, recordBytes } from '../core/record-limits';
export const MAX_LIBRARY_ENTRIES = 500;
export const MAX_LOCAL_BYTES = 128 * 1024 * 1024;

export function snapshotFor(value: unknown, owner: string | null): unknown {
  if (!owner || !value || typeof value !== 'object' || !('owner' in value) || value.owner !== owner || !('snapshot' in value)) return null;
  return value.snapshot;
}
