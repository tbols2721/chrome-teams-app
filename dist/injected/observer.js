"use strict";
(() => {
  // src/injected/observer.ts
  (() => {
    const FLAG = "__recapExportObserver";
    const scope = window;
    if (scope[FLAG]) return;
    scope[FLAG] = true;
    const PATTERN = /\/transcripts\/[^/?#]+\/(?:streamContent|content)(?:[?#]|$)/i;
    const MAX_CHARS = 25 * 1024 * 1024;
    let last = null;
    const deliver = () => {
      if (!last) return;
      try {
        window.postMessage({ source: "recap-export", type: "transcript-payload", url: last.url, body: last.body }, window.location.origin);
      } catch {
      }
    };
    const post = (url, body) => {
      if (typeof body !== "string" || body.length === 0 || body.length > MAX_CHARS) return;
      last = { url, body };
      deliver();
    };
    window.addEventListener("message", (event) => {
      if (event.source !== window) return;
      const data = event.data;
      if (data && data.source === "recap-export" && data.type === "payload-request") deliver();
    });
    const originalFetch = window.fetch;
    window.fetch = function patchedFetch(...args) {
      const promise = originalFetch.apply(this, args);
      try {
        const input = args[0];
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (PATTERN.test(url)) {
          promise.then((response) => response.ok ? response.clone().text() : "").then((body) => post(url, body)).catch(() => void 0);
        }
      } catch {
      }
      return promise;
    };
    const originalOpen = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function patchedOpen(method, url, ...rest) {
      try {
        const href = String(url);
        if (PATTERN.test(href)) {
          this.addEventListener("load", () => {
            try {
              if (this.status < 200 || this.status >= 300) return;
              if (this.responseType === "" || this.responseType === "text") post(href, this.responseText);
              else if (this.responseType === "json") post(href, JSON.stringify(this.response));
            } catch {
            }
          });
        }
      } catch {
      }
      return originalOpen.call(this, method, url, ...rest);
    };
  })();
})();
