// SPDX-License-Identifier: Apache-2.0
// PubMed NBIB (MEDLINE) format parser. Hand-rolled because no
// Citation.js plugin handles it.
//
// Format:
//   - One record per blank-line-separated block, starting with "PMID- "
//   - Each field line: 4-char tag, hyphen, space, value
//     e.g. "TI  - Deep learning."
//   - Continuation lines for long values start with 6 spaces and
//     append to the previous field's value
//   - Multi-value fields (FAU, AU, AD, ...) appear on multiple lines
//
// Spec reference: NCBI MEDLINE/PubMed XML element descriptions.

import { parseStructuredName } from '../resolvers/_authorsplit.js';
import { expandPageRange } from '../normalize/escape.js';
import { journalTitleForCitation } from '../normalize/journal.js';

// Multi-value tags — append to an array instead of overwriting
const MULTI_TAGS = new Set([
  'AU', 'FAU', 'AUID', 'AD',
  'ED', 'FED',
  'LA', 'PT', 'MH', 'KW', 'OT',
  'GR', 'RN', 'EC',
  'SI', 'AID', 'CI', 'CN', 'COI',
  'IS', 'PB',
  'PHST', 'SO',
  // A record often has two: "e0228497 [pii]" and "10.1371/... [doi]" (427 of
  // 1,897 real records). Read as one, the last line won.
  'LID',
]);

export function parseNBIB(text) {
  if (!text || !text.trim()) return { ok: false, error: 'empty' };
  // Bare CR line ends (old Mac exports) read as one line.
  text = String(text).replace(/\r\n?/g, '\n');

  const cleaned = text.replace(/^﻿/, '');
  const blocks = cleaned.split(/\r?\n\s*\r?\n/).filter((b) => b.trim());
  if (blocks.length === 0) return { ok: false, error: 'no-entries' };

  // Every record starts with its PMID (all 1,897 real records).
  // Two records pasted with no blank line between them are two records, not
  // one with both author lists: a second PMID starts a new one.
  const groups = [];
  for (const block of blocks) {
    let current = null;
    for (const entry of tokenize(block)) {
      if (entry[0] === 'PMID' && current && hasTag(current, 'PMID')) {
        groups.push(current);
        current = null;
      }
      (current ??= []).push(entry);
    }
    if (current) groups.push(current);
  }

  // A record broken by a stray blank line (an edited file): the part after
  // it has no PMID and repeats none of the first part's one-off fields, so it
  // is the rest of that record. Two real records always share
  // single fields (TI, DP, JT), so they are never joined.
  const joined = [];
  for (const g of groups) {
    const prev = joined[joined.length - 1];
    if (prev && !hasTag(g, 'PMID') && hasTag(prev, 'PMID') && !sharesSingleField(prev, g)) {
      prev.push(...g);
      continue;
    }
    joined.push(g);
  }

  const records = [];
  for (const order of joined) {
    // Something to cite: a title or a PubMed record. A block of other lines
    // (a note pasted with the file) is not a reference.
    if (!order.some(([t]) => t === 'TI' || t === 'BTI' || t === 'PMID')) continue;
    records.push(toCSL(fieldsOf(order), order));
  }
  if (records.length === 0) return { ok: false, error: 'no-entries' };
  return { ok: true, records };
}

const hasTag = (order, tag) => order.some(([t]) => t === tag);

function sharesSingleField(a, b) {
  const single = new Set(a.filter(([t]) => !MULTI_TAGS.has(t)).map(([t]) => t));
  return b.some(([t]) => single.has(t));
}

/** The block's lines as [tag, value] pairs, in order, continuation lines joined. */
function tokenize(block) {
  // A file pasted from an indented place (an email quote, a code block) has
  // every line indented: taken as it was, the first line was the PMID and
  // every other line a continuation of it. Remove the indent all lines share.
  const lines = block.split(/\r?\n/);
  const indents = lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)[0].length);
  const common = indents.length ? Math.min(...indents) : 0;

  const order = [];
  for (const raw of lines) {
    let line = raw.slice(common);
    if (!line.trim()) continue;
    // Continuation line: starts with whitespace (commonly 6 spaces)
    if (/^\s+/.test(line)) {
      if (order.length) {
        order[order.length - 1][1] += ' ' + line.trim();
        continue;
      }
      line = line.trimStart(); // the block's first line, pasted with a few spaces before it
    }
    // Standard field line: TAG - value
    const m = line.match(/^([A-Z][A-Z0-9]{1,3})\s*-\s*(.*)$/);
    if (m) {
      order.push([m[1], m[2].trim()]);
      continue;
    }
    // Any other line inside a record is the rest of the field above it, as
    // when a copy lost the continuation indent: dropped, a long title was cut
    // short.
    if (order.length) order[order.length - 1][1] += ' ' + line.trim();
  }
  return order;
}

