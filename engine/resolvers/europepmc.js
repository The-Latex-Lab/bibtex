// SPDX-License-Identifier: Apache-2.0
// Europe PMC PMID resolver.
//
// Endpoint: https://www.ebi.ac.uk/europepmc/webservices/rest/article/MED/{pmid}?format=json
// CORS: open (Access-Control-Allow-Origin: *). This is why we use
// Europe PMC instead of NCBI E-utilities — same data, browser-direct.

import { normalizeSourceMarkup } from '../normalize/richtext.js';
import { fetchWithRetry } from './_fetch.js';
import { expandPageRange } from '../normalize/escape.js';
import { journalTitleForCitation } from '../normalize/journal.js';
import { sameTitle } from '../normalize/title-match.js';
import { resolveDOI } from './crossref.js';

const ENDPOINT = 'https://www.ebi.ac.uk/europepmc/webservices/rest/article';

export async function resolvePMID(pmid, opts = {}) {
  return resolveEuropePMC('MED', pmid, opts);
}

// PMC full-text records. Europe PMC's article endpoint serves the same
// envelope shape under the PMC source, so toCSL() is reused verbatim.
// This is what powers ncbi.nlm.nih.gov/pmc/articles/PMC... URL
// resolution (engine/resolve.js).
export async function resolvePMCID(pmcid, opts = {}) {
  const id = String(pmcid).trim().toUpperCase();
  const normalized = id.startsWith('PMC') ? id : 'PMC' + id;
  return resolveEuropePMC('PMC', normalized, opts);
}

async function resolveEuropePMC(source, id, { fetch: f = fetch, sleep, timeoutMs } = {}) {
  // resultType=core is required — the default (LITE) omits authorList
  // and the structured journalInfo object.
  const url = `${ENDPOINT}/${source}/${encodeURIComponent(id)}?format=json&resultType=core`;
  // A time limit and a short retry: Europe PMC has taken
  // up to 39 seconds for a 4 KB record and gave 502s.
  const got = await fetchWithRetry(url, {}, { fetch: f, ...(sleep ? { sleep } : {}), ...(timeoutMs ? { timeoutMs } : {}) });
  if (!got.res) return { ok: false, error: 'network-error', message: got.error?.message, timeout: !!got.timeout };
  const res = got.res;
  if (!res.ok) return { ok: false, error: 'upstream-error', status: res.status };

  // Non-JSON 200 (captive portal / filtering proxy) — classify rather
  // than throw. See the same guard in crossref.js.
  let body;
  try {
    body = await got.read();
  } catch (e) {
    // The time limit ran out while the answer was still arriving.
    if (got.timedOut()) return { ok: false, error: 'network-error', message: e?.message, timeout: true };
    return { ok: false, error: 'malformed-response' };
  }
  const result = body?.result;
  // Europe PMC returns 200 with an empty/error envelope when the id
  // doesn't exist, rather than 404. Detect by absence of title/authors.
  if (!result || (!result.title && !result.authorList)) {
    return { ok: false, error: 'not-found' };
  }

  const record = toCSL(result);
  // Europe PMC matches some book chapters to a journal article's DOI by
  // title: StatPearls' "Acute Inflammatory Response" (PMID 32310543) came
  // with 10.1038/206020a0, a 1965 Nature paper (PubMed
  // itself gives no DOI). A book's or chapter's DOI is kept only when
  // CrossRef confirms a non-article with the same title.
  if (record.DOI && (record.type === 'book' || record.type === 'chapter')) {
    const cr = await resolveDOI(record.DOI, { fetch: f, ...(sleep ? { sleep } : {}), ...(timeoutMs ? { timeoutMs } : {}) }).catch(() => null);
    const ok = cr?.ok && cr.record?.type !== 'article-journal' && sameTitle(cr.record?.title, record.title);
    if (!ok) delete record.DOI;
  }
  return { ok: true, record };
}

