// SPDX-License-Identifier: Apache-2.0
// arXiv resolver.
//
// arXiv does not send CORS headers, so a browser cannot fetch
// export.arxiv.org directly. In a browser, pass `endpoint` or
// configure({ arxivProxy }) (a proxy you run); on a server arXiv is asked
// directly. When arXiv gives no record, DataCite is asked instead.

import { adaptArxivAtom, adaptArxivFeed } from '../parsers/arxiv-atom.js';
import { resolveArxivViaDataCite } from './arxiv-datacite.js';
import { fetchWithRetry } from './_fetch.js';
import { setting } from '../config.js';

// A time limit on the request to arXiv: a
// request that hangs would never reach the DataCite fallback. No quick retry:
// arXiv asks for one request every 3 seconds (the proxy itself retries once,
// 3 s later). Through the proxy the limit covers its 8 s limit, a 3 s wait and
// one retry.
const ARXIV_TIMEOUT_DIRECT_MS = 15000;
const ARXIV_TIMEOUT_PROXY_MS = 21000;
const arxivLimit = (direct, timeoutMs) => timeoutMs ?? (direct ? ARXIV_TIMEOUT_DIRECT_MS : ARXIV_TIMEOUT_PROXY_MS);

const DIRECT_ENDPOINT = 'https://export.arxiv.org/api/query';

// A proxy (passed in, or configure({ arxivProxy })) speaks ?id= / ?ids=;
// without one, arXiv itself is asked.
function arxivTarget(endpoint, direct) {
  if (direct) return { base: endpoint ?? DIRECT_ENDPOINT, direct: true };
  const proxy = endpoint ?? setting('arxivProxy');
  return proxy ? { base: proxy, direct: false } : { base: DIRECT_ENDPOINT, direct: true };
}

// When arXiv does not give a record (refused, down, an error page, an empty
// answer), the paper's DataCite record is used instead (arXiv's
// firewall has refused automated requests for a whole night). Every
// arXiv paper has a DataCite DOI; on 523 real papers from 1992 to this month
// DataCite had every one, with the same authors, dates, category and journal
// DOI (tests/live/arxiv_datacite_coverage.mjs). The answer says
// which service gave it (`source`), so the error log can see arXiv failing.
export async function resolveArxiv(arxivId, opts = {}) {
  const first = await resolveArxivFromArxiv(arxivId, opts);
  if (first.ok || first.error === 'missing-domparser') return first.ok ? { ...first, source: first.source ?? 'arxiv' } : first;
  const fallback = await resolveArxivViaDataCite(arxivId, { fetch: opts.fetch, sleep: opts.sleep, timeoutMs: opts.timeoutMs, mailto: opts.mailto });
  if (fallback.ok) return keepRequestedVersion(fallback, arxivId);
  // Neither gave a record (the error log names both). arXiv's own answer
  // explains it best, unless arXiv could not be asked and DataCite says the
  // paper does not exist: then that stands.
  if (fallback.error === 'not-found' && first.error !== 'not-found') return { ...fallback, service: 'arxiv+datacite' };
  return { ...first, service: 'arxiv+datacite' };
}

async function resolveArxivFromArxiv(
  arxivId,
  { fetch: f = fetch, DOMParser: D, endpoint, direct: askDirect = false, timeoutMs } = {},
) {
  if (!D) {
    return {
      ok: false,
      error: 'missing-domparser',
      message:
        'arXiv resolver needs a DOMParser. Pass `{ DOMParser }` (native in browsers; @xmldom/xmldom in Node).',
    };
  }

  const { base, direct } = arxivTarget(endpoint, askDirect);
  const url = direct
    ? `${base}?id_list=${encodeURIComponent(arxivId)}`
    : `${base}?id=${encodeURIComponent(arxivId)}`;

  const got = await fetchWithRetry(url, {}, { fetch: f, backoffs: [], timeoutMs: arxivLimit(direct, timeoutMs) });
  if (!got.res) return { ok: false, error: 'network-error', message: got.error?.message, timeout: !!got.timeout };
  const res = got.res;
  if (!res.ok) return { ok: false, error: 'upstream-error', status: res.status };

  let xml;
  try {
    xml = await got.read((r) => r.text());
  } catch (e) {
    return { ok: false, error: 'network-error', message: e.message, timeout: got.timedOut() };
  }
  let doc;
  try {
    doc = new D().parseFromString(xml, 'application/xml');
  } catch (e) {
    return { ok: false, error: 'parse-error', message: e.message };
  }

  return keepRequestedVersion(adaptArxivAtom(doc), arxivId);
}

