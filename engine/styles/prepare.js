// SPDX-License-Identifier: Apache-2.0
// Per-style record preparation, applied just before a record is rendered in
// a citation style. Records stay style-neutral; what one style needs that
// another must not get happens here, on a copy.
//
// Callers: widget/engine/outbound.js (single citation, reference list,
// in-text, HTML). The WordPress plugin and the Docs add-on render with their
// own citeproc; they need the same rules in their own releases.

import { lightFields, CITEPROC_COMMAND, NOT_PRINTED_TEXT } from './heavy-text.js';

// Styles that print an article number where the page range goes ("116(6):
// 061102"). APA, IEEE, MLA and Chicago read CSL `number` and label it
// themselves ("Article 061102", "Art. no. 061102").
const ARTICLE_NUMBER_AS_PAGE = new Set(['vancouver', 'ama', 'harvard', 'nature']);

/**
 * @param {object} record CSL-JSON record (not modified)
 * @param {string} style  widget style key: apa, mla, chicago, harvard, ieee, ama, vancouver, nature
 * @returns {object} the record to render
 */
export function prepareForStyle(record, style) {
  let rec = record;
  const copy = () => { if (rec === record) rec = { ...record }; return rec; };

  const light = lightFields(rec);
  if (light) Object.assign(copy(), light);

  // citeproc reads these as text and throws on anything else, failing the
  // whole list: a value from any source is made text first.
  for (const k of ['language', 'publisher', 'publisher-place', 'note', 'genre', 'medium', 'source', 'version']) {
    if (rec[k] != null && typeof rec[k] !== 'string' && typeof rec[k] !== 'number') {
      copy()[k] = Array.isArray(rec[k]) ? rec[k].map(String).join(k === 'language' ? ' and ' : '; ') : String(rec[k]);
    }
  }

  // DataCite writes ":unav" (unavailable) and similar codes where a name is
  // unknown; a .bib or RIS file exported from DataCite carries them, and
  // every style printed ": unav." as the author.
  // A code is not a name: it is left out, as for a work with no author.
  for (const k of NAME_FIELDS) {
    if (!Array.isArray(rec[k]) || !rec[k].some(isDataCiteCode)) continue;
    const kept = rec[k].filter((n) => !isDataCiteCode(n));
    if (kept.length) copy()[k] = kept;
    else delete copy()[k];
  }

  // Preprints. "preprint" is not a CSL type, so styles fell back
  // to a bare title + URL (MLA and Chicago even italicised it like a book).
  // CSL's preprint shape is type "article" + the server as publisher +
  // the archive number. For arXiv the citation is of the arXiv version, so
  // it carries arXiv's own DOI (10.48550/arXiv.<id>), as APA 7 asks.
  if (rec.type === 'preprint') {
    copy().type = 'article';
    const arxivId = rec.archivePrefix === 'arXiv' && rec.eprint ? String(rec.eprint).replace(/v\d+$/, '') : null;
    if (arxivId) {
      rec.number = `arXiv:${arxivId}`;
      // IEEE's arXiv form is "year, arXiv number." with no DOI (IEEE guide
      // 2025, Preprint arXiv), so the arXiv DOI is not added there.
      if (style !== 'ieee') rec.DOI = `10.48550/arXiv.${arxivId}`;
      // IEEE prints the archive itself ("arXiv:1810.04805"); with a
      // publisher as well it would read "arXiv: arXiv:1810.04805".
      if (style === 'ieee') delete rec.publisher;
      else rec.publisher = 'arXiv';
    }
    // APA prints a preprint as "Title. PsyArXiv. https://doi.org/..." with
    // no "[Preprint]" label (APA Style, Preprint Article References, and the
    // Common Reference Examples guide, 2025).
  }

  // MLA names a work by a short title when two works share an author
  // ("Prospect Theory", not the whole title). citeproc uses CSL
  // title-short, which no source sets.
  if (style === 'mla' && rec.title && !rec['title-short']) {
    const short = mlaShortTitle(String(rec.title));
    if (short && short !== rec.title) copy()['title-short'] = short;
  }

  // citeproc never initialises a lower-case word, so a hyphenated given
  // name with a lower-case second part ("Xin-hui", "Ken-ichi", common in
  // Chinese, Korean and Japanese names) came out as "Lu X hui" in AMA and lost its second initial in the other styles that print
  // initials: "Lu, X." while "Hans-Uwe" gives "Simon, H.-U.". Upper-cased after the hyphen it initialises like
  // "Hans-Uwe": "Lu XH", "Lu, X.-H.". Only in styles that print initials:
  // MLA and Chicago print the name as written. APA prints a full name for
  // a letter's recipient and in legal references, so those keep theirs.
  if (INITIALS_STYLES.has(style)) {
    for (const k of NAME_FIELDS) {
      if (style === 'apa' && (k === 'recipient' || APA_LEGAL_TYPES.has(rec.type))) continue;
      if (!Array.isArray(rec[k]) || !rec[k].some(hasLowerHyphenPart)) continue;
      copy()[k] = rec[k].map((n) => (hasLowerHyphenPart(n)
        ? { ...n, given: n.given.replace(/(\p{L})-(\p{Ll})/gu, (_, a, b) => `${a}-${b.toUpperCase()}`) }
        : n));
    }
  }

  // Journal articles only: a preprint's number is its archive id.
  if (ARTICLE_NUMBER_AS_PAGE.has(style) && rec.number != null && rec.page == null &&
      rec.type === 'article-journal') {
    // A hyphen in an article number ("e00808-23") is not a page range:
    // escaped, citeproc prints it as is and Harvard says "p.", not "pp.".
    copy().page = String(rec.number).replace(/-/g, '\\-');
    delete rec.number;
  }

  // citeproc reads "ejlt.201570124" (Wiley article numbers) as a label and
  // its number and prints "ejlt. 201570124", a changed identifier (found
  // against pandoc's citeproc). Marked
  // "nocase", citeproc prints it as given; the mark does not reach the text.
  if (rec.number != null && /^[^<>&]*\p{Ll}\.\S/u.test(String(rec.number))) {
    copy().number = `<span class="nocase">${rec.number}</span>`;
  } else if (rec.number != null && /\S-\S/.test(String(rec.number))) {
    // A report or publication number is an identifier, not a range: citeproc
    // printed "NIH Publication No. 18-2059" as "Nos. 18–2059" (APA's own
    // example) and "CMU-CS-94-125" as
    // "CMU–CS–94-125". Every hyphen inside the
    // number is escaped, so it prints as given.
    copy().number = String(rec.number).replace(/(\S)-(?=\S)/g, '$1\\-');
  }

  if (style === 'apa') {
    // APA leaves the publisher out when it is the author ("World Health
    // Organization. (2025). Global report ... https://..."; APA Common
    // Reference Examples, report by a group author).
    if (rec.publisher && Array.isArray(rec.author) && rec.author.length === 1) {
      const a = rec.author[0] || {};
      const name = a.literal || (!a.given ? a.family : '');
      if (name && normName(name) === normName(rec.publisher)) delete copy().publisher;
    }
    // A book in a numbered series is a titled volume in APA: "Lecture notes
    // in computer science: Vol. 11353. Learning and intelligent optimization
    // (pp. 225–240)" (APA Conference Proceeding References, examples 2 and
    // 3). The style printed "(Vol. 11353, pp. 225–240)" and lost
    // the series. A .bib file gives the series number as "volume".
    // Only when the record has one number and it can only be the series'
    // (a series number, or a volume with no series number), and a book is
    // not itself a volume of a larger work: "The collected works of S. T.
    // Coleridge (Vol. 7, Pt. 2)" in the Bollingen Series (no. 75) keeps its
    // own volume and no series, as before.
    const hasNo = rec['collection-number'] != null;
    const hasVol = rec.volume != null;
    const seriesNo = hasNo !== hasVol ? (hasNo ? rec['collection-number'] : rec.volume) : null;
    if (rec['collection-title'] && seriesNo != null && APA_SERIES_TYPES.has(rec.type) &&
        !(rec.type === 'book' && rec['container-title']) && rec.part == null && rec['number-of-volumes'] == null) {
      const field = rec.type === 'book' ? 'title' : 'container-title';
      if (rec[field]) {
        copy()[field] = `${rec['collection-title']}: Vol. ${seriesNo}. ${rec[field]}`;
        delete rec.volume;
        delete rec['collection-number'];
        delete rec['collection-title'];
      }
    }
  }

  // Chicago cites a work with no author by a short title of up to four
  // words, without a leading article: "(Example Book 2012)" for "The Example
  // Book: A Book of Examples". No source sets title-short, so
  // citeproc printed the whole title.
  // Citing Medicine (NLM, ch. 5 "Dissertations and Theses"): "[dissertation]"
  // and "[master's thesis]" after the title, lower case.
  // The engine stores theses as "Doctoral dissertation" / "Master's thesis"
  // (lookups and, BibTeX imports).
  if (style === 'vancouver' && rec.type === 'thesis' && typeof rec.genre === 'string') {
    const g = rec.genre.trim().toLowerCase();
    if (g === 'doctoral dissertation' || g === 'phd thesis' || g === 'dissertation') copy().genre = 'dissertation';
    else if (g === "master's thesis" || g === 'master\u2019s thesis' || g === 'masters thesis') copy().genre = "master's thesis";
  }

  if (style === 'chicago' && rec.title && !rec['title-short'] && !hasCreator(rec)) {
    const short = chicagoShortTitle(String(rec.title));
    if (short && short !== rec.title) copy()['title-short'] = short;
  }
  // citeproc reads a leading "!word" as a command and takes exponential time
  // on one with commas. Inside this mark it is plain text; the mark is not printed.
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v === 'string' && !NOT_PRINTED_TEXT.has(k) && CITEPROC_COMMAND.test(v)) copy()[k] = v.replace('!', '<span class="nocase">!</span>');
  }

  return rec;
}

