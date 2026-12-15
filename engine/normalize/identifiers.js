// SPDX-License-Identifier: Apache-2.0
// Identifier parsers and validators. Each parser is strict: it accepts
// the identifier itself only. URL inputs (doi.org/..., arxiv.org/abs/...,
// pubmed.ncbi.nlm.nih.gov/...) are rejected by design — v1 does not
// support URL conversion. The error includes a helpful nudge.

// Any non-space suffix after the registrant prefix. CrossRef's recommended
// pattern ([-._;()/:A-Z0-9]) rejects older SICI DOIs, which contain < > and
// # ("10.1002/(SICI)1097-0258(19980430)17:8<857::AID-SIM777>3.0.CO;2-E").
// The shape check only decides whether to ask; every DOI is verified by
// CrossRef before anything is returned, so a looser shape cannot produce a
// wrong citation.
const DOI_RX = /^10\.\d{4,9}\/\S+$/;

const ARXIV_NEW_RX = /^\d{4}\.\d{4,5}(v\d+)?$/;
const ARXIV_OLD_RX = /^[a-z\-]+(\.[A-Z]{2})?\/\d{7}(v\d+)?$/;

const PMID_RX = /^\d{1,9}$/;

const ISBN10_RX = /^\d{9}[\dX]$/i;
const ISBN13_RX = /^\d{13}$/;

const URL_PREFIX_RX = /^https?:\/\//i;

// Invisible characters that come along when identifiers are copied out of
// PDFs and web pages: zero-width space, non-joiner, joiner, word joiner,
// byte-order mark (real DOIs pasted with a word joiner, U+2060, got
// "not found"). Never part of an identifier.
const INVISIBLE_RX = /[\u200B-\u200D\u2060\uFEFF]/g;

/**
 * The text of one pasted item, ready to read: invisible characters removed,
 * non-breaking spaces made ordinary spaces, Markdown bold marks dropped
 * ("**DOI** 10.1038/x"), outer spaces trimmed.
 */
export function cleanIdentifierText(input) {
  return String(input ?? '')
    .replace(INVISIBLE_RX, '')
    .replace(/[\u00A0\u202F\u2007]/g, ' ')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .trim();
}

function rejectIfURL(input) {
  if (URL_PREFIX_RX.test(input)) {
    return {
      ok: false,
      error: 'url-not-supported',
      message: 'Paste the identifier itself, not the URL.',
    };
  }
  return null;
}

export function parseDOI(input) {
  // "doi:10.1038/..." and "DOI 10.1038/..." are how reference lists print it.
  let s = cleanIdentifierText(input).replace(/^doi\s*:?\s*(?=10\.)/i, '');
  // A DOI copied out of a link with its "/" encoded: 10.1002%2Fanie.2019
  if (/^10\.\d{4,9}%2F/i.test(s)) {
    try { s = decodeURIComponent(s); } catch { /* keep as typed */ }
  }
  if (!s) return { ok: false, error: 'empty' };
  const urlReject = rejectIfURL(s);
  if (urlReject) return urlReject;
  // Catch doi.org/... without scheme too
  if (/^(?:dx\.)?doi\.org\//i.test(s)) {
    return {
      ok: false,
      error: 'url-not-supported',
      message: 'Paste the DOI itself (e.g. 10.1038/nature14539), not the URL.',
    };
  }
  if (!DOI_RX.test(s)) {
    return { ok: false, error: 'invalid-format', message: 'That does not look like a DOI.' };
  }
  return { ok: true, doi: s };
}

export function parseArxivId(input) {
  let s = cleanIdentifierText(input);
  if (!s) return { ok: false, error: 'empty' };
  const urlReject = rejectIfURL(s);
  if (urlReject) return urlReject;
  // Strip a leading "arXiv:" prefix that some sources include
  s = s.replace(/^arxiv:/i, '');
  if (!ARXIV_NEW_RX.test(s) && !ARXIV_OLD_RX.test(s)) {
    return { ok: false, error: 'invalid-format', message: 'That does not look like an arXiv ID.' };
  }
  return { ok: true, arxivId: s };
}