function fieldsOf(order) {
  const fields = {};
  for (const [tag, value] of order) {
    if (MULTI_TAGS.has(tag)) (fields[tag] ??= []).push(value);
    else fields[tag] = value;
  }
  return fields;
}

function toCSL(f, order) {
  // Type from the publication type and book tags: PubMed
  // also holds books (BTI), chapters (TI + BTI) and preprints.
  const pt = (f.PT ?? []).map((t) => String(t).toLowerCase());
  let type = 'article-journal';
  if (pt.includes('preprint')) type = 'preprint';
  else if (f.BTI && f.TI && f.TI !== f.BTI) type = 'chapter';
  else if (f.BTI) type = 'book';
  const record = { type };

  // Title — strip trailing period (convention). "[Not Available]." is
  // PubMed's placeholder when an article has no English title (48 of 1,897
  // real records): the title is then the original-language one (TT), and
  // with none the record has no title rather than that placeholder.
  let title = type === 'book' ? (f.BTI ?? f.TI) : f.TI;
  if (title && /^\[?\s*Not Available\s*\]?\.?$/i.test(String(title).trim())) title = f.TT ?? null;
  if (title) record.title = medlineText(stripTrailingPeriod(title));

  // Authors in the order the record lists them, each with its generational
  // suffix: FAU ("Last, First") over AU ("Last Initials"),
  // group authors (CN) in their place among the people, and
  // NLM's "et al." as BibTeX's "and others".
  const people = personList(order, 'FAU', 'AU', 'CN');
  if (people.length) record.author = people;

  // Editors of a book or a chapter's book: FED is the full name, ED
  // the short form, as for authors.
  const editors = personList(order, 'FED', 'ED', null);
  if (editors.length) record.editor = editors;

  if (type === 'preprint') {
    // The "journal" of a preprint is the server; TA is its own name (medRxiv).
    const server = f.TA ?? f.JT;
    if (server) record.publisher = server;
  } else if (type === 'chapter' || type === 'book') {
    if (type === 'chapter') record['container-title'] = medlineText(stripTrailingPeriod(f.BTI));
    const pb = Array.isArray(f.PB) ? f.PB[0] : f.PB;
    if (pb) record.publisher = pb;
    if (f.PL) record['publisher-place'] = f.PL;
  } else {
    // Journal: prefer JT (full title, in title case, without NLM's
    // catalogue qualifier "(New York, N.Y.)") over TA, and keep TA
    // as the NLM abbreviation.
    const journal = f.JT ? journalTitleForCitation(medlineText(f.JT)) : f.TA;
    if (journal) record['container-title'] = journal;
    if (f.TA && f.JT) record['container-title-short'] = f.TA;
    // An article whose record does not say where it appeared cannot be
    // written as one (BibTeX needs the journal): a plain document,
    // as the DataCite and EndNote readers do.
    if (!journal) record.type = 'document';
  }

  // Date: DP is "2015 May 28", "1975 Jun", "2021 Jan-Feb", "2019 Winter" or
  // "2015". The year always; the month and day when DP names one.
  const issued = dateParts(f.DP);
  if (issued) record.issued = { 'date-parts': [issued] };

  if (f.VI) record.volume = f.VI;
  if (f.IP) record.issue = f.IP;
  // A medRxiv/bioRxiv preprint's PG holds its identifier (2020.03.27.20044925),
  // not a page: APA printed it as "(p. 2020.03.27.20044925)". The DOI carries it.
  const pg = f.PG ? String(f.PG).replace(/^\s+|\s+$/g, '') : '';
  // PG "0" is PubMed's placeholder for an article ahead of print.
  if (pg && pg !== '0' && !(type === 'preprint' && /^\d{4}\.\d{2}\.\d{2}\.\d+$/.test(pg))) record.page = expandPageRange(pg);

  // DOI lives in LID (e.g. "10.1038/nature14539 [doi]") or AID
  // (multi-value: ["nature14539 [pii]", "10.1038/nature14539 [doi]"]).
  const doi = findDOI(f.LID) ?? findDOI(f.AID);
  if (doi) record.DOI = doi;

  // PMID
  if (f.PMID) record.PMID = f.PMID;

  // ISSN — IS is multi-value, may have "1234-5678 (Electronic)" etc.
  if (Array.isArray(f.IS) && f.IS.length) {
    const issn = f.IS[0].match(/\d{4}-\d{3}[\dX]/i)?.[0];
    if (issn) record.ISSN = issn;
  }

  return record;
}

