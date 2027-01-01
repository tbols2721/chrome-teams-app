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

export const MAX_FIELD = 8192;
export const MAX_RECORD_LINES = 20_000;
export const MAX_RECORD_BYTES = 4 * 1024 * 1024;
export const MAX_LIBRARY_ENTRIES = 500;
export const MAX_LOCAL_BYTES = 128 * 1024 * 1024;

// Cap work before serialization, then measure actual UTF-8 bytes including JSON escaping.
export function recordBytes(value: unknown): number | null {
  let chars = 0, nodes = 0;
  const visit = (v: unknown, depth: number): boolean => {
    if (++nodes > 300_000 || depth > 12) return false;
    if (typeof v === 'string') {
      chars += v.length;
      return v.length <= MAX_FIELD && chars <= MAX_RECORD_BYTES;
    }
    if (v === null || typeof v === 'boolean' || typeof v === 'number') return true;
    if (Array.isArray(v)) return v.length <= MAX_RECORD_LINES && v.every(x => visit(x, depth + 1));
    if (typeof v !== 'object') return false;
    const keys = Object.keys(v);
    return keys.length <= 64 && keys.every(k => k.length <= 128 && visit((v as Record<string, unknown>)[k], depth + 1));
  };
  if (!visit(value, 0)) return null;
  const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
  return bytes <= MAX_RECORD_BYTES ? bytes : null;
}

export function snapshotFor(value: unknown, owner: string | null): unknown {
  if (!owner || !value || typeof value !== 'object' || !('owner' in value) || value.owner !== owner || !('snapshot' in value)) return null;
  return value.snapshot;
}