export function parsePMID(input) {
  const s = cleanIdentifierText(input).replace(/^PMID:?\s*/i, '');
  if (!s) return { ok: false, error: 'empty' };
  const urlReject = rejectIfURL(s);
  if (urlReject) return urlReject;
  if (!PMID_RX.test(s)) {
    return { ok: false, error: 'invalid-format', message: 'PMID should be a number.' };
  }
  return { ok: true, pmid: s };
}

export function parseISBN(input) {
  // Strip hyphens, spaces, and a leading "ISBN" label
  let s = cleanIdentifierText(input).replace(/^ISBN[-:]?\s*/i, '').replace(/[-\s]/g, '');
  if (!s) return { ok: false, error: 'empty' };
  const urlReject = rejectIfURL(s);
  if (urlReject) return urlReject;
  if (!ISBN10_RX.test(s) && !ISBN13_RX.test(s)) {
    return { ok: false, error: 'invalid-format', message: 'That does not look like an ISBN.' };
  }
  // Verify the check digit, not just the shape. An ISBN's last digit is
  // a checksum over the others, so a single mistyped or transposed digit
  // almost always fails it. Without this, a typo goes to the lookup
  // services as if it were a real ISBN — and OpenLibrary's search will
  // answer with SOME book (see the guard in resolvers/openlibrary.js),
  // which is how a mistyped ISBN produced a confident citation for an
  // unrelated title. Refusing here costs nothing and is the difference
  // between "check this ISBN" and a wrong reference in someone's thesis.
  const upper = s.toUpperCase();
  const validChecksum = ISBN13_RX.test(upper) ? isValidISBN13(upper) : isValidISBN10(upper);
  if (!validChecksum) {
    return {
      ok: false,
      error: 'invalid-checksum',
      message: "That ISBN's check digit doesn't match — check for a typo.",
    };
  }
  return { ok: true, isbn: upper };
}

/**
 * A DOI copied out of a sentence often keeps the sentence's punctuation
 * ("...nature14539." or "...14539)"). Returns the DOI without it, or null.
 * Callers try the DOI as given first and this only after a not-found, so a
 * real DOI that ends in punctuation still wins.
 */
