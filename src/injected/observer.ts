// The network observer. It runs in the MAIN world of the page, and only when
// the user turns on "network capture" in the options.
//
// What it does: it reads the BODY of responses whose URL looks like a
// transcript request, and gives the body to the content script.
// What it does not do: it does not read, store, or send request headers,
// cookies, or access tokens. It makes no network requests.

(() => {
  const FLAG = '__recapExportObserver';
  const scope = window as unknown as Record<string, unknown>;
  if (scope[FLAG]) return;
  scope[FLAG] = true;

  // Stream on SharePoint: .../media/transcripts/<id>/streamContent
  // Microsoft Graph:      .../transcripts/<id>/content
  const PATTERN = /\/transcripts\/[^/?#]+\/(?:streamContent|content)(?:[?#]|$)/i;
  const MAX_CHARS = 25 * 1024 * 1024;

  // The last payload stays here, because the page can load the transcript
  // before the content script starts. The content script asks for it.
  let last: { url: string; body: string } | null = null;

  const deliver = (): void => {
    if (!last) return;
    try {
      window.postMessage({ source: 'recap-export', type: 'transcript-payload', url: last.url, body: last.body }, window.location.origin);
    } catch {
      // A frame with an opaque origin cannot post to itself by origin. Ignore it.
    }
  };

  const post = (url: string, body: unknown): void => {
    if (typeof body !== 'string' || body.length === 0 || body.length > MAX_CHARS) return;
    last = { url, body };
    deliver();
  };

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const data = event.data as { source?: unknown; type?: unknown } | null;
    if (data && data.source === 'recap-export' && data.type === 'payload-request') deliver();
  });

  const originalFetch = window.fetch;
  window.fetch = function patchedFetch(this: unknown, ...args: Parameters<typeof fetch>): Promise<Response> {
    const promise = originalFetch.apply(this as typeof globalThis, args);
    try {
      const input = args[0];
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (PATTERN.test(url)) {
        promise
          .then((response) => (response.ok ? response.clone().text() : ''))
          .then((body) => post(url, body))
          .catch(() => undefined);
      }
    } catch {
      // The observer must not change how the page works.
    }
    return promise;
  };

  const originalOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function patchedOpen(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    try {
      const href = String(url);
      if (PATTERN.test(href)) {
        this.addEventListener('load', () => {
          try {
            if (this.status < 200 || this.status >= 300) return;
            if (this.responseType === '' || this.responseType === 'text') post(href, this.responseText);
            else if (this.responseType === 'json') post(href, JSON.stringify(this.response));
          } catch {
            // Ignore.
          }
        });
      }
    } catch {
      // Ignore.
    }
    return (originalOpen as (...values: unknown[]) => void).call(this, method, url, ...rest);
  };
})();
