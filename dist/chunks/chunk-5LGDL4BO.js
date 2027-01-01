import {
  shotKey
} from "./chunk-ZGT3CCAX.js";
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
} from "./chunk-HICVFTOT.js";
import {
  isTranscript
} from "./chunk-ZTCAO2RM.js";

// src/core/record-limits.ts
var MAX_FIELD = 8192;
var MAX_RECORD_LINES = 2e4;
var MAX_RECORD_BYTES = 4 * 1024 * 1024;
function recordBytes(value) {
  let chars = 0, nodes = 0;
  const visit = (v, depth) => {
    if (++nodes > 3e5 || depth > 12) return false;
    if (typeof v === "string") {
      chars += v.length;
      return v.length <= MAX_FIELD && chars <= MAX_RECORD_BYTES;
    }
    if (v === null || typeof v === "boolean" || typeof v === "number") return true;
    if (Array.isArray(v)) return v.length <= MAX_RECORD_LINES && v.every((x) => visit(x, depth + 1));
    if (typeof v !== "object") return false;
    const keys = Object.keys(v);
    return keys.length <= 64 && keys.every((k) => k.length <= 128 && visit(v[k], depth + 1));
  };
  if (!visit(value, 0)) return null;
  const bytes = new TextEncoder().encode(JSON.stringify(value)).length;
  return bytes <= MAX_RECORD_BYTES ? bytes : null;
}

// src/shared/capture-boundary.ts
var TEAMS = /* @__PURE__ */ new Set(["https://teams.microsoft.com", "https://teams.cloud.microsoft", "https://gov.teams.microsoft.us", "https://dod.teams.microsoft.us"]);
var OPTIONAL_RECAP = /* @__PURE__ */ new Set(["https://*.sharepoint.com/*", "https://*.sharepoint.us/*", "https://*.sharepoint-mil.us/*"]);
var isTeamsOrigin = (origin) => TEAMS.has(origin);
var isCapturePattern = (pattern) => OPTIONAL_RECAP.has(pattern) || [...TEAMS].some((origin) => pattern === origin + "/*");
function recordingScope(sender) {
  try {
    if (sender.tab?.id === void 0 || sender.frameId === void 0 || !sender.documentId || !sender.url || !sender.tab.url) return null;
    const frame = new URL(sender.url), top = new URL(sender.tab.url);
    if (!isTeamsOrigin(top.origin) || !isTeamsOrigin(frame.origin) || sender.origin !== frame.origin) return null;
    if (frame.href.length > 8192 || top.href.length > 8192) return null;
    return JSON.stringify([sender.tab.id, sender.frameId, sender.documentId, top.href, frame.href]);
  } catch {
    return null;
  }
}
var MAX_LIBRARY_ENTRIES = 500;
var MAX_LOCAL_BYTES = 128 * 1024 * 1024;
function snapshotFor(value, owner) {
  if (!owner || !value || typeof value !== "object" || !("owner" in value) || value.owner !== owner || !("snapshot" in value)) return null;
  return value.snapshot;
}