export function doiWithoutTrailingPunctuation(doi) {
  const before = String(doi ?? '');
  const open = before.split('(').length;
  let close = before.split(')').length;
  let end = before.length;
  for (; end > 0; end--) {
    const last = before[end - 1];
    // A closing parenthesis is part of the DOI when it closes one inside it.
    if (last === ')' && open < close) close--;
    else if (!/[.,;:'"\]}>]/.test(last)) break;
  }
  const s = before.slice(0, end);
  return s !== before && DOI_RX.test(s) ? s : null;
}

// ---------------------------------------------------------------------
// ISBN checksum validators. Used only to disambiguate a bare numeric
// string (ISBN vs PMID) deterministically, never to guess. A number
// that does not satisfy the ISBN check digit is simply not treated as
// an ISBN.
function isValidISBN13(s) {
  if (!/^\d{13}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += (i % 2 === 0 ? 1 : 3) * Number(s[i]);
  return sum % 10 === 0;
}

function isValidISBN10(s) {
  if (!/^\d{9}[\dX]$/i.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const c = s[i].toUpperCase();
    const v = c === 'X' ? 10 : Number(c);
    sum += (10 - i) * v;
  }
  return sum % 11 === 0;
}

// ---------------------------------------------------------------------
// URL unwrapping (correctness-first).
//
// Used by engine/resolve.js for `type=auto` and `type=url`. Callers that
// already know the identifier type use the strict parseX() functions above.
// Given a URL, extract a single identifier we are confident about. The
// contract:
//   1. Strict, host-aware extraction only. No fuzzy scraping of pages.
//   2. unwrapUrl does NOT verify. It proposes a candidate. The caller
//      MUST resolve that candidate against its authoritative source and
//      emit a citation only on success.
//   3. Ambiguity (no recognized shape) returns null. The caller turns
//      null into a clear "no identifier found" error and emits nothing.
//
// Returns { type: 'doi'|'arxiv'|'pmid'|'pmc', value } or null.

const ARXIV_HOSTS = new Set(['arxiv.org', 'export.arxiv.org']);
const DOI_HOSTS = new Set(['doi.org', 'dx.doi.org']);

export function unwrapUrl(input) {
  const raw = cleanIdentifierText(input);
  if (!raw) return null;

  let u;
  try {
    // Accept scheme-less known hosts ("doi.org/10.1038/..."); prepend a
    // scheme so the parser can handle them. Anything that does not parse
    // as a URL falls through to null.
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : 'https://' + raw);
  } catch {
    return null;
  }

  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  let path;
  try {
    path = decodeURIComponent(u.pathname);
  } catch {
    path = u.pathname;
  }

  // arXiv: /abs/{id}, /pdf/{id}(.pdf), /format/{id}
  if (ARXIV_HOSTS.has(host)) {
    const m = path.match(/^\/(?:abs|pdf|format)\/(.+?)(?:\.pdf)?\/?$/i);
    if (m) {
      const id = m[1].replace(/^arxiv:/i, '');
      if (ARXIV_NEW_RX.test(id) || ARXIV_OLD_RX.test(id)) {
        return { type: 'arxiv', value: id };
      }
    }
    return null;
  }

  // DOI resolver hosts: the entire path is the DOI. Reference managers
  // sometimes put the resolver in front of a value that already has it, or
  // in front of "doi:": https://doi.org/https://doi.org/10.x/y.
  if (DOI_HOSTS.has(host)) {
    const doi = path.replace(/^\/+/, '').replace(/\/+$/, '')
      .replace(/^(?:(?:https?:)?\/*(?:www\.|dx\.)?doi\.org\/+)+/i, '')
      .replace(/^doi:\s*/i, '');
    return DOI_RX.test(doi) ? { type: 'doi', value: doi } : null;
  }

  // bioRxiv / medRxiv: /content/10.1101/{id}{version}{.full ...}. The
  // version ("v1") and the page (".full") are not part of the DOI (with them
  // the lookup said the DOI did not exist).
  if (host === 'biorxiv.org' || host === 'medrxiv.org' || host === 'connect.biorxiv.org') {
    const page = String.raw`(?:v\d+)?(?:\.(?:full|abstract|full-text|supplementary-material|article-info|article-metrics|external-links)(?:\.pdf(?:\+html)?)?|\.pdf)?\/?$`;
    const m = path.match(new RegExp(String.raw`^\/content\/10\.1101\/(\d[\d.]*?\d)` + page, 'i'))
      // older PDF links: /content/biorxiv/early/2020/03/22/2020.03.22.002386.full.pdf
      ?? path.match(new RegExp(String.raw`^\/content\/(?:biorxiv|medrxiv)\/early\/\d{4}\/\d{2}\/\d{2}\/(\d[\d.]*?\d)` + page, 'i'));
    if (m) return { type: 'doi', value: '10.1101/' + m[1] };
  }

  // PubMed: /{pmid}
  if (host === 'pubmed.ncbi.nlm.nih.gov') {
    const m = path.match(/^\/(\d{1,9})\/?$/);
    return m ? { type: 'pmid', value: m[1] } : null;
  }

  // PMC full text: /pmc/articles/PMC{digits}
  if (host === 'ncbi.nlm.nih.gov' || host.endsWith('.ncbi.nlm.nih.gov')) {
    const m = path.match(/\/pmc\/articles\/PMC(\d+)/i);
    if (m) return { type: 'pmc', value: 'PMC' + m[1] };
  }

  // DOI carried in a query parameter (bounded by &, so unambiguous).
  for (const key of ['doi', 'DOI', 'id', 'ID']) {
    const v = u.searchParams.get(key);
    if (v && DOI_RX.test(v.trim())) return { type: 'doi', value: v.trim() };
  }

  // DOI embedded in the path of an arbitrary publisher host. DOIs may
  // contain slashes, so we cannot know where the DOI ends if the URL
  // appends extra path. We take ONE deterministic candidate, from the
  // first "/10." through the end of the path, and rely on the caller's
  // mandatory verification to reject an over-greedy capture. We never
  // guess by trimming trailing segments.
  const doiAt = path.search(/\/10\.\d{4,9}\//);
  if (doiAt !== -1) {
    const candidate = path.slice(doiAt + 1).replace(/\/+$/, '');
    if (DOI_RX.test(candidate)) return { type: 'doi', value: candidate };
  }

  return null;
}

// ---------------------------------------------------------------------
// Auto-detect identifier type from a single pasted string (URL or bare
// identifier). Correctness-first: deterministic classification only.
// The one DOI in a piece of text, or null when there is none or more than
// one. Each word is read on its own: a plain DOI, a DOI after a "doi:" label
// or a leading "/", or a link that holds a DOI (unwrapUrl). A link broken
// by a space right after "10.x/" is joined with the next word first. The
// DOI comes back as written (a full stop on the end is tried with and
// without by the lookup, engine/resolvers/doi.js).
function singleDoiInText(text) {
  const words = text.split(/\s+/).filter(Boolean);
  const found = new Map();
  for (let i = 0; i < words.length; i++) {
    let w = words[i].replace(/^[("'<\[]+/, '');
    if (/^(?:doi:?|DOI:?)$/i.test(w)) continue;
    if (/(?:^|\/)10\.\d{4,9}\/$/.test(w) && words[i + 1] && !/^(?:https?:|www\.|10\.)/i.test(words[i + 1])) {
      w += words[i + 1];
      i++;
    }
    w = w.replace(/^doi\s*:\s*/i, '').replace(/^\/+(?=10\.)/, '');
    let doi = null;
    if (DOI_RX.test(w)) doi = w;
    else if (/^(?:[a-z][a-z0-9+.-]*:\/\/|www\.|(?:dx\.)?doi\.org\/)/i.test(w)) {
      const u = unwrapUrl(w);
      if (u?.type === 'doi') doi = u.value;
    }
    if (doi) found.set(doiWithoutTrailingPunctuation(doi) ?? doi, doi);
  }
  return found.size === 1 ? [...found.values()][0] : null;
}

// Numeric ambiguity (ISBN vs PMID) is resolved by length + ISBN check
// digit, never guessed. The caller still verifies against the source,
// so a misclassification yields an honest "not found", never a wrong
// citation.
//
// Returns { type, value } or { error, message }.
export function detectIdentifier(input) {
  const s = cleanIdentifierText(input);
  if (!s) return { error: 'empty', message: 'Nothing to resolve.' };

  // Bare DOI first, since DOIs contain "/" and "." and would otherwise
  // look URL-ish.
  if (DOI_RX.test(s)) return { type: 'doi', value: s };

  // A DOI with something around it: a label ("doi: 10.x/y", "DOI 10.x/y"),
  // a leading "/" copied from a link, a link followed by words, a link
  // broken by a space right after "10.x/", or a whole reference with one
  // DOI in it. Read only when the text holds exactly one DOI; the lookup
  // still has to confirm it at CrossRef or DataCite, so a misread can only
  // give "not found", never a wrong citation.
  const doiInText = singleDoiInText(s);
  if (doiInText) return { type: 'doi', value: doiInText };

  // arXiv, including the old slashed format and an optional arXiv: prefix.
  const arxiv = s.replace(/^arxiv:/i, '');
  if (ARXIV_NEW_RX.test(arxiv) || ARXIV_OLD_RX.test(arxiv)) {
    return { type: 'arxiv', value: arxiv };
  }

  // URL forms.
  const looksUrl =
    /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ||
    /\//.test(s) ||
    /(doi\.org|arxiv\.org|ncbi\.nlm\.nih\.gov)/i.test(s);
  if (looksUrl) {
    const unwrapped = unwrapUrl(s);
    if (unwrapped) return unwrapped;
    return {
      error: 'url-no-identifier',
      message:
        'No DOI, arXiv ID, PubMed ID, or PMC ID could be confidently extracted from this URL.',
    };
  }

  // PMC id, explicit prefix.
  const pmc = s.replace(/\s+/g, '');
  if (/^PMC\d+$/i.test(pmc)) return { type: 'pmc', value: pmc.toUpperCase() };

  // Numeric: ISBN vs PMID, disambiguated deterministically.
  const compact = s.replace(/^ISBN[-:]?\s*/i, '').replace(/[-\s]/g, '');
  if (ISBN13_RX.test(compact) && isValidISBN13(compact)) {
    return { type: 'isbn', value: compact };
  }
  if (ISBN10_RX.test(compact) && isValidISBN10(compact)) {
    return { type: 'isbn', value: compact.toUpperCase() };
  }
  if (/^\d{1,9}$/.test(compact)) return { type: 'pmid', value: compact };

  return {
    error: 'unrecognized',
    message:
      'This does not look like a DOI, arXiv ID, PubMed ID, PMC ID, ISBN, or a recognized URL.',
  };
}
