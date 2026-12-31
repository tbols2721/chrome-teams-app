import {
  shotKey
} from "./chunk-HIJ6B2WB.js";
import {
  LIBRARY_INDEX_KEY,
  PROJECTS_KEY,
  annotationsKey,
  chatKey,
  entryFor,
  expiredIds,
  hasAnnotations,
  isLibraryEntry,
  libraryItemKey,
  projectForSave,
  sanitizeAnnotations,
  sanitizeProjects,
  shotsInUse,
  transcriptId
} from "./chunk-IZ4A43WR.js";
import {
  isTranscript
} from "./chunk-QDUBCDHK.js";

// src/shared/screenshots.ts
var SHOT_INDEX_KEY = "shots:index";
var ORPHAN_SHOT_MS = 2 * 864e5;
var MAX_IMAGE_CHARS = 12e6;
var IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
async function loadShotIndex() {
  const stored = (await chrome.storage.local.get(SHOT_INDEX_KEY))[SHOT_INDEX_KEY];
  return typeof stored === "object" && stored !== null ? stored : {};
}
async function saveShotNow(id, image, takenAt) {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || image.length > MAX_IMAGE_CHARS || !IMAGE.test(image)) return false;
  const index = await loadShotIndex();
  index[id] = takenAt;
  await chrome.storage.local.set({ [shotKey(id)]: image, [SHOT_INDEX_KEY]: index });
  return true;
}
async function deleteShotsNow(ids) {
  if (ids.length === 0) return;
  const index = await loadShotIndex();
  for (const id of ids) delete index[id];
  await chrome.storage.local.remove(ids.map(shotKey));
  await chrome.storage.local.set({ [SHOT_INDEX_KEY]: index });
}
async function pruneShotsNow(used, now = Date.now()) {
  const index = await loadShotIndex();
  const drop = Object.entries(index).filter(([id, takenAt]) => !used.has(id) && (typeof takenAt !== "number" || now - takenAt > ORPHAN_SHOT_MS)).map(([id]) => id);
  await deleteShotsNow(drop);
}
async function withShotImages(transcript) {
  if (!transcript.screenshots || transcript.screenshots.length === 0) return transcript;
  const keys = transcript.screenshots.map((shot) => shotKey(shot.id));
  const stored = await chrome.storage.local.get(keys);
  const screenshots = [];
  for (const shot of transcript.screenshots) {
    const data = stored[shotKey(shot.id)];
    if (typeof data === "string" && IMAGE.test(data)) screenshots.push({ ...shot, data });
  }
  return { ...transcript, screenshots };
}
function imageFormat(format) {
  return format === "docx" || format === "html";
}
function shotIds(transcript) {
  return (transcript?.screenshots ?? []).map((shot) => shot.id);
}

