// Screenshot images in chrome.storage.local: one key for each image
// ("shot:<id>", a JPEG data URL) and an index of the ids with their times
// ("shots:index"), so the clean-up does not load the images. The service
// worker writes (inside serial()); the pages read.

import { MAX_LOCAL_BYTES } from './capture-boundary';
import type { Transcript } from '../core/model';
import { shotKey, type Screenshot } from '../core/screenshots';

export const SHOT_INDEX_KEY = 'shots:index';
/** Images that no saved meeting uses are deleted after this time (Saved meetings off, or a meeting deleted elsewhere). */
export const ORPHAN_SHOT_MS = 2 * 86_400_000;
const MAX_IMAGE_CHARS = 12_000_000;
const IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

async function loadShotIndex(): Promise<Record<string, number>> {
  const stored = (await chrome.storage.local.get(SHOT_INDEX_KEY))[SHOT_INDEX_KEY] as unknown;
  return typeof stored === 'object' && stored !== null ? (stored as Record<string, number>) : {};
}

/** Worker only, inside serial(). */
export async function saveShotNow(id: string, image: string, takenAt: number): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || image.length > MAX_IMAGE_CHARS || !IMAGE.test(image)) return false;
  const index = await loadShotIndex();
  if (!(id in index) && Object.keys(index).length >= 2000) return false;
  index[id] = takenAt;
  const [used, replaced] = await Promise.all([chrome.storage.local.getBytesInUse(null), chrome.storage.local.getBytesInUse([shotKey(id), SHOT_INDEX_KEY])]);
  if (used - replaced + image.length + JSON.stringify(index).length + 1024 > MAX_LOCAL_BYTES) return false;
  await chrome.storage.local.set({ [shotKey(id)]: image, [SHOT_INDEX_KEY]: index });
  return true;
}

/** Worker only, inside serial(). */
export async function deleteShotsNow(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const index = await loadShotIndex();
  for (const id of ids) delete index[id];
  await chrome.storage.local.remove(ids.map(shotKey));
  await chrome.storage.local.set({ [SHOT_INDEX_KEY]: index });
}

/** Worker only, inside serial(). Deletes the images that no kept transcript uses and that are old. */
export async function pruneShotsNow(used: Set<string>, now = Date.now()): Promise<void> {
  const index = await loadShotIndex();
  const drop = Object.entries(index)
    .filter(([id, takenAt]) => !used.has(id) && (typeof takenAt !== 'number' || now - takenAt > ORPHAN_SHOT_MS))
    .map(([id]) => id);
  await deleteShotsNow(drop);
}

/** The transcript with the images of its screenshots, for the Word and Web page exports. Deleted images are left out. */
export async function withShotImages(transcript: Transcript): Promise<Transcript> {
  if (!transcript.screenshots || transcript.screenshots.length === 0) return transcript;
  const keys = transcript.screenshots.map((shot) => shotKey(shot.id));
  const stored = await chrome.storage.local.get(keys);
  const screenshots: Screenshot[] = [];
  for (const shot of transcript.screenshots) {
    const data = stored[shotKey(shot.id)] as unknown;
    if (typeof data === 'string' && IMAGE.test(data)) screenshots.push({ ...shot, data });
  }
  return { ...transcript, screenshots };
}

/** The formats that show the screenshot images. */
export function imageFormat(format: string): boolean {
  return format === 'docx' || format === 'html';
}

/** The ids of the screenshots of a transcript. */
export function shotIds(transcript: Transcript | null | undefined): string[] {
  return (transcript?.screenshots ?? []).map((shot) => shot.id);
}