const APA_SERIES_TYPES = new Set(['book', 'chapter', 'paper-conference']);
const normName = (s) => String(s).toLowerCase().replace(/^the\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
const hasCreator = (rec) => ['author', 'editor', 'translator', 'director', 'composer', 'compiler'].some((k) => Array.isArray(rec[k]) && rec[k].length);

export function chicagoShortTitle(title) {
  let t = title;
  const colon = t.search(/[:?!]\s/);
  if (colon > 0) t = t.slice(0, colon + (t[colon] === ':' ? 0 : 1));
  t = t.replace(/^(?:the|a|an)\s+/i, '');
  const words = t.split(/\s+/);
  if (words.length > 4) {
    const head = words.slice(0, 4);
    while (head.length > 1 && SMALL_WORDS.has(head[head.length - 1].toLowerCase().replace(/<[^>]+>/g, ''))) head.pop();
    t = head.join(' ');
  }
  t = stripTrailingPunct(t);
  return t && balancedMarkup(t) ? t : title;
}

const INITIALS_STYLES = new Set(['ama', 'apa', 'harvard', 'ieee', 'nature', 'vancouver']);
const APA_LEGAL_TYPES = new Set(['legal_case', 'legislation', 'bill', 'regulation', 'treaty', 'hearing']);
const NAME_FIELDS = ['author', 'editor', 'translator', 'container-author', 'collection-editor',
  'editorial-director', 'director', 'compiler', 'chair', 'organizer', 'interviewer', 'recipient', 'reviewed-author'];
const DATACITE_CODE = /^:(?:unac|unal|unap|unas|unav|unkn|none|null|tba|etal|at)$/i;
const isDataCiteCode = (n) => !!n && [n.literal, n.family].some((v) => typeof v === 'string' && DATACITE_CODE.test(v.trim())) &&
  !(typeof n.given === 'string' && n.given.trim());
const hasLowerHyphenPart = (n) => n && typeof n.given === 'string' && /\p{L}-\p{Ll}/u.test(n.given);

const SMALL_WORDS = new Set(['a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'for', 'to', 'with', 'by', 'at', 'from', 'as']);

// MLA 9 shortens to the first noun phrase. Deterministically: the part
// before the first colon (main title without subtitle); with no colon, a
// title of up to six words whole; a longer one cut at its first phrase
// break (comma, semicolon, dash, bracket) when 2 to 6 words come before
// it, else to its first four words without trailing small words. Markup
// stays intact.
const TRAILING_PUNCT_CHARS = new Set([',', ';', ':', '.', '–', '—', '-']);

// Linear forms of .replace(/[\s,;:.–—-]+$/, ''), .search(/:+\s/) and
// /<[a-z]+[^>]*>[^<]*$/i.test(): those patterns are quadratic on long runs.
function stripTrailingPunct(s) {
  let end = s.length;
  while (end > 0 && (TRAILING_PUNCT_CHARS.has(s[end - 1]) || /\s/.test(s[end - 1]))) end--;
  return s.slice(0, end);
}

function colonBreak(s) {
  const m = /:\s/.exec(s);
  if (!m) return -1;
  let i = m.index;
  while (i > 0 && s[i - 1] === ':') i--;
  return i;
}

function endsInsideTag(s) {
  const last = s.lastIndexOf('<');
  if (last < 0 || s.indexOf('>', last) < 0) return false;
  const prevClose = s.lastIndexOf('>', last);
  for (let p = last; p > prevClose; p--) if (s[p] === '<' && /[a-z]/i.test(s[p + 1] ?? '')) return true;
  return false;
}

export function mlaShortTitle(title) {
  const colon = colonBreak(title);
  if (colon > 0) return stripTrailingPunct(title.slice(0, colon));
  const words = title.split(/\s+/);
  if (words.length <= 6) return title;
  const brk = title.search(/[,;]\s|\s[–—]\s|\s[([]/);
  if (brk > 0) {
    const phrase = stripTrailingPunct(title.slice(0, brk));
    const n = phrase.split(/\s+/).length;
    if (n >= 2 && n <= 6 && balancedMarkup(phrase)) return phrase;
  }
  const head = words.slice(0, 4);
  while (head.length > 1 && SMALL_WORDS.has(head[head.length - 1].toLowerCase().replace(/<[^>]+>/g, ''))) head.pop();
  const out = stripTrailingPunct(head.join(' '));
  // Never cut inside markup: fall back to the whole title.
  return balancedMarkup(out) ? out : title;
}

function balancedMarkup(s) {
  return (s.match(/</g) || []).length === (s.match(/>/g) || []).length && !endsInsideTag(s);
}

// The locale a style is written for. Cite Them Right is a UK guide:
// ‘single quotes’, with the comma outside.
export function localeFor(style) {
  return style === 'harvard' ? 'en-GB' : 'en-US';
}
