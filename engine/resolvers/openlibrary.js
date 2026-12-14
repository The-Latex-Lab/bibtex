// SPDX-License-Identifier: Apache-2.0
// OpenLibrary ISBN resolver.
//
// Endpoint: https://openlibrary.org/api/books?bibkeys=ISBN:{isbn}&format=json&jscmd=data
// CORS: open (Access-Control-Allow-Origin: *).
//
// OpenLibrary's date format is famously inconsistent ("2023", "Jan 2023",
// "January 1, 2023", "2023-01-01"). We extract the year via regex and
// drop everything else.

import { splitAuthorName } from './_authorsplit.js';
import { sameTitle } from '../normalize/title-match.js';

export { sameTitle };

const ENDPOINT = 'https://openlibrary.org/api/books';
const SEARCH_ENDPOINT = 'https://openlibrary.org/search.json';

export async function resolveISBN(isbn, { fetch: f = fetch } = {}) {
  const url = `${ENDPOINT}?bibkeys=ISBN:${encodeURIComponent(isbn)}&format=json&jscmd=data`;
  let res;
  try {
    res = await f(url);
  } catch (e) {
    return { ok: false, error: 'network-error', message: e.message };
  }
  if (!res.ok) return { ok: false, error: 'upstream-error', status: res.status };

  // Non-JSON 200 (captive portal / filtering proxy) — classify rather
  // than throw. See the same guard in crossref.js.
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, error: 'malformed-response' };
  }
  const key = `ISBN:${isbn}`;
  const data = body?.[key];
  if (data) {
    // Open Library sometimes holds two edition records with the same ISBN,
    // and this API and its own /isbn/ page then name different books:
    // 1565920511 is "Making TeX Work", this API answered "Managing Internet
    // information services" by other authors.
    // When the two disagree on the title, the caller asks another source.
    const other = await isbnPageTitle(f, isbn);
    if (other && other.key !== data.key && !sameTitle(other.title, data.title)) {
      return { ok: false, error: 'conflict', candidates: [toCSL(data, isbn), { title: other.title }] };
    }
    return { ok: true, record: toCSL(data, isbn) };
  }

  // Fallback: OpenLibrary's search endpoint indexes more ISBNs than the
  // books-API jscmd=data view does, especially for non-English titles.
  //
  // `?isbn=` is NOT an exact filter, despite reading like one: a nonexistent ISBN returned `numFound: 2` and a
  // different unrelated book on each call, none of them carrying the
  // requested ISBN. Taking docs[0] on trust and stamping the queried
  // ISBN onto it (see toCSLFromSearch) fabricated a confident citation
  // for the wrong title — the exact failure the identifier-only design
  // exists to prevent.
  //
  // So the response is treated as a CANDIDATE and verified: accept a
  // document only if it actually carries the ISBN we asked for.
  // Unverifiable means not-found, which is honest and recoverable.
  //
  // This check is necessary but NOT sufficient: OpenLibrary's index
  // holds junk ISBNs, and records really do carry values like
  // 9999999999999, so a nonsense ISBN can still verify here. The
  // check-digit guard in normalize/identifiers.js is what stops those
  // reaching this code at all — the two layers cover different halves
  // of the problem and neither is redundant.
  //
  // `fields=` is REQUIRED, not an optimisation: search.json omits `isbn`
  // from its documents by default, so verifying against it without
  // asking for it would reject every legitimate match (the correct book came back with no isbn field at all).
  try {
    const sres = await f(
      `${SEARCH_ENDPOINT}?isbn=${encodeURIComponent(isbn)}&limit=5` +
      '&fields=key,title,author_name,first_publish_year,publisher,isbn,' +
      'editions,editions.key,editions.title,editions.publish_date,editions.isbn,editions.publisher',
    );
    if (sres.ok) {
      const sbody = await sres.json();
      const doc = (sbody?.docs ?? []).find(
        (d) => Array.isArray(d?.isbn) && d.isbn.some((v) => String(v).toUpperCase() === isbn.toUpperCase()),
      );
      if (doc) return { ok: true, record: toCSLFromSearch(doc, isbn) };
    }
  } catch {
    /* fall through */
  }
  return { ok: false, error: 'not-found' };
}

