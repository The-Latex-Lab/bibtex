// SPDX-License-Identifier: Apache-2.0
// DataCite DOI resolver.
//
// DOIs from data and software repositories (Zenodo, figshare, Dryad, many
// university repositories) are registered with DataCite, not CrossRef, so
// CrossRef answers 404 for them. This asks DataCite's REST API instead
// (https://api.datacite.org/dois/{doi}, JSON:API). It is called only after
// CrossRef said "not found" (see doi.js). DataCite allows cross-origin
// requests, so the browser widget calls it directly.
//
// DataCite's own `types.citeproc` value is not used: it calls preprints and
// software "article" (checked on real records). The CSL type
// comes from `resourceTypeGeneral`, and for the catch-all "Text" and "Other"
// from the repository's own label (`resourceType`, e.g. Zenodo's
// "Journal article"). Anything else becomes a plain `document` (BibTeX
// @misc), never a guessed type.
//
// Politeness: DataCite allows 1000 requests per 5 minutes per IP address to
// "identified" callers (a mailto= parameter or a User-Agent with an email)
// and 500 to others (DataCite support, "Is there a rate limit").
// Browsers cannot set User-Agent, so the contact goes in the
// query string, as for CrossRef. The address is not a secret.

import { normalizeSourceMarkup, decodeEntities } from '../normalize/richtext.js';
import { fetchWithRetry, idPath } from './_fetch.js';
import { mailtoQuery, serverHeaders } from '../config.js';
import { thesisGenre } from './crossref.js';
import { withoutPlaceholders } from '../normalize/placeholder-names.js';

const ENDPOINT = 'https://api.datacite.org/dois/';
const RETRY_BACKOFFS = [500, 1500];

export async function resolveDataCite(doi, { fetch: f = fetch, sleep = defaultSleep, mailto } = {}) {
  const encoded = idPath(doi);
  const url = `${ENDPOINT}${encoded}${mailtoQuery(mailto)}`;
  // In a browser a User-Agent would add a CORS preflight that the service
  // may refuse (Firefox and Safari send it, the same with CrossRef);
  // only server-side callers send it.
  const headers = { Accept: 'application/vnd.api+json' };
  serverHeaders(headers, mailto);

  // A time limit and a short retry on every request (_fetch.js).
  const got = await fetchWithRetry(url, { headers }, { fetch: f, sleep, backoffs: RETRY_BACKOFFS });
  if (!got.res) {
    return { ok: false, error: 'network-error', message: got.error?.message, timeout: !!got.timeout, service: 'datacite' };
  }
  const res = got.res;
  if (res.status === 404) return { ok: false, error: 'not-found', service: 'datacite' };
  if (res.status === 429) return { ok: false, error: 'rate-limited', status: 429, service: 'datacite' };
  if (!res.ok) return { ok: false, error: 'upstream-error', status: res.status, service: 'datacite' };

  let body;
  try {
    body = await got.read();
  } catch (e) {
    // The time limit ran out while the answer was still arriving.
    if (got.timedOut()) return { ok: false, error: 'network-error', message: e?.message, timeout: true, service: 'datacite' };
    return { ok: false, error: 'malformed-response', service: 'datacite' };
  }
  const attrs = body?.data?.attributes;
  if (!attrs || typeof attrs !== 'object') return { ok: false, error: 'malformed-response', service: 'datacite' };
  const record = toCSL(attrs, doi);
  // Titles and creators are mandatory in DataCite's schema, so this should
  // not happen; if it does, say so rather than make an empty citation.
  if (!record.title && !record.author?.length) {
    return {
      ok: false, error: 'incomplete-record', service: 'datacite',
      message: 'DataCite has this DOI but no title or author for it, so no citation can be made.',
    };
  }
  return { ok: true, record, source: 'datacite' };
}

function defaultSleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// resourceTypeGeneral -> CSL type, for the types whose meaning is clear.
const GENERAL_TYPE = {
  JournalArticle: 'article-journal',
  DataPaper: 'article-journal',
  Preprint: 'preprint',
  Book: 'book',
  BookChapter: 'chapter',
  ConferencePaper: 'paper-conference',
  ConferenceProceeding: 'book',
  Dissertation: 'thesis',
  Report: 'report',
  Dataset: 'dataset',
  Software: 'software',
  ComputationalNotebook: 'software',
};

// For "Text" and "Other": the repository's own label, matched as a whole
// phrase. Zenodo writes "Journal article", "Preprint", "Conference paper",
// "Book", "Book section", "Report", "Technical note", "Working paper",
// "Thesis"; figshare writes "Thesis", "Journal contribution", "Preprint".
const LABEL_TYPE = [
  [/^(?:journal (?:article|contribution)|article)$/i, 'article-journal'],
  [/^preprint$/i, 'preprint'],
  [/^conference (?:paper|contribution)$/i, 'paper-conference'],
  [/^(?:book (?:section|chapter)|chapter)$/i, 'chapter'],
  [/^book$/i, 'book'],
  [/^(?:report|technical (?:note|report)|working paper)$/i, 'report'],
  [/^(?:thesis|dissertation|doctoral thesis|master'?s? thesis|phd thesis)$/i, 'thesis'],
];

// Types whose citation names editors, and types that need the title of
// the journal or book they appeared in.
const EDITED = new Set(['book', 'chapter']);
const NEEDS_HOST = new Set(['article-journal', 'chapter', 'paper-conference']);

// Types that carry a meaningful version number (written as BibLaTeX
// `version`). Preprints and articles on Zenodo carry "1.0" by default, which
// is not part of how they are cited.
const VERSIONED = new Set(['software', 'dataset']);

export function toCSL(a, requestedDoi) {
  const record = {};
  const general = String(a.types?.resourceTypeGeneral ?? '');
  const label = String(a.types?.resourceType ?? '').trim();
  let type = GENERAL_TYPE[general];
  if (!type && (general === 'Text' || general === 'Other' || !general)) {
    type = LABEL_TYPE.find(([rx]) => rx.test(label))?.[1];
  }
  record.type = type ?? 'document';

  // Title: the main title has no titleType; a "Subtitle" is folded in the
  // way the CrossRef resolver does it.
  const titles = Array.isArray(a.titles) ? a.titles : [];
  const main = titles.find((t) => t?.title && !t.titleType) ?? titles.find((t) => t?.title);
  if (main) record.title = stripTrailingPeriod(normalizeSourceMarkup(String(main.title)));
  const sub = titles.find((t) => t?.title && t.titleType === 'Subtitle');
  if (sub && record.title) {
    const sep = /[:?!]$/.test(record.title.trim()) ? ' ' : ': ';
    record.title = stripTrailingPeriod(`${record.title.trim()}${sep}${normalizeSourceMarkup(String(sub.title))}`);
  }

  const authors = (Array.isArray(a.creators) ? a.creators : []).map(normalizeName).filter(Boolean);
  const real = withoutPlaceholders(authors);
  if (real.length) record.author = real;
  // Editors only where a citation names them (books, chapters). Repositories
  // use "Editor" loosely: Dryad lists every author of a dataset as an
  // Editor as well, which would print them twice.
  if (EDITED.has(record.type)) {
    const editors = (Array.isArray(a.contributors) ? a.contributors : [])
      .filter((c) => c?.contributorType === 'Editor').map(normalizeName).filter(Boolean);
    if (withoutPlaceholders(editors).length) record.editor = withoutPlaceholders(editors);
  }

  const publisher = typeof a.publisher === 'string' ? a.publisher : a.publisher?.name;
  if (publisher) record.publisher = normalizeSourceMarkup(String(publisher));

  // Where it was published: DataCite's `container`, else a related item the
  // record says it "IsPublishedIn" (DataCite schema 4.4 and later).
  const host = containerOf(a);
  if (host.title) record['container-title'] = normalizeSourceMarkup(String(host.title));
  if (host.volume) record.volume = String(host.volume);
  if (host.issue) record.issue = String(host.issue);
  const page = pageRange(host.firstPage, host.lastPage);
  if (page) record.page = page;

  // A journal article, chapter or conference paper whose record does not say
  // where it appeared cannot be written as one (BibTeX needs the journal or
  // book title and warns without it): it is a plain document instead.
  if (NEEDS_HOST.has(record.type) && !record['container-title']) record.type = 'document';

  const issued = issuedDate(a);
  if (issued) record.issued = issued;

  if (record.type === 'thesis') {
    const genre = thesisGenre(label);
    if (genre) record.genre = genre;
  }
  if (VERSIONED.has(record.type) && a.version != null && String(a.version).trim()) {
    record.version = String(a.version).trim();
  }

  // DataCite stores DOIs in lower case. DOIs are case-insensitive, so the
  // form the person asked for is kept when it is the same DOI.
  const doi = String(a.doi ?? '').trim();
  if (doi) {
    record.DOI = requestedDoi && requestedDoi.toLowerCase() === doi.toLowerCase() ? requestedDoi : doi;
  }
  return record;
}

function containerOf(a) {
  const c = a.container && typeof a.container === 'object' ? a.container : {};
  if (c.title) return c;
  const rel = (Array.isArray(a.relatedItems) ? a.relatedItems : [])
    .find((r) => r?.relationType === 'IsPublishedIn');
  if (!rel) return {};
  const t = Array.isArray(rel.titles) ? rel.titles.find((x) => x?.title) : null;
  return {
    title: t?.title,
    volume: rel.volume,
    issue: rel.issue,
    firstPage: rel.firstPage,
    lastPage: rel.lastPage,
  };
}

function pageRange(first, last) {
  const f = first != null ? String(first).trim() : '';
  const l = last != null ? String(last).trim() : '';
  if (f && l && f !== l) return `${f}-${l}`;
  return f || null;
}

// The "Issued" date when its year is the publication year; otherwise the
// publication year alone. Partial dates ("2020-05") keep what they have.
function issuedDate(a) {
  const year = Number.parseInt(a.publicationYear, 10);
  const dates = Array.isArray(a.dates) ? a.dates : [];
  const iss = dates.find((d) => d?.dateType === 'Issued' && d.date);
  const m = iss ? /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?/.exec(String(iss.date)) : null;
  if (m && (!Number.isFinite(year) || Number(m[1]) === year)) {
    const parts = [Number(m[1])];
    if (m[2] && Number(m[2]) >= 1 && Number(m[2]) <= 12) {
      parts.push(Number(m[2]));
      if (m[3] && Number(m[3]) >= 1 && Number(m[3]) <= 31) parts.push(Number(m[3]));
    }
    return { 'date-parts': [parts] };
  }
  return Number.isFinite(year) ? { 'date-parts': [[year]] } : null;
}

// Creators: structured names as given; organisations as one name; a
// personal name given only as "Family, Given" (Dryad) split at the comma.
function normalizeName(c) {
  if (!c) return null;
  const family = c.familyName ? clean(c.familyName) : '';
  const given = c.givenName ? clean(c.givenName) : '';
  if (family) return given ? { family, given } : { family };
  const name = c.name ? clean(c.name) : '';
  if (!name) return null;
  if (c.nameType === 'Organizational') return { literal: name };
  const comma = name.indexOf(',');
  if (c.nameType === 'Personal' && comma > 0 && name.indexOf(',', comma + 1) === -1) {
    const fam = name.slice(0, comma).trim();
    const giv = name.slice(comma + 1).trim();
    if (fam && giv) return { family: fam, given: giv };
  }
  return { literal: name };
}

function clean(s) {
  return String(decodeEntities(String(s))).replace(/\s+/g, ' ').trim();
}

function stripTrailingPeriod(s) {
  return String(s).replace(/\.\s*$/, '');
}
