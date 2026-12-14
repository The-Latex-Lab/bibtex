// SPDX-License-Identifier: Apache-2.0
// CSL-JSON -> CSV writer.
//
// Fixed column order: type, citation_key, title, authors, year,
// journal_or_booktitle, volume, issue, pages, doi, isbn, issn,
// publisher, url. UTF-8 with BOM for Excel-on-Windows compatibility.
//
// One record per call returns one row; the caller assembles the file
// with the header row from writeCSVHeader.

import { richToPlain } from '../normalize/richtext.js';
import { mapEntryType, nameLastFirst, creatorsOf } from './field-mapping.js';
import { generateCitekey } from '../normalize/citekey.js';

// Article-numbered journals: the number is the locator.
const articleNumber = (r) =>
  r.number != null && (r.type === 'article-journal' || r.type === 'article') ? String(r.number) : '';

const COLUMNS = [
  'type',
  'citation_key',
  'title',
  'authors',
  'year',
  'journal_or_booktitle',
  'volume',
  'issue',
  'pages',
  'doi',
  'isbn',
  'issn',
  'publisher',
  'url',
];

export const CSV_BOM = '﻿';

export function writeCSVHeader() {
  return COLUMNS.join(',');
}

export function writeCSVRow(record, options = {}) {
  const row = {
    // BibTeX entry type (article, inproceedings), not the CSL name.
    type: record.type ? mapEntryType(record) : '',
    citation_key: options.citekey ?? record['citation-key'] ?? generateCitekey(record),
    title: richToPlain(record.title ?? ''),
    authors: formatAuthors(creatorsOf(record)),
    year: record.issued?.['date-parts']?.[0]?.[0] ?? '',
    journal_or_booktitle: richToPlain(record['container-title'] ?? ''),
    volume: record.volume ?? '',
    issue: record.issue ?? '',
    pages: record.page ?? articleNumber(record),
    doi: record.DOI ?? '',
    isbn: record.ISBN ?? '',
    issn: record.ISSN ?? '',
    publisher: record.publisher ?? '',
    url: record.URL ?? '',
  };
  return COLUMNS.map((k) => quote(row[k])).join(',');
}

function formatAuthors(authors) {
  if (!Array.isArray(authors)) return '';
  return authors
    .map(nameLastFirst)
    .join('; ');
}

// RFC 4180 quoting: always wrap in quotes; escape internal quotes by
// doubling. Newlines inside the value are preserved (RFC 4180 allows
// this when the field is quoted).
//
// Formula-injection guard: field values come from third-party
// metadata (CrossRef, OpenLibrary, …), and Excel/Sheets execute a
// cell that parses as a formula even when it arrived quoted. A title
// deposited as `=HYPERLINK(...)` would run on open. Per OWASP CSV
// Injection guidance, a leading `=`, `+`, `-`, or `@` is neutralised
// with a single-quote prefix — Excel shows the value as text. No
// bibliographic field legitimately starts with these characters.
function quote(v) {
  let s = String(v ?? '');
  if (!s) return '';
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}
