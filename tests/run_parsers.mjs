// SPDX-License-Identifier: Apache-2.0
// Offline parser tests: read each fixture, parse to CSL-JSON, run
// through each writer (BibTeX, RIS, CSV), report what we got.
//
// Run:  node tests/run_parsers.mjs

import { readFile } from 'node:fs/promises';

import { parseBibtex, parseRIS } from '../engine/parsers/cite.js';
import { parseEndNote } from '../engine/parsers/endnote.js';
import { parseNBIB } from '../engine/parsers/nbib.js';
import { writeBibtex } from '../engine/writers/bibtex.js';
import { writeRIS } from '../engine/writers/ris.js';
import { writeCSVHeader, writeCSVRow, CSV_BOM } from '../engine/writers/csv.js';

const FIX = new URL('./fixtures/', import.meta.url);

const cases = [
  { label: 'BibTeX (.bib) — Citation.js', file: 'sample.bib', parse: parseBibtex },
  { label: 'RIS (.ris) — Citation.js', file: 'sample.ris', parse: parseRIS },
  { label: 'EndNote (.enw) — hand-rolled', file: 'sample.enw', parse: parseEndNote },
  { label: 'NBIB (.nbib) — hand-rolled', file: 'sample.nbib', parse: parseNBIB },
];

let totalRecords = 0;
let totalErrors = 0;

for (const c of cases) {
  console.log(`\n========== ${c.label} ==========`);
  const text = await readFile(new URL(c.file, FIX), 'utf8');
  const result = c.parse(text);
  if (!result.ok) {
    console.log(`PARSE FAIL: ${result.error}${result.message ? ' — ' + result.message : ''}`);
    totalErrors++;
    continue;
  }
  console.log(`Parsed ${result.records.length} record(s).`);
  totalRecords += result.records.length;

  for (const rec of result.records) {
    console.log('\n--- BibTeX output ---');
    console.log(writeBibtex(rec));
    console.log('\n--- RIS output ---');
    console.log(writeRIS(rec));
  }

  // CSV: one block per format
  console.log('\n--- CSV output ---');
  console.log(CSV_BOM + writeCSVHeader());
  for (const rec of result.records) console.log(writeCSVRow(rec));
}

console.error(`\n--- ${totalRecords} records parsed across ${cases.length} formats; ${totalErrors} format error(s) ---`);
if (totalErrors > 0) process.exit(1);
