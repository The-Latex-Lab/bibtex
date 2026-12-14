// SPDX-License-Identifier: Apache-2.0
// CSL-JSON -> .xlsx workbook writer.
//
// Same column schema as the CSV writer so the two outputs differ only
// in container format. Writes a single sheet named "References".
//
// We use exceljs rather than the npm `xlsx` package: `xlsx` carries
// unfixable high-severity advisories (the maintainer moved active
// development off-npm). exceljs is MIT-licensed, actively maintained,
// and its known advisories are moderate transitive flags in a uuid
// code path we don't call.

import ExcelJS from 'exceljs';
import { richToPlain } from '../normalize/richtext.js';
import { mapEntryType, nameLastFirst, creatorsOf } from './field-mapping.js';
import { generateCitekey } from '../normalize/citekey.js';

// Article-numbered journals: the number is the locator.
const articleNumber = (r) =>
  r.number != null && (r.type === 'article-journal' || r.type === 'article') ? String(r.number) : '';

const COLUMNS = [
  { header: 'type',                  key: 'type' },
  { header: 'citation_key',          key: 'citation_key' },
  { header: 'title',                 key: 'title' },
  { header: 'authors',               key: 'authors' },
  { header: 'year',                  key: 'year' },
  { header: 'journal_or_booktitle',  key: 'container' },
  { header: 'volume',                key: 'volume' },
  { header: 'issue',                 key: 'issue' },
  { header: 'pages',                 key: 'pages' },
  { header: 'doi',                   key: 'doi' },
  { header: 'isbn',                  key: 'isbn' },
  { header: 'issn',                  key: 'issn' },
  { header: 'publisher',             key: 'publisher' },
  { header: 'url',                   key: 'url' },
];

export async function writeXLSX(records, options = {}) {
  const wb = new ExcelJS.Workbook();
  wb.creator = options.creator || '@thelatexlab/bibtex-generator';
  wb.created = new Date();

  const ws = wb.addWorksheet(options.sheetName ?? 'References');
  ws.columns = COLUMNS.map(({ header, key }) => ({ header, key, width: 18 }));
  ws.getRow(1).font = { bold: true };

  for (const rec of asArray(records)) {
    ws.addRow(rowFor(rec, options));
  }

  return wb.xlsx.writeBuffer();
}

function rowFor(record, options) {
  return {
    // BibTeX entry type (article, inproceedings), not the CSL name.
    type: record.type ? mapEntryType(record) : '',
    citation_key: options.citekey ?? record['citation-key'] ?? generateCitekey(record),
    title: richToPlain(record.title ?? ''),
    authors: formatAuthors(creatorsOf(record)),
    year: record.issued?.['date-parts']?.[0]?.[0] ?? '',
    container: richToPlain(record['container-title'] ?? ''),
    volume: record.volume ?? '',
    issue: record.issue ?? '',
    pages: record.page ?? articleNumber(record),
    doi: record.DOI ?? '',
    isbn: record.ISBN ?? '',
    issn: record.ISSN ?? '',
    publisher: record.publisher ?? '',
    url: record.URL ?? '',
  };
}

function formatAuthors(authors) {
  if (!Array.isArray(authors)) return '';
  return authors
    .map(nameLastFirst)
    .join('; ');
}

function asArray(records) {
  return Array.isArray(records) ? records : [records];
}
