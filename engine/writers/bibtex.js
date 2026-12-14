// SPDX-License-Identifier: Apache-2.0
// CSL-JSON -> BibTeX writer. See FIELD_MAPPING.md for the contract.
//
// Output convention (locked, for test stability):
//   - 2-space indent
//   - `field = {value},` on each line, including a trailing comma after
//     the last field
//   - closing `}` on its own line
//   - no surrounding blank lines (caller joins multiple entries with \n\n)

import { generateCitekey } from '../normalize/citekey.js';
import { formatAuthors } from '../normalize/authors.js';
import {
  escapeText,
  escapeTitle,
  normalizePages,
  monthAbbr,
} from '../normalize/escape.js';
import { mapEntryType, creatorsOf } from './field-mapping.js';
import { richToLatex } from '../normalize/richtext.js';

// Fields can carry CSL rich text (<i>, <sup>, nocase spans);
// richToLatex turns it into LaTeX and escapes the plain runs.
const latexTitle = (v, dialect) =>
  richToLatex(v, (seg) => escapeTitle(seg, dialect), (seg) => escapeText(seg, dialect));
const latexText = (v, dialect) => richToLatex(v, (seg) => escapeText(seg, dialect));

export function writeBibtex(record, options = {}) {
  // The user can override the entry type (the page promises this in
  // the result UI). Fall through to our type mapper when not set.
  const entryType = options.entryType ?? mapEntryType(record);

  // Preserve a citation-key already on the record (e.g. parsed from a
  // user-uploaded .bib) unless the caller overrides. Resolved records
  // from CrossRef / Europe PMC / OpenLibrary don't carry one, so we
  // fall through to generating ours.
  const citekey =
    options.citekey ?? record['citation-key'] ?? generateCitekey(record);

  // Dialect: 'biblatex' (default, UTF-8 preserved) or 'bibtex' (Latin
  // diacritics rewritten as LaTeX accent macros for legacy bibtex on
  // pdfLaTeX without inputenc utf8).
  const dialect = options.dialect ?? 'biblatex';

  const fields = collectFields(record, entryType, dialect);

  const lines = [`@${entryType}{${citekey},`];
  for (const [name, value, opts] of fields) {
    // Month macros (jan..dec) must stay unbraced: braced, BibTeX prints the
    // literal "may" and biber warns it is not an integer.
    lines.push(opts?.bare ? `  ${name} = ${value},` : `  ${name} = {${value}},`);
  }
  lines.push('}');
  return lines.join('\n');
}

