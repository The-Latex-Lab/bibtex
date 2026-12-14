// SPDX-License-Identifier: Apache-2.0
// EndNote tagged-format (.enw) parser. Citation.js does not support
// this format, so it's hand-rolled.
//
// Format: one record per blank-line-separated block. Each line is
// `%X value` where X is a single tag character. Multi-value fields
// (authors) appear on multiple lines with the same tag.
//
// Spec reference: Thomson Reuters EndNote Tagged Format.

import { parseStructuredName } from '../resolvers/_authorsplit.js';

// EndNote type code -> CSL type. EndNote has ~50 types; we map the
// common ones and fall back to article-journal for unknowns.
const TYPE_MAP = {
  'Journal Article': 'article-journal',
  'Magazine Article': 'article-magazine',
  'Newspaper Article': 'article-newspaper',
  'Conference Paper': 'paper-conference',
  'Conference Proceedings': 'paper-conference',
  'Book': 'book',
  'Edited Book': 'book',
  'Book Section': 'chapter',
  'Thesis': 'thesis',
  'Report': 'report',
  'Web Page': 'webpage',
  'Manuscript': 'manuscript',
  'Dataset': 'dataset',
  'Electronic Article': 'article-journal',
  'Electronic Book': 'book',
  'Electronic Book Section': 'chapter',
  'Computer Program': 'software',
  'Patent': 'patent',
  'Unpublished Work': 'manuscript',
};
// "Generic" and types not listed above: a journal article only when the
// record names a journal (%J), otherwise a plain document (otherwise a
// Generic record became @article with no journal).

export function parseEndNote(text) {
  if (!text || !text.trim()) return { ok: false, error: 'empty' };
  // Bare CR line ends (old Mac exports) read as one line.
  text = String(text).replace(/\r\n?/g, '\n');

  // Split on blank lines (one or more), and also before every "%0" line
  // that is not the first line of its block: a record always starts with
  // %0, and files without blank lines between records used to merge two
  // references into one. Strip BOM if present.
  const cleaned = text.replace(/^﻿/, '');
  const blocks = cleaned.split(/\r?\n\s*\r?\n/)
    .flatMap((b) => b.split(/\r?\n(?=%0[ \t])/))
    .map((b) => b.trim()).filter(Boolean);
  if (blocks.length === 0) return { ok: false, error: 'no-entries' };

  const records = [];
  for (const block of blocks) {
    const rec = parseBlock(block);
    if (rec) records.push(rec);
  }
  if (records.length === 0) return { ok: false, error: 'no-entries' };
  return { ok: true, records };
}

function parseBlock(block) {
  const fields = {};       // tag -> string (single-value)
  const multi = {};        // tag -> array (multi-value: authors, etc.)
  for (const line of block.split(/\r?\n/)) {
    const m = line.match(/^%(.) (.*)$/);
    if (!m) continue;
    const tag = m[1];
    const value = m[2].trim();
    if (!value) continue;
    if (tag === 'A' || tag === 'E' || tag === 'Y') {
      // %A author, %E editor, %Y translator — multi-value
      (multi[tag] ??= []).push(value);
    } else {
      fields[tag] = value;
    }
  }

  if (Object.keys(fields).length === 0 && Object.keys(multi).length === 0) {
    return null;
  }

  const record = {};

  // %0 — type
  record.type = TYPE_MAP[fields['0']] ?? (fields.J ? 'article-journal' : 'document');

  // %T — title
  if (fields.T) record.title = fields.T;

  // %A — authors (one per line)
  if (multi.A?.length) {
    record.author = multi.A.map(parseStructuredName).filter(Boolean);
  }
  if (multi.E?.length) {
    record.editor = multi.E.map(parseStructuredName).filter(Boolean);
  }

  // %J / %B — container (journal or book)
  const container = fields.J ?? fields.B;
  if (container) record['container-title'] = container;

  // %D — year
  if (fields.D) {
    const y = String(fields.D).match(/\d{4}/);
    if (y) record.issued = { 'date-parts': [[Number(y[0])]] };
  }

  if (fields.V) record.volume = fields.V;
  if (fields.N) record.issue = fields.N;
  if (fields.P) record.page = fields.P;

  if (fields.I) record.publisher = fields.I;
  if (fields.C) record['publisher-place'] = fields.C;

  // %R — DOI; %U — URL; %@ — ISBN/ISSN
  if (fields.R) record.DOI = fields.R;
  if (fields.U) record.URL = fields.U;
  if (fields['@']) {
    // %@ holds ISBN for books, ISSN for journals; route by type
    if (record.type === 'book' || record.type === 'chapter') {
      record.ISBN = fields['@'];
    } else {
      record.ISSN = fields['@'];
    }
  }

  return record;
}