// NLM's "et al." (an AU line): records of 1984 to 1999 kept only the first 10
// or 25 authors (PubMed XML marks the list CompleteYN="N"). Before, with FAU
// lines it was dropped, so the list read as complete; without them it became
// an author named "et al.".
const ET_AL_RX = /^et\.?\s*al\.?$/i;

/**
 * People in the order the record lists them. PubMed writes each person as a
 * full name (FAU) followed by its short form (AU); records before 2002 and
 * files from other tools may have AU only. A group (CN) stands in its place
 * in the list ("Smith J; NIHR BioResource; Jones K" was written
 * with the group last, 10 of 1,897 real records).
 */
function personList(order, fullTag, shortTag, groupTag) {
  const fulls = order.filter(([t]) => t === fullTag).length;
  const shorts = order.filter(([t, v]) => t === shortTag && !ET_AL_RX.test(v.trim())).length;
  // One full and one short line per person (every real record): the full
  // names are the list. Otherwise each short line without a full line just
  // before it is a person of its own.
  const fullOnly = fulls > 0 && fulls === shorts;
  const list = [];
  let waiting = false; // a full name whose short form has not come yet
  let others = false;
  for (const [tag, raw] of order) {
    const value = String(raw).trim();
    if (tag === fullTag) {
      const n = fullName(value);
      if (n) list.push(n);
      waiting = true;
    } else if (tag === shortTag) {
      if (ET_AL_RX.test(value)) {
        others = true;
        waiting = false;
      } else if (fullOnly || waiting) {
        waiting = false;
      } else {
        const n = shortName(value);
        if (n) list.push(n);
      }
    } else if (groupTag && tag === groupTag) {
      if (value) list.push({ literal: value });
      waiting = false;
    }
  }
  // BibTeX's "and others" (citation-js reads it as this too).
  if (others && list.length) list.push({ family: 'others' });
  return list;
}

// Generational suffixes, as MEDLINE writes them after the given names:
// FAU "O'Brien, Patrick J Jr", AU "O'Brien PJ Jr", "Wilson SJ 3rd" (NLM
// writes II and III as 2nd and 3rd). Written the way citations print them:
// Jr., Sr., II, III. Otherwise "Jr" stays among the given names, so styles
// that shorten them print "O'Brien, P. J. J.".
const SUFFIX_RX = /^(?:jr|sr|\d+(?:st|nd|rd|th))\.?$/i;
const ROMAN = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
function suffixText(token) {
  const t = token.replace(/\.$/, '');
  if (/^jr$/i.test(t)) return 'Jr.';
  if (/^sr$/i.test(t)) return 'Sr.';
  const n = Number(/^(\d+)/.exec(t)?.[1]);
  return ROMAN[n] ?? t;
}

/** FAU and FED: "Family, Given [Suffix]". */
function fullName(s) {
  const n = parseStructuredName(s);
  if (!n?.given) return n;
  // Other tools write the suffix after a second comma ("Smith, John, Jr"):
  // a comma left in the given names makes BibTeX read them as the suffix.
  let given = n.given;
  let suffix = '';
  const lastComma = given.lastIndexOf(',');
  if (lastComma !== -1) {
    const after = given.slice(lastComma + 1).trim();
    if (SUFFIX_RX.test(after) || /^(?:II|III|IV)$/.test(after)) {
      suffix = SUFFIX_RX.test(after) ? suffixText(after) : after;
      given = given.slice(0, lastComma);
    }
    given = given.replace(/\s*,\s*/g, ' ').trim();
  }
  if (!suffix) {
    const parts = given.split(/\s+/);
    const last = parts[parts.length - 1];
    const fullWordBefore = parts.slice(0, -1).some((p) => p.replace(/[.-]/g, '').length > 1);
    if (parts.length > 1 && (SUFFIX_RX.test(last) || (/^(?:II|III|IV)$/.test(last) && fullWordBefore))) {
      suffix = SUFFIX_RX.test(last) ? suffixText(last) : last;
      given = parts.slice(0, -1).join(' ');
    }
  }
  if (!given) return { family: n.family, ...(suffix ? { suffix } : {}) };
  return suffix ? { family: n.family, given, suffix } : { family: n.family, given };
}