// Search-API documents describe the WORK: `first_publish_year` is the year
// the work first appeared, and `publisher` lists every edition's publisher.
// The edition with the requested ISBN comes back under `editions.docs`; its
// own date and publisher are the ones that belong in the citation (K&R
// 2nd ed., ISBN 9780131103627, was dated 1978 instead of 1988).
// Without that edition the year is left out rather than guessed.
function toCSLFromSearch(doc, isbn) {
  const record = { type: 'book' };
  const edition = (doc.editions?.docs ?? []).find(
    (e) => Array.isArray(e?.isbn) && e.isbn.some((v) => String(v).toUpperCase() === isbn.toUpperCase()),
  );
  const title = edition?.title ?? doc.title;
  if (title) record.title = cleanCatalogTitle(collapseWhitespace(title));
  if (Array.isArray(doc.author_name) && doc.author_name.length) {
    record.author = doc.author_name.map((s) => splitAuthorName(s)).filter(Boolean);
  }
  if (edition && Array.isArray(edition.publisher) && edition.publisher.length) {
    record.publisher = edition.publisher[0];
  }
  const year = edition ? String(edition.publish_date?.[0] ?? edition.publish_date ?? '').match(/\d{4}/)?.[0] : null;
  if (year) record.issued = { 'date-parts': [[Number(year)]] };
  record.ISBN = isbn;
  return record;
}

function toCSL(data, isbn) {
  const record = { type: 'book' };

  let title = data.title;
  if (data.subtitle) title = title ? `${title}: ${data.subtitle}` : data.subtitle;
  if (title) record.title = cleanCatalogTitle(collapseWhitespace(title));

  if (Array.isArray(data.authors) && data.authors.length) {
    record.author = data.authors
      .map((a) => splitAuthorName(a?.name))
      .filter(Boolean);
  }

  if (Array.isArray(data.publishers) && data.publishers.length) {
    record.publisher = data.publishers[0]?.name;
  }
  if (Array.isArray(data.publish_places) && data.publish_places.length) {
    record['publisher-place'] = data.publish_places[0]?.name;
  }

  const year = extractYear(data.publish_date);
  if (year) record.issued = { 'date-parts': [[year]] };

  record.ISBN = isbn;

  return record;
}

// The edition Open Library's /isbn/{isbn} page leads to: { key, title }.
// Null when it cannot be read (the lookup then goes on as before).
async function isbnPageTitle(f, isbn) {
  try {
    // A cross-check only: if the page is slow, the lookup goes on without it.
    const init = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? { signal: AbortSignal.timeout(8000) } : undefined;
    const res = await f(`https://openlibrary.org/isbn/${encodeURIComponent(isbn)}.json`, init);
    if (!res.ok) return null;
    const d = await res.json();
    return d?.title ? { key: d.key, title: d.subtitle ? `${d.title}: ${d.subtitle}` : d.title } : null;
  } catch {
    return null;
  }
}

// Library cataloguing notes in titles: "T[Subscript E]X applications",
// "A history of [pi symbol] (pi)" became visible text.
const GREEK = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', lambda: 'λ', mu: 'μ', pi: 'π', sigma: 'σ', omega: 'ω', theta: 'θ', phi: 'φ', psi: 'ψ', chi: 'χ' };
function cleanCatalogTitle(t) {
  return String(t)
    .replace(/\[(?:subscript|superscript)\s+([^\]]+)\]/gi, '$1')
    .replace(/\[[^\]]*?\bsymbol\]\s*\(([^)]+)\)/gi, (m, w) => GREEK[w.trim().toLowerCase()] ?? w.trim())
    .replace(/\s+/g, ' ').trim();
}

function extractYear(s) {
  if (!s) return null;
  const m = String(s).match(/(\d{4})/);
  return m ? Number(m[1]) : null;
}

function collapseWhitespace(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}