// src/shared/screenshots.ts
var receiptKey = (id) => "shot-receipt:v1:" + id;
var SHOT_INDEX_KEY = "shots:index";
var ORPHAN_SHOT_MS = 2 * 864e5;
var MAX_IMAGE_CHARS = 12e6;
var IMAGE = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;
async function loadShotIndex() {
  const stored = (await chrome.storage.local.get(SHOT_INDEX_KEY))[SHOT_INDEX_KEY];
  return typeof stored === "object" && stored !== null ? stored : {};
}
async function saveShotNow(id, image, takenAt, meeting) {
  if (!/^rec-[0-9]{1,16}$/.test(meeting)) return null;
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || image.length > MAX_IMAGE_CHARS || !IMAGE.test(image)) return null;
  const index = await loadShotIndex();
  if (id in index || Object.keys(index).length >= 2e3 || await chrome.storage.local.getBytesInUse(shotKey(id)) > 0) return null;
  index[id] = takenAt;
  const [used, replaced] = await Promise.all([chrome.storage.local.getBytesInUse(null), chrome.storage.local.getBytesInUse([shotKey(id), SHOT_INDEX_KEY])]);
  if (used - replaced + image.length + JSON.stringify(index).length + 1024 > MAX_LOCAL_BYTES) return null;
  const receipt = crypto.randomUUID();
  await chrome.storage.local.set({ [shotKey(id)]: image, [receiptKey(id)]: { meeting, receipt }, [SHOT_INDEX_KEY]: index });
  return receipt;
}
async function deleteShotsNow(ids) {
  if (ids.length === 0) return;
  const index = await loadShotIndex();
  for (const id of ids) delete index[id];
  await chrome.storage.local.remove(ids.flatMap((id) => [shotKey(id), receiptKey(id)]));
  await chrome.storage.local.set({ [SHOT_INDEX_KEY]: index });
}
function matches(value, meeting, ref) {
  const v = value;
  return !!v && v.meeting === meeting && v.receipt === ref.receipt;
}
async function owned(refs, meeting) {
  const candidates = refs.filter((r) => typeof r.receipt === "string" && r.receipt.length === 36);
  if (!candidates.length) return [];
  const receipts = await chrome.storage.local.get(candidates.map((r) => receiptKey(r.id)));
  return candidates.filter((r) => matches(receipts[receiptKey(r.id)], meeting, r));
}
async function deleteOwnedShotsNow(refs, meeting, retained) {
  const allowed = await owned(refs.filter((r) => !retained.has(r.id)), meeting);
  if (!allowed.length) return false;
  await deleteShotsNow(allowed.map((r) => r.id));
  return true;
}
var SHOT_NOTICE = "Some screenshots are unavailable and are not exported. Older images without proof of capture are not shown or changed.";
async function pruneShotsNow(used, now = Date.now()) {
  const index = await loadShotIndex();
  const drop = Object.entries(index).filter(([id, takenAt]) => !used.has(id) && (typeof takenAt !== "number" || now - takenAt > ORPHAN_SHOT_MS)).map(([id]) => id);
  await deleteShotsNow(drop);
}
async function withShotImages(transcript) {
  if (!transcript.screenshots || transcript.screenshots.length === 0) return transcript;
  const meeting = transcript.capture.recordingId;
  if (!meeting || transcript.capture.method !== "captions") return { ...transcript, screenshots: [] };
  const verified = await owned(transcript.screenshots, meeting);
  if (!verified.length) return { ...transcript, screenshots: [] };
  const keys = verified.flatMap((shot) => [shotKey(shot.id), receiptKey(shot.id)]);
  const stored = await chrome.storage.local.get(keys);
  const screenshots = [];
  for (const shot of verified) {
    const data = stored[shotKey(shot.id)];
    if (matches(stored[receiptKey(shot.id)], meeting, shot) && typeof data === "string" && IMAGE.test(data)) screenshots.push({ ...shot, data });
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
  const size = recordBytes(model);
  if (size === null || !isTranscript(model)) throw new Error("Recording exceeds the supported size or format.");
  const id = transcriptId(model);
  if ((await deletedIds()).includes(id)) return null;
  const all = await loadIndex();
  if (!all.some((item) => item.id === id) && all.length >= MAX_LIBRARY_ENTRIES) throw new Error("Saved meetings is full. Delete older meetings to free space.");
  const projectId = projectForSave(
    all.find((item) => item.id === id),
    activeProjectId,
    await loadProjects()
  );
  const entry = entryFor(model, now, ended, projectId);
  const index = all.filter((item) => item.id !== id);
  const updates = { [libraryItemKey(entry.id)]: model, [LIBRARY_INDEX_KEY]: sortEntries([entry, ...index]) };
  const [used, replaced] = await Promise.all([chrome.storage.local.getBytesInUse(null), chrome.storage.local.getBytesInUse(Object.keys(updates))]);
  const indexBytes = new TextEncoder().encode(JSON.stringify(updates[LIBRARY_INDEX_KEY])).length;
  if (used - replaced + size + indexBytes + 1024 > MAX_LOCAL_BYTES) throw new Error("Saved meetings is full. Delete older meetings to free space.");
  await chrome.storage.local.set(updates);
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
async function retainedShots(entries) {
  const { used, unknown } = shotsInUse(entries);
  for (const id of unknown) for (const shot of shotIds(await loadItem(id))) used.add(shot);
  return used;
}
async function deleteMeetingShotNow(meeting, ref) {
  const other = (await loadIndex()).filter((entry) => entry.id !== meeting);
  return deleteOwnedShotsNow([ref], meeting, await retainedShots(other));
}
async function deleteEntriesNow(ids, remember) {
  if (ids.length === 0) return;
  const drop = new Set(ids);
  const all = await loadIndex();
  const index = all.filter((item) => !drop.has(item.id));
  const removed = all.filter((item) => drop.has(item.id) && (!item.shots || item.shots.length));
  if (removed.length) {
    const retained = await retainedShots(index);
    for (const entry of removed) {
      const shots = (await loadItem(entry.id))?.screenshots ?? [];
      await deleteOwnedShotsNow(shots, entry.id, retained);
    }
  }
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
  MAX_FIELD,
  recordBytes,
  isCapturePattern,
  recordingScope,
  snapshotFor,
  saveShotNow,
  SHOT_NOTICE,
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
  deleteMeetingShotNow,
  deleteEntriesNow,
  replaceEntryNow,
  pruneLibraryNow,
  purgeLibraryNow
};
