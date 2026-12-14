// SPDX-License-Identifier: Apache-2.0
// Google Books ISBN resolver — fallback when OpenLibrary returns no
// data for an ISBN. Anonymous quota is ~1000/IP/day; for our usage
// (fallback only) it's plenty. Key-bearing access is not used because
// the key can't ship in JS securely.

import { splitAuthorName } from './_authorsplit.js';

const ENDPOINT = 'https://www.googleapis.com/books/v1/volumes';

/**
 * @param {string} isbn
 * @param {object} opts
 * @param {string} [opts.apiKey]   server-side only: your own Google Books key.
 *   Anonymous calls share one Google project whose daily quota is often used up
 *   (HTTP 429 all day).
 * @param {string} [opts.proxy]    browser: a server of yours that holds the key
 *   and answers ?isbn=<isbn> by running this same function.
 */
export async function resolveISBNGoogle(isbn, { fetch: f = fetch, apiKey, proxy } = {}) {
  if (proxy) return viaProxy(isbn, proxy, f);
  const url = `${ENDPOINT}?q=isbn:${encodeURIComponent(isbn)}&maxResults=10` +
    (apiKey ? `&key=${encodeURIComponent(apiKey)}` : '');
  let res;
  try {
    res = await f(url);
  } catch (e) {
    // The URL carries our key: never pass a fetch error's text on with it.
    return { ok: false, error: 'network-error', message: apiKey ? 'Could not reach Google Books.' : e.message };
  }
  if (res.status === 429) return { ok: false, error: 'quota-exceeded' };
  if (!res.ok) return { ok: false, error: 'upstream-error', status: res.status };

  // Non-JSON 200 (captive portal / filtering proxy) — classify rather
  // than throw. See the same guard in crossref.js.
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: 'malformed-response' };
  }
  // `q=isbn:` is a search, not an exact lookup: accept only a volume that
  // carries the ISBN asked for (the OpenLibrary search fallback
  // already does the same check). Otherwise it is not found, never a
  // different book.
  const item = (body?.items ?? []).find((it) => carriesISBN(it?.volumeInfo, isbn));
  if (!item) return { ok: false, error: 'not-found' };

  return { ok: true, record: toCSL(item.volumeInfo ?? {}, isbn) };
}

async function viaProxy(isbn, proxy, f) {
  let res;
  try {
    res = await f(`${proxy}?isbn=${encodeURIComponent(isbn)}`);
  } catch (e) {
    return { ok: false, error: 'network-error', message: e.message };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: 'malformed-response' };
  }
  if (body?.ok && body.record) return { ok: true, record: body.record };
  return { ok: false, error: body?.error || 'upstream-error', status: res.status };
}

// ISBN-10 and ISBN-13 name the same book (978 prefix, new check digit).
export function isbnVariants(isbn) {
  const s = String(isbn).toUpperCase().replace(/[-\s]/g, '');
  const out = new Set([s]);
  if (s.length === 10) {
    const core = '978' + s.slice(0, 9);
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += (i % 2 ? 3 : 1) * Number(core[i]);
    out.add(core + ((10 - (sum % 10)) % 10));
  } else if (s.length === 13 && s.startsWith('978')) {
    const core = s.slice(3, 12);
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += (10 - i) * Number(core[i]);
    const check = (11 - (sum % 11)) % 11;
    out.add(core + (check === 10 ? 'X' : String(check)));
  }
  return out;
}

function carriesISBN(info, isbn) {
  const wanted = isbnVariants(isbn);
  return (info?.industryIdentifiers ?? []).some(
    (x) => (x.type === 'ISBN_13' || x.type === 'ISBN_10') && wanted.has(String(x.identifier).toUpperCase().replace(/[-\s]/g, '')),
  );
}

function toCSL(info, isbn) {
  const record = { type: 'book' };

  let title = info.title;
  if (info.subtitle) title = title ? `${title}: ${info.subtitle}` : info.subtitle;
  if (title) record.title = title;

  if (Array.isArray(info.authors) && info.authors.length) {
    record.author = info.authors.map(splitAuthorName).filter(Boolean);
  }

  if (info.publisher) record.publisher = info.publisher;

  const year = extractYear(info.publishedDate);
  if (year) record.issued = { 'date-parts': [[year]] };

  // Prefer ISBN-13 from the response; fall back to the query ISBN
  const ids = info.industryIdentifiers ?? [];
  const isbn13 = ids.find((x) => x.type === 'ISBN_13')?.identifier;
  const isbn10 = ids.find((x) => x.type === 'ISBN_10')?.identifier;
  record.ISBN = isbn13 ?? isbn10 ?? isbn;

  return record;
}

function extractYear(s) {
  if (!s) return null;
  const m = String(s).match(/(\d{4})/);
  return m ? Number(m[1]) : null;
}
