export const MAX_FIELD = 8192;
export const MAX_RECORD_LINES = 20_000;
export const MAX_RECORD_BYTES = 4 * 1024 * 1024;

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
