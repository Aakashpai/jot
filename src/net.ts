/**
 * Counts every byte this page (or its worker) uploads: fetch and XHR request bodies, beacons, WebSocket messages.
 * Jot never uploads anything; the only network use is downloading the speech model, which sends no body. So the
 * number shown stays 0, and if a future change ever uploads something, it shows up here first.
 */
const size = (b: unknown): number =>
  b == null ? 0 : typeof b === 'string' ? new TextEncoder().encode(b).length : b instanceof Blob ? b.size : b instanceof ArrayBuffer || ArrayBuffer.isView(b) ? b.byteLength : String(b).length;

export function countUploads(onSent: (bytes: number) => void) {
  const g = globalThis as typeof globalThis & { __jotCounting?: boolean };
  if (g.__jotCounting) return;
  g.__jotCounting = true;
  const report = (n: number) => { if (n > 0) onSent(n); };
  const fetch0 = g.fetch.bind(g);
  g.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    report(init?.body != null ? size(init.body) : req && !['GET', 'HEAD'].includes(req.method) ? Number(req.headers.get('content-length')) || 1 : 0);
    return fetch0(input, init);
  };
  if (typeof XMLHttpRequest !== 'undefined') {
    const send0 = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.send = function (body?: Document | XMLHttpRequestBodyInit | null) { report(size(body)); return send0.call(this, body); };
  }
  if (typeof navigator !== 'undefined' && 'sendBeacon' in navigator) {
    const beacon0 = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url, data) => { report(size(data) || 1); return beacon0(url, data); };
  }
  if (typeof WebSocket !== 'undefined') {
    const ws0 = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) { report(size(data)); return ws0.call(this, data); };
  }
}