function collectFields(record, entryType, dialect) {
  const out = [];

  // author / editor first
  const creators = creatorsOf(record);
  if (creators) out.push(['author', formatAuthors(creators, dialect)]);
  if (record.editor?.length) out.push(['editor', formatAuthors(record.editor, dialect)]);

  // title
  if (record.title) out.push(['title', latexTitle(record.title, dialect)]);

  // container-title routes by entry type
  if (record['container-title']) {
    const raw = Array.isArray(record['container-title'])
      ? record['container-title'][0]
      : record['container-title'];
    if (entryType === 'article') {
      out.push(['journal', latexText(raw, dialect)]);
      // biblatex styles (and numeric/medical ones) can use the abbreviation.
      if (dialect === 'biblatex' && record['container-title-short']) {
        out.push(['shortjournal', latexText(record['container-title-short'], dialect)]);
      }
    } else if (entryType === 'inproceedings' || entryType === 'incollection') {
      out.push(['booktitle', latexTitle(raw, dialect)]);
    }
  }

  // publisher / address only on entry types where BibTeX styles use them.
  // Per FIELD_MAPPING.md: book, incollection, report, thesis, misc.
  // CrossRef returns publisher on journal articles too (e.g. "Springer
  // Science and Business Media LLC") — we deliberately drop it there.
  // Theses name the university in `school` and reports the issuing body in
  // `institution`: that is what the standard styles print (biblatex
  // reads both as aliases of `institution`).
  const publisherField =
    entryType === 'phdthesis' || entryType === 'mastersthesis' ? 'school'
      : entryType === 'techreport' ? 'institution'
        : 'publisher';
  const wantsPublisher =
    entryType === 'book' ||
    entryType === 'incollection' ||
    entryType === 'techreport' ||
    entryType === 'phdthesis' ||
    entryType === 'mastersthesis' ||
    entryType === 'misc' ||
    entryType === 'unpublished';
  if (wantsPublisher && record.publisher) {
    out.push([publisherField, latexText(record.publisher, dialect)]);
  }
  if (wantsPublisher && record['publisher-place']) {
    out.push(['address', escapeText(record['publisher-place'], dialect)]);
  }

  // year / month from issued
  const issued = record.issued?.['date-parts']?.[0];
  if (issued?.[0]) out.push(['year', String(issued[0])]);
  if (issued?.[1]) {
    const m = monthAbbr(issued[1]);
    if (m) out.push(['month', m, { bare: true }]);
  }

  // Edition and a report's number were dropped.
  if (record.edition != null && String(record.edition).trim()) {
    out.push(['edition', escapeText(String(record.edition), dialect)]);
  }
  // Software and dataset versions (DataCite records). BibLaTeX
  // has a `version` field and its standard styles print it; plain BibTeX
  // styles have none, so it is left out there.
  if (dialect === 'biblatex' && record.version != null && String(record.version).trim()) {
    out.push(['version', escapeText(String(record.version), dialect)]);
  }
  // Escaped like any text: PubMed has issues such as "1_suppl" and pages
  // such as "1-4; English & French abstracts 5"; a bare _ or & stops LaTeX.
  if (record.volume != null) out.push(['volume', escapeText(String(record.volume), dialect)]);
  if (record.issue != null) out.push(['number', escapeText(String(record.issue), dialect)]);
  else if (entryType === 'techreport' && record.number != null) {
    out.push(['number', escapeText(String(record.number), dialect)]);
  }
  if (record.page != null) out.push(['pages', escapeText(normalizePages(record.page), dialect)]);
  else if (entryType === 'article' && record.number != null) {
    // Article number as the locator. biblatex has a field for it,
    // `eid`, printed without "p.". In `pages`, biblatex and BibTeX styles
    // read a hyphen as a range ("e00808-23" -> "e00808–23"), so for BibTeX
    // styles the hyphen is written as {\char45}.
    const n = String(record.number);
    if (dialect === 'biblatex') out.push(['eid', n]);
    else out.push(['pages', n.replace(/-/g, '{\\char45}')]);
  }
  if (record['collection-title']) out.push(['series', latexText(record['collection-title'], dialect)]);

  if (record.DOI) out.push(['doi', String(record.DOI)]);
  if (record.PMID) out.push(['pmid', String(record.PMID)]);

  if (record.ISBN) {
    const isbn = Array.isArray(record.ISBN) ? record.ISBN[0] : record.ISBN;
    out.push(['isbn', String(isbn)]);
  }
  if (record.ISSN) {
    const issn = Array.isArray(record.ISSN) ? record.ISSN[0] : record.ISSN;
    out.push(['issn', String(issn)]);
  }

  // arXiv preprint fields
  if (record.eprint) out.push(['eprint', String(record.eprint)]);
  if (record.archivePrefix) out.push(['archivePrefix', String(record.archivePrefix)]);
  if (record.primaryClass) out.push(['primaryClass', String(record.primaryClass)]);

  // URL handling — for @misc use howpublished; for others only when no DOI
  if (record.URL) {
    if (entryType === 'misc') {
      out.push(['howpublished', `\\url{${record.URL}}`]);
    } else if (!record.DOI) {
      out.push(['url', String(record.URL)]);
    }
  }

  if (record.note) out.push(['note', escapeText(record.note, dialect)]);

  return out;
}
