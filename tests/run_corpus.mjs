// SPDX-License-Identifier: Apache-2.0
// Runs the BibTeX writer against the escaping corpus and diffs the
// output against the golden expected.bib. Exit 0 on match, 1 on diff.
//
// Run:  node tests/run_corpus.mjs

import { readFile } from 'node:fs/promises';
import { writeBibtex } from '../engine/writers/bibtex.js';

const CORPUS_DIR = new URL('../corpus/escaping/', import.meta.url);

const inputPath = new URL('input.csl.json', CORPUS_DIR);
const goldenPath = new URL('expected.bib', CORPUS_DIR);

const records = JSON.parse(await readFile(inputPath, 'utf8'));
const expected = await readFile(goldenPath, 'utf8');

const actualEntries = records.map((r) => writeBibtex(r));
const actual = actualEntries.join('\n\n') + '\n';

if (actual === expected) {
  console.log(`PASS — ${records.length} records match expected.bib`);
  process.exit(0);
}

// Diff: walk line by line, report first divergence with context
const aLines = actual.split('\n');
const eLines = expected.split('\n');
const maxLines = Math.max(aLines.length, eLines.length);

let firstDiff = -1;
for (let i = 0; i < maxLines; i++) {
  if (aLines[i] !== eLines[i]) {
    firstDiff = i;
    break;
  }
}

console.log(`FAIL — first divergence at line ${firstDiff + 1}`);
const context = 3;
const lo = Math.max(0, firstDiff - context);
const hi = Math.min(maxLines, firstDiff + context + 1);
for (let i = lo; i < hi; i++) {
  const marker = i === firstDiff ? '>>>' : '   ';
  console.log(`${marker} ${String(i + 1).padStart(4)} | expected: ${JSON.stringify(eLines[i])}`);
  console.log(`    ${' '.repeat(4)} |   actual: ${JSON.stringify(aLines[i])}`);
}

// Also dump the failing record so we can pinpoint which one
let runningLine = 1;
for (let r = 0; r < actualEntries.length; r++) {
  const entryLines = actualEntries[r].split('\n').length;
  const blockEnd = runningLine + entryLines - 1;
  if (firstDiff + 1 >= runningLine && firstDiff + 1 <= blockEnd) {
    console.log(`\nFailing record index: ${r}`);
    console.log(`Record summary: ${records[r].title?.slice(0, 60) ?? '(no title)'}`);
    break;
  }
  runningLine = blockEnd + 2; // entry + blank line between entries
}

process.exit(1);