// An ID pasted without a version means "the paper", not "version 7"
//: keep the record unversioned, as the user wrote it. A pasted
// version is kept exactly.
function keepRequestedVersion(res, requested) {
  if (!res.ok || /v\d+$/.test(requested)) return res;
  const record = { ...res.record };
  if (record.eprint) record.eprint = record.eprint.replace(/v\d+$/, '');
  if (record.URL) record.URL = record.URL.replace(/v\d+$/, '');
  return { ...res, record };
}

/**
 * Resolve many arXiv IDs with ONE request (otherwise a 50-ID batch goes out
 * as 50 requests and hit the proxy's 30/minute limit; arXiv's API terms ask
 * for one request every 3 seconds). Returns results in input order, or
 * null when the endpoint has no batch mode (old proxy): callers then fall
 * back to one request per ID.
 */
export async function resolveArxivBatch(ids, { fetch: f = fetch, DOMParser: D, endpoint, direct: askDirect = false, timeoutMs } = {}) {
  if (!D) return null;
  const { base, direct } = arxivTarget(endpoint, askDirect);
  const url = direct
    ? `${base}?id_list=${ids.map(encodeURIComponent).join(',')}&max_results=${ids.length}`
    : `${base}?ids=${ids.map(encodeURIComponent).join(',')}`;
  const got = await fetchWithRetry(url, {}, { fetch: f, backoffs: [], timeoutMs: arxivLimit(direct, timeoutMs) });
  if (!got.res) {
    return fillFromDataCite(ids, ids.map(() => ({ ok: false, error: 'network-error', message: got.error?.message, timeout: !!got.timeout })), { fetch: f });
  }
  const res = got.res;
  if (res.status === 400 && !direct) return null; // proxy without ?ids=
  if (res.status === 429) return fillFromDataCite(ids, ids.map(() => ({ ok: false, error: 'rate-limited', status: 429 })), { fetch: f });
  if (!res.ok) return fillFromDataCite(ids, ids.map(() => ({ ok: false, error: 'upstream-error', status: res.status })), { fetch: f });
  let doc;
  try {
    doc = new D().parseFromString(await got.read((r) => r.text()), 'application/xml');
  } catch (e) {
    return fillFromDataCite(ids, ids.map(() => ({ ok: false, error: got.timedOut?.() ? 'network-error' : 'parse-error', message: e.message })), { fetch: f });
  }
  const byId = adaptArxivFeed(doc);
  const results = ids.map((id) => {
    const hit = byId.get(id);
    return hit ? { ...keepRequestedVersion(hit, id), source: 'arxiv' } : { ok: false, error: 'not-found' };
  });
  return fillFromDataCite(ids, results, { fetch: f });
}

// The IDs arXiv gave no record for, from DataCite, three at a time.
async function fillFromDataCite(ids, results, { fetch: f, concurrency = 3 } = {}) {
  const todo = results.map((r, i) => (r.ok ? -1 : i)).filter((i) => i >= 0);
  let next = 0;
  async function worker() {
    while (next < todo.length) {
      const i = todo[next++];
      const dc = await resolveArxivViaDataCite(ids[i], { fetch: f });
      if (dc.ok) results[i] = keepRequestedVersion(dc, ids[i]);
      else if (dc.error === 'not-found' && results[i].error !== 'not-found') results[i] = { ...dc, service: 'arxiv+datacite' };
      else results[i] = { ...results[i], service: 'arxiv+datacite' };
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  return results;
}
