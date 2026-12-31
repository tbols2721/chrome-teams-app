import {
  DEFAULT_MEMORY_SYNC_INTERVAL_MS,
  MIN_MEMORY_SYNC_INTERVAL_MS
} from "./chunk-R3P252KI.js";
import {
  AnthropicError
} from "./chunk-DNWH6DYJ.js";
import "./chunk-NZLE2WMY.js";

// node_modules/@anthropic-ai/sdk/tools/agent-toolset/node.browser.mjs
function nodeOnly(name) {
  throw new AnthropicError(`${name} requires Node.js or a Node-compatible runtime`);
}
var MEMORY_FLUSH_TIMEOUT_MS = 3e4;
var MARKER_PATH = ".anthropic-memory-store";
var SessionMemoryError = /* @__PURE__ */ (() => {
  class SessionMemoryError2 extends AnthropicError {
    constructor(message, cause) {
      super(message);
      if (cause !== void 0)
        this.cause = cause;
    }
  }
  SessionMemoryError2._errorName = "SessionMemoryError";
  return SessionMemoryError2;
})();
var SessionMemoryStores = class {
  constructor(_client, _opts) {
    nodeOnly("SessionMemoryStores");
  }
  get roots() {
    return nodeOnly("SessionMemoryStores");
  }
  get readOnlyRoots() {
    return nodeOnly("SessionMemoryStores");
  }
  download(_session) {
    return nodeOnly("SessionMemoryStores");
  }
  finish() {
    return nodeOnly("SessionMemoryStores");
  }
  /** @internal */
  syncAll(_final) {
    return nodeOnly("SessionMemoryStores");
  }
  /** @internal */
  restoreMissing() {
    return nodeOnly("SessionMemoryStores");
  }
  syncIfDue() {
    return nodeOnly("SessionMemoryStores");
  }
  /** @internal */
  writeFile() {
    return nodeOnly("SessionMemoryStores");
  }
  /** @internal */
  saveChangedFiles() {
    return nodeOnly("SessionMemoryStores");
  }
  flushWrites(_signal) {
    return nodeOnly("SessionMemoryStores");
  }
  dispose() {
    return nodeOnly("SessionMemoryStores");
  }
};
function setupSkills(_ctx) {
  return nodeOnly("setupSkills");
}
function extractSkillArchive(_resp, _dest) {
  return nodeOnly("extractSkillArchive");
}
function betaAgentToolset20260401(_ctx) {
  return nodeOnly("betaAgentToolset20260401");
}
function resolvePath(_ctx, _p) {
  return nodeOnly("resolvePath");
}
var BashTimeoutError = /* @__PURE__ */ (() => {
  class BashTimeoutError2 extends AnthropicError {
    constructor(timeoutMs) {
      super(`bash command timed out after ${timeoutMs}ms`);
      this.timeoutMs = timeoutMs;
    }
  }
  BashTimeoutError2._errorName = "BashTimeoutError";
  return BashTimeoutError2;
})();
var BashSession = class {
  constructor(_dir, _env) {
    nodeOnly("BashSession");
  }
  get closed() {
    return nodeOnly("BashSession");
  }
  exec(_command, _opts = {}) {
    return nodeOnly("BashSession");
  }
  close() {
    nodeOnly("BashSession");
  }
};
function betaBashTool(_ctx) {
  return nodeOnly("betaBashTool");
}
function betaReadTool(_ctx) {
  return nodeOnly("betaReadTool");
}
function betaWriteTool(_ctx) {
  return nodeOnly("betaWriteTool");
}
function betaEditTool(_ctx) {
  return nodeOnly("betaEditTool");
}
function betaGlobTool(_ctx) {
  return nodeOnly("betaGlobTool");
}
function betaGrepTool(_ctx) {
  return nodeOnly("betaGrepTool");
}
export {
  BashSession,
  BashTimeoutError,
  DEFAULT_MEMORY_SYNC_INTERVAL_MS,
  MARKER_PATH,
  MEMORY_FLUSH_TIMEOUT_MS,
  MIN_MEMORY_SYNC_INTERVAL_MS,
  SessionMemoryError,
  SessionMemoryStores,
  betaAgentToolset20260401,
  betaBashTool,
  betaEditTool,
  betaGlobTool,
  betaGrepTool,
  betaReadTool,
  betaWriteTool,
  extractSkillArchive,
  resolvePath,
  setupSkills
};
