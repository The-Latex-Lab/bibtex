// SPDX-License-Identifier: Apache-2.0
// CrossRef DOI resolver.
//
// CrossRef returns CSL-JSON-flavoured records via /works/{doi}. We
// normalize the response down to the subset of CSL-JSON the writer
// uses, dropping fields we never emit (abstract, references, indexed,
// etc.) so logs and tests show only the load-bearing data.
//
// Politeness: we identify via the mailto query param (and, server-side
// only, the User-Agent) to enter CrossRef's "polite pool": 10 requests a
// second and 3 at a time per caller (its own headers). The
// mailto is not a secret.

import { normalizeSourceMarkup, decodeEntities } from '../normalize/richtext.js';
import { fetchWithRetry, idPath } from './_fetch.js';
import { mailtoQuery, serverHeaders } from '../config.js';
import { withoutPlaceholders } from '../normalize/placeholder-names.js';

const ENDPOINT = 'https://api.crossref.org/works/';

export async function resolveDOI(doi, { fetch: f = fetch, sleep = defaultSleep, timeoutMs, mailto } = {}) {
  // `encodeURI` leaves `?`, `#`, `&` raw — fine for >99% of DOIs but a
  // DOI containing `?` would be parsed as path+query. Encode every
  // reserved char, then put `/` back so the path stays human-readable
  // in logs.
  const encoded = idPath(doi);
  const url = `${ENDPOINT}${encoded}${mailtoQuery(mailto)}`;
  // CrossRef occasionally throws 429 even under the polite pool when
  // a batch lands at a hot moment. One bounded retry with backoff
  // converts those into successes without amplifying load.
  const RETRY_BACKOFFS = [500, 1500];
  const headers = { Accept: 'application/json' };
  // Only server-side callers send a User-Agent: Firefox and Safari send one
  // a page sets, which makes them ask CrossRef's permission first, and
  // CrossRef's answer does not allow that header, so every lookup failed.
  serverHeaders(headers, mailto);
  // A time limit and a short retry on every request (_fetch.js).
  // In a browser CrossRef's 429 has no CORS header, so it arrives as a
  // failed request, not a 429: those are retried the same way.
  const got = await fetchWithRetry(url, { headers }, { fetch: f, sleep, backoffs: RETRY_BACKOFFS, ...(timeoutMs ? { timeoutMs } : {}) });
  if (!got.res) return { ok: false, error: 'network-error', message: got.error?.message, timeout: !!got.timeout };
  const res = got.res;
  if (res.status === 404) return { ok: false, error: 'not-found' };
  if (!res.ok) return { ok: false, error: 'upstream-error', status: res.status };

  // A 200 that isn't JSON is typically a captive portal or a filtering
  // proxy answering in CrossRef's place — classify it rather than
  // letting the parse throw escape as a generic network failure.
  let body;
  try {
    body = await got.read();
  } catch (e) {
    // The time limit ran out while the answer was still arriving.
    if (got.timedOut()) return { ok: false, error: 'network-error', message: e?.message, timeout: true };
    return { ok: false, error: 'malformed-response' };
  }
  if (!body?.message) return { ok: false, error: 'malformed-response' };
  return { ok: true, record: toCSL(body.message) };
}

function defaultSleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// CrossRef type vocabulary -> CSL type vocabulary. CrossRef uses its
// own type strings; the writer's field-mapping expects CSL types.
const TYPE_MAP = {
  'journal-article': 'article-journal',
  'book': 'book',
  'book-chapter': 'chapter',
  'edited-book': 'book',
  'monograph': 'book',
  'reference-book': 'book',
  'proceedings-article': 'paper-conference',
  'report': 'report',
  'dissertation': 'thesis',
  'dataset': 'dataset',
  'posted-content': 'preprint',
  'journal-issue': 'article-journal',
  'reference-entry': 'entry-encyclopedia',
};

const POSTED_SUBTYPE = {
  preprint: 'preprint',
  working_paper: 'report',
  report: 'report',
  dissertation: 'thesis',
};

