// src/core/model-filter.ts
var OPENAI_SKIP = /(audio|realtime|tts|transcribe|image|embed|search|moderation|instruct|computer|deep-research|codex|cyber|healthcare|law|rosalind|daybreak|-\d{4}-\d{2}-\d{2}$|-\d{4}$)/;
function keepModel(provider, id, catalog = false) {
  if (!/^[a-z0-9][a-z0-9._-]{1,99}$/.test(id)) return false;
  if (provider === "anthropic") {
    if (!id.startsWith("claude-") || /-\d{8}$/.test(id)) return false;
    if (/^claude-3/.test(id)) return false;
    return !(catalog && id.includes("mythos"));
  }
  if (!/^(gpt-\d|o\d)/.test(id) || OPENAI_SKIP.test(id)) return false;
  return !/^(gpt-3|gpt-4|o1)/.test(id);
}
function modelName(id) {
  if (id.startsWith("gpt-")) {
    const [version, ...rest] = id.slice(4).split("-");
    return [`GPT-${version}`, ...rest.map((word) => word.charAt(0).toUpperCase() + word.slice(1))].join(" ");
  }
  if (id.startsWith("claude-")) {
    const words = id.slice(7).split("-");
    const family = words.shift() ?? "";
    const version = words.join(".");
    return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)}${version ? ` ${version}` : ""}`;
  }
  return id;
}
function createdOf(model) {
  if (typeof model.created === "number") return model.created * 1e3;
  const parsed = model.created_at ? Date.parse(model.created_at) : Number.NaN;
  return Number.isNaN(parsed) ? 0 : parsed;
}
function cleanModelList(provider, raw, catalog = false, limit = 0) {
  const seen = /* @__PURE__ */ new Set();
  const kept = raw.filter((model) => typeof model?.id === "string" && keepModel(provider, model.id, catalog)).sort((a, b) => createdOf(b) - createdOf(a) || a.id.localeCompare(b.id)).filter((model) => seen.has(model.id) ? false : (seen.add(model.id), true)).map((model) => ({ id: model.id, name: model.display_name?.trim() || modelName(model.id) }));
  return limit > 0 ? kept.slice(0, limit) : kept;
}

export {
  keepModel,
  cleanModelList
};
