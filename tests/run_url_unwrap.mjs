// SPDX-License-Identifier: Apache-2.0
// Offline tests for URL unwrapping and identifier auto-detection.
// Correctness-first contract (ARCHITECTURE_PROPOSAL.md section 5):
//   - strict host-aware extraction only
//   - ambiguous / unrecognized input returns null or an error, never a
//     guessed identifier
//   - verification against the source is the caller's job; these tests
//     only cover extraction, which is fully offline.

import { unwrapUrl, detectIdentifier } from '../engine/normalize/identifiers.js';

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(' OK ', name); }
  else      { fail++; console.log(' XX ', name, detail ? '(' + detail + ')' : ''); }
}
function eqObj(name, got, want) {
  ok(name, JSON.stringify(got) === JSON.stringify(want),
    `got=${JSON.stringify(got)} want=${JSON.stringify(want)}`);
}

console.log('--- unwrapUrl: known identifier hosts ---');
eqObj('doi.org', unwrapUrl('https://doi.org/10.1038/nature14539'),
  { type: 'doi', value: '10.1038/nature14539' });
eqObj('dx.doi.org', unwrapUrl('http://dx.doi.org/10.1145/3292500.3330701'),
  { type: 'doi', value: '10.1145/3292500.3330701' });
eqObj('doi.org scheme-less', unwrapUrl('doi.org/10.1038/nature14539'),
  { type: 'doi', value: '10.1038/nature14539' });
eqObj('arxiv abs', unwrapUrl('https://arxiv.org/abs/1706.03762'),
  { type: 'arxiv', value: '1706.03762' });
eqObj('arxiv abs versioned', unwrapUrl('https://arxiv.org/abs/1706.03762v5'),
  { type: 'arxiv', value: '1706.03762v5' });
eqObj('arxiv pdf with .pdf', unwrapUrl('https://arxiv.org/pdf/2003.08934.pdf'),
  { type: 'arxiv', value: '2003.08934' });
eqObj('arxiv old format', unwrapUrl('https://arxiv.org/abs/hep-th/9901001'),
  { type: 'arxiv', value: 'hep-th/9901001' });
eqObj('pubmed', unwrapUrl('https://pubmed.ncbi.nlm.nih.gov/26017442/'),
  { type: 'pmid', value: '26017442' });
eqObj('pmc', unwrapUrl('https://www.ncbi.nlm.nih.gov/pmc/articles/PMC4391748/'),
  { type: 'pmc', value: 'PMC4391748' });

console.log('\n--- unwrapUrl: publisher hosts (DOI in path or query) ---');
eqObj('springer path doi', unwrapUrl('https://link.springer.com/article/10.1007/s00103-021-03372-3'),
  { type: 'doi', value: '10.1007/s00103-021-03372-3' });
eqObj('plos query doi', unwrapUrl('https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0173664'),
  { type: 'doi', value: '10.1371/journal.pone.0173664' });

console.log('\n--- unwrapUrl: ambiguous / unsupported returns null ---');
ok('arbitrary blog post', unwrapUrl('https://example.com/2024/03/my-research-notes') === null);
ok('homepage', unwrapUrl('https://www.nature.com/') === null);
ok('google scholar search', unwrapUrl('https://scholar.google.com/scholar?q=attention+is+all+you+need') === null);
ok('arxiv listing, not a paper', unwrapUrl('https://arxiv.org/list/cs.CL/recent') === null);
ok('pubmed search, not an article', unwrapUrl('https://pubmed.ncbi.nlm.nih.gov/?term=crispr') === null);
ok('not a url at all', unwrapUrl('hello world') === null);
ok('empty', unwrapUrl('') === null);

console.log('\n--- detectIdentifier: bare identifiers ---');
eqObj('bare doi', detectIdentifier('10.1038/nature14539'),
  { type: 'doi', value: '10.1038/nature14539' });
eqObj('bare arxiv', detectIdentifier('1706.03762'),
  { type: 'arxiv', value: '1706.03762' });
eqObj('arxiv with prefix', detectIdentifier('arXiv:1706.03762'),
  { type: 'arxiv', value: '1706.03762' });
eqObj('pmid', detectIdentifier('26017442'),
  { type: 'pmid', value: '26017442' });
eqObj('pmc bare', detectIdentifier('PMC4391748'),
  { type: 'pmc', value: 'PMC4391748' });
eqObj('isbn13 valid', detectIdentifier('9780262033848'),
  { type: 'isbn', value: '9780262033848' });
eqObj('isbn13 hyphenated', detectIdentifier('978-0-262-03384-8'),
  { type: 'isbn', value: '9780262033848' });
eqObj('isbn10 valid', detectIdentifier('0262033844'),
  { type: 'isbn', value: '0262033844' });

console.log('\n--- detectIdentifier: routes URLs through unwrap ---');
eqObj('detect doi.org url', detectIdentifier('https://doi.org/10.1038/nature14539'),
  { type: 'doi', value: '10.1038/nature14539' });
eqObj('detect arxiv url', detectIdentifier('https://arxiv.org/abs/1706.03762'),
  { type: 'arxiv', value: '1706.03762' });

console.log('\n--- detectIdentifier: ambiguity becomes an honest error ---');
ok('url with no identifier errors', detectIdentifier('https://example.com/foo').error === 'url-no-identifier');
ok('random number-letters unrecognized', detectIdentifier('abc123def').error === 'unrecognized');
ok('13 digits failing isbn checksum is not an isbn',
  detectIdentifier('9780262033849').error === 'unrecognized');
ok('empty errors', detectIdentifier('').error === 'empty');

console.log(`\n--- url-unwrap: ${pass} passed, ${fail} failed ---`);
if (fail > 0) process.exit(1);
