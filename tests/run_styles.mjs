// SPDX-License-Identifier: Apache-2.0
// Offline test: parse the BibTeX fixture and render each entry in
// every supported style. Visual inspection — citation styles are
// inherently judgment calls and we want to see the output rather than
// gate on exact string matching.
//
// Run:  node tests/run_styles.mjs

import { readFile } from 'node:fs/promises';

import { parseBibtex } from '../engine/parsers/cite.js';
import { loadStylesFromDisk } from '../engine/styles/load-node.js';
import { renderCitation, SUPPORTED_STYLES } from '../engine/styles/render.js';

loadStylesFromDisk();

const FIX = new URL('./fixtures/', import.meta.url);
const text = await readFile(new URL('sample.bib', FIX), 'utf8');
const result = parseBibtex(text);
if (!result.ok) {
  console.error('Parse failed:', result.error);
  process.exit(1);
}

let total = 0;
let errors = 0;

for (const rec of result.records) {
  console.log(`\n========== ${rec['citation-key'] ?? rec.id ?? '(no key)'} ==========`);
  for (const style of SUPPORTED_STYLES) {
    total++;
    try {
      const out = renderCitation(rec, style);
      console.log(`\n${style.toUpperCase()}:\n${out}`);
      // Text output must never carry a run of spaces. Styles that align
      // a label into its own column (Vancouver) pad it literally in text
      // output, which lands in the user's clipboard as "1.  LeCun Y.".
      if (/ {2,}/.test(out)) {
        errors++;
        console.log(`\n${style.toUpperCase()}: FAIL — double space in text output: ${JSON.stringify(out.slice(0, 40))}`);
      }
    } catch (e) {
      errors++;
      console.log(`\n${style.toUpperCase()}: FAIL — ${e.message}`);
    }
  }
}

console.error(`\n--- ${total - errors}/${total} renders succeeded across ${result.records.length} records × ${SUPPORTED_STYLES.length} styles ---`);
if (errors > 0) process.exit(1);