// src/shared/library.ts
async function loadIndex() {
  const stored = await chrome.storage.local.get(LIBRARY_INDEX_KEY);
  const value = stored[LIBRARY_INDEX_KEY];
  return Array.isArray(value) ? value.filter(isLibraryEntry) : [];
}
async function loadItem(id) {
  const stored = await chrome.storage.local.get(libraryItemKey(id));
  const value = stored[libraryItemKey(id)];
  return isTranscript(value) ? value : null;
}
async function loadAnnotations(id) {
  const stored = await chrome.storage.local.get(annotationsKey(id));
  return sanitizeAnnotations(stored[annotationsKey(id)]);
}
async function saveAnnotations(id, annotations) {
  if (!hasAnnotations(annotations)) {
    await chrome.storage.local.remove(annotationsKey(id));
  } else {
    await chrome.storage.local.set({ [annotationsKey(id)]: { ...annotations, updatedAt: Date.now() } });
  }
}
async function loadProjects() {
  const stored = await chrome.storage.local.get(PROJECTS_KEY);
  return sanitizeProjects(stored[PROJECTS_KEY]);
}
function sortEntries(entries) {
  return [...entries].sort((a, b) => b.savedAt - a.savedAt);
}
var DELETED_KEY = "library:deleted";
var MAX_DELETED = 500;
var chain = Promise.resolve();
function serial(task) {
  const next = chain.then(task, task);
  chain = next.catch(() => void 0);
  return next;
}
async function deletedIds() {
  const stored = await chrome.storage.session.get(DELETED_KEY);
  const value = stored[DELETED_KEY];
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}
async function writeTranscriptNow(model, ended, activeProjectId = "", now = Date.now()) {
  const id = transcriptId(model);
  if ((await deletedIds()).includes(id)) return null;
  const all = await loadIndex();
  const projectId = projectForSave(
    all.find((item) => item.id === id),
    activeProjectId,
    await loadProjects()
  );
  const entry = entryFor(model, now, ended, projectId);
  const index = all.filter((item) => item.id !== id);
  await chrome.storage.local.set({ [libraryItemKey(entry.id)]: model, [LIBRARY_INDEX_KEY]: sortEntries([entry, ...index]) });
  return entry;
}
async function moveEntriesNow(ids, projectId) {
  const projects = await loadProjects();
  const target = projectId && projects.some((project) => project.id === projectId) ? projectId : null;
  const move = new Set(ids);
  const index = (await loadIndex()).map((entry) => move.has(entry.id) ? { ...entry, projectId: target } : entry);
  await chrome.storage.local.set({ [LIBRARY_INDEX_KEY]: index });
}
async function saveProjectNow(project) {
  const projects = (await loadProjects()).filter((item) => item.id !== project.id);
  await chrome.storage.local.set({ [PROJECTS_KEY]: sanitizeProjects([...projects, project]) });
}
async function deleteProjectNow(id) {
  const projects = (await loadProjects()).filter((item) => item.id !== id);
  const index = (await loadIndex()).map((entry) => entry.projectId === id ? { ...entry, projectId: null } : entry);
  await chrome.storage.local.set({ [PROJECTS_KEY]: projects, [LIBRARY_INDEX_KEY]: index });
}
async function deleteEntriesNow(ids, remember) {
  if (ids.length === 0) return;
  const drop = new Set(ids);
  const index = (await loadIndex()).filter((item) => !drop.has(item.id));
  const { used, unknown } = shotsInUse((await loadIndex()).filter((item) => drop.has(item.id)));
  const items = unknown.length > 0 ? await chrome.storage.local.get(unknown.map(libraryItemKey)) : {};
  await deleteShotsNow([...used, ...Object.values(items).flatMap((item) => shotIds(isTranscript(item) ? item : null))]);
  await chrome.storage.local.remove(ids.flatMap((id) => [libraryItemKey(id), annotationsKey(id), chatKey(id)]));
  await chrome.storage.local.set({ [LIBRARY_INDEX_KEY]: index });
  if (remember) {
    const deleted = [...(await deletedIds()).filter((id) => !drop.has(id)), ...ids].slice(-MAX_DELETED);
    await chrome.storage.session.set({ [DELETED_KEY]: deleted });
  }
}
async function replaceEntryNow(oldId, newId) {
  if (oldId === newId) return;
  const index = await loadIndex();
  const old = index.find((entry) => entry.id === oldId);
  const next = index.find((entry) => entry.id === newId);
  if (!old || !next) return;
  const stored = await chrome.storage.local.get([annotationsKey(oldId), chatKey(oldId), annotationsKey(newId), chatKey(newId)]);
  const moved = {};
  for (const key of [annotationsKey, chatKey]) {
    if (stored[key(oldId)] !== void 0 && stored[key(newId)] === void 0) moved[key(newId)] = stored[key(oldId)];
  }
  if (Object.keys(moved).length > 0) await chrome.storage.local.set(moved);
  if (old.projectId && !next.projectId) await moveEntriesNow([newId], old.projectId);
  await deleteEntriesNow([oldId], false);
}
async function pruneLibraryNow(days, now = Date.now()) {
  const index = await loadIndex();
  const ids = expiredIds(index, days, now);
  await deleteEntriesNow(ids, false);
  const kept = await loadIndex();
  const { used, unknown } = shotsInUse(kept);
  if (unknown.length > 0) {
    const items = await chrome.storage.local.get(unknown.map(libraryItemKey));
    const found = /* @__PURE__ */ new Map();
    for (const id of unknown) {
      const item = items[libraryItemKey(id)];
      const shots = shotIds(isTranscript(item) ? item : null);
      found.set(id, shots);
      for (const shot of shots) used.add(shot);
    }
    await chrome.storage.local.set({ [LIBRARY_INDEX_KEY]: kept.map((entry) => found.has(entry.id) ? { ...entry, shots: found.get(entry.id) } : entry) });
  }
  await pruneShotsNow(used, now);
  if (days > 0) {
    const kept2 = new Set(index.map((entry) => entry.id));
    const limit = now - days * 864e5;
    const all = await chrome.storage.local.get((await localKeys()).filter((key) => key.startsWith("notes:") || key.startsWith("chat:")));
    const orphans = Object.entries(all).filter(([key, value]) => {
      const prefix = key.startsWith("notes:") ? "notes:" : key.startsWith("chat:") ? "chat:" : null;
      if (!prefix || kept2.has(key.slice(prefix.length))) return false;
      const updatedAt = value?.updatedAt;
      return typeof updatedAt !== "number" || updatedAt < limit;
    }).map(([key]) => key);
    if (orphans.length > 0) await chrome.storage.local.remove(orphans);
  }
  return ids.length;
}
async function purgeLibraryNow() {
  await deleteEntriesNow((await loadIndex()).map((entry) => entry.id), true);
  const left = (await localKeys()).filter((key) => key.startsWith("notes:") || key.startsWith("chat:"));
  if (left.length > 0) await chrome.storage.local.remove(left);
  await pruneShotsNow(/* @__PURE__ */ new Set(), Date.now());
}
async function localKeys() {
  const area = chrome.storage.local;
  if (typeof area.getKeys === "function") return area.getKeys();
  return Object.keys(await chrome.storage.local.get(null));
}

export {
  saveShotNow,
  deleteShotsNow,
  withShotImages,
  imageFormat,
  loadIndex,
  loadItem,
  loadAnnotations,
  saveAnnotations,
  loadProjects,
  serial,
  writeTranscriptNow,
  moveEntriesNow,
  saveProjectNow,
  deleteProjectNow,
  deleteEntriesNow,
  replaceEntryNow,
  pruneLibraryNow,
  purgeLibraryNow
};
