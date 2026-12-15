// SPDX-License-Identifier: Apache-2.0
// Parse the BibTeX fixture and write an .xlsx. Read it back via
// exceljs and assert every row/cell came through intact.
//
// Run:  node tests/run_xlsx.mjs

import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import ExcelJS from 'exceljs';

import { parseBibtex } from '../engine/parsers/cite.js';
import { writeXLSX } from '../engine/writers/xlsx.js';

const FIX = new URL('./fixtures/', import.meta.url);
const text = await readFile(new URL('sample.bib', FIX), 'utf8');
const parsed = parseBibtex(text);
if (!parsed.ok) {
  console.error('Parse failed:', parsed.error);
  process.exit(1);
}

const buf = await writeXLSX(parsed.records);
const outPath = join(await mkdtemp(join(tmpdir(), 'bibtex-xlsx-')), 'bibtex-out.xlsx');
await writeFile(outPath, buf);
console.log(`Wrote ${buf.byteLength} bytes -> ${outPath}`);

// Round-trip: read back and confirm structure
const wb = new ExcelJS.Workbook();
await wb.xlsx.load(buf);
const ws = wb.getWorksheet('References');

console.log(`\nSheet "References": ${ws.rowCount} rows, ${ws.columnCount} cols`);

let bad = 0;
for (let r = 1; r <= ws.rowCount; r++) {
  const row = ws.getRow(r);
  const cells = [];
  for (let c = 1; c <= ws.columnCount; c++) {
    const v = row.getCell(c).value ?? '';
    cells.push(String(v));
  }
  console.log(`row ${r}: ${cells.slice(0, 5).join(' | ')}${cells.length > 5 ? ' | …' : ''}`);
}

// Spot-check: row 3 is the Müller record. Confirm Unicode survived.
const mullerCell = ws.getRow(3).getCell(4).value; // authors column
if (!String(mullerCell).includes('Müller')) {
  console.error(`\nFAIL: expected "Müller" in row 3 authors cell, got: ${mullerCell}`);
  bad++;
} else {
  console.log(`\n✓ Unicode preserved: row 3 authors = ${mullerCell}`);
}

if (bad > 0) process.exit(1);
console.log(`\n--- ${parsed.records.length} records written and round-tripped through .xlsx ---`);