function toCSL(msg) {
  const record = {};

  // type
  record.type = TYPE_MAP[msg.type] ?? msg.type ?? 'article';
  // Posted content is a preprint only when CrossRef says so: The
  // Conversation articles, figshare items and repository deposits come
  // with subtype "other".
  if (msg.type === 'posted-content' && msg.subtype) {
    record.type = POSTED_SUBTYPE[String(msg.subtype).replace(/-/g, '_')] ?? 'document';
  }

  // title — CrossRef wraps in array. Titles carry JATS/HTML tags, MathML
  // and entities; they become CSL rich text.
  const title = Array.isArray(msg.title) ? msg.title[0] : msg.title;
  if (title) record.title = stripTrailingPeriod(normalizeSourceMarkup(title));

  // subtitle — fold into title when present
  const subtitle = Array.isArray(msg.subtitle) ? msg.subtitle[0] : msg.subtitle;
  if (subtitle && record.title) {
    // A title that already ends in ":" (or "?", "!") gets no second colon
    // ("Relocation at Gia Dang:" + "September–December 1968").
    const sep = /[:?!]$/.test(record.title.trim()) ? ' ' : ': ';
    record.title = stripTrailingPeriod(`${record.title.trim()}${sep}${normalizeSourceMarkup(subtitle)}`);
  }

  // author / editor
  if (Array.isArray(msg.author) && msg.author.length) {
    record.author = withoutPlaceholders(msg.author.map(normalizeAuthor).filter(Boolean));
    if (!record.author.length) delete record.author;
  }
  if (Array.isArray(msg.editor) && msg.editor.length) {
    record.editor = withoutPlaceholders(msg.editor.map(normalizeAuthor).filter(Boolean));
    if (!record.editor.length) delete record.editor;
  }

  // container-title — CrossRef array, take first (canonical) entry
  const container = Array.isArray(msg['container-title'])
    ? msg['container-title'][0]
    : msg['container-title'];
  if (container) record['container-title'] = normalizeSourceMarkup(container);
  // Journal abbreviation (N Engl J Med, Phys. Rev. Lett.): AMA, Vancouver
  // and IEEE print it when the record has it.
  const short = Array.isArray(msg['short-container-title']) ? msg['short-container-title'][0] : msg['short-container-title'];
  if (short && container && short !== container) record['container-title-short'] = normalizeSourceMarkup(short);

  if (msg.publisher) record.publisher = normalizeSourceMarkup(msg.publisher);
  // A preprint is published by its server (bioRxiv, medRxiv), which CrossRef
  // keeps under `institution`; `publisher` is the organisation behind it.
  if (msg.type === 'posted-content' && msg.institution?.[0]?.name) {
    record.publisher = normalizeSourceMarkup(msg.institution[0].name);
  } else if (msg.type === 'posted-content' && /^10\.2139\//.test(msg.DOI ?? '')) {
    // SSRN (DOI prefix 10.2139) is registered under its owner, Elsevier BV
    //.
    record.publisher = 'SSRN';
  }
  // A dissertation's DOI is registered by a library or agency (Drexel
  // University Libraries; ABES for French theses). The university that
  // granted the degree is under `institution`, and `degree` names the
  // degree.
  if (msg.type === 'dissertation') {
    if (msg.institution?.[0]?.name) record.publisher = normalizeSourceMarkup(msg.institution[0].name);
    const genre = thesisGenre(msg.degree);
    if (genre) record.genre = genre;
  }
  if (msg['publisher-location']) record['publisher-place'] = normalizeSourceMarkup(msg['publisher-location']);

  // issued — prefer published-print over published-online when present,
  // matching what most citation styles want.
  // No year anywhere: leave `issued` out (styles print "n.d."); citeproc
  // cannot render `issued: null`.
  const issued = pickIssued(msg);
  if (issued) record.issued = issued;

  if (msg.volume) record.volume = String(msg.volume);
  if (msg.issue) record.issue = String(msg.issue);
  if (msg.page) record.page = String(msg.page);
  // Article-numbered journals (APS, Nature Communications, ...) have no
  // page range; the locator is the article number. Styles print
  // it per their rules (engine/styles/prepare.js); writers fall back to it
  // where a page range would go.
  if (msg['article-number']) record.number = String(msg['article-number']);

  if (msg.DOI) record.DOI = msg.DOI;
  if (Array.isArray(msg.ISBN) && msg.ISBN.length) record.ISBN = msg.ISBN[0];
  if (Array.isArray(msg.ISSN) && msg.ISSN.length) record.ISSN = msg.ISSN[0];

  return record;
}

// A date counts only when it has a year. CrossRef dissertations carry
// "issued": [[null]] and the date of the degree under "approved".
function pickIssued(msg) {
  for (const k of ['published-print', 'published', 'issued', 'published-online', 'approved']) {
    if (msg[k]?.['date-parts']?.[0]?.[0] != null) return msg[k];
  }
  return null;
}

// CrossRef `degree` ("Master of Science (M.S.)", "Doctorat ès Physique",
// "PhD") -> CSL genre. Only when the degree says which; anything else
// ("Thesis") stays without a genre.
const MASTER_RX = /(?:^|[^a-z])(?:master\w*|magist\w*|mestrad\w*|maestr\w*|msc|m\.\s?sc|m\.\s?s\.|m\.\s?a\.|m\.?\s?phil|m\.?\s?eng)(?![a-z])|มหาบัณฑิต/i;
const DOCTOR_RX = /(?:^|[^a-z])(?:doct\w*|doutor\w*|dottor\w*|doktor\w*|ph\.?\s?d\.?|d\.\s?phil|dphil|ed\.?\s?d|sc\.?\s?d)(?![a-z])|ดุษฎีบัณฑิต/i;

// Also used by the DataCite resolver, on the repository's type label.
export function thesisGenre(degree) {
  const text = (Array.isArray(degree) ? degree : [degree]).filter(Boolean).join(' | ');
  if (!text) return null;
  const master = MASTER_RX.test(text);
  const doctor = DOCTOR_RX.test(text);
  if (master === doctor) return null;
  return master ? "Master's thesis" : 'Doctoral dissertation';
}

function normalizeAuthor(a) {
  if (!a) return null;
  // Org / consortium authors come as { name: "..." } in CrossRef
  if (a.name && !a.family && !a.given) return { literal: cleanName(a.name) };
  const out = {};
  if (a.family) out.family = cleanName(a.family);
  if (a.given) out.given = cleanName(a.given);
  if (a.suffix) out.suffix = cleanName(a.suffix);
  // CrossRef occasionally tags particles inside the family field
  // ("van der Waals") — we leave it as-is; the writer treats it as
  // the family name. Real particle handling would need a name parser.
  if (!out.family && !out.given) return null;
  return out;
}

function cleanName(s) {
  return collapseWhitespace(decodeEntities(s));
}

function collapseWhitespace(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}

// CrossRef titles occasionally carry a trailing period (e.g. APA
// Psychological Bulletin). The CSL/BibTeX convention is no trailing
// period in the title field — the citation style adds one. Matches
// what we already do in the Europe PMC adapter.
function stripTrailingPeriod(s) {
  return String(s).replace(/\.\s*$/, '');
}
