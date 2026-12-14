// SPDX-License-Identifier: Apache-2.0
// One request to an outside lookup service, with a time limit and a short
// retry.
//
// Europe PMC was slow and unsteady that day (the same 4 KB record took 2,
// 12, 21, 29 and 39 seconds, one request never finished, others got 502s).
// With no time limit the tool could show "Converting..." for minutes, and a
// 502 failed at once with no second try. The lookups share this helper.
//
// A quick failure (a refused request, a 429, a 5xx) is retried after 0.5 and
// 1.5 seconds: in a browser a 429 or 5xx often arrives without CORS headers,
// so it looks like a refused request. A request still waiting at
// the time limit is not retried: a slow service would only make the person
// wait twice as long. The limit is 30 seconds, because a slow answer is
// better than none (most of the slow answers above came within it).
//
// Returns { res, read, timedOut } for an answer to use, { res } for the last
// 429 or 5xx, or { error, timeout } when no answer came. The time limit also
// covers reading the body (a service that sends its
// headers and then stalls would otherwise hang the lookup), so callers read
// it with `await got.read()` (JSON by default), which ends the time limit.
// When it fires during the read, read() rejects and got.timedOut() is true.

export const LOOKUP_TIMEOUT_MS = 30000;
export const LOOKUP_BACKOFFS = [500, 1500];

export async function fetchWithRetry(url, init = {}, {
  fetch: f = fetch,
  sleep = defaultSleep,
  backoffs = LOOKUP_BACKOFFS,
  timeoutMs = LOOKUP_TIMEOUT_MS,
} = {}) {
  let last = null;
  for (let attempt = 0; attempt <= backoffs.length; attempt++) {
    // AbortController: Chrome 66, Safari 12.1, Firefox 57, Cloudflare Workers, Node 15.
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false;
    let keepTimer = false;
    const timer = controller ? setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs) : null;
    try {
      const res = await f(url, controller ? { ...init, signal: controller.signal } : init);
      if (res.status !== 429 && res.status < 500) {
        // The limit stays on until the body is read. A caller that does not
        // read the body (a 404) leaves it to run out: aborting a finished
        // request does nothing. In Node it must not hold the process open.
        keepTimer = true;
        if (timer && typeof timer.unref === 'function') timer.unref();
        return {
          res,
          timedOut: () => timedOut,
          async read(reader = (r) => r.json()) {
            try {
              return await reader(res);
            } finally {
              if (timer) clearTimeout(timer);
            }
          },
        };
      }
      last = { res };
    } catch (error) {
      if (timedOut) return { error, timeout: true };
      last = { error, timeout: false };
    } finally {
      if (timer && !keepTimer) clearTimeout(timer);
    }
    if (attempt < backoffs.length) await sleep(backoffs[attempt]);
  }
  return last;
}

function defaultSleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// An identifier as URL path segments: '/' stays readable. URLs treat '.',
// '..' and their %2E forms as moves up the path, so those segments are
// double-encoded: the request stays on the identifier and simply finds nothing.
export function idPath(id) {
  return encodeURIComponent(id)
    .replace(/%2F/gi, '/')
    .split('/')
    .map((seg) => (seg === '.' || seg === '..' ? seg.replace(/\./g, '%252E') : seg))
    .join('/');
}
