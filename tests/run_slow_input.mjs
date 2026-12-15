// SPDX-License-Identifier: Apache-2.0
// Crafted input must never make a pattern backtrack: every step has to
// finish in seconds on text far longer than any real field.
import * as E from '../engine/index.js';
import { doiWithoutTrailingPunctuation } from '../engine/normalize/identifiers.js';
import { htmlToText } from '../engine/styles/csl-output.js';
import { normalizeSourceMarkup, richToPlain } from '../engine/normalize/richtext.js';
import { stripCatalogueQualifier } from '../engine/normalize/journal.js';

const SIZE = 50000;
const LIMIT_MS = 5000;
let passed = 0;
let failed = 0;
const check = (name, ok, detail = '') => {
  if (ok) passed++;
  else { failed++; console.log(`FAIL ${name}${detail ? ` :: ${detail}` : ''}`); }
};
const fill = (unit, tail = 'x') => unit.repeat(Math.ceil(SIZE / unit.length)) + tail;

const TEXTS = {
  spaces: `a${fill(' ')}`,
  tabs: `a${fill('\t')}`,
  newlines: `$${fill('\n')}`,
  dashes: `!${fill('--', ' x y')}`,
  colons: fill(':'),
  dots: fill('.'),
  'open tag': `<a${fill(' ', '')}`,
  'many tags': fill('<a '),
  braces: fill('{', ''),
  groups: fill('{x}'),
  brackets: fill('(a)'),
  ands: fill(' and'),
  words: fill('ab '),
  entities: fill('&a'),
  quotes: fill("'"),
  'double quotes': fill('"'),
  'entry heads': fill('@a{b,', ''),
  'key lines': `[a]${fill('\n bb: c', '\n{')}`,
  'citeproc command': `!${fill('a,', 'a')}`,
  'small tags': fill('<i>'),
  pmid: `pmid${fill(' ')}`,
  'arXiv DOI': `10.48550/arxiv.!${fill(')')}`,
};
const record = (s) => ({
  id: 'k', type: 'article-journal', title: s, 'container-title': s, page: s, volume: s, issue: s, number: s,
  publisher: s, note: s, edition: s, DOI: s, URL: s, author: [{ family: s, given: s }, { literal: s }], issued: { 'date-parts': [[2020]] },
});
const offline = { fetch: async () => new Response('', { status: 404 }), sleep: async () => {} };

const STEPS = {
  parseBibtex: (s) => E.parseBibtex(`@article{k, author = {${s} }, title = {${s}}, pages = {${s}}, year = {2020}}`),
  'parseBibtex, bare text': (s) => E.parseBibtex(s),
  parseRIS: (s) => E.parseRIS(`TY  - JOUR\nTI  - ${s}\nAU  - ${s}\nSP  - ${s}\nER  - \n`),
  parseNBIB: (s) => E.parseNBIB(`PMID- 1\nTI  - ${s}\nFAU - ${s}\nPG  - ${s}\nJT  - ${s}\n`),
  parseEndNote: (s) => E.parseEndNote(`%0 Journal Article\n%T ${s}\n%A ${s}\n%P ${s}\n`),
  writeBibtex: (s) => E.writeBibtex(record(s)),
  writeRIS: (s) => E.writeRIS(record(s)),
  writeCSVRow: (s) => E.writeCSVRow(record(s)),
  citekey: (s) => E.generateCitekey(record(s)),
  detectIdentifier: (s) => { E.detectIdentifier(s); E.unwrapUrl(s); },
  resolve: (s) => E.resolve({ type: 'auto', id: s }, offline),
  'DOI ending': (s) => doiWithoutTrailingPunctuation(s),
  markup: (s) => { normalizeSourceMarkup(s); richToPlain(s); },
  journal: (s) => stripCatalogueQualifier(s),
  ...Object.fromEntries(E.STYLES.map((style) => [`format ${style}`, (s) => E.formatReferences([record(s)], style)])),
};

for (const [step, run] of Object.entries(STEPS)) {
  for (const [kind, text] of Object.entries(TEXTS)) {
    const started = performance.now();
    try { await run(text); } catch { /* refusing the text is fine */ }
    const ms = performance.now() - started;
    check(`${step} on ${kind}`, ms < LIMIT_MS, `${Math.round(ms)} ms`);
  }
}

const pages = (page) => {
  const ris = E.writeRIS({ type: 'article-journal', title: 'T', page });
  return [/^SP {2}- (.*)$/m.exec(ris)?.[1], /^EP {2}- (.*)$/m.exec(ris)?.[1]].join('|');
};
for (const [page, want] of [['12-34', '12|34'], ['12 – 34', '12|34'], ['S1--S9', 'S1|S9'], ['e123', 'e123|'], ['1-2-3', '1|2-3'], ['12, 15-18', '12, 15-18|']]) {
  check(`RIS pages ${page}`, pages(page) === want, pages(page));
}
for (const [html, want] of [['a &#38;lt;b', 'a &lt;b'], ['&amp;amp;', '&amp;'], ['x &#60; y &amp; z', 'x < y & z'], ['<i>T</i>&nbsp;&quot;q&quot;', 'T "q"']]) {
  check(`text of ${html}`, htmlToText(html) === want, htmlToText(html));
}
for (const [doi, want] of [['10.1000/a(b)c).', '10.1000/a(b)c'], ['10.1000/s(96)00(1)', null], ['10.1000/x"', '10.1000/x']]) {
  check(`DOI ending ${doi}`, doiWithoutTrailingPunctuation(doi) === want, doiWithoutTrailingPunctuation(doi));
}
for (const part of ['<<i>i>', '<<<i>i>i>', '</<b>i>', ' <i>', '<i> ', '"<i>', '<i>,']) {
  const started = performance.now();
  E.formatReferences([{ ...record('T'), title: part.repeat(60000), author: [{ family: part.repeat(60000) }] }], 'apa');
  const ms = performance.now() - started;
  check(`400 KB of ${part}`, ms < LIMIT_MS, `${Math.round(ms)} ms`);
}
for (const text of ['https://a.org/xTY  - JOUR\nTY  - JOUR\n', 'TY  - JOUR\nTI  - B\nER  - \n']) {
  const r = E.parseBibtex(text);
  check('no empty record', !r.ok || r.records.every((x) => Object.keys(x).length), JSON.stringify(r));
}
const [bang] = E.formatReferences([{ ...record('T'), title: '!xun grammar' }], 'ieee');
check('a title may start with "!"', bang.text.includes('“!xun grammar'), bang.text);
const [long] = E.formatReferences([{ ...record('T'), author: [{ family: 'ab '.repeat(500).trim(), given: 'G' }] }], 'apa');
check('a very long name is printed whole', long.text.includes('ab '.repeat(499)));

console.log(`--- ${passed} passed, ${failed} failed ---`);
process.exit(failed ? 1 : 0);
