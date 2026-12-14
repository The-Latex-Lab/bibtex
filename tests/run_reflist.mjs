// SPDX-License-Identifier: Apache-2.0
// Offline test: reference-list rendering (engine/styles/reflist.js).
//
// The two properties this module exists for — style-defined ORDER and
// cross-record year-suffix disambiguation — are exactly what the
// per-record renderer cannot do, so they are what this suite gates on.
//
// Run:  node tests/run_reflist.mjs

import { createReferenceList } from '../engine/styles/reflist.js';
import {
  loadStyleXml,
  loadLocaleXml,
  INTEXT_STYLES,
} from '../engine/styles/intext-assets-node.js';

const localeXml = loadLocaleXml();

let passed = 0;
let failed = 0;

function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) passed++;
  else {
    failed++;
    console.log(`FAIL  ${name}\n        expected: ${e}\n        actual:   ${a}`);
  }
}
function ok(name, cond, detail = '') {
  if (cond) passed++;
  else {
    failed++;
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function list(style, records) {
  return createReferenceList({
    records,
    styleXml: loadStyleXml(style),
    localeXml,
  });
}

// Input DELIBERATELY out of alphabetical order.
const zhang = {
  type: 'article-journal', title: 'Last alphabetically',
  author: [{ family: 'Zhang', given: 'Wei' }],
  'container-title': 'J. Examples', issued: { 'date-parts': [[2018]] },
  __sourceLabel: 'zhang-doi',
};
const abe = {
  type: 'article-journal', title: 'First alphabetically',
  author: [{ family: 'Abe', given: 'Kenji' }],
  'container-title': 'J. Examples', issued: { 'date-parts': [[2021]] },
  __sourceLabel: 'abe-doi',
};
const lecun2015a = {
  type: 'article-journal', title: 'Deep learning',
  author: [
    { family: 'LeCun', given: 'Yann' },
    { family: 'Bengio', given: 'Yoshua' },
    { family: 'Hinton', given: 'Geoffrey' },
  ],
  'container-title': 'Nature', issued: { 'date-parts': [[2015]] },
};
const lecun2015b = {
  type: 'article-journal', title: 'A second 2015 paper',
  author: lecun2015a.author,
  'container-title': 'Science', issued: { 'date-parts': [[2015]] },
};

// ---------------------------------------------------------------------
// 1. Author-date styles sort alphabetically, whatever the input order
// ---------------------------------------------------------------------

{
  const l = list('apa', [zhang, abe]);
  check('apa/sorted alphabetically', l.entries.map((e) => e.inputIndex), [1, 0]);
  ok('apa/first entry is Abe', l.entries[0].reference.startsWith('Abe, K.'), l.entries[0].reference);
  ok('apa/source labels follow the reorder', l.entries[0].source === 'abe-doi' && l.entries[1].source === 'zhang-doi');
  ok('apa/hangingIndent true', l.hangingIndent === true);
  check('apa/position is list position', l.entries.map((e) => e.position), [0, 1]);
}

// ---------------------------------------------------------------------
// 2. Numbered styles keep citation (input) order and carry labels
// ---------------------------------------------------------------------

{
  const l = list('ieee', [zhang, abe]);
  check('ieee/keeps citation order', l.entries.map((e) => e.inputIndex), [0, 1]);
  ok('ieee/labels present', l.entries[0].reference.includes('[1]') && l.entries[1].reference.includes('[2]'),
    JSON.stringify(l.entries.map((e) => e.reference)));
  ok('ieee/hangingIndent false', l.hangingIndent === false);
  // The label wrappers must be <span>, not <div>: entries go inside
  // <p> tags on the rich clipboard, and div-in-p is invalid HTML that
  // Word/Docs "fix" by splitting the paragraph at the label.
  ok('ieee/no <div> survives in referenceHtml', !l.entries[0].referenceHtml.includes('<div'),
    l.entries[0].referenceHtml);
  ok('ieee/label spans keep their classes', l.entries[0].referenceHtml.includes('<span class="csl-left-margin">'));

  // citeproc puts NO whitespace between the label and the body — it
  // expects the stylesheet to open the gutter. The clipboard gets no
  // stylesheet, so without an explicit separator both the plain-text
  // and the rich copy paste as "[1]M. I. Jordan…".
  ok('ieee/plain text separates label from body',
    /^\[1\]\s\S/.test(l.entries[0].reference), JSON.stringify(l.entries[0].reference.slice(0, 40)));
  ok('ieee/rich HTML separates label from body',
    l.entries[0].referenceHtml.includes('</span> <span class="csl-right-inline">'),
    l.entries[0].referenceHtml.slice(0, 90));
  // Styles whose label already ends in a space ("1. ") must not get a
  // second one — the separator is conditional on the label's last
  // character, not applied blindly.
  for (const style of ['vancouver', 'ama']) {
    const numbered = list(style, [zhang, abe]);
    ok(`${style}/exactly one space after the label`,
      numbered.entries.every((e) => /^\d+\.\s\S/.test(e.reference)),
      JSON.stringify(numbered.entries.map((e) => e.reference.slice(0, 24))));
  }

  // Author-date styles have no label wrappers at all; the separator
  // rule must not introduce a stray leading space there.
  const apaList = list('apa', [zhang, abe]);
  ok('apa/no leading whitespace from the separator rule',
    apaList.entries.every((e) => e.reference === e.reference.trimStart()),
    JSON.stringify(apaList.entries.map((e) => e.reference.slice(0, 20))));
}

// ---------------------------------------------------------------------
// 3. Year-suffix disambiguation across the set — the other reason this
//    module exists. Also proves updateItems() alone triggers it (no
//    cluster registration needed for bibliographies).
// ---------------------------------------------------------------------

{
  const l = list('apa', [lecun2015a, lecun2015b]);
  const suffixes = l.entries.map((e) => e.reference.match(/\(2015([a-z])\)/)?.[1]);
  ok('apa/both entries carry a year suffix', suffixes.every((s) => s != null), JSON.stringify(suffixes));
  ok('apa/suffixes are distinct', suffixes[0] !== suffixes[1], JSON.stringify(suffixes));
  // APA sorts same-author-same-year by title: "A second…" gets a,
  // "Deep learning" gets b — and the sort must agree with the suffix.
  check('apa/suffix order follows title sort', suffixes, ['a', 'b']);
}

// ---------------------------------------------------------------------
// 4. HTML safety: citeproc entity-escapes hostile field data. This is
//    the assertion that licenses innerHTML in the list renderer.
// ---------------------------------------------------------------------

{
  const hostile = {
    type: 'article-journal',
    title: 'X <img src=x onerror=alert(1)> <script>alert(2)</script>',
    author: [{ family: 'Smith', given: 'J' }],
    issued: { 'date-parts': [[2020]] },
  };
  const l = list('apa', [hostile]);
  const html = l.entries[0].referenceHtml;
  ok('security/no raw <img> in referenceHtml', !html.includes('<img'), html);
  ok('security/no raw <script> in referenceHtml', !html.includes('<script'), html);
  ok('security/italic markup is still real markup', html.includes('<i>') || !html.includes('&#60;i&#62;'));
}

// ---------------------------------------------------------------------
// 5. Robustness: sparse/null records degrade per-row, not per-batch
// ---------------------------------------------------------------------

{
  let threw = false;
  let l = null;
  try { l = list('apa', [abe, null, {}]); } catch { threw = true; }
  ok('robustness/null + empty records do not throw', !threw);
  ok('robustness/good record still renders', l?.entries.some((e) => e.reference.startsWith('Abe, K.')));
  check('robustness/all records appear', l?.entries.length, 3);
}

// ---------------------------------------------------------------------
// 6. Every style renders; misuse is loud
// ---------------------------------------------------------------------

for (const style of INTEXT_STYLES) {
  const l = list(style, [zhang, abe]);
  ok(`${style}/every entry non-empty`, l.entries.every((e) => e.reference.length > 0));
}

{
  for (const [name, args] of [
    ['no records', { records: [], styleXml: 'x', localeXml: 'y' }],
    ['no styleXml', { records: [abe], localeXml: 'y' }],
    ['no localeXml', { records: [abe], styleXml: 'x' }],
  ]) {
    let threw = false;
    try { createReferenceList(args); } catch { threw = true; }
    ok(`throws on ${name}`, threw);
  }
}

console.error(`\n--- ${passed}/${passed + failed} reference-list assertions passed ---`);
if (failed > 0) process.exit(1);
