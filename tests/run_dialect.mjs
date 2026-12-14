// SPDX-License-Identifier: Apache-2.0
// Validate the legacy-bibtex dialect output.
//
// Re-runs the four diacritic-heavy escaping records through the writer
// with { dialect: 'bibtex' } and asserts the LaTeX accent macros come
// out exactly right. Non-Latin scripts (CJK, Arabic, etc.) pass through
// as Unicode in both dialects.
//
// Run:  node tests/run_dialect.mjs

import { writeBibtex } from '../engine/writers/bibtex.js';

const CASES = [
  {
    label: 'Müller (umlaut)',
    record: {
      type: 'article-journal',
      title: 'Quantum effects in low temperatures',
      author: [{ family: 'Müller', given: 'Klaus' }],
      'container-title': 'Zeitschrift für Physik',
      issued: { 'date-parts': [[2019]] },
    },
    expectAuthor: 'M{\\"u}ller, Klaus',
    expectJournal: 'Zeitschrift f{\\"u}r Physik',
  },
  {
    label: 'Erdős + Rényi (double-acute, acute)',
    record: {
      type: 'article-journal',
      title: 'On the evolution of random graphs',
      author: [
        { family: 'Erdős', given: 'Paul' },
        { family: 'Rényi', given: 'Alfréd' },
      ],
      'container-title': 'Publicationes Mathematicae',
      issued: { 'date-parts': [[1959]] },
    },
    expectAuthor: 'Erd{\\H{o}}s, Paul and R{\\\'e}nyi, Alfr{\\\'e}d',
  },
  {
    label: 'García-López (acute on í)',
    record: {
      type: 'article-journal',
      title: 'Spanish noun phrases',
      author: [{ family: 'García-López', given: 'Ana' }],
      'container-title': 'Linguistic Review',
      issued: { 'date-parts': [[2021]] },
    },
    expectAuthor: 'Garc{\\\'i}a-L{\\\'o}pez, Ana',
  },
  {
    label: 'Krämer (sample umlaut from page copy)',
    record: {
      type: 'article-journal',
      title: 'Sample paper',
      author: [{ family: 'Krämer', given: 'A.' }],
      'container-title': 'Test',
      issued: { 'date-parts': [[2020]] },
    },
    expectAuthor: 'Kr{\\"a}mer, A.',
  },
  {
    label: 'Non-Latin (CJK) passes through unchanged',
    record: {
      type: 'article-journal',
      title: 'Test paper',
      author: [{ family: '周', given: 'Wei' }],
      'container-title': 'Journal',
      issued: { 'date-parts': [[2020]] },
    },
    expectAuthor: '周, Wei',
  },
];

let failed = 0;
for (const c of CASES) {
  const out = writeBibtex(c.record, { dialect: 'bibtex' });
  const errors = [];
  if (c.expectAuthor && !out.includes(`author = {${c.expectAuthor}}`)) {
    errors.push(`  expected author: ${c.expectAuthor}`);
    const authorLine = out.split('\n').find((l) => l.startsWith('  author')) ?? '(no author line)';
    errors.push(`  actual:          ${authorLine.replace(/^  /, '').replace(/^author = \{|},?$/g, '')}`);
  }
  if (c.expectJournal && !out.includes(`journal = {${c.expectJournal}}`)) {
    errors.push(`  expected journal: ${c.expectJournal}`);
    const journalLine = out.split('\n').find((l) => l.startsWith('  journal')) ?? '(no journal line)';
    errors.push(`  actual:           ${journalLine.replace(/^  /, '').replace(/^journal = \{|},?$/g, '')}`);
  }
  if (errors.length) {
    console.log(`FAIL — ${c.label}`);
    for (const e of errors) console.log(e);
    failed++;
  } else {
    console.log(`PASS — ${c.label}`);
  }
}

console.log(`\n--- ${CASES.length - failed}/${CASES.length} dialect cases passed ---`);
if (failed > 0) process.exit(1);
