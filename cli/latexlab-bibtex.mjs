#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Command-line tool: identifiers or a reference file in, BibTeX (or another format) out.

import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import {
  configure, resolve, MAX_BATCH, parseBibtex, parseRIS, parseNBIB, parseEndNote,
  writeBibtex, writeRIS, CSV_BOM, writeCSVHeader, writeCSVRow, writeXLSX,
  STYLES, formatReferenceList, formatReferences,
} from '../engine/index.js';

const HELP = `Usage:
  latexlab-bibtex [options] <identifier>...      look up DOIs, arXiv IDs, PMIDs, PMCIDs, ISBNs or links
  latexlab-bibtex [options] --from <file>        convert a .bib, .ris, .nbib or .enw file
  (no identifiers and no --from: identifiers are read from standard input, one per line)

Options:
  --to <format>      bibtex (default), bibtex-legacy, ris, csl-json, csv, xlsx,
                     or a style: ${STYLES.join(', ')}
  --list             with a style: one reference list in the style's order
  --out <file>       write to a file (required for xlsx)
  --mailto <email>   your contact address for CrossRef and DataCite (or BIBTEX_MAILTO)
  --google-books-key <key>   your Google Books key, for the ISBN backup (or GOOGLE_BOOKS_API_KEY)
  -h, --help         this text`;

function args(argv) {
  const o = { ids: [], to: 'bibtex', list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) fail(`${a} needs a value`);
      return argv[++i];
    };
    if (a === '-h' || a === '--help') o.help = true;
    else if (a === '--to') o.to = value();
    else if (a === '--from') o.from = value();
    else if (a === '--out') o.out = value();
    else if (a === '--mailto') o.mailto = value();
    else if (a === '--google-books-key') o.googleBooksKey = value();
    else if (a === '--list') o.list = true;
    else if (a.startsWith('-')) fail(`Unknown option ${a}`);
    else o.ids.push(a);
  }
  return o;
}

function fail(message) {
  process.stderr.write(`latexlab-bibtex: ${message}\n`);
  process.exit(2);
}

const PARSERS = { '.bib': parseBibtex, '.bibtex': parseBibtex, '.ris': parseRIS, '.nbib': parseNBIB, '.enw': parseEndNote };

function readFile(file) {
  const parse = PARSERS[extname(file).toLowerCase()];
  if (!parse) fail(`Cannot tell the format of ${file} (use .bib, .ris, .nbib or .enw)`);
  const result = parse(readFileSync(file, 'utf8'));
  if (!result.ok) fail(`${file}: ${result.message || result.error}`);
  for (const e of result.errors ?? []) process.stderr.write(`${file}: skipped an entry (${e.message || e.error || e})\n`);
  return result.records;
}

function reason(r) {
  if (r.error === 'network-error') return r.timeout ? 'the lookup service did not answer in time; try again' : 'could not reach the lookup service';
  if (r.error === 'rate-limited') return 'the lookup service is busy; try again later';
  if (r.error === 'not-found') return 'not found';
  return r.message || String(r.error).replace(/-/g, ' ');
}

async function lookUp(ids, opts) {
  if (ids.length > MAX_BATCH) fail(`At most ${MAX_BATCH} identifiers at a time`);
  const records = [];
  let failed = 0;
  for (const id of ids) {
    const r = await resolve({ type: 'auto', id }, { googleBooksKey: opts.googleBooksKey });
    if (r.ok) records.push(r.csl);
    else {
      failed++;
      process.stderr.write(`${id}: ${reason(r)}\n`);
    }
  }
  return { records, failed };
}

async function output(records, opts) {
  const to = opts.to;
  if (to === 'bibtex' || to === 'bibtex-legacy') {
    const dialect = to === 'bibtex' ? 'biblatex' : 'bibtex';
    return records.map((r) => writeBibtex(r, { dialect })).join('\n\n') + '\n';
  }
  if (to === 'ris') return records.map(writeRIS).join('\r\n\r\n') + '\r\n';
  // Pandoc and Quarto find CSL-JSON items by `id`.
  if (to === 'csl-json') return JSON.stringify(records.map((r) => ({ ...r, id: r['citation-key'] ?? r.id })), null, 2) + '\n';
  if (to === 'csv') return CSV_BOM + [writeCSVHeader(), ...records.map((r) => writeCSVRow(r))].join('\r\n') + '\r\n';
  if (to === 'xlsx') {
    if (!opts.out) fail('--to xlsx needs --out <file>');
    return Buffer.from(await writeXLSX(records));
  }
  if (STYLES.includes(to)) {
    const rows = opts.list ? formatReferenceList(records, to) : formatReferences(records, to);
    return rows.map((r) => r.text ?? `(could not format: ${r.error})`).join('\n') + '\n';
  }
  fail(`Unknown --to ${to}`);
}

const opts = args(process.argv.slice(2));
if (opts.help) {
  process.stdout.write(HELP + '\n');
  process.exit(0);
}
configure({ mailto: opts.mailto ?? process.env.BIBTEX_MAILTO ?? '' });
opts.googleBooksKey ??= process.env.GOOGLE_BOOKS_API_KEY;

let records;
let failed = 0;
if (opts.from) {
  if (opts.ids.length) fail('Use identifiers or --from, not both');
  records = readFile(opts.from);
} else {
  let ids = opts.ids;
  if (!ids.length) {
    if (process.stdin.isTTY) {
      process.stdout.write(HELP + '\n');
      process.exit(2);
    }
    ids = readFileSync(0, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (!ids.length) fail('No identifiers given');
  }
  ({ records, failed } = await lookUp(ids, opts));
}

if (records.length) {
  const body = await output(records, opts);
  if (opts.out) writeFileSync(opts.out, body);
  else process.stdout.write(body);
}
process.exit(records.length === 0 ? 1 : failed ? 3 : 0);
