// SPDX-License-Identifier: Apache-2.0
// CSL-JSON -> RIS writer.
//
// RIS is line-oriented: each line is "TAG  - value" (two spaces, dash,
// space). Each record starts with TY (type) and ends with ER. Multi-
// value fields (authors) are written one tag per line. Output uses
// CRLF — many reference managers require it.
//
// We emit the modern RIS variant. No "RIS 1.0 vs 2.0" toggle.

import { richToPlain } from '../normalize/richtext.js';
import { nameLastFirst, creatorsOf } from './field-mapping.js';

const NEWLINE = '\r\n';

// CSL type -> RIS reference type code
const TYPE_TO_RIS = {
  'article-journal': 'JOUR',
  'article-magazine': 'MGZN',
  'article-newspaper': 'NEWS',
  'article': 'JOUR',
  'paper-conference': 'CPAPER',
  'book': 'BOOK',
  'chapter': 'CHAP',
  'thesis': 'THES',
  'report': 'RPRT',
  'webpage': 'ELEC',
  'software': 'COMP',
  'dataset': 'DATA',
  'preprint': 'UNPB',
  'manuscript': 'UNPB',
};

export function writeRIS(record) {
  const lines = [];

  const isArxiv = record.archivePrefix === 'arXiv' && record.eprint;
  lines.push(line('TY', TYPE_TO_RIS[record.type] ?? (isArxiv ? 'UNPB' : 'GEN')));

  // Title
  // RIS is plain text: markup becomes text, super/subscripts Unicode.
  if (record.title) lines.push(line('TI', collapse(richToPlain(record.title))));

  // Authors
  const creators = creatorsOf(record);
  if (creators) {
    for (const a of creators) lines.push(line('AU', renderName(a)));
  }
  if (Array.isArray(record.editor)) {
    for (const e of record.editor) lines.push(line('ED', renderName(e)));
  }

  // Container (journal / booktitle)
  if (record['container-title']) {
    lines.push(line('T2', collapse(richToPlain(record['container-title']))));
  }
  if (record['container-title-short']) {
    lines.push(line('J2', collapse(richToPlain(record['container-title-short']))));
  }

  if (record.publisher) lines.push(line('PB', collapse(richToPlain(record.publisher))));
  if (record['publisher-place']) lines.push(line('CY', collapse(record['publisher-place'])));

  const year = record.issued?.['date-parts']?.[0]?.[0];
  if (year) lines.push(line('PY', String(year)));

  if (record.volume != null) lines.push(line('VL', String(record.volume)));
  if (record.issue != null) lines.push(line('IS', String(record.issue)));

  if (record.page != null) {
    const [sp, ep] = splitPages(record.page);
    if (sp) lines.push(line('SP', sp));
    if (ep) lines.push(line('EP', ep));
  } else if (record.number != null && (record.type === 'article-journal' || record.type === 'article')) {
    lines.push(line('SP', String(record.number))); // article number
  }

  if (record.DOI) lines.push(line('DO', String(record.DOI)));
  if (record.ISBN) lines.push(line('SN', String(record.ISBN)));
  else if (record.ISSN) lines.push(line('SN', String(record.ISSN)));

  // arXiv e-prints keep their ID and link.
  const arxivId = record.archivePrefix === 'arXiv' && record.eprint ? String(record.eprint) : null;
  if (record.URL) lines.push(line('UR', String(record.URL)));
  else if (arxivId) lines.push(line('UR', `https://arxiv.org/abs/${arxivId}`));
  if (arxivId) lines.push(line('AN', `arXiv:${arxivId}`));

  // Abstract and keywords were dropped on the way to EndNote / Zotero.
  if (record.abstract) lines.push(line('AB', collapse(richToPlain(record.abstract))));
  for (const kw of keywords(record.keyword)) lines.push(line('KW', kw));

  lines.push(line('ER', ''));
  return lines.join(NEWLINE);
}

function keywords(k) {
  if (!k) return [];
  const list = Array.isArray(k) ? k : String(k).split(/[,;]/);
  return list.map((x) => String(x).trim()).filter(Boolean);
}

function line(tag, value) {
  return `${tag}  - ${value}`;
}

const renderName = nameLastFirst;

function splitPages(s) {
  const str = String(s);
  return matchPageRange(str) || [str, null];
}

const isSpace = (c) => /\s/.test(c);
const isDash = (c) => c === '-' || c === '–' || c === '—';

// Same result as /^(\S+?)\s*[-–—]+\s*(\S+)$/, in linear time: the pattern
// backtracks for minutes on a long run of dashes.
function matchPageRange(str) {
  const n = str.length;
  let lastSpace = -1;
  for (let i = n - 1; i >= 0; i--) if (isSpace(str[i])) { lastSpace = i; break; }
  const dashEnd = new Int32Array(n + 1);
  const spaceEnd = new Int32Array(n + 1);
  dashEnd[n] = spaceEnd[n] = n;
  for (let i = n - 1; i >= 0; i--) {
    dashEnd[i] = isDash(str[i]) ? dashEnd[i + 1] : i;
    spaceEnd[i] = isSpace(str[i]) ? spaceEnd[i + 1] : i;
  }
  // Shortest first part, then all the dashes, or all but one when the last
  // dash has to start the second part ("1--" gives "1" and "-").
  for (let i = 1; i <= n && !isSpace(str[i - 1]); i++) {
    const dashes = spaceEnd[i];
    const run = dashEnd[dashes] - dashes;
    if (!run) continue;
    for (const k of run > 1 ? [run, run - 1] : [run]) {
      const second = spaceEnd[dashes + k];
      if (second < n && second > lastSpace) return [str.slice(0, i), str.slice(second)];
    }
  }
  return null;
}

function collapse(s) {
  return String(s).replace(/\s+/g, ' ').trim();
}