function toCSL(r) {
  const types = (r.pubTypeList?.pubType ?? []).map((t) => String(t).toLowerCase());
  const book = r.bookOrReportDetails ?? null;
  const j = r.journalInfo ?? {};
  const journal = j.journal ?? {};
  const abbrev = journal.medlineAbbreviation || journal.isoabbreviation || null;

  // Type from the publication types Europe PMC lists: books
  // (GeneReviews), chapters and preprints are not journal articles.
  let type = 'article-journal';
  if (types.includes('preprint') || r.source === 'PPR') type = 'preprint';
  else if (types.includes('book chapter') || types.includes('book-chapter')) type = 'chapter';
  else if (types.includes('book') || (book && !journal.title)) {
    // A chapter of an NCBI Bookshelf collection (StatPearls, LactMed,
    // a GeneReviews entry) has its own title and the collection's as
    // comprisingTitle; it was cited as a book of its own, without "In
    // StatPearls". The collection itself stays a book.
    type = book?.comprisingTitle && r.title && !sameTitle(stripTrailingPeriod(r.title), book.comprisingTitle) ? 'chapter' : 'book';
  }
  const record = { type };

  // Europe PMC titles carry entity-escaped HTML ("&lt;i&gt;...").
  if (r.title) record.title = stripTrailingPeriod(normalizeSourceMarkup(r.title));

  const authors = r.authorList?.author;
  if (Array.isArray(authors) && authors.length) {
    // Europe PMC repeats a name now and then ("Capon A" twice in PMID
    // 34419205, with two ORCIDs; PubMed lists him once): the same name with
    // the same affiliation twice in a row is one author. Two
    // co-authors who only share a name ("Wang Y") stay two.
    record.author = authors.filter((a, i) => i === 0 || !repeatedAuthor(authors[i - 1], a))
      .map(normalizeAuthor).filter(Boolean);
  }

  if (type === 'preprint') {
    // The NLM "journal" of a preprint is the server; its abbreviation is the
    // server's own name ("medRxiv : the preprint server..." -> "medRxiv").
    const server = abbrev || journal.title;
    if (server) record.publisher = normalizeSourceMarkup(server);
  } else if (journal.title) {
    // Title case, without NLM's catalogue qualifier: "Science", not "Science (New York, N.Y.)".
    record['container-title'] = journalTitleForCitation(normalizeSourceMarkup(journal.title));
    if (abbrev) record['container-title-short'] = abbrev; // NLM abbreviation
  }
  if (book) {
    if (book.publisher) record.publisher = normalizeSourceMarkup(book.publisher);
    if (type === 'chapter' && book.comprisingTitle) record['container-title'] = normalizeSourceMarkup(book.comprisingTitle);
  }

  const year = j.yearOfPublication ?? book?.yearOfPublication ?? r.pubYear;
  if (year) record.issued = { 'date-parts': [[Number(year)]] };
  if (j.volume) record.volume = String(j.volume);
  if (j.issue) record.issue = String(j.issue);

  // Europe PMC sometimes returns a medRxiv/bioRxiv preprint ID
  // (e.g. "2020.03.27.20044925") in the pageInfo field. That isn't a
  // page number — emitting it as `pages` ends up in user manuscripts
  // as a nonsense citation field. Filter to values that actually look
  // like a page number or range.
  if (r.pageInfo && isPageLike(r.pageInfo)) record.page = expandPageRange(String(r.pageInfo));

  if (r.doi) record.DOI = r.doi;
  // Kept so BibTeX can write pmid.
  if (r.pmid) record.PMID = String(r.pmid);
  if (r.pmcid) record.PMCID = String(r.pmcid);

  const issn = journal.issn ?? journal.essn;
  if (issn && type !== 'preprint') record.ISSN = issn;

  return record;
}

function repeatedAuthor(prev, a) {
  if (!prev || !a) return false;
  const name = (x) => [x.fullName, x.firstName, x.lastName, x.initials, x.collectiveName].join('|');
  const aff = (x) => JSON.stringify(x.authorAffiliationDetailsList?.authorAffiliation ?? x.affiliation ?? null);
  return name(prev) === name(a) && aff(a) !== 'null' && aff(a) !== '[]' && aff(prev) === aff(a);
}

function normalizeAuthor(a) {
  if (!a) return null;
  // Europe PMC structure: { firstName, lastName, fullName, ... }
  if (a.lastName || a.firstName) {
    const out = {};
    if (a.lastName) out.family = a.lastName;
    // Older records have only initials ("CF"): "C F", not no given name.
    if (a.firstName) out.given = a.firstName;
    // Each letter is an initial ("Xk" is X. K., not "X k").
    else if (a.initials) out.given = String(a.initials).replace(/[.\s]/g, '').split('').map((c) => c.toUpperCase()).join(' ');
    // The suffix is only in fullName ("Witkop CJ Jr"); it was lost.
    const sfx = /\s(Jr|Sr|2nd|3rd|4th|II|III|IV)\.?$/.exec(String(a.fullName ?? ''));
    if (sfx) out.suffix = { '2nd': 'II', '3rd': 'III', '4th': 'IV' }[sfx[1]] ?? (/^[JS]r$/.test(sfx[1]) ? sfx[1] + '.' : sfx[1]);
    return out;
  }
  if (a.fullName) return { literal: a.fullName };
  // Group authors ("C4591001 Clinical Trial Group") were dropped.
  if (a.collectiveName) return { literal: normalizeSourceMarkup(a.collectiveName) };
  return null;
}

// Europe PMC titles often end with a period; CSL/BibTeX convention is no
// trailing period in the title field (the citation style adds one).
function stripTrailingPeriod(s) {
  return String(s).replace(/\.\s*$/, '');
}

// A page value is page-like if it's a number, a range, a letter+number
// (R84, e453), or a letter-prefixed code (CD004407). Multi-dot values
// like "2020.03.27.20044925" are preprint IDs, not pages.
function isPageLike(s) {
  const v = String(s).trim();
  if (!v) return false;
  // Reject anything with 2+ dots (preprint-style IDs).
  if ((v.match(/\./g) ?? []).length >= 2) return false;
  // Accept: digits, optional letter prefix, optional range, optional
  // suffix like ".e24" or "-e145".
  return /^[A-Za-z]{0,3}\d+(\.[A-Za-z]?\d+)?(\s*[-–—]\s*[A-Za-z]{0,3}\d+(\.[A-Za-z]?\d+)?)?$/.test(v);
}