/**
 * AU and ED: "Family Initials [Suffix]" ("Makar AB", "van der Berg JH",
 * "O'Brien PJ Jr"). Read as "Given Family", a file without FAU lines
 * would give "AB, Makar".
 */
function shortName(s) {
  const text = String(s ?? '').trim().replace(/,\s*$/, '');
  // A full name in a short line ("Smith, J R", from other tools).
  if (text.includes(',')) return fullName(text);
  const tokens = text.split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  let suffix = '';
  if (tokens.length > 2 && SUFFIX_RX.test(tokens[tokens.length - 1])) suffix = suffixText(tokens.pop());
  // Initials as MEDLINE writes them ("AB"), or with periods ("A.B.").
  if (tokens.length > 1 && /^(?:\p{Lu}\.?){1,6}$/u.test(tokens[tokens.length - 1])) {
    const initials = tokens.pop().replace(/\./g, '');
    const name = { family: tokens.join(' '), given: [...initials].join(' ') };
    if (suffix) name.suffix = suffix;
    return name;
  }
  // No initials ("Plato"): the name as written.
  return { literal: [...tokens, suffix].filter(Boolean).join(' ') };
}

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function dateParts(dp) {
  const s = String(dp ?? '').trim();
  if (!s) return null;
  const m = /^(\d{4})(?:\s+([A-Za-z]{3})(?:\s+(\d{1,2})(-\d{1,2})?)?)?$/.exec(s);
  if (m) {
    const parts = [Number(m[1])];
    const month = m[2] ? MONTHS[m[2].toLowerCase()] : undefined;
    if (month) {
      parts.push(month);
      const day = Number(m[3]);
      if (m[3] && !m[4] && day >= 1 && day <= 31) parts.push(day);
    }
    return parts;
  }
  // A range ("2021 Jan-Feb"), a season ("2019 Winter") or anything else: the year only.
  const y = /\d{4}/.exec(s);
  return y ? [Number(y[0])] : null;
}

// MEDLINE's plain-text signs: "GeneReviews((R))" is GeneReviews®.
function medlineText(s) {
  return s == null ? s : String(s).replace(/\(\(R\)\)/g, '®').replace(/\(\(TM\)\)/g, '™');
}

// The DOI before " [doi]". Any characters but spaces: SICI DOIs carry < and >
// ("10.1002/(SICI)1097-0258(19980430)17:8<857::AID-SIM777>3.0.CO;2-E"); the
// earlier pattern stopped at "<" and lost them (5 of 1,897 records).
function extractDOI(s) {
  if (!s) return null;
  const m = String(s).match(/(10\.\d{4,9}\/\S+)\s*\[doi\]/i);
  return m ? m[1] : null;
}

function findDOI(v) {
  for (const entry of Array.isArray(v) ? v : v ? [v] : []) {
    const doi = extractDOI(entry);
    if (doi) return doi;
  }
  return null;
}

// NLM ends every title with a period, which is not part of the title. A
// period that ends an abbreviation is: "tilapia (Oreochromis sp.)"
// was fine, "... by Graff et al." lost its period. A single capital ("vitamin
// D.", "Oryza sativa L.") is most often a letter name, so its period goes.
const ABBREVIATION_END_RX = /(?:\bet al|\b(?:spp?|subsp|ssp|var|cv|nov|etc|Inc|Ltd|Corp|Co|Jr|Sr|vs)|(?:^|[\s(])(?:\p{L}\.)+\p{L})\.$/u;
function stripTrailingPeriod(s) {
  const t = String(s).replace(/\s+$/, '');
  return ABBREVIATION_END_RX.test(t) ? t : t.replace(/\.$/, '');
}
