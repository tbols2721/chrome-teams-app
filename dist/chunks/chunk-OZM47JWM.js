// src/core/sync.ts
function tail(transcript, keep) {
  return keep > 0 ? { ...transcript, segments: transcript.segments.slice(keep) } : transcript;
}
function applyPatch(base, keep, patch) {
  return keep > 0 ? { ...patch, segments: [...base.segments.slice(0, keep), ...patch.segments] } : patch;
}
function nextRevision(last, now = Date.now()) {
  return Math.max(last + 1, now * 1e3);
}
var MAX_REVISION_STEPS = 30;
function addStep(steps, step) {
  return [...steps, step].slice(-MAX_REVISION_STEPS);
}
function keepSince(steps, since, current) {
  if (since === current.rev) return current.lines;
  const at = steps.findIndex((step) => step.rev === since);
  if (at < 0) return null;
  let keep = Number.POSITIVE_INFINITY;
  for (const step of steps.slice(at + 1)) keep = Math.min(keep, step.keep);
  return Number.isFinite(keep) ? keep : null;
}

export {
  tail,
  applyPatch,
  nextRevision,
  addStep,
  keepSince
};
