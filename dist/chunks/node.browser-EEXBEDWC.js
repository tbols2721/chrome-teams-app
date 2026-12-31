import {
  AnthropicError
} from "./chunk-DNWH6DYJ.js";
import "./chunk-NZLE2WMY.js";

// node_modules/@anthropic-ai/sdk/internal/node.browser.mjs
function unavailable(module) {
  return new Proxy({}, {
    get(_target, property) {
      if (typeof property === "symbol")
        return void 0;
      throw new AnthropicError(`\`${module}.${property}\` is not available in this environment; it needs a Node.js-compatible runtime`);
    }
  });
}
var buffer = /* @__PURE__ */ unavailable("buffer");
var child_process = /* @__PURE__ */ unavailable("child_process");
var crypto = /* @__PURE__ */ unavailable("crypto");
var events = /* @__PURE__ */ unavailable("events");
var fs = /* @__PURE__ */ unavailable("fs");
var os = /* @__PURE__ */ unavailable("os");
var path = /* @__PURE__ */ unavailable("path");
var readline = /* @__PURE__ */ unavailable("readline");
var stream = /* @__PURE__ */ unavailable("stream");
var util = /* @__PURE__ */ unavailable("util");
var worker_threads = /* @__PURE__ */ unavailable("worker_threads");
export {
  buffer,
  child_process,
  crypto,
  events,
  fs,
  os,
  path,
  readline,
  stream,
  util,
  worker_threads
};
